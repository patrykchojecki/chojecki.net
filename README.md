# chojecki.net

Source for [Patryk Chojecki’s personal website](https://chojecki.net), including his biography, CV, projects, stock portfolio, and current interests. Built with Jekyll, checked by GitHub Actions, and published to Cloudflare Pages from `master`.

## Run locally

Use **Ruby 3.4.11**, **Bundler 4.0.9**, **Node.js 26**, **npm 10+**, and **Python 3.9+**. Ruby and Node versions are recorded in [.ruby-version](.ruby-version) and [.node-version](.node-version); Bundler is locked in [Gemfile.lock](Gemfile.lock). Python checks use only the standard library.

Activate the required Ruby and Node versions with your version manager, then:

```sh
git clone https://github.com/patrykchojecki/chojecki.net.git
cd chojecki.net
gem install bundler -v 4.0.9
bundle install
npm ci
npm run serve
```

Open **[http://127.0.0.1:4001](http://127.0.0.1:4001)**. No secrets or environment variables are needed. Development uses expanded CSS, source maps, and preview Xbox activity when live data is absent.

Restart Jekyll after editing `_config.yml` or `_config.dev.yml`. When editing `assets/js/_main.js`, run `npm run watch:js` in a second terminal and commit the resulting `assets/js/main.min.js` alongside its source.

Jekyll builds static HTML. A small inline script sets the initial theme before the stylesheet loads. One deferred JavaScript file handles navigation, theme changes, reading progress, and image fallbacks. Python and Node.js run the build tools, checks, and maintenance scripts outside the browser.

## Validate changes

```sh
npm run check
```

This runs the JavaScript and Python regression tests, rebuilds JavaScript, builds the production site into `_site/`, and checks internal links, fragments, assets, landmarks, structured data, sitemap entries, and publication exclusions.

To test the built site in Chromium and WebKit, run the following after `npm run check`. Install the browsers once and again after Playwright upgrades.

```sh
npx playwright install --only-shell chromium webkit
npm run test:browser
```

The browser suite starts a temporary server on `127.0.0.1:4175`. It covers responsive layouts, enlarged text, keyboard and touch navigation, reading progress, theme changes and use without JavaScript. It blocks external requests and writes failure details under `tmp/browser-results/`.

| Command | Purpose |
| --- | --- |
| `npm run serve` | Serve the development site on port 4001 |
| `npm run watch:js` | Rebuild the main JavaScript bundle on source changes |
| `npm test` | Run the stock snapshot and OpenXBL regression tests |
| `npm run test:browser` | Exercise the current `_site/` build in Chromium and WebKit |
| `npm run test:seo` | Run all Python checks’ regression tests, including hosting and assets |
| `npm run build` | Build JavaScript and the production site, then validate the output |
| `npm run check:site` | Validate an existing `_site/` build |
| `npm run check:live` | Check the published site’s discovery resources |

Pull requests run [Check site](.github/workflows/check.yml), including Cloudflare packaging, browser tests against the packaged site and a check that generated JavaScript is committed. This workflow needs no deployment secrets and does not publish the site.

## Where to edit

| Location | Contents |
| --- | --- |
| [_pages/](./_pages/) | Home/about, CV, Now, projects listing, and other pages |
| [_journal/](./_journal/) | Monthly notes shared by Now, Lately and the RSS feed |
| [_portfolio/](./_portfolio/) | Project entries rendered on the projects listing |
| [_data/](./_data/) | Navigation, profile links, UI labels, stock snapshot, and Xbox preview data |
| [_config.yml](_config.yml) | Site identity, metadata, collections, and publication settings |
| [_includes/](./_includes/), [_layouts/](./_layouts/) | Shared components and page templates |
| [_sass/](./_sass/), [assets/](./assets/), [images/](./images/) | Styles, JavaScript, fonts, PDFs, and images |
| [_posts/](./_posts/), [_drafts/](./_drafts/) | Existing writing and unpublished drafts |
| [scripts/](./scripts/) | Build validation, deployment preparation, and maintenance tools |

Read [PRODUCT.md](PRODUCT.md) for content constraints and [DESIGN.md](DESIGN.md) for visual conventions. Existing blog posts and publication pages intentionally stay out of search discovery. The CV PDF is a historical snapshot; update `_pages/cv.md` for current career information.

`_site/`, dependency directories, local caches, `.geo/` reports, and live `_data/xbox.json` are generated or local files. Keep them out of commits.

## Adding a monthly note

Write a Markdown file in [`_journal/`](./_journal/) named `YYYY-MM.md`. Set `date` in the front matter to the day you wrote it. The [July note](./_journal/2026-07.md) is a minimal example. The first paragraph appears under **Lately**. The full note gets a permanent link at `/now/#YYYY-MM` and the latest 24 notes appear in [the RSS feed](https://chojecki.net/feed.xml). Use root-relative links for site pages. Future dates and entries marked `published: false` stay off the site. The repository itself is public.

Now also shows the three projects with the most recent `last_modified_at` dates, the latest monthly portfolio changes and Xbox activity. These update separately from the written notes.

## Deployment and maintenance

The [stock portfolio](./_pages/stocks.html) uses a [public snapshot](./_data/stocks.json) for local and pull-request builds. The [monthly export](./scripts/README.md#stock-portfolio) rounds weights to tenths and compares share counts inside Google. Cloudflare keeps the monthly actions with the public holdings. The tables, charts, change log and date render as static HTML and SVG. On touchscreens, the site script highlights a holding or benchmark while the reader presses it.

Security reporting is configured in [`.well-known/security.txt`](.well-known/security.txt),
following [RFC 9116](https://www.rfc-editor.org/rfc/rfc9116.html) and
[Cloudflare's security.txt guidance](https://developers.cloudflare.com/security-center/infrastructure/security-file/).
It uses the site's existing `hi@chojecki.net` contact and expires on **1 October 2027 (UTC)**.
Review the contact and renew the expiry before that date, keeping it less than a
year ahead; do not automatically extend it without reviewing the information.
Jekyll explicitly includes the file, and Cloudflare preparation sets its UTF-8
plain-text content type and redirects `/security.txt` to `/.well-known/security.txt`.
The deployment's existing hosting checks verify the file bytes, response header,
and legacy redirect. Keep this repository as the source of truth rather than
enabling a separate Cloudflare-managed copy. Encryption, signing, and a policy
link can be added once a maintained public key and disclosure policy are available.

Pushing to `master` runs the [Cloudflare deployment workflow](.github/workflows/cloudflare.yml). It also runs every six hours, at 21:17 and 23:17 UTC on the first of each month after the late stock refreshes, and on manual dispatch. It tests and builds the site, optionally fetches Xbox activity, prepares redirects and cached assets, verifies a preview, and publishes the same build to production. It then verifies the Pages origin and, when enabled, the custom domain.

See [scripts/README.md](scripts/README.md) for required deployment settings, Xbox data, and validation commands. The [Cloudflare runbook](scripts/cloudflare/README.md) records hosting configuration, migration history, and rollback instructions. [Search visibility operations](scripts/geo/README.md) covers indexing and private measurement reports.

[GitHub Pages](.github/workflows/static.yml) is retained for manual rollback only. The repository is `patrykchojecki/chojecki.net`; old repository links redirect, but the former `patrykchojecki.github.io` website address is retired.

## Troubleshooting

- **Ruby or Bundler errors:** check `ruby --version`, `bundle --version`, and `which ruby`. On macOS, ensure your version manager selects the required Ruby instead of `/usr/bin/ruby`, then rerun the dependency installation above.
- **Port 4001 is busy:** stop the existing server or run `bundle exec jekyll serve --config _config.yml,_config.dev.yml --host 127.0.0.1 --port 4002`.
- **JavaScript changes do not appear:** run `npm run build:js`, or keep the watcher running while editing `_main.js`.
- **Xbox activity is out of date:** a failed refresh leaves the card on its last saved snapshot. Check the OpenXBL step in the deployment run and see the [Xbox maintenance notes](scripts/README.md#xbox-activity).

## Credits and license

Originally forked from [Academic Pages](https://github.com/academicpages/academicpages.github.io), based on [Minimal Mistakes](https://mmistakes.github.io/minimal-mistakes/). Available under the [MIT License](LICENSE). The live site uses Cloudflare’s basic analytics; see the [privacy page](https://chojecki.net/terms/).
