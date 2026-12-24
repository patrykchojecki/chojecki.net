import { setTimeout as delay } from 'node:timers/promises';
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

if (import.meta.main) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch('https://chojecki.net/stocks/', {
        redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store',
      });
      if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('text/html')) {
        throw new Error('Could not load the stock page.');
      }
      checkPublishedStocks(await response.text());
      console.log('The published holdings, position log and annual reporting period are current.');
      break;
    } catch (error) {
      if (attempt < 2) await delay(20000);
      else {
        const message = error instanceof StaleSnapshot || error instanceof AnnualReturnsDue
          ? error.message : 'Could not verify the public stock page. Check the Cloudflare deployment.';
        console.error('::error title=Stock page needs attention::' + message);
        process.exitCode = 1;
      }
    }
  }
}
