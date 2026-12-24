import assert from 'node:assert/strict';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import test from 'node:test';
import { allocationLayout } from './stocks/allocation.mjs';
import { checkPublishedStocks, fetchStockPage } from './stocks/check-live.mjs';
import { fetchSnapshot } from './stocks/fetch-snapshot.mjs';
import { StaleSnapshot } from './stocks/freshness.mjs';
import { publicSnapshot, withLayout, workerUrl } from './stocks/snapshot.mjs';
import worker from './stocks/worker.mjs';
import initial from '../_data/stocks.json' with { type: 'json' };

// Workers exposes timingSafeEqual on SubtleCrypto. Use Node's equivalent locally.
crypto.subtle.timingSafeEqual ??= timingSafeEqual;
const digest = value => createHash('sha256').update(value).digest('hex');
const read = randomBytes(32).toString('hex');
const write = randomBytes(48).toString('hex');
const previous = { updated: '2026-12-20', holdings: [{ ticker: 'NET', company: 'Cloudflare', weight: 100 }] };
const upload = {
  date: '2027-01-01', weights: [['AMZN', 70.1], ['AAPL', 29.9]],
  changes: [['AMZN', 'opened'], ['AAPL', 'opened'], ['NET', 'closed']],
};
const next = { updated: upload.date, holdings: [
  { ticker: 'AMZN', company: 'Amazon', weight: 70.1 },
  { ticker: 'AAPL', company: 'Apple', weight: 29.9 },
], history: [{ date: upload.date, changes: upload.changes }] };
const scheduledTime = Date.UTC(2027, 0, 1, 4);

function setup(t, at = scheduledTime) {
  t.mock.method(Date, 'now', () => at);
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected outbound request'); });
  const kv = new Map([['stocks.json', JSON.stringify(previous)]]);
  const env = {
    READ_TOKEN_SHA256: digest(read), PUBLISH_TOKEN_SHA256: digest(write),
    STOCKS: { get: t.mock.fn(key => kv.get(key)), put: t.mock.fn((key, value) => kv.set(key, value)) },
  };
  const send = (path, token, body, options = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    return worker.fetch(new Request(new URL(path, workerUrl), {
      headers, method: body === undefined ? 'GET' : 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body), ...options,
    }), env);
  };
  return { kv, env, send };
}

test('the offline snapshot meets the same privacy rules as production', () => {
  publicSnapshot(initial, new Date().toISOString().slice(0, 10));
});

