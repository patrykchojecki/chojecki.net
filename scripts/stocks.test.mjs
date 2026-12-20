import assert from 'node:assert/strict';
import test from 'node:test';
import { allocationLayout } from './stocks/allocation.mjs';
import worker, { stockWeights } from './stocks/worker.mjs';

function portfolio(...rows) {
  return {
    cols: [
      { id: 'B', label: 'TICKER' }, { id: 'C', label: 'INSTRUMENT' }, { id: 'J', label: 'WEIGHT' },
    ],
    rows: rows.map(row => ({ c: row.map(v => ({ v })) })),
  };
}

test('only stock weights contribute to the denominator, before rounding', async () => {
  const result = await stockWeights(portfolio(
    ['EX:INDEX', 'Example UCITS ETF', 0.5],
    ['USD', 'Cash balance', 0.1],
    ['NET', 'Cloudflare', 0.12],
    ['AAPL', 'Apple', 0.28],
    ['AMZN', 'Amazon', 0],
  ));
  assert.deepEqual(result, [
    { ticker: 'AAPL', company: 'Apple', weight: 70 },
    { ticker: 'NET', company: 'Cloudflare', weight: 30 },
  ]);
});

test('rounding to hundredths preserves exactly 100 percent', async () => {
  const result = await stockWeights(portfolio(
    ['AAPL', 'Apple', 1 / 3], ['NET', 'Cloudflare', 1 / 3], ['AMZN', 'Amazon', 1 / 3],
  ));
  assert.deepEqual(result.map(s => s.weight), [33.34, 33.33, 33.33]);
});

test('new listings use directory names and exclude ETFs even without ETF in the name', async () => {
  let queries = 0;
  const result = await stockWeights(portfolio(
    ['QQQ', 'Example Trust', 0.75], ['MSFT', 'Untrusted sheet text', 0.25],
  ), async url => {
    queries++;
    assert.equal(url, 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt');
    return new Response('Y|QQQ|Example Trust|Q|G|Y|100|N|N\nY|MSFT|Microsoft Corporation - Common Stock|Q|Q|N|40|N|N');
  });
  assert.equal(queries, 1);
  assert.deepEqual(result, [{ ticker: 'MSFT', company: 'Microsoft Corporation', weight: 100 }]);
});

test('unexpected columns, incomplete data and unknown instruments fail closed', async () => {
  for (const table of [
    { cols: [] },
    portfolio(['NET', 'Cloudflare', null]),
    portfolio(['NET', 'Cloudflare', 0.8]),
    portfolio(['NET', 'Cloudflare', 0.5], ['NET', 'Cloudflare', 0.5]),
    portfolio(['EX:INDEX', 'Example ETF', 1]),
    portfolio(['UNKNOWN', 'Unknown', 1]),
  ]) {
    await assert.rejects(stockWeights(table, async () => new Response('')));
  }
});

test('allocation pins stay on their own wedges and labels stay in order as weights change', () => {
  for (const weights of [
    [100], [75, 25], [45, 30, 20, 4.99, 0.01], [51.17, 24.4, 10.29, 8.57, 3.06, 1.96, 0.35, 0.2],
    [27.12, 17, 11.06, 10.58, 8.13, 6.14, 5.56, 4.79, 3.96, 2.45, 2.04, 0.71, 0.46],
  ]) {
    const { slices, radius, height, lineEnd } = allocationLayout(weights);
    assert.deepEqual(slices.map(s => s.weight), weights);
    for (const slice of slices) {
      const { x, y, start, sweep, row, bend, shoulder, pinRadius } = slice;
      assert.ok(Math.abs(Math.hypot(x, y) - radius) < 0.001);
      const offset = Math.atan2(y, x) - start - sweep / 2;
      assert.ok(Math.abs(Math.atan2(Math.sin(offset), Math.cos(offset))) < sweep / 2);
      assert.ok(Math.abs(row) + 38 <= height / 2);
      assert.ok(bend >= Math.abs(x) && bend < lineEnd);
      assert.ok(shoulder > radius || Math.abs(x) * (bend - Math.abs(x)) + y * (row - y) >= 0);
      for (const other of slices) {
        if (other === slice) continue;
        assert.ok(Math.hypot(x - other.x, y - other.y) > pinRadius + other.pinRadius);
        if (x * other.x > 0 && y > other.y) assert.ok(row - other.row >= 76);
      }
    }
  }
});

test('reading an older snapshot adds its layout without refreshing the data or date', async () => {
  const saved = { updated: '2026-12-01', holdings: [{ ticker: 'NET', company: 'Cloudflare', weight: 100 }] };
  const request = new Request('https://example.org/stocks.json', { headers: { Authorization: 'Bearer test-only' } });
  const response = await worker.fetch(request, {
    READ_TOKEN: 'test-only', STOCKS: { get: () => JSON.stringify(saved) },
  });
  assert.deepEqual(await response.json(), { ...saved, allocation: allocationLayout([100]) });
});

test('the monthly job replaces holdings and their layout together and only the build may read them', async t => {
  const table = portfolio(['NET', 'Cloudflare', 1]);
  const kv = new Map();
  const env = {
    SHEET_ID: 'test-source',
    READ_TOKEN: 'test-only',
    STOCKS: { get: key => kv.get(key), put: (key, value) => kv.set(key, value) },
  };
  const url = 'https://example.org/stocks.json';
  const upstream = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('sheet'), 'Portfolio');
    assert.equal(url.searchParams.get('tq'), 'select B, C, J where B is not null');
    return new Response('google.visualization.Query.setResponse(' + JSON.stringify({ table }) + ');');
  });
  assert.equal((await worker.fetch(new Request(url), env)).status, 404);
  assert.equal(upstream.mock.callCount(), 0);
  await worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 1) }, env);
  const read = () => worker.fetch(new Request(url, { headers: { Authorization: 'Bearer test-only' } }), env);
  const response = await read();
  assert.equal(upstream.mock.callCount(), 1);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await response.json(), {
    updated: '2026-12-01',
    holdings: [{ ticker: 'NET', company: 'Cloudflare', weight: 100 }],
    allocation: allocationLayout([100]),
  });

  table.rows = portfolio(
    ['NET', 'Cloudflare', 0], ['AAPL', 'Apple', 0.12], ['AMZN', 'Amazon', 0.28], ['INDEX', 'ETF', 0.6],
  ).rows;
  await worker.scheduled({ scheduledTime: Date.UTC(2027, 0, 1) }, env);
  const saved = JSON.parse(kv.get('stocks.json'));
  assert.deepEqual(saved, {
    updated: '2027-01-01',
    holdings: [
      { ticker: 'AMZN', company: 'Amazon', weight: 70 },
      { ticker: 'AAPL', company: 'Apple', weight: 30 },
    ],
    allocation: allocationLayout([70, 30]),
  });
  assert.deepEqual(await (await read()).json(), saved);

  table.rows = [];
  t.mock.method(globalThis, 'setTimeout', fn => fn());
  await assert.rejects(worker.scheduled({ scheduledTime: Date.UTC(2027, 1, 1) }, env), /Retained/);
  assert.deepEqual(JSON.parse(kv.get('stocks.json')), saved);
});
