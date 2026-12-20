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
| `STOCK_SNAPSHOT_TOKEN` | Actions secret | Read the monthly stock snapshot from the Worker |

The [Cloudflare workflow](../.github/workflows/cloudflare.yml) deploys on pushes to `master`, every six hours, and on manual dispatch. It verifies a preview before publishing the same files to production, then checks the Pages origin and configured custom domain. A failed post-deployment check does not automatically roll back the site; follow the [rollback procedure](cloudflare/README.md#rollback-procedure).

The [pull-request workflow](../.github/workflows/check.yml) runs validation and packaging without credentials or uploads. The [GitHub Pages workflow](../.github/workflows/static.yml) is manual rollback only. Deployment actions are pinned to commit hashes, and [Dependabot](../.github/dependabot.yml) checks Actions, npm, and Bundler dependencies weekly.

## Stock portfolio

The [Worker](stocks/worker.mjs) runs on the first of each month at 00:00 UTC. It reads only ticker, instrument name and weight from columns B, C and J of the `Portfolio` tab using a [Google Sheets query](https://developers.google.com/chart/interactive/docs/spreadsheets). The source requires link-view access. Keep the spreadsheet ID in the Worker secret `SHEET_ID` and avoid putting the link or raw sheet data in this repository.

The Worker excludes funds and cash, recalculates weights relative to individual stocks and distributes rounding differences across the largest fractional remainders. Company names come from the [local snapshot](../_data/stocks.json) or [Nasdaq’s symbol directory](https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs). A new stock outside that directory needs a verified name in the local snapshot and a Worker redeploy. Invalid or unrecognized data leaves the previous snapshot and its date in KV.

The Worker calculates the [allocation layout](stocks/allocation.mjs) from those final percentages and saves the positions and holdings together in KV. Changing a weight, adding a stock or closing a position automatically rearranges the slices, markers, connector bends and labels. The table keeps its descending weight order. Jekyll draws the static SVG and runs the same layout code with Node.js when the snapshot has no positions or its weights have changed. No coordinates need to be maintained by hand.

The Cloudflare Pages workflow reads `/stocks.json` with a bearer token before building. The first authenticated read seeds an empty namespace. Following reads return the saved snapshot. The existing six-hour build schedule publishes the next update. A failed download stops that deployment so an older checked-in snapshot cannot replace a newer one. Local and pull-request builds run offline with the checked-in snapshot.

The Worker deploys separately from Pages. From the repository root, use `npx wrangler@4.156.1 deploy --config scripts/stocks/wrangler.jsonc` in the same Cloudflare account. Preserve the existing KV namespace. To rotate access, set the same new random value for Worker secret `READ_TOKEN` and Actions secret `STOCK_SNAPSHOT_TOKEN`. Run `npm test` for normalization, access and failure-handling tests.

The [page front matter](../_pages/stocks.html) stores full names and colors under `companies` so they survive monthly updates. New holdings use their snapshot name and ticker’s initial by default. To add a mark, put a symbol with the ticker as its ID in the [local SVG sprite](../images/stock-marks.svg) and set its color under `companies`. The same color follows the holding from the table to the pie as rankings change.

Annual returns are separate from the monthly holdings refresh. Enter each year in chronological order in the page’s `performance` list, with returns in percentage points. Use `null` for an unpublished return and `0` for a flat year. Jekyll compounds each series from the first year through each listed period, including the latest year to date. A missing return leaves a gap in that year's bars and prevents cumulative totals for that series from that year onward.

Use the USD annual returns for Berkshire Hathaway Class A and the S&P 500 Total Return index in [Morningstar’s performance report](https://lt.morningstar.com/1c6qh1t6k9/stockreport/default.aspx?ClientFund=0&CurrencyId=USD&Id=0P0000063T&SecurityToken=0P0000063T%5D3%5D0%5DE0EXG%24XNYS&tab=1). For a partial year, use the YTD column under Trailing Returns for both benchmarks, set `through` to that closing date, and only add a portfolio return covering the same period. Remove `through` when replacing the row with full-year results.

## Xbox activity

The `/now/` page reads the fresh snapshot generated by `scripts/fetch-openxbl.mjs`. If the Cloudflare refresh fails, the workflow restores its last published snapshot from the Actions cache. On a cache miss, production uses `_data/xbox_fallback.json`, recovered from the [verified production deployment](https://088da1e6.chojecki-net.pages.dev/now/) in [run 44809783067](https://github.com/patrykchojecki/chojecki.net/actions/runs/44809783067). Saved snapshots display their original sync and last-played dates. Development falls back to `_data/xbox_preview.yml`.

Fresh snapshots contain display data only. Keep provider credentials, raw responses, and account identifiers out of the Actions cache. `_data/xbox.json` and `_data/xbox_cached.json` are generated and ignored. Unavailable achievement data does not hide a successfully fetched profile and game.

For live activity, configure `OPENXBL_API_KEY` in GitHub Actions secrets and link the OpenXBL account to an Xbox profile with visible title history. Local development does not need the key. Run the normalization and API-handling regressions with `npm test`.

Authenticated API requests reject redirects. Errors omit response bodies and parser details to keep private data out of build logs. If the provider changes its endpoint, verify the official address before updating `API_ROOT` in `openxbl-client.mjs`. Revoke and replace any exposed key at the provider and in Actions secrets.

## Publication exclusions

`_config.yml` excludes source documentation, scripts, dependencies, demo pages, and local configuration from the site. `check-site.py` also rejects environment files, private keys, credential JSON files, and sensitive configuration directories at any depth in the generated output; failures report paths only.

Keep private files outside published content. When adding a secret filename convention, update `_config.yml`, `.gitignore`, and the artifact patterns in `check-site.py` together. Keep analytics exports and observations in ignored `.geo/`; see [search visibility operations](geo/README.md).

## Regenerate icon fonts

The icon maps in `_sass/_icons.scss` cover the current templates and optional author links. If you add an icon, update the matching map and regenerate the WOFF2 files from the [Font Awesome Free 6.7.2 release](https://github.com/FortAwesome/Font-Awesome/releases/tag/6.7.2). Install `fonttools[woff]` in a Python virtual environment, then run `python scripts/subset-icon-fonts.py /path/to/extracted/webfonts`. Normal builds use the checked-in subsets.