test('allocation pins stay on their own wedges and labels stay in order as weights change', () => {
  for (const weights of [
    [100], [75, 25], [45, 30, 20, 4.9, 0.1], [51.2, 24.4, 10.3, 8.6, 3, 2, 0.3, 0.2],
    initial.holdings.map(h => h.weight),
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

test('the build and publisher credentials cannot be swapped or used on other routes', async t => {
  const { env, send } = setup(t);
  for (const [path, token, body, options] of [
    ['/stocks.json'], ['/stocks.json', write], ['/stocks.json', digest(read)], ['/stocks.json', 'bad'],
    ['/stocks.json?debug', read], ['https://other.invalid/stocks.json', read], ['/stocks.json', read, {}],
    ['/validate', read, upload], ['/publish', read, upload], ['/publish', digest(write), upload],
    ['/publish', write], ['/publish', null, upload], ['/stocks.json', read, undefined, { method: 'OPTIONS' }],
  ]) {
    const response = await send(path, token, body, options);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(response.headers.has('access-control-allow-origin'), false);
  }
  env.READ_TOKEN_SHA256 = digest(write);
  env.PUBLISH_TOKEN_SHA256 = digest(read);
  assert.equal((await send('/stocks.json', write)).status, 404);
  assert.equal((await send('/publish', read, upload)).status, 404);
  delete env.READ_TOKEN_SHA256;
  delete env.PUBLISH_TOKEN_SHA256;
  assert.equal((await send('/stocks.json', read)).status, 404);
  assert.equal((await send('/publish', write, upload)).status, 404);
  assert.equal(env.STOCKS.get.mock.callCount(), 0);
  assert.equal(env.STOCKS.put.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a publisher can test privately on any day but only stage on the first UTC day', async t => {
  const { kv, env, send } = setup(t, Date.UTC(2027, 0, 2));
  const packet = { ...upload, date: '2027-01-02' };
  const check = await send('/validate', write, packet);
  assert.equal(check.status, 204);
  assert.equal(await check.text(), '');
  assert.equal((await send('/publish', write, packet)).status, 404);
  assert.equal(env.STOCKS.put.mock.callCount(), 0);
  assert.equal(kv.size, 1);
});

test('only the current UTC export reaches the scheduled snapshot and monthly retries are idempotent', async t => {
  const { kv, env, send } = setup(t);
  assert.equal((await send('/publish', write, upload)).status, 204);
  assert.deepEqual(JSON.parse(kv.get('next-stocks.json')), next);
  assert.equal(env.STOCKS.put.mock.calls[0].arguments[2].expirationTtl, 3 * 86400);
  assert.deepEqual(await (await send('/stocks.json', read)).json(), { ...previous, allocation: allocationLayout([100]) });
  await worker.scheduled({ scheduledTime }, env);
  const saved = await send('/stocks.json', read);
  assert.equal(saved.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await saved.json(), { ...next, allocation: allocationLayout([70.1, 29.9]) });
  assert.equal(fetch.mock.callCount(), 0);
  kv.delete('next-stocks.json');
  assert.equal((await send('/publish', write, upload)).status, 204);
  await worker.scheduled({ scheduledTime: Date.UTC(2027, 0, 1, 8) }, env);
  assert.equal(env.STOCKS.put.mock.callCount(), 2);
});

test('uploads reject malformed, oversized, stale, duplicate and private data without echoing it', async t => {
  const { send, env } = setup(t);
  for (const bad of [
    null, '{', ' '.repeat(8200), { ...upload, date: '2026-12-01' }, { ...upload, shares: 11 },
    { ...upload, weights: [['NET', 100, 'private']] }, { ...upload, history: next.history },
    ...[null, [['NET', 'sold']], [['NET', 'closed', 123]], [['<script>', 'closed']],
      [['AAPL', 'opened'], ['AAPL', 'increased']], [['AMZN', 'closed']], [['V', 'increased']]]
      .map(changes => ({ ...upload, changes })),
    ...[[], [['NET', 60], ['NET', 40]], [['NET', 99.9]], [['NET', '100']], [['NET', 101], ['V', -1]],
      [['NET', 90.01], ['V', 9.99]], [['<script>', 100]], [['AAPL', 0], ['NET', 100]]]
      .map(weights => ({ ...upload, weights })),
  ]) {
    const response = await send('/publish', write, bad);
    assert.equal(response.status, 400);
    assert.equal(await response.text(), '');
  }
  assert.equal((await send('/publish', write, upload, {
    headers: { authorization: 'Bearer ' + write, 'content-type': 'text/plain' },
  })).status, 400);
  assert.equal(env.STOCKS.put.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('new stock names come from a fixed public listing directory with no forwarded data', async t => {
  const { kv, send } = setup(t);
  fetch.mock.mockImplementation(async (url, options) => {
    assert.equal(url, 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt');
    assert.equal(options.headers, undefined);
    assert.equal(options.redirect, 'error');
    return new Response('Y|QQQ|Example Trust|Q|G|Y|100|N|N\nY|MSFT|Microsoft Corporation - Common Stock|Q|Q|N|40|N|N');
  });
  for (const ticker of ['QQQ', 'FAKE', 'MSFT']) {
    const response = await send('/publish', write, { date: upload.date, weights: [[ticker, 100]], changes: [] });
    assert.equal(response.status, ticker === 'MSFT' ? 204 : 503);
  }
  assert.deepEqual(JSON.parse(kv.get('next-stocks.json')).holdings, [
    { ticker: 'MSFT', company: 'Microsoft Corporation', weight: 100 },
  ]);
});

test('the first of each month pairs new holdings with history, including after a quiet month', async t => {
  const { kv, env, send } = setup(t);
  kv.set('stocks.json', JSON.stringify(next));
  const february = {
    date: '2027-02-01', weights: [['AMZN', 55], ['AAPL', 45]],
    changes: [['AMZN', 'reduced'], ['AAPL', 'increased']],
  };
  for (const packet of [february, { ...february, date: '2027-03-01', changes: [] },
    { ...february, date: '2027-04-01', changes: [] }]) {
    const time = Date.parse(packet.date + 'T20:00:00Z');
    Date.now.mock.mockImplementation(() => time);
    assert.equal((await send('/publish', write, packet)).status, 204);
    await worker.scheduled({ scheduledTime: time }, env);
    await worker.scheduled({ scheduledTime: time }, env);
    const result = await (await send('/stocks.json', read)).json();
    assert.equal(result.updated, packet.date);
    const months = [{ date: february.date, changes: february.changes }, ...next.history];
    if (packet !== february) months.unshift({ date: packet.date, changes: [] });
    assert.deepEqual(result.history, months);
  }
});

test('the schedule rejects invented closures, repeat openings and attempts to replace earlier history', async t => {
  const { kv, env, send } = setup(t);
  for (const changes of [[['V', 'closed']], [['AMZN', 'reduced']], [['AMZN', 'increased']]]) {
    assert.equal((await send('/publish', write, { ...upload, changes })).status, 503);
    kv.set('next-stocks.json', JSON.stringify({ ...next, history: [{ date: upload.date, changes }] }));
    await assert.rejects(worker.scheduled({ scheduledTime }, env));
  }
  kv.set('next-stocks.json', JSON.stringify({ ...previous, updated: upload.date,
    history: [{ date: upload.date, changes: [['NET', 'opened']] }] }));
  await assert.rejects(worker.scheduled({ scheduledTime }, env));
  kv.set('next-stocks.json', JSON.stringify({ ...next,
    history: [...next.history, { date: '2026-12-01', changes: [] }] }));
  await assert.rejects(worker.scheduled({ scheduledTime }, env));
  assert.equal(env.STOCKS.put.mock.callCount(), 0);
});

test('missing, corrupt or stale submissions leave the last snapshot untouched', async t => {
  const { kv, env, send } = setup(t);
  for (const entry of [undefined, 'not json', JSON.stringify(previous), JSON.stringify({ ...next, private: true })]) {
    kv.set('next-stocks.json', entry);
    await assert.rejects(worker.scheduled({ scheduledTime }, env), /Retained the previous/);
    assert.deepEqual(JSON.parse(kv.get('stocks.json')), previous);
  }
  for (const bad of [null, { ...previous, private: true },
    { ...previous, holdings: [{ ...previous.holdings[0], cost: 99 }] }]) {
    kv.set('stocks.json', JSON.stringify(bad));
    const response = await send('/stocks.json', read);
    assert.equal(response.status, 503);
    assert.equal(await response.text(), '');
  }
  assert.equal(env.STOCKS.put.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('the Pages build only accepts the bounded public Worker response with its reproducible layout', async t => {
  const { send } = setup(t);
  const valid = await fetchSnapshot(read, (url, opts) => {
    assert.equal(url, workerUrl + '/stocks.json');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer ' + read);
    return send('/stocks.json', read);
  });
  assert.deepEqual(valid, { ...previous, allocation: allocationLayout([100]) });
  const malicious = structuredClone(valid);
  malicious.allocation.slices[0].x = 'private-test-field';
  const month = { date: upload.date, changes: [['NET', 'increased']] };
  const withLog = { ...valid, updated: upload.date, history: [month] };
  assert.deepEqual(await fetchSnapshot(read, async () => Response.json(withLog)), withLog);
  for (const packet of [
    ...[[], [month, month], [{ ...month, shares: 12 }], [{ ...month, date: '2026-11-01' }],
      [month, { date: '2026-00-01', changes: [] }], [{ ...month, changes: [['NET', 'closed']] }],
      [{ ...month, changes: [['NET', 'increased', 'private-test-field']] }]]
      .map(history => ({ ...withLog, history })),
    { ...valid, updated: '2026-02-31' }, { ...valid, updated: '2099-01-01' },
    { ...valid, source: 'private-test-field' }, { ...valid, holdings: [{ ...previous.holdings[0], units: 2 }] },
    { ...valid, holdings: [{ ...previous.holdings[0], company: '<img>' }] },
    { ...valid, note: 'x'.repeat(65536) }, malicious,
  ]) {
    await assert.rejects(fetchSnapshot(read, async () => Response.json(packet)), error => {
      assert.ok(!error.message.includes('private-test-field'));
      return true;
    });
  }
  await assert.rejects(fetchSnapshot(read, async () => new Response('fail', { status: 503 })));
  await assert.rejects(fetchSnapshot(read, async () => new Response(JSON.stringify(valid))));
  await assert.rejects(fetchSnapshot(''));
});

test('Pages accepts a rollover only until 06:00 UTC, then requires this month and its log', async t => {
  setup(t);
  const readAt = (snapshot, time) => {
    Date.now.mock.mockImplementation(() => Date.parse(time));
    return fetchSnapshot(read, async () => Response.json(withLayout(snapshot)));
  };
  await readAt(initial, '2026-12-24T11:00:00Z');
  await readAt(initial, '2027-01-01T05:59:59Z');
  await readAt(next, '2027-01-01T04:00:00Z');
  for (const date of ['2027-01-01T06:00:00Z', '2027-01-01T21:17:00Z',
    '2027-01-25T01:00:00Z', '2027-02-01T01:00:00Z']) {
    await assert.rejects(readAt(initial, date), StaleSnapshot);
  }
  await assert.rejects(readAt({ ...previous, updated: upload.date }, '2027-01-01T15:00:00Z'), StaleSnapshot);
  await assert.rejects(readAt({ ...previous, updated: '2027-01-02' }, '2027-01-03T11:00:00Z'), StaleSnapshot);
  const quiet = { ...next, history: [{ date: upload.date, changes: [] }] };
  await readAt(quiet, '2027-01-01T21:17:00Z');
  await readAt(quiet, '2027-02-01T05:59:59Z');
  await assert.rejects(readAt(quiet, '2027-02-01T06:00:00Z'), StaleSnapshot);
  await assert.rejects(readAt(quiet, '2027-03-01T02:00:00Z'), StaleSnapshot);
});

test('staged and committed exports acknowledge exact retries and refuse conflicting baselines', async t => {
  const { env, send, kv } = setup(t);
  const changed = { ...upload, weights: [['AMZN', 61], ['AAPL', 39]] };
  assert.equal((await send('/publish', write, upload)).status, 204);
  for (const published of [false, true]) {
    if (published) await worker.scheduled({ scheduledTime }, env);
    assert.equal((await send('/publish', write, upload)).status, 204);
    assert.equal((await send('/publish', write, changed)).status, 409);
    assert.equal((await send('/publish', write, { ...upload, changes: [] })).status, 409);
    assert.deepEqual(JSON.parse(kv.get('next-stocks.json')), next);
  }
  assert.equal(env.STOCKS.put.mock.callCount(), 2);
});

test('recovery only promotes the first-day export for this month and never accepts a late submission', async t => {
  const { kv, env, send } = setup(t, Date.UTC(2027, 0, 1, 23, 45));
  assert.equal((await send('/publish', write, upload)).status, 204);
  const retry = date => worker.scheduled({ scheduledTime: Date.UTC(2027, 0, date, 4) }, env);
  kv.set('next-stocks.json', JSON.stringify(previous));
  await assert.rejects(retry(2), /Retained the previous/);
  assert.deepEqual(JSON.parse(kv.get('stocks.json')), previous);
  kv.set('next-stocks.json', JSON.stringify(next));
  Date.now.mock.mockImplementation(() => Date.UTC(2027, 0, 2));
  assert.equal((await send('/publish', write, upload)).status, 404);
  await retry(2);
  await retry(3);
  assert.deepEqual(JSON.parse(kv.get('stocks.json')), next);
  assert.equal(env.STOCKS.put.mock.callCount(), 2);
  await assert.rejects(worker.scheduled({ scheduledTime: Date.UTC(2027, 1, 2) }, env));
  assert.deepEqual(JSON.parse(kv.get('stocks.json')), next);
});

test('the public monitor checks the visible holdings and log dates separately from annual returns', () => {
  const published = (date, month, fullYear = 2025) => `
    <p class="page__updated">Last updated <time datetime="${date}"></time></p>
    <section data-returns-complete-through="${fullYear}"></section>
    <time datetime="2027-02-01">Next update</time>
    ${month ? '<div class="stock-month"><h3><time datetime="' + month + '"></time></h3></div>' : ''}`;
  const live = published(upload.date, '2027-01');
  const first = new Date('2027-01-01T23:47:00Z');
  const deadline = new Date('2027-01-07T12:47:00Z');
  checkPublishedStocks(published(initial.updated), new Date('2026-12-24T12:00:00Z'));
  checkPublishedStocks(live, first);
  for (const bad of [published(initial.updated), published(upload.date), published(upload.date, '2026-12'), '']) {
    assert.throws(() => checkPublishedStocks(bad, first), StaleSnapshot);
  }
  assert.throws(() => checkPublishedStocks(live, deadline), /annual returns for 2026/);
  checkPublishedStocks(published(upload.date, '2027-01', 2026), deadline);
});

test('the stock monitor identifies the site checker and reports HTTP failures without response bodies', async () => {
  const page = await fetchStockPage(async (url, options) => {
    assert.equal(url, 'https://chojecki.net/stocks/');
    assert.equal(options.headers['User-Agent'], 'ChojeckiSiteCheck/1.0');
    assert.equal(options.headers['Cache-Control'], 'no-cache');
    assert.equal(options.redirect, 'manual');
    return new Response('ok', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  });
  assert.equal(page, 'ok');
  for (const status of [301, 403, 503]) {
    const response = () => new Response('private-test-field', { status });
    await assert.rejects(fetchStockPage(response), { message: 'The stock page returned HTTP ' + status + '.' });
  }
  await assert.rejects(fetchStockPage(() => Response.json({})), /non-HTML/);
});
