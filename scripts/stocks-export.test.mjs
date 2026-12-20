import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { validateUpload, withLayout } from './stocks/snapshot.mjs';
import initial from '../_data/stocks.json' with { type: 'json' };

// Run the same bound script Google executes. Any attempt to read other
// columns, post to another host or follow a redirect fails the fixture.
const source = readFileSync(new URL('./stocks/Export.gs', import.meta.url), 'utf8');
function publisher(rows, listings = '', clock = Date) {
  const calls = [], logs = [], properties = new Map(), triggers = [];
  const sheet = {
    getLastRow: () => rows.length + 2,
    getRange(range) {
      switch (range) {
        case 'B2:C' + this.getLastRow():
          return { getValues: () => [['TICKER', 'INSTRUMENT'], ...rows.map(([t, name]) => [t, name])] };
        case 'J2:J' + this.getLastRow():
          return { getValues: () => [['WEIGHT'], ...rows.map(row => [row[2]])] };
        default: throw new Error('Disallowed range');
      }
    },
  };
  const ctx = vm.createContext({
    Date: clock,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: name => name === 'Portfolio' && sheet }) },
    UrlFetchApp: { fetch(url, args) {
      assert.equal(args.followRedirects, false);
      if (url === 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt') {
        assert.equal(args.headers, undefined);
        return { getResponseCode: () => 200, getContentText: () => listings };
      }
      assert.match(url, /^https:\/\/chojecki-stock-snapshot\.patryk-chojecki\.workers\.dev\/(validate|publish)$/);
      calls.push({ url, ...args });
      return { getResponseCode: () => 204 };
    } },
    Utilities: {
      getUuid: randomUUID, DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (algo, input) => [...createHash(algo).update(input).digest()],
    },
    PropertiesService: { getUserProperties: () => ({
      getProperty: k => properties.get(k), setProperty: (k, v) => properties.set(k, v),
    }) },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      newTrigger: handler => ({
        getHandlerFunction: () => handler,
        timeBased() { return this; },
        onMonthDay(day) { assert.equal(day, 1); return this; },
        atHour(hour) { assert.equal(hour, 2); return this; },
        inTimezone(zone) { assert.equal(zone, 'Etc/UTC'); return this; },
        create() { triggers.push(this); },
      }),
    },
    console: { log: input => logs.push(input) },
  });
  vm.runInContext(source, ctx);
  return { ctx, calls, logs, properties, triggers };
}

test('the private export sends only rounded stocks and a date, never workbook data or funds', () => {
  const { ctx, calls, logs, properties, triggers } = publisher([
    ['EX:INDEX', 'Example UCITS ETF', 0.5], ['USD', 'Cash balance', 0.1],
    ['NET', 'Private cell text', 0.123456], ['AAPL', 'Apple', 0.276544], ['AMZN', 'Sold', 0],
  ]);
  ctx.prepareExport();
  assert.equal(calls.length, 0);
  ctx.enableMonthlyExport();
  ctx.enableMonthlyExport();
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0].getHandlerFunction(), 'publishMonthly');
  const token = properties.get('publisher');
  const verifier = createHash('sha256').update(token).digest('hex');
  assert.ok(logs.includes('Verifier: ' + verifier));
  assert.ok(!logs.join('').includes(token));
  assert.ok(!logs.join('').includes('Private cell text'));
  assert.equal(calls[0].headers.Authorization, 'Bearer ' + token);
  assert.ok(calls[0].url.endsWith('/validate'));
  assert.deepEqual(JSON.parse(calls[0].payload), {
    date: new Date().toISOString().slice(0, 10), weights: [['AAPL', 69.1], ['NET', 30.9]],
  });
});

test('rounding to tenths conserves the total and generates no hidden precision', () => {
  const { ctx } = publisher([['AAPL', 'Apple', 1 / 3], ['NET', 'Cloudflare', 1 / 3], ['AMZN', 'Amazon', 1 / 3]]);
  assert.deepEqual(Array.from(ctx.readWeights_(), row => row[1]), [33.4, 33.3, 33.3]);
  const publicWeights = initial.holdings.map(h => h.weight * 10);
  assert.ok(publicWeights.every(Number.isInteger));
  assert.equal(publicWeights.reduce((a, b) => a + b), 1000);
});

test('only the rounded weights affect monthly exports and chart geometry', () => {
  let now = '2026-12-31T23:59:59Z';
  class Clock extends Date {
    constructor() { super(now); }
  }
  const first = publisher([['NET', 'Cloudflare', 0.60031], ['V', 'Visa', 0.39969]], '', Clock);
  const second = publisher([
    ['V', 'Visa', 0.20017], ['FUND', 'Example ETF', 0.5], ['NET', 'Cloudflare', 0.29983],
  ], '', Clock);
  for (const { ctx, calls } of [first, second]) {
    ctx.prepareExport();
    ctx.publishMonthly();
    assert.equal(calls.length, 0);
  }
  now = '2027-01-01T02:05:00Z';
  const outputs = [first, second].map(({ ctx, calls }) => {
    ctx.publishMonthly();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.endsWith('/publish'));
    const { payload } = calls[0];
    const weights = validateUpload(JSON.parse(payload), '2027-01-01');
    const holdings = weights.map(([ticker, weight]) => ({ ticker, weight }));
    return { payload, allocation: withLayout({ holdings }).allocation };
  });
  assert.deepEqual(outputs[0], outputs[1]);
  assert.deepEqual(JSON.parse(outputs[0].payload).weights, [['NET', 60], ['V', 40]]);
});

test('a new listing is classified before leaving Google, even when a fund omits ETF from its name', () => {
  const { ctx } = publisher([['QQQ', 'Example Trust', 0.75], ['MSFT', 'Untrusted text', 0.25]],
    'Y|QQQ|Example Trust|Q|G|Y|100|N|N\nY|MSFT|Microsoft Corporation - Common Stock|Q|Q|N|40|N|N');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.readWeights_())), [['MSFT', 100]]);
});

test('invalid, unclassified or incomplete input never reaches the Worker', () => {
  for (const data of [
    [['NET', 'Cloudflare', null]], [['NET', 'Cloudflare', 0.8]],
    [['NET', 'Cloudflare', 0.5], ['NET', 'Cloudflare', 0.5]],
    [['EX:INDEX', 'Example ETF', 1]], [['UNKNOWN', 'Unknown', 1]],
  ]) {
    const { ctx, calls } = publisher(data);
    assert.throws(() => ctx.prepareExport());
    assert.equal(calls.length, 0);
  }
});
