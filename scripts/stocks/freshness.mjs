// The private export starts at 02:00 UTC and Cloudflare first publishes at
// 04:00. Allow the previous month only until the first regular Pages refresh.
export class StaleSnapshot extends Error {
  constructor() {
    super('Stock snapshot or position log is overdue. Check the first-day export and Worker runs.');
  }
}

export function requireFreshSnapshot(updated, logMonth, now = new Date(Date.now())) {
  const current = now.toISOString().slice(0, 7);
  const due = new Date(now);
  if (now.getUTCDate() === 1 && now.getUTCHours() < 6) {
    due.setUTCMonth(now.getUTCMonth() - 1);
  }
  const earliest = due.toISOString().slice(0, 7);
  const month = updated?.slice(0, 7);
  if (month === current || month === earliest) {
    // The one-time seed predates the monthly log.
    if (updated === '2026-12-20' && !logMonth) return;
    if (updated === month + '-01' && logMonth === month) return;
  }
  throw new StaleSnapshot();
}
