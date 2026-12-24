import { setTimeout as delay } from 'node:timers/promises';
import { requireFreshSnapshot, StaleSnapshot } from './freshness.mjs';

class AnnualReturnsDue extends Error {}
class StockPageUnavailable extends Error {}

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

export async function fetchStockPage(request = fetch) {
  // Identify this check just like the deployment verifier. Inspect redirects
  // as failures rather than following them to a different resource.
  const response = await request('https://chojecki.net/stocks/', {
    headers: { 'User-Agent': 'ChojeckiSiteCheck/1.0', 'Cache-Control': 'no-cache', Accept: 'text/html' },
    redirect: 'manual', signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200) {
    throw new StockPageUnavailable('The stock page returned HTTP ' + response.status + '.');
  }
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/html')) {
    throw new StockPageUnavailable('The stock page returned a non-HTML response.');
  }
  return response.text();
}

function failureMessage(error) {
  if (error instanceof StaleSnapshot || error instanceof AnnualReturnsDue || error instanceof StockPageUnavailable) {
    return error.message;
  }
  if (error.name === 'TimeoutError') return 'The stock page timed out.';
  const code = error.cause?.code;
  return 'Could not load the stock page' + (/^[A-Z0-9_]{2,64}$/.test(code) ? ' (' + code + ').' : '.');
}

if (import.meta.main) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      checkPublishedStocks(await fetchStockPage());
      console.log('The published holdings, position log and annual reporting period are current.');
      break;
    } catch (error) {
      if (attempt < 2) {
        console.warn(failureMessage(error) + ' Retrying in 20 seconds.');
        await delay(20000);
      } else {
        console.error('::error title=Stock page needs attention::' + failureMessage(error));
        process.exitCode = 1;
      }
    }
  }
}
