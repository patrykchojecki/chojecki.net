# Site maintenance

Run these commands from the repository root. See the [main README](../README.md) for toolchain setup and local development. This directory is excluded from Jekyll publishing.

## Build and deployment checks

```sh
npm run check
python3 scripts/prepare-cloudflare.py
npm run check:site
```

`npm run check` runs the stock snapshot and OpenXBL tests, all Python regression tests, the JavaScript build, and the production Jekyll build with generated-site validation. Despite its historical name, `npm run test:seo` covers hosting, asset preparation, publication containment, and measurement tools as well as search metadata.

`prepare-cloudflare.py` adds HTTP redirects, content-hashed assets, caching headers, and stylesheet preload hints to `_site/`. It also checks upload limits and rejects runtime functions. Rebuild with `npm run build` to restore plain Jekyll output.

To check the published site independently:

```sh
npm run check:live
```

To compare a deployment with the exact prepared build that was uploaded:

```sh
npm run check:live -- --expected-dir _site
python3 scripts/check-hosting.py --base-url https://chojecki.net --site-dir _site --check-host-redirects
```

A fresh local build can differ from the deployed build, especially when Xbox data changes. Use the matching deployment artifact for exact comparisons. Preview checks and manual upload instructions are in the [Cloudflare runbook](cloudflare/README.md).

## GitHub Actions settings

| Setting | Kind | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Repository variable | Account owning the `chojecki-net` Pages project |
| `CLOUDFLARE_API_TOKEN` | Actions secret | Token scoped to Account → Cloudflare Pages → Edit for that account; no DNS access needed |
| `CLOUDFLARE_CUSTOM_DOMAIN_ACTIVE` | Repository variable | Set to `true` to verify `https://chojecki.net` after deployment |
| `OPENXBL_API_KEY` | Actions secret, optional | Fetch live Xbox activity before building |
| `STOCK_SNAPSHOT_TOKEN` | `cloudflare-pages` environment secret | Read the public stock snapshot during the production build |

