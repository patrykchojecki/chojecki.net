/** @OnlyCurrentDoc */

// Bound to the private workbook. There is no web app or inbound request handler.
// Run prepareExport once, then enableMonthlyExport after configuring the Worker.
const endpoint = 'https://chojecki-stock-snapshot.patryk-chojecki.workers.dev';
const approved = new Set(['BRK.B', 'NET', 'AMZN', 'AAPL', 'V', 'AXP', 'ANT', 'UBER', 'NTDOY', 'NKE', 'NVO', 'UBS']);
const excluded = /\b(?:ETF|ETN|UCITS|fund|Vanguard|iShares|SPDR|warrants?|bonds?|debentures?)\b|^cash(?: balance)?$/i;

function prepareExport() {
  const count = readWeights_().length;
  const properties = PropertiesService.getUserProperties();
  let token = properties.getProperty('publisher');
  if (!token) {
    token = [Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid()].join('').replace(/-/g, '');
    properties.setProperty('publisher', token);
  }
  // The verifier alone cannot authorize an upload. Never print the token or rows.
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token);
  console.log('Stock count: ' + count);
  console.log('Verifier: ' + hash.map(b => (b & 255).toString(16).padStart(2, '0')).join(''));
}

function enableMonthlyExport() {
  sendWeights_(false);
  const existing = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'publishMonthly');
  if (!existing.length) {
    // Keep the entire run window on the first UTC day, even if the timer is
    // later edited in the owner's Warsaw timezone (UTC+1 or UTC+2).
    ScriptApp.newTrigger('publishMonthly').timeBased().onMonthDay(1).atHour(2).inTimezone('Etc/UTC').create();
  }
  console.log('Validated. Monthly export enabled.');
}

function publishMonthly() {
  if (new Date().getUTCDate() !== 1) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      sendWeights_(true);
      return;
    } catch {
      if (attempt < 2) Utilities.sleep(30000);
    }
  }
  throw new Error('Stock export failed. Check the source and the publisher configuration.');
}

function sendWeights_(publish) {
  const token = PropertiesService.getUserProperties().getProperty('publisher');
  if (!token) throw new Error('Run prepareExport first.');
  const payload = JSON.stringify({ date: new Date().toISOString().slice(0, 10), weights: readWeights_() });
  const result = UrlFetchApp.fetch(endpoint + (publish ? '/publish' : '/validate'), {
    method: 'post', contentType: 'application/json', payload,
    headers: { Authorization: 'Bearer ' + token },
    followRedirects: false, muteHttpExceptions: true,
  });
  if (result.getResponseCode() !== 204) throw new Error('Stock export rejected.');
}

function readWeights_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Portfolio');
  const end = sheet.getLastRow();
  if (end < 3 || end > 10000) throw new Error('Unexpected portfolio size.');
  const symbols = sheet.getRange('B2:C' + end).getValues();
  const weights = sheet.getRange('J2:J' + end).getValues();
  if (symbols[0][0] !== 'TICKER' || symbols[0][1] !== 'INSTRUMENT' || weights[0][0] !== 'WEIGHT') {
    throw new Error('Unexpected portfolio columns.');
  }
  const seen = new Set();
  const stocks = [];
  let directory;
  let total = 0;
  for (let i = 1; i < symbols.length; i++) {
    const [ticker, instrument] = symbols[i];
    const weight = weights[i][0];
    if (ticker === '') continue;
    if (typeof ticker !== 'string' || seen.has(ticker) || typeof instrument !== 'string' || !instrument ||
        !Number.isFinite(weight) || weight < 0 || weight > 1) throw new Error('Invalid portfolio row.');
    seen.add(ticker);
    total += weight;
    if (!weight || excluded.test(instrument)) continue;
    if (!approved.has(ticker)) {
      if (!directory) directory = listings_();
      if (!directory.has(ticker)) throw new Error('Unclassified instrument.');
      if (!directory.get(ticker)) continue;
    }
    stocks.push({ ticker, weight });
  }
  if (Math.abs(total - 1) > 0.000001 || !stocks.length) throw new Error('Incomplete portfolio.');
  return roundedWeights_(stocks);
}

// Request the full US listing directory. No spreadsheet data goes to Nasdaq.
function listings_() {
  const result = UrlFetchApp.fetch('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt',
    { followRedirects: false, muteHttpExceptions: true });
  if (result.getResponseCode() !== 200) throw new Error('Listings unavailable.');
  const listings = new Map();
  for (const row of result.getContentText().split('\n')) {
    const [traded, symbol, name, , , etf, , test] = row.split('|');
    if (traded === 'Y' && test === 'N' && /^[A-Z][A-Z0-9]{0,5}([.-][A-Z])?$/.test(symbol) && /^[YN]$/.test(etf)) {
      listings.set(symbol, etf === 'N' && !excluded.test(name));
    }
  }
  return listings;
}

// Redistribute only the stock portion. Assign leftover tenths by largest
// remainder so the published weights sum to 100.0 without exposing precision.
function roundedWeights_(stocks) {
  const invested = stocks.reduce((sum, s) => sum + s.weight, 0);
  const parts = stocks.map(({ ticker, weight }) => {
    const exact = weight / invested * 1000;
    return { ticker, units: Math.floor(exact), fraction: exact % 1 };
  });
  const extra = 1000 - parts.reduce((sum, s) => sum + s.units, 0);
  parts.sort((a, b) => b.fraction - a.fraction);
  for (const part of parts.slice(0, extra)) part.units++;
  return parts.filter(s => s.units > 0).sort((a, b) => b.units - a.units || a.ticker.localeCompare(b.ticker))
    .map(s => [s.ticker, s.units / 10]);
}
