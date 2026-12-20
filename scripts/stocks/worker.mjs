import initial from '../../_data/stocks.json' with { type: 'json' };
import { allocationLayout } from './allocation.mjs';

const companies = new Map(initial.holdings.map(({ ticker, company }) => [ticker, company]));
const key = 'stocks.json';
const excluded = /\b(?:ETF|ETN|UCITS|fund|Vanguard|iShares|SPDR|warrants?|bonds?|debentures?)\b|^cash(?: balance)?$/i;

// For new US listings use Nasdaq's ETF and test-issue flags. Download the
// directory as a whole so no portfolio symbols are sent to a lookup service.
async function listings(request) {
  const response = await request('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt', {
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Listing directory unavailable');
  const directory = new Map();
  for (const row of (await response.text()).split('\n')) {
    const [traded, ticker, name, , , etf, , test] = row.split('|');
    if (traded !== 'Y' || test !== 'N') continue;
    if (etf === 'Y' || excluded.test(name)) directory.set(ticker, null);
    else if (etf === 'N') directory.set(ticker, name.replace(/(?: -)? Common Stock$/i, ''));
  }
  return directory;
}

export async function stockWeights(table, request = fetch) {
  if (table?.cols?.map(col => col.id + ':' + col.label).join() !== 'B:TICKER,C:INSTRUMENT,J:WEIGHT') {
    throw new Error('Unexpected portfolio columns');
  }
  const seen = new Set();
  const stocks = [];
  let directory;
  let total = 0;
  for (const row of table.rows) {
    const [ticker, instrument, weight] = row.c.map(cell => cell?.v);
    if (typeof ticker !== 'string' || seen.has(ticker) || typeof instrument !== 'string' || !instrument ||
        !Number.isFinite(weight) || weight < 0 || weight > 1) {
      throw new Error('Invalid or duplicate portfolio row');
    }
    seen.add(ticker);
    total += weight;
    if (!weight || excluded.test(instrument)) continue;

    // Never publish arbitrary text from a spreadsheet cell.
    let company = companies.get(ticker);
    if (!company) {
      directory ??= await listings(request);
      company = directory.get(ticker);
      if (company === null) continue;
      if (!company) throw new Error('Unclassified instrument in portfolio');
    }
    stocks.push({ ticker, company, weight });
  }
  if (Math.abs(total - 1) > 0.000001 || !stocks.length) throw new Error('Incomplete portfolio');

  // Renormalize before rounding. Assign leftover hundredths to the largest
  // remainders so the displayed percentages always total exactly 100%.
  const invested = stocks.reduce((sum, stock) => sum + stock.weight, 0);
  const points = stocks.map(stock => 10000 * stock.weight / invested);
  const rounded = points.map(Math.floor);
  const remaining = 10000 - rounded.reduce((sum, value) => sum + value, 0);
  const order = points.map((p, index) => ({ index, fraction: p - rounded[index] }));
  order.sort((a, b) => b.fraction - a.fraction);
  for (const { index } of order.slice(0, remaining)) rounded[index]++;
  return stocks.map((stock, i) => ({ ...stock, weight: rounded[i] / 100 }))
    .filter(stock => stock.weight > 0)
    .sort((a, b) => b.weight - a.weight);
}

function snapshotWithLayout(updated, holdings) {
  const allocation = allocationLayout(holdings.map(stock => stock.weight));
  return { updated, holdings, allocation };
}

async function refresh(env, timestamp) {
  const url = new URL('https://docs.google.com/spreadsheets/d/' + env.SHEET_ID + '/gviz/tq');
  url.search = new URLSearchParams({
    sheet: 'Portfolio', range: 'B2:J', headers: '1',
    tq: 'select B, C, J where B is not null', tqx: 'out:json',
  });
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Portfolio source HTTP ' + response.status);
  const text = await response.text();
  // The visualization endpoint wraps JSON in a callback. Never execute it.
  const { table } = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const holdings = await stockWeights(table);
  const updated = new Date(timestamp).toISOString().slice(0, 10);
  const snapshot = snapshotWithLayout(updated, holdings);
  await env.STOCKS.put(key, JSON.stringify(snapshot));
  return snapshot;
}

export default {
  async scheduled(controller, env) {
    // Keep the previous good snapshot intact on a transient upstream failure.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await refresh(env, controller.scheduledTime);
        return;
      } catch {
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
    throw new Error('Monthly stock refresh failed. Retained the previous snapshot.');
  },

  async fetch(request, env) {
    if (request.method !== 'GET' || new URL(request.url).pathname !== '/' + key ||
        !env.READ_TOKEN || request.headers.get('Authorization') !== 'Bearer ' + env.READ_TOKEN) {
      return new Response(null, { status: 404 });
    }
    try {
      // Only the very first authenticated read can seed a new namespace.
      const saved = await env.STOCKS.get(key);
      let snapshot = saved ? JSON.parse(saved) : await refresh(env, Date.now());
      // Upgrade the pre-layout snapshot on read without changing its date.
      if (!snapshot.allocation) snapshot = snapshotWithLayout(snapshot.updated, snapshot.holdings);
      return Response.json(snapshot, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  },
};
