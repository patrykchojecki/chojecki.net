import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { publicSnapshot, readJson, withLayout, workerUrl } from './snapshot.mjs';

export async function fetchSnapshot(token, request = fetch) {
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) throw new Error('Invalid snapshot credential');
  const response = await request(workerUrl + '/stocks.json', {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200) throw new Error('Snapshot unavailable');

  // Leave room for the monthly action history alongside the current chart.
  const { allocation, ...input } = await readJson(response, 1024 * 1024);
  const snapshot = publicSnapshot(input, new Date().toISOString().slice(0, 10));
  // Do not trust remote SVG coordinates or attributes. Only a chart derived
  // from these exact public percentages may be used by the static renderer.
  const expected = withLayout(snapshot);
  if (JSON.stringify(allocation) !== JSON.stringify(expected.allocation)) {
    throw new Error('Invalid stock layout');
  }
  return expected;
}

if (import.meta.main) {
  const token = process.env.STOCK_SNAPSHOT_TOKEN;
  delete process.env.STOCK_SNAPSHOT_TOKEN;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const snapshot = await fetchSnapshot(token);
      await writeFile(new URL('../../_data/stocks.json', import.meta.url), JSON.stringify(snapshot));
      break;
    } catch {
      if (attempt < 2) await delay(3000);
      else {
        console.error('Stock snapshot unavailable or invalid. Stopping deployment.');
        process.exitCode = 1;
      }
    }
  }
}
