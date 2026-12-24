import initial from '../../_data/stocks.json' with { type: 'json' };
import { excluded, publicSnapshot, readJson, validateUpload, withLayout, workerUrl } from './snapshot.mjs';

const companies = new Map(initial.holdings.map(({ ticker, company }) => [ticker, company]));
const key = 'stocks.json';
const pending = 'next-stocks.json';
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
};
const empty = status => new Response(null, { status, headers });
const day = timestamp => new Date(timestamp).toISOString().slice(0, 10);

async function authorized(request, verifier, length) {
  if (!/^[a-f0-9]{64}$/.test(verifier ?? '')) return false;
  const token = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64,96})$/)?.[1];
  // Distinct formats keep the build read-only even if a verifier is copied
  // into the wrong binding. A publisher token is three hyphenless UUIDs.
  if (token?.length !== length) return false;
  const received = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const expected = Uint8Array.from(verifier.match(/../g), hex => parseInt(hex, 16));
  return crypto.subtle.timingSafeEqual(received, expected);
}

// Unknown symbols get a second independent classification. Only download the
// complete public directory, with no tickers, private URLs or auth attached.
async function listings() {
  const response = await fetch('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt', {
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Listing directory unavailable');
  const directory = new Map();
  for (const row of (await response.text()).split('\n')) {
    const [traded, ticker, name, , , etf, , test] = row.split('|');
    if (traded === 'Y' && test === 'N' && etf === 'N' && !excluded.test(name)) {
      directory.set(ticker, name.replace(/(?: -)? Common Stock$/i, ''));
    }
  }
  return directory;
}

async function resolveHoldings(weights, updated) {
  const directory = weights.some(([ticker]) => !companies.has(ticker)) ? await listings() : null;
  const holdings = weights.map(([ticker, weight]) => ({
    ticker, company: companies.get(ticker) ?? directory.get(ticker), weight,
  }));
  return publicSnapshot({ updated, holdings }, updated);
}

function checkPrevious(current, changes) {
  const previous = new Set(current.holdings.map(stock => stock.ticker));
  for (const [ticker, action] of changes) {
    if (previous.has(ticker) !== (action !== 'opened')) throw new Error('Inconsistent change');
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const read = request.method === 'GET' && url.pathname === '/stocks.json';
    const write = request.method === 'POST' && ['/publish', '/validate'].includes(url.pathname);
    if (url.origin !== workerUrl || url.search || (!read && !write) ||
        !await authorized(request, read ? env.READ_TOKEN_SHA256 : env.PUBLISH_TOKEN_SHA256, read ? 64 : 96)) {
      return empty(404);
    }
    const today = day(Date.now());
    if (read) {
      try {
        const saved = publicSnapshot(JSON.parse(await env.STOCKS.get(key)), today);
        return Response.json(withLayout(saved), { headers });
      } catch {
        return empty(503);
      }
    }

    // Only the first day can stage a new allocation. /validate tests the
    // exact same input and credentials without touching either KV record.
    if (url.pathname === '/publish' && !today.endsWith('-01')) return empty(404);
    let upload;
    try {
      upload = validateUpload(await readJson(request, 8192), today);
    } catch {
      return empty(400);
    }
    try {
      const next = await resolveHoldings(upload.weights, today);
      if (url.pathname === '/publish') {
        // Check before acknowledging the upload, since Google advances its
        // private comparison point on success. A replay cannot amend a day.
        const current = publicSnapshot(JSON.parse(await env.STOCKS.get(key)), today);
        if (current.updated === today) return empty(204);
        checkPrevious(current, upload.changes);
        next.history = [{ date: today, changes: upload.changes }];
        await env.STOCKS.put(pending, JSON.stringify(next), { expirationTtl: 86400 });
      }
      return empty(204);
    } catch {
      return empty(503);
    }
  },

  // Google sends the rounded export before the 04:00 UTC run. Later cron
  // runs can recover a delayed delivery, but never replace a published day.
  async scheduled(controller, env) {
    const today = day(controller.scheduledTime);
    if (!today.endsWith('-01')) return;
    try {
      const current = publicSnapshot(JSON.parse(await env.STOCKS.get(key)), today);
      if (current.updated === today) return;
      const next = publicSnapshot(JSON.parse(await env.STOCKS.get(pending)), today);
      if (next.updated !== today || next.history?.length !== 1) throw new Error('Stale export');
      checkPrevious(current, next.history[0].changes);
      // Commit the new holdings and log in one write. Only keep quiet months
      // while they are current, so long stretches without trades stay compact.
      next.history.push(...(current.history ?? []).filter(month => month.changes.length));
      await env.STOCKS.put(key, JSON.stringify(next));
    } catch {
      throw new Error('Monthly export unavailable or invalid. Retained the previous snapshot.');
    }
  },
};
