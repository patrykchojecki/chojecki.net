// SVG units shared by the scheduled Worker and offline Jekyll builds.
// All positions are relative to the center of the pie.
const radius = 174;
const lineEnd = 210;
const pinSpacing = 12;
const chartHeight = rows => Math.max(396, 80 * rows);
const labelRow = (i, count, height) => ((i + 0.5) / count - 0.5) * height;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

// Clockwise from the upper right. Aim straight across near the center,
// then fan out towards the corners, leaving room around the poles.
function labelAngles(count) {
  const right = Math.ceil(count / 2);
  const height = chartHeight(right);
  const limit = Math.sin(Math.PI / 3);
  return [right, count - right].flatMap((size, side) =>
    Array.from({ length: size }, (_, i) => {
      const y = labelRow(i, size, height);
      const distance = Math.abs(y) < radius / 2 ? radius : lineEnd;
      return side * Math.PI + Math.asin(clamp(y / distance, -limit, limit));
    }));
}

// Rotate the whole pie to center the angular offsets. Penalize only
// targets that fall outside the middle two thirds of their slice.
function fit(order, targets) {
  let angle = 0;
  const offsets = order.map(({ sweep }, i) => {
    const offset = targets[i] - (angle + sweep / 2);
    angle += sweep;
    return offset;
  });
  const rotation = offsets.reduce((a, b) => a + b, 0) / order.length;
  const cost = order.reduce((sum, { sweep }, i) => {
    const miss = Math.max(0, Math.abs(offsets[i] - rotation) - sweep / 3);
    // Separate neighboring small slices whose pins would otherwise touch.
    const gap = radius * (sweep + order[(i + 1) % order.length].sweep) / 2;
    return sum + miss ** 2 + Math.max(0, 1 - gap / pinSpacing) ** 2;
  }, 0);
  return { order, rotation, cost };
}

// Interleave large and small holdings, then swap pairs to shorten the
// connectors. Bound the work on unusually large spreadsheets.
function arrange(slices, targets) {
  const alternating = slices.map((_, i) => slices[i % 2 ? slices.length - (i + 1) / 2 : i / 2]);
  let best = fit(alternating, targets);
  for (let pass = 0; pass < slices.length && slices.length <= 40; pass++) {
    const { order } = best;
    for (let a = 0; a < order.length; a++) {
      for (let b = a + 1; b < order.length; b++) {
        const trial = order.slice();
        [trial[a], trial[b]] = [trial[b], trial[a]];
        const candidate = fit(trial, targets);
        if (candidate.cost < best.cost - 1e-9) best = candidate;
      }
    }
    if (best.order === order) break;
  }
  return best;
}

// Keep the labels in rim order. Normally each line leaves at 45 degrees,
// with at least 14 units of horizontal space before its ticker.
function placeLabels(side, height) {
  side.sort((a, b) => a.y - b.y);
  side.forEach((slice, i) => {
    slice.row = Math.round(labelRow(i, side.length, height) * 100) / 100;
    slice.bend = Math.min(Math.abs(slice.x) + Math.abs(slice.row - slice.y), lineEnd - 14);
  });
  // When one holding dominates, some diagonals would cut back into the pie.
  // Route the whole side through the same two columns to prevent crossings.
  if (side.some(({ x, y, row, bend }) => Math.abs(x) * (bend - Math.abs(x)) + y * (row - y) < 0)) {
    for (const slice of side) {
      slice.shoulder = radius + 4;
      slice.bend = lineEnd - 14;
    }
  }
}

// Return numeric layout data in the same weight order as the table.
// The site draws the paths and supplies the names, colors and logos.
export function allocationLayout(weights) {
  const targets = labelAngles(weights.length);
  const slices = weights.map(weight => ({ weight, sweep: 2 * Math.PI * weight / 100 }));
  const { order, rotation } = arrange(slices, targets);
  const sides = [[], []];
  let angle = rotation;
  for (const [i, slice] of order.entries()) {
    // Leave extra space beside a thin neighbor. On a thin slice itself
    // both limits meet at the center, keeping the pin on its own arc.
    const inset = neighbor => Math.min(slice.sweep / 2,
      Math.max(6.5 / radius, pinSpacing / radius - neighbor.sweep / 2));
    const previous = order.at(i - 1);
    const next = order[(i + 1) % order.length];
    const start = angle + inset(previous);
    const end = angle + slice.sweep - inset(next);
    const pin = clamp(targets[i], start, end);
    // Scale down a marker if several tiny slices have to sit together.
    const gap = radius * (slice.sweep + Math.min(previous.sweep, next.sweep)) / 2;
    slice.pinRadius = Math.min(3.6, gap / 3);
    slice.start = angle;
    slice.x = Math.round(radius * Math.cos(pin) * 1000) / 1000;
    slice.y = Math.round(radius * Math.sin(pin) * 1000) / 1000;
    sides[slice.x < 0 ? 0 : 1].push(slice);
    angle += slice.sweep;
  }

  const height = chartHeight(Math.max(sides[0].length, sides[1].length));
  for (const side of sides) placeLabels(side, height);
  return { radius, lineEnd, height, slices };
}
