import { allocationLayout } from './allocation.mjs';

export const workerUrl = 'https://chojecki-stock-snapshot.patryk-chojecki.workers.dev';
const ticker = /^[A-Z][A-Z0-9]{0,5}([.-][A-Z])?$/;
const companyName = /^[\p{L}\p{M}\p{N}., &+'’()/-]{1,140}$/u;
export const excluded = /\b(?:ETF|ETN|UCITS|fund|Vanguard|iShares|SPDR|warrants?|bonds?|debentures?)\b|^cash(?: balance)?$/i;

function requireValid(condition) {
  // Errors can reach CI. Never quote input, request URLs, headers or response bodies.
  if (!condition) throw new Error('Invalid stock snapshot');
}

function fields(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function validateWeights(weights) {
  requireValid(Array.isArray(weights) && weights.length > 0 && weights.length <= 100);
  const seen = new Set();
  let total = 0;
  let previous = 100;
  for (const pair of weights) {
    requireValid(Array.isArray(pair) && pair.length === 2);
    const [symbol, weight] = pair;
    requireValid(typeof symbol === 'string' && ticker.test(symbol) && !seen.has(symbol));
    requireValid(Number.isFinite(weight) && weight > 0 && weight <= previous && Number.isInteger(weight * 10));
    total += weight * 10;
    previous = weight;
    seen.add(symbol);
  }
  requireValid(total === 1000);
  return weights;
}

export function validateUpload(input, today) {
  requireValid(fields(input, ['date', 'weights']) && input.date === today);
  return validateWeights(input.weights);
}

// Only the public date, names, tickers and tenths may be persisted or rendered.
// Rebuild layout values exclusively from those tenths at each trust boundary.
export function publicSnapshot(input, today) {
  requireValid(fields(input, ['updated', 'holdings']));
  const { updated, holdings } = input;
  requireValid(typeof updated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(updated) && updated <= today &&
    Number.isFinite(Date.parse(updated)) && new Date(updated).toISOString().slice(0, 10) === updated);
  requireValid(Array.isArray(holdings));
  validateWeights(holdings.map(stock => {
    requireValid(fields(stock, ['ticker', 'company', 'weight']));
    requireValid(typeof stock.company === 'string' && companyName.test(stock.company) && !excluded.test(stock.company));
    return [stock.ticker, stock.weight];
  }));
  return { updated, holdings: holdings.map(({ ticker, company, weight }) => ({ ticker, company, weight })) };
}

export function withLayout(snapshot) {
  return { ...snapshot, allocation: allocationLayout(snapshot.holdings.map(h => h.weight)) };
}

// Limit bytes before decoding. A declared length alone cannot bound a stream.
export async function readJson(message, limit) {
  requireValid(message.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json');
  requireValid(message.body && Number(message.headers.get('content-length')) <= limit);
  const buffer = new Uint8Array(limit);
  let length = 0;
  const reader = message.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      requireValid(length + value.length <= limit);
      buffer.set(value, length);
      length += value.length;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)));
  } catch {
    await reader.cancel().catch(() => {});
    throw new Error('Invalid stock snapshot');
  }
}
