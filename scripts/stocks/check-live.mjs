import { readFileSync } from 'node:fs';
import { requireFreshSnapshot, StaleSnapshot } from './freshness.mjs';

class AnnualReturnsDue extends Error {}

export function checkPublishedStocks(html, now = new Date()) {
  // Read the dates displayed to visitors, including a quiet month's heading.
  const updated = html.match(/<p class="page__updated">[^<]*<time datetime="([^"]+)"/)?.[1];
  const logMonth = html.match(/<div class="stock-month">\s*<h3><time datetime="([^"]+)"/)?.[1];
  requireFreshSnapshot(updated, logMonth, now);

  // The return series is reviewed independently. Give the owner the first
  // week of January to reconcile all three results for the same period.
  const complete = html.match(/data-returns-complete-through="(\d{4})"/)?.[1];
  const grace = now.getUTCMonth() === 0 && now.getUTCDate() < 7;
  const due = now.getUTCFullYear() - (grace ? 2 : 1);
  if (!complete || Number(complete) < due) {
    throw new AnnualReturnsDue('Review the annual returns for ' + due + ' and reconcile all three series.');
  }
}

// The site verifier passes the bounded public HTML on stdin. Only known
// validation messages can be forwarded to the workflow annotation.
if (import.meta.main) {
  try {
    checkPublishedStocks(readFileSync(0, 'utf8'));
  } catch (error) {
    if (error instanceof StaleSnapshot || error instanceof AnnualReturnsDue) console.log(error.message);
    process.exitCode = 1;
  }
}