The [Cloudflare workflow](../.github/workflows/cloudflare.yml) deploys on pushes to `master`, every six hours, at 21:17 and 23:17 UTC on the first of the month, and on manual dispatch. It verifies a preview before publishing the same files to production, then checks the Pages origin and configured custom domain. A failed post-deployment check does not automatically roll back the site. Follow the [rollback procedure](cloudflare/README.md#rollback-procedure).

The [pull-request workflow](../.github/workflows/check.yml) runs validation and packaging without credentials or uploads. The [GitHub Pages workflow](../.github/workflows/static.yml) is manual rollback only. Deployment actions are pinned to commit hashes, and [Dependabot](../.github/dependabot.yml) checks Actions, npm, and Bundler dependencies weekly.

## Stock portfolio

Keep the spreadsheet **Restricted** to its owner and leave **Publish to web** off. Editors can change a bound script that runs as its creator. Keep the workbook URL, ID, raw rows and credentials out of Git, logs and deployment artifacts. The site and Worker need no permission to open Google Sheets.

### Monthly update

1. On the first day of each month before 04:00 UTC, the [bound script](stocks/Export.gs) reads ticker, instrument, position and weight in columns B, C, D and J of the `Portfolio` tab. It excludes cash, funds and closed positions. It normalizes the remaining weights to 100.0% and assigns leftover tenths by largest remainder. Holdings rounded to zero stay out of the export.
2. The script compares quantities with the last successful upload in the owner's private `positionBaseline` user property. Only the date, rounded ticker/weight pairs and ticker/action pairs leave Google. Each action describes the net change since the preceding comparison. Price movements and rounding do not generate entries. Trades that cancel out between exports are invisible. A split can change the share count without a trade.
3. The [Worker](stocks/worker.mjs) stages validated first-day uploads for 72 hours. Repeating the same upload is safe. A conflicting retry is rejected. Runs at 04:00, 08:00, 14:00, 20:00 and 22:00 UTC on the first write holdings and history together in `stocks.json`. Runs at 04:00 UTC on the second and third can finish that same first-day upload. Quiet months appear only while current.
4. The Pages build [validates the snapshot](stocks/fetch-snapshot.mjs) and recalculates the [chart layout](stocks/allocation.mjs). From 06:00 UTC on the first, the holdings and newest log entry must both be dated the first of this month. An empty change list is valid. Before that deadline the previous month can still be served. The 20 December 2026 seed is the only allowed snapshot without a log. The 06:17 UTC build normally picks up the new month. Local and pull-request builds use the [checked-in snapshot](../_data/stocks.json) offline.

For unrecognized stocks, Google and Cloudflare independently download [Nasdaq’s symbol directory](https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs) without sending holdings. Verify a new stock outside that directory before adding its ticker to the script and its public name to the local snapshot. Update the bound script and redeploy the Worker together. Keep sharing restricted when troubleshooting.

### Monitoring and recovery

A failed stock check stops the Pages deployment and leaves the verified site live. The independent [publication check](../.github/workflows/stock-health.yml) reads the visible holdings and log dates from the custom domain at 23:47 UTC on days 1–3. It also checks for complete prior-year returns from 7 January onward. These checks use GitHub Actions failure notifications. Delivery depends on the account’s Actions notification preferences.

- If Google did not receive an acknowledgment, check the private trigger history and retry `publishMonthly` on the first UTC day. Preserve the private baseline. Never backdate a new export.
- For an accepted export, check the Cloudflare Worker’s scheduled runs. The recovery runs use the staged record. If the upload window or recovery period has passed, reconcile the private baseline and the last public snapshot before the next export.
- Once the Worker has recovered, dispatch the Cloudflare workflow on `master` or wait for the next six-hour build. Run `python3 scripts/check-live-site.py --stock-health --attempts 3` to verify the public page without credentials.
- If only the annual review is overdue, [update the three return figures](#page-content) for the same reporting period. This independent reminder leaves monthly deployments running.

### Setup and rotation

1. As the owner, open **Extensions → Apps Script** in the private sheet. Review and save [Export.gs](stocks/Export.gs) with `@OnlyCurrentDoc`. Set the project time zone to UTC. Do not deploy a web app. Run `prepareExport`. Check the stock count and the requested permissions for the current document, external requests and scheduled execution.
2. Set the Worker secret `PUBLISH_TOKEN_SHA256` to the verifier shown by that run. The publisher token stays in the owner’s Apps Script user properties. To rotate it, remove only the `publisher` user property in that project, rerun `prepareExport` and replace the verifier.
3. Generate an independent 32-byte random read token encoded as 64 lowercase hex characters. Save it as `STOCK_SNAPSHOT_TOKEN` in the GitHub `cloudflare-pages` environment. Set the Worker secret `READ_TOKEN_SHA256` to the lowercase SHA-256 hex digest of the token text with no newline. Replace both values together on rotation. Pass credentials via protected inputs, never command arguments.
4. Run `npm run check`. Deploy the Worker separately with `npx wrangler@4.156.1 deploy --config scripts/stocks/wrangler.jsonc`. Preserve the existing KV namespace. Only on first setup, seed `stocks.json` with a reviewed public snapshot containing just `updated` and `holdings`.
5. Run `enableMonthlyExport`. It validates the export without changing KV, seeds the private comparison once, then installs the monthly trigger if absent. For an existing installation, deploy the Worker first, save the updated bound script and run this function again. Revalidation preserves the baseline. Verify one trigger for `publishMonthly` on the first of each month. The script requests 02:00–03:00 UTC. Keep the 02:00–03:00 window if the editor displays Warsaw time so the run stays on the first UTC day in both seasons. Existing triggers keep their own schedule when the script changes. To pause updates, remove that trigger. Check the Apps Script execution status, Worker schedule and last successful Pages build if the published date falls behind.

The public weights can be archived and compared with market prices. One decimal reduces precision but does not prevent estimates, especially if a portfolio value or the size of one position is known. Earlier snapshots can remain in Git history or third-party copies.

### Page content

The [page front matter](../_pages/stocks.html) stores full names and colors under `companies` so they survive monthly updates. New holdings use their snapshot name and ticker’s initial by default. To add a mark, put a symbol with the ticker as its ID in the [local SVG sprite](../images/stock-marks.svg) and set its color under `companies`. Keep historical marks and colors after closing a position so the log can still display them.

Annual returns are separate from the monthly holdings refresh. Enter each year in chronological order in the page’s `performance` list, with returns in percentage points. Use `null` for an unpublished return and `0` for a flat year. Jekyll compounds each series from the first year through each listed period, including the latest year to date. A missing return leaves a gap in that year's bars and prevents cumulative totals for that series from that year onward.

Use the USD annual returns for Berkshire Hathaway Class A and the S&P 500 Total Return index in [Morningstar’s performance report](https://lt.morningstar.com/1c6qh1t6k9/stockreport/default.aspx?ClientFund=0&CurrencyId=USD&Id=0P0000063T&SecurityToken=0P0000063T%5D3%5D0%5DE0EXG%24XNYS&tab=1). For a partial year, use the YTD column under Trailing Returns for both benchmarks, set `through` to that closing date, and only add a portfolio return covering the same period. Remove `through` when replacing the row with full-year results.

## Xbox activity

The `/now/` page reads the fresh snapshot generated by `scripts/fetch-openxbl.mjs`. If the Cloudflare refresh fails, the workflow restores its last published snapshot from the Actions cache. On a cache miss, production uses `_data/xbox_fallback.json`, recovered from the [verified production deployment](https://088da1e6.chojecki-net.pages.dev/now/) in [run 44809783067](https://github.com/patrykchojecki/chojecki.net/actions/runs/44809783067). Saved snapshots display their original sync and last-played dates. Development falls back to `_data/xbox_preview.yml`.

Fresh snapshots contain display data only. Keep provider credentials, raw responses, and account identifiers out of the Actions cache. `_data/xbox.json` and `_data/xbox_cached.json` are generated and ignored. Unavailable achievement data does not hide a successfully fetched profile and game.

The [Xbox image filter](../_plugins/xbox_images.rb) builds thumbnail choices for recognized Microsoft image URLs at build time. Keep the original URLs in snapshots. The browser retries the original if a thumbnail fails, then shows the initial if neither image loads.

For live activity, configure `OPENXBL_API_KEY` in GitHub Actions secrets and link the OpenXBL account to an Xbox profile with visible title history. Local development does not need the key. Run the normalization and API-handling regressions with `npm test`.

Authenticated API requests reject redirects. Errors omit response bodies and parser details to keep private data out of build logs. If the provider changes its endpoint, verify the official address before updating `API_ROOT` in `openxbl-client.mjs`. Revoke and replace any exposed key at the provider and in Actions secrets.

## Publication exclusions

`_config.yml` excludes source documentation, scripts, dependencies, demo pages, and local configuration from the site. `check-site.py` also rejects environment files, private keys, credential JSON files, and sensitive configuration directories at any depth in the generated output; failures report paths only.

Keep private files outside published content. When adding a secret filename convention, update `_config.yml`, `.gitignore`, and the artifact patterns in `check-site.py` together. Keep analytics exports and observations in ignored `.geo/`; see [search visibility operations](geo/README.md).

## Regenerate icon fonts

The icon maps in `_sass/_icons.scss` cover the current templates and optional author links. If you add an icon, update the matching map and regenerate the WOFF2 files from the [Font Awesome Free 6.7.2 release](https://github.com/FortAwesome/Font-Awesome/releases/tag/6.7.2). Install `fonttools[woff]` in a Python virtual environment, then run `python scripts/subset-icon-fonts.py /path/to/extracted/webfonts`. Normal builds use the checked-in subsets.

The shared font `site-icons.woff2` contains the icons listed in `$site-common-icons`. Keep that list limited to icons used across the site. Optional links load the solid or brand font on demand.
