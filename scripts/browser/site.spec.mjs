import { expect, test } from '@playwright/test';

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

test.beforeEach(async ({ page }) => {
  // Keep the tests offline and exercise the Xbox artwork fallback.
  await page.route(/^https:\/\//, route => route.abort());
  page.on('pageerror', error => { throw error; });
});

test('the profile and both themes share a single icon font', async ({ page }) => {
  const fonts = [];
  page.on('request', request => {
    if (request.url().endsWith('.woff2')) fonts.push(request.url());
  });
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.fa-linkedin')).toBeVisible();
  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('.fa-sun')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const preload = page.locator('link[rel="preload"][as="font"]');
  expect(fonts).toEqual([await preload.evaluate(link => link.href)]);
});

test('Xbox thumbnails retry the original before showing initials', async ({ page }) => {
  const requests = [];
  await page.route(/^https:\/\//, route => {
    const url = route.request().url();
    requests.push(url);
    // Let only the unscaled profile image succeed.
    if (url.endsWith('&format=png')) return route.fulfill({ path: 'images/profile.png' });
    return route.abort();
  });
  await page.goto('/now/');
  await page.locator('.xbox-activity').scrollIntoViewIfNeeded();
  const avatar = page.locator('.xbox-activity__avatar');
  const original = await avatar.getAttribute('src');
  await expect.poll(() => avatar.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  expect(requests.filter(url => url.startsWith(original))).toEqual([original + '&h=64', original]);
  await expect(avatar).toBeVisible();
  const cover = page.locator('.xbox-activity__art').first();
  await expect(cover).toHaveJSProperty('hidden', true);
  await expect(page.locator('.xbox-activity__row .xbox-activity__media-fallback').first()).toBeVisible();
});

test.describe('high-density phone artwork', () => {
  test.use({ viewport: phone, deviceScaleFactor: 3 });

  test('the image choice follows each icon’s displayed size', async ({ page }) => {
    await page.goto('/projects/');
    for (const [slug, width] of [['cherry-currency', 480], ['cherry-tabs', 768]]) {
      const icon = page.locator('#' + slug + ' img');
      await icon.scrollIntoViewIfNeeded();
      await icon.evaluate(img => img.decode());
      expect(await icon.evaluate(img => img.currentSrc)).toContain(slug + '-' + width);
    }

    await page.goto('/stocks/');
    const cherries = page.locator('.stock-intro img');
    await cherries.evaluate(img => img.decode());
    expect(await cherries.evaluate(img => img.currentSrc)).toMatch(/\/stock-cherries(?:\.[a-f0-9]{16})?\.avif$/);
  });
});

test('mobile content stays put while the menus load', async ({ page }) => {
  await page.setViewportSize(phone);
  const { promise, resolve } = Promise.withResolvers();
  await page.route('**/assets/js/main.min*.js*', async route => {
    await promise;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  const title = page.locator('h1');
  await expect(title).toBeVisible();
  await expect(page.locator('html')).toHaveClass('js-pending');
  await expect(page.locator('#site-nav')).toHaveCSS('display', 'flex');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(phone.width);
  const before = await title.boundingBox();
  resolve();
  await expect(page.getByRole('button', { name: 'Follow' })).toBeVisible();
  expect((await title.boundingBox()).y).toBeCloseTo(before.y, 0);
});

test('mobile navigation and contacts recover when the bundle fails', async ({ page }) => {
  await page.setViewportSize(phone);
  await page.route('**/assets/js/main.min*.js*', route => route.abort());
  await page.goto('/');
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.locator('#site-nav a:visible')).toHaveCount(6);
  await expect(page.getByRole('link', { name: 'Email' })).toBeVisible();
});

test('the public pages fit narrow phones, tablets and desktop screens', async ({ page }) => {
  for (const path of ['/', '/cv/', '/projects/', '/stocks/', '/now/', '/cherrycurrency/',
    '/cherrycurrency/privacy/', '/cherrycurrency/support/', '/cherrytabs/', '/cherrytabs/support/', '/cherrytabs/privacy/',
    '/terms/', '/sitemap/', '/404.html']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    const scripts = page.locator('script[src]');
    await expect(scripts).toHaveCount(1);
    await expect(scripts).toHaveJSProperty('defer', true);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect.poll(() => page.locator('.masthead__wordmark').evaluate(svg => svg.getBBox().width)).toBeGreaterThan(0);
    for (const width of [320, 390, 768, 925, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => page.evaluate(() => {
        const root = document.documentElement;
        const nav = document.getElementById('site-nav');
        const menu = nav.querySelector('button');
        const lastLink = nav.querySelector('.visible-links li:last-child');
        const edge = menu.hidden ? nav.getBoundingClientRect().right : menu.getBoundingClientRect().left;
        return root.scrollWidth <= root.clientWidth && lastLink.getBoundingClientRect().right <= edge;
      }), { message: path + ' at ' + width + 'px' }).toBe(true);
    }
  }
});

test('enlarged text reflows without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  for (const path of ['/stocks/', '/terms/', '/cherrycurrency/', '/cherrycurrency/support/', '/cherrycurrency/privacy/',
    '/cherrytabs/', '/cherrytabs/support/', '/cherrytabs/privacy/']) {
    await page.goto(path);
    await page.addStyleTag({ content: 'html { font-size: 28px; }' });
    await page.getByRole('button', { name: 'More pages' }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expect(page.locator('.hidden-links')).toBeInViewport();
  }
});

test('Cherry app pages show their own logos in both themes', async ({ page }) => {
  for (const [app, path] of [
    ['cherrytabs', '/cherrytabs/'],
    ['cherrytabs', '/cherrytabs/support/'],
    ['cherrycurrency', '/cherrycurrency/'],
  ]) {
    await page.goto(path);
    await expect(page.locator('#site-nav [aria-current="true"]')).toHaveText('Projects');
    const logo = page.locator('.cherry-app__mascot');
    await expect(logo).toBeInViewport({ ratio: 0.99 });
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const source = await logo.evaluate(async mascot => {
        const image = new Image();
        image.src = getComputedStyle(mascot).backgroundImage.match(/url\(["']?(.*?)["']?\)/)[1];
        await image.decode();
        return new URL(image.src).pathname;
      });
      expect(source).toMatch(new RegExp('^/images/' + app + '/(?:v/)?mascot-' + theme));
    }
  }
});

for (const { name, app, ids } of [
  { name: 'Cherry Tabs', app: 'cherrytabs', ids: ['expenses', 'split', 'insights', 'recap', 'voice', 'currencies'] },
  { name: 'Cherry Currency', app: 'cherrycurrency', ids: ['converter', 'addition', 'travel', 'offline', 'siri', 'watch'] },
]) {
  test(name + ' leads with the app and keeps the selected screen across themes', async ({ page }) => {
    await page.setViewportSize(phone);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/' + app + '/');
    const title = page.getByRole('heading', { name, exact: true });
    await expect(title.locator('.cherry-app__mascot')).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator('#site-nav [aria-current="true"]')).toHaveText('Projects');
    const gallery = page.getByRole('region', { name: name + ' screenshots' });
    const screen = gallery.locator('.cherry-screens__slide:not([inert])').getByRole('link');
    await expect(screen).toBeInViewport({ ratio: 0.75 });
    await expect(page.locator('.cherry-app__details')).not.toBeInViewport();
    await gallery.scrollIntoViewIfNeeded();
    const base = '/images/' + app + '/';
    for (const [index, id] of ids.entries()) {
      await expect(gallery.locator('small')).toHaveText((index + 1) + ' of ' + ids.length);
      await expect(screen).toHaveAttribute('href', base + id + '-light.webp');
      const label = await gallery.locator('[aria-live] span').innerText();
      await expect(screen).toHaveAccessibleName(new RegExp('^Open full-size ' + label + ' screenshot'));
      await expect(screen).toBeInViewport({ ratio: 0.99 });
      await expect.poll(() => screen.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
      await gallery.getByRole('button', { name: 'Next screenshot' }).click();
    }
    await expect(screen).toHaveAttribute('href', base + ids[0] + '-light.webp');
    await gallery.getByRole('button', { name: 'Previous screenshot' }).click();
    await expect(screen).toHaveAttribute('href', base + ids.at(-1) + '-light.webp');
    await page.getByRole('button', { name: 'Dark mode' }).click();
    await expect(screen).toHaveAttribute('href', base + ids.at(-1) + '-dark.webp');
    await expect.poll(() => screen.locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  });
}

test('Cherry Tabs keeps keyboard focus and the caption in sync with scrolling', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto('/cherrytabs/');
  const gallery = page.getByRole('region', { name: 'Cherry Tabs screenshots' });
  const screen = gallery.locator('.cherry-screens__slide:not([inert])').getByRole('link');
  await expect(gallery).toBeInViewport({ ratio: 0.99 });
  await screen.press('ArrowRight');
  await expect(gallery.locator('[aria-live]')).toContainText('Split an expense');
  await expect(screen).toBeFocused();
  await expect(screen).toBeInViewport({ ratio: 0.99 });
  await screen.press('ArrowLeft');
  await expect(screen).toHaveAccessibleName(/^Open full-size Expenses screenshot/);
  await expect(screen).toBeInViewport({ ratio: 0.99 });
  await gallery.locator('#app-screens').evaluate(track => { track.scrollLeft = track.clientWidth * 2; });
  await expect(gallery.locator('[aria-live]')).toContainText('Insights');
  await expect(screen).toHaveAccessibleName(/^Open full-size Insights screenshot/);
  await expect(screen).toBeInViewport({ ratio: 0.99 });
  for (const viewport of [phone, { width: phone.height, height: phone.width }, phone]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => gallery.locator('#app-screens').evaluate(track =>
      Math.abs(track.scrollLeft - track.getBoundingClientRect().width * 2)
    )).toBeLessThan(1);
    await expect(screen).toHaveAccessibleName(/^Open full-size Insights screenshot/);
  }
});

test('Cherry Tabs, help and privacy work without scripts or a login', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false, viewport: phone });
  try {
    await page.goto('/projects/');
    const learnMore = page.getByRole('link', { name: 'Learn more about Cherry Tabs', exact: true });
    await expect(learnMore).toHaveText('Learn more');
    await learnMore.click();
    const main = page.getByRole('main');
    await expect(main.locator('h1')).toHaveText('Cherry Tabs');
    await main.getByRole('navigation', { name: 'Choose a screenshot' }).getByRole('link', { name: 'Insights' }).click();
    const insights = main.getByRole('link', { name: /^Open full-size Insights screenshot/ });
    await expect(insights).toBeInViewport({ ratio: 0.75 });
    await expect(insights).toHaveAttribute('href', '/images/cherrytabs/insights-light.webp');
    await expect(main.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/cherrytabs/privacy/');
    await main.getByRole('link', { name: 'Help & Support' }).click();
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Help & Support');
    await expect(main.locator('a[href="mailto:help@chojecki.net"]')).toBeVisible();
    await main.getByText('On this page').click();
    await main.getByRole('link', { name: 'Use a tab with a friend' }).click();
    await expect(main.locator('h2:target')).toBeInViewport();
    await main.getByRole('link', { name: 'Privacy policy' }).first().click();
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Privacy Policy');
    await expect(main.locator('h2').first()).toHaveText('Summary');
    await expect(main.locator('#summary + p')).toContainText('without names or amounts');
    await expect(main.getByRole('heading', { name: 'Testing with TestFlight' })).toBeVisible();
    await expect(main.locator('a[href="mailto:help@chojecki.net"]').first()).toBeVisible();
    await main.getByRole('link', { name: 'Help & support' }).last().click();
    await expect(page).toHaveURL(/\/cherrytabs\/support\/$/);
    await main.getByRole('link', { name: 'Cherry Tabs', exact: true }).click();
    await expect(page).toHaveURL(/\/cherrytabs\/$/);
  } finally {
    await page.close();
  }
});

test('Cherry Currency contents link to every section without scripts', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false, viewport: phone });
  try {
    const main = page.getByRole('main');
    await page.goto('/cherrycurrency/');
    await main.getByRole('navigation', { name: 'Choose a screenshot' }).getByRole('link', { name: 'Travel cheat sheet' }).click();
    const travel = main.getByRole('link', { name: /^Open full-size Travel cheat sheet screenshot/ });
    await expect(travel).toBeInViewport({ ratio: 0.75 });
    await expect(travel).toHaveAttribute('href', '/images/cherrycurrency/travel-light.webp');
    for (const [slug, heading] of [['support', 'Where rates come from'], ['privacy', 'Exchange rates']]) {
      await page.goto('/cherrycurrency/' + slug + '/');
      await main.getByText('On this page').click();
      const links = main.locator('details a');
      expect(await links.allTextContents()).toEqual(await main.locator('h2').allTextContents());
      await main.getByRole('link', { name: heading, exact: true }).click();
      await expect(main.locator('h2:target')).toHaveText(heading);
      await expect(main.locator('h2:target')).toBeInViewport();
    }
    await expect(main.getByText(/malformed request/)).toContainText('rotating error log');
    await expect(main.getByRole('link', { name: 'Frankfurter API FAQ' })).toHaveAttribute('href', 'https://frankfurter.dev/#faq');
  } finally {
    await page.close();
  }
});

test('the stock page renders without a data request or any external resources', async ({ page, baseURL }) => {
  let unexpected = 0;
  page.on('request', request => {
    if (new URL(request.url()).origin !== baseURL ||
        ['fetch', 'xhr', 'eventsource', 'websocket'].includes(request.resourceType())) unexpected++;
  });
  await page.goto('/stocks/');
  await page.getByRole('link', { name: 'Allocation' }).click();
  await expect(page.locator('.stock-pie')).toBeInViewport();
  await page.evaluate(() => document.fonts.ready);
  expect(unexpected).toBe(0);
});

test('stock percentages line up and the pie and return labels fit', async ({ page }) => {
  await page.goto('/stocks/');
  for (const [width, size] of [[1280, 15], [510, 14], [390, 14], [375, 14], [320, 14], [320, 28]]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(px => { document.documentElement.style.fontSize = px + 'px'; }, size);
    const fits = await page.locator('.stock-holdings tbody tr').evaluateAll(rows =>
      rows.length > 0 && rows.every(row => {
        const [ticker, , weight] = row.cells;
        const range = document.createRange();
        range.selectNodeContents(weight);
        const text = range.getBoundingClientRect();
        return range.getClientRects().length === 1 && ticker.getBoundingClientRect().right < text.left &&
          Math.abs(row.getBoundingClientRect().right - text.right) <= 1;
      }));
    expect(fits, width + 'px with ' + size + 'px text').toBe(true);
    const labelsFit = await page.locator('.stock-pie').evaluate(chart => {
      const box = chart.getBoundingClientRect();
      const labels = Array.from(chart.querySelectorAll('text'), el => el.getBoundingClientRect());
      return labels.every(a => a.left >= box.left && a.right <= box.right &&
        a.top >= box.top && a.bottom <= box.bottom &&
        labels.every(b => a === b || a.right <= b.left || b.right <= a.left ||
          a.top >= b.bottom || b.top >= a.bottom));
    });
    expect(labelsFit, 'pie labels at ' + width + 'px with ' + size + 'px text').toBe(true);
    const returnsFit = await page.locator('.stocks-returns').evaluateAll(tables => tables.every(table => {
      const box = table.getBoundingClientRect();
      const cells = [...table.querySelectorAll('tbody td, tbody th')];
      return cells.every(cell => {
        const bounds = cell.getBoundingClientRect();
        if (cell.matches('th')) {
          const label = document.createRange();
          label.selectNodeContents(cell);
          if (label.getClientRects().length > 2) return false;
        }
        return bounds.left >= box.left - 1 && bounds.right <= box.right + 1 &&
          cell.scrollWidth <= cell.clientWidth + 1;
      });
    }));
    expect(returnsFit, 'returns at ' + width + 'px with ' + size + 'px text').toBe(true);
  }
});

test('allocation lines connect the rim of their own slice to the matching label', async ({ page }) => {
  await page.goto('/stocks/');
  const broken = await page.locator('.stock-pie g[data-ticker]').evaluateAll(groups => groups.filter(group => {
    const line = group.querySelector('.stock-pie__line');
    const pin = group.querySelector('.stock-pie__pin');
    const slice = group.querySelector('.stock-pie__slice');
    const label = group.querySelector('text');
    const length = line.getTotalLength();
    const start = line.getPointAtLength(0);
    const end = line.getPointAtLength(length);
    const radius = Math.hypot(start.x, start.y);
    const onRadius = scale => new DOMPoint(start.x * scale, start.y * scale);
    if (!slice.isPointInFill(onRadius(0.98)) || slice.isPointInFill(onRadius(1.02)) ||
        Math.hypot(start.x - pin.cx.baseVal.value, start.y - pin.cy.baseVal.value) > 0.01 ||
        Math.abs(end.y - label.y.baseVal[0].value) > 0.1 ||
        Math.abs(Math.abs(end.x - label.x.baseVal[0].value) - 12) > 0.1) return true;
    for (let distance = 1; distance < length; distance += 2) {
      const point = line.getPointAtLength(distance);
      if (Math.hypot(point.x, point.y) < radius - 0.01) return true;
    }
    return false;
  }).map(group => group.dataset.ticker));
  expect(broken).toEqual([]);
});

test('the smallest pie label highlights its slice and the corresponding holding', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/stocks/');
  const rows = page.locator('.stock-holdings tbody tr');
  const slices = page.locator('.stock-pie g');
  await slices.last().locator('rect').hover();
  await expect(slices.last().locator('.stock-pie__slice')).toHaveCSS('opacity', '1');
  if (await slices.count() > 1) {
    await expect(slices.first().locator('.stock-pie__slice')).not.toHaveCSS('opacity', '1');
  }
  await expect(rows.last()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('both return charts follow the benchmark being read', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/stocks/#annual-returns');
  for (const name of ['Annual returns', 'Cumulative returns']) {
    const table = page.getByRole('table', { name });
    await table.getByRole('rowheader', { name: 'S&P 500' }).hover();
    for (const plot of await table.locator('.returns-plot').all()) {
      await expect(plot.locator('.return-sp500')).toHaveCSS('opacity', '1');
      await expect(plot.locator('.return-brk_a')).not.toHaveCSS('opacity', '1');
    }
  }
});

test('company marks load locally and bar lengths match the weights on desktop and phones', async ({ page }) => {
  await page.goto('/stocks/');
  const cherries = page.locator('.stock-intro img');
  await cherries.evaluate(img => img.decode());
  expect(await cherries.evaluate(img => img.currentSrc)).toContain('/stock-cherries-324.');
  for (const viewport of [desktop, phone]) {
    await page.setViewportSize(viewport);
    const marks = page.locator('.stock-mark use, .stock-pie use');
    await expect.poll(() => marks.evaluateAll(uses => uses.every(mark =>
      /^\/images\/stock-marks(?:\.[a-f0-9]{16})?\.svg#/.test(mark.getAttribute('href')) && mark.getBBox().width > 0
    ))).toBe(true);
    const bars = await page.locator('.stock-holdings tbody td:last-child').evaluateAll(cells =>
      cells.map(cell => ({
        weight: parseFloat(cell.textContent),
        width: parseFloat(getComputedStyle(cell, '::before').width),
      })));
    expect(bars[0].width).toBeGreaterThan(50);
    for (const bar of bars) {
      const expected = bars[0].width * bar.weight / bars[0].weight;
      expect(Math.abs(bar.width - expected)).toBeLessThan(1);
    }
  }
});

for (const fallback of [false, true]) {
  test('reading progress follows scrolling and layout changes' + (fallback ? ' without CSS timelines' : ''), async ({ page }) => {
    if (fallback) {
      await page.addInitScript(() => {
        const supports = CSS.supports.bind(CSS);
        CSS.supports = (...args) => !args[0].includes('animation-timeline') && supports(...args);
      });
    }
    await page.goto('/cv/');
    const bar = page.locator('.site-progress');
    await expect(bar).toHaveCSS('transition-duration', '0s');
    const ratio = () => bar.evaluate(el => el.getBoundingClientRect().width / document.documentElement.clientWidth);
    for (const fraction of [0.5, 1, 0.25, 0]) {
      await page.evaluate(f => {
        const root = document.documentElement;
        scrollTo({ top: (root.scrollHeight - root.clientHeight) * f, behavior: 'instant' });
      }, fraction);
      await expect.poll(ratio).toBeCloseTo(fraction, 2);
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/terms/');
    await expect(bar).toBeHidden();
    await page.locator('#main').evaluate(el => { el.style.minHeight = '200vh'; });
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(ratio).toBeCloseTo(1, 2);
    await page.getByRole('link', { name: 'Back to top' }).click();
    await expect.poll(ratio).toBe(0);
  });
}

test('keyboard users can skip the header and keep focus as navigation collapses', async ({ page, browserName }) => {
  // WebKit on macOS uses Option-Tab to include links in keyboard traversal.
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.goto('/cv/');
  await page.keyboard.press(tab);
  await expect(page.getByText('Skip to main content')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  const now = page.locator('#site-nav a[href="/now/"]');
  const menu = page.getByRole('button', { name: 'More pages' });
  await now.focus();
  await page.setViewportSize(phone);
  await expect(menu).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press(tab);
  await expect(page.locator('.hidden-links a').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize(desktop);
  await expect(now).toBeVisible();
  await expect(page.locator('.visible-links a')).toHaveCount(6);

  await page.getByRole('link', { name: 'Back to top' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#top$/);
  await page.keyboard.press(tab);
  await expect(page.getByRole('link', { name: 'chojecki.net home' })).toBeFocused();
});

test('Follow keeps its expanded colors under the pointer and closes with Escape', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 730 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const follow = page.getByRole('button', { name: 'Follow' });
  const colors = () => follow.evaluate(button => {
    const style = getComputedStyle(button);
    return [style.color, style.backgroundColor];
  });
  await follow.click();
  await expect(follow).toHaveAttribute('aria-expanded', 'true');
  const hovered = await colors();
  await page.mouse.move(0, 0);
  await expect.poll(colors).toEqual(hovered);
  await page.getByRole('link', { name: 'Email' }).focus();
  await page.keyboard.press('Escape');
  await expect(follow).toBeFocused();
  await expect(follow).toHaveAttribute('aria-expanded', 'false');
});

test.describe('phone', () => {
  test.use({ viewport: phone, hasTouch: true, isMobile: true });

  test('the whole allocation pie fits after turning a phone sideways', async ({ page }) => {
    await page.goto('/stocks/');
    await page.setViewportSize({ width: phone.height, height: phone.width });
    const pie = page.locator('.stock-pie');
    await pie.scrollIntoViewIfNeeded();
    await expect(pie).toBeInViewport({ ratio: 0.99 });
  });

  test('stock charts release the highlight after a touch or scroll', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'More pages' }).tap();
    await page.getByRole('link', { name: 'Stocks', exact: true }).tap();
    await page.getByRole('link', { name: 'Allocation' }).tap();
    const pie = page.locator('.stock-pie');
    await expect(pie).toBeInViewport();
    const selectable = locator => locator.evaluate(el => {
      const style = getComputedStyle(el);
      return (style.webkitUserSelect || style.userSelect) !== 'none';
    });
    expect(await selectable(pie)).toBe(false);
    expect(await selectable(page.locator('.stock-holdings td').first())).toBe(true);
    const label = pie.locator('g').last().locator('text');
    await label.scrollIntoViewIfNeeded();
    // Both lines should hit the same larger target, including on iOS where
    // selectable SVG text can open a menu on top of the smallest slices.
    const labelHits = await label.locator('tspan').evaluateAll(lines => lines.map(line => {
      const { x, y, width, height } = line.getBoundingClientRect();
      const target = document.elementFromPoint(x + width / 2, y + height / 2);
      return target === line.closest('g').querySelector('rect');
    }));
    expect(labelHits).toEqual([true, true]);
    const touch = { pointerType: 'touch', pointerId: 1, isPrimary: true };
    const hit = pie.locator('g').last().locator('rect');
    const first = pie.locator('.stock-pie__slice').first();
    await hit.dispatchEvent('pointerdown', touch);
    if (await pie.locator('g').count() > 1) await expect(first).not.toHaveCSS('opacity', '1');
    await hit.dispatchEvent('pointercancel', touch);
    await expect(first).toHaveCSS('opacity', '1');

    await page.getByRole('link', { name: 'Annual returns' }).tap();
    const bar = page.locator('.returns-plot .return-sp500').first();
    const other = page.locator('.returns-plot .return-brk_a').first();
    await expect(bar).toBeInViewport();
    expect(await selectable(page.locator('.stocks-returns thead').first())).toBe(false);
    expect(await selectable(page.locator('.stocks-returns td').last())).toBe(true);
    await bar.dispatchEvent('pointerdown', touch);
    await expect(other).not.toHaveCSS('opacity', '1');
    await bar.dispatchEvent('pointerup', touch);
    await expect(other).toHaveCSS('opacity', '1');

    const point = page.locator('.returns-growth .return-portfolio circle').last();
    const benchmark = page.locator('.returns-growth .return-sp500').last();
    await point.scrollIntoViewIfNeeded();
    await point.dispatchEvent('pointerdown', touch);
    await expect(benchmark).not.toHaveCSS('opacity', '1');
    await point.dispatchEvent('pointercancel', touch);
    await expect(benchmark).toHaveCSS('opacity', '1');
  });

  test('project images load as they scroll into view', async ({ page }) => {
    await page.goto('/projects/');
    const artwork = page.locator('.project-card__media img');
    await expect(artwork.first()).toBeVisible();
    for (const image of await artwork.all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate(img => img.decode());
    }
  });

  test('menus dismiss on outside taps and reach the project and support pages', async ({ page }) => {
    await page.goto('/');
    const follow = page.getByRole('button', { name: 'Follow' });
    const menu = page.getByRole('button', { name: 'More pages' });
    await follow.tap();
    await expect(page.locator('#author-links')).toBeVisible();
    await menu.tap();
    await expect(follow).toHaveAttribute('aria-expanded', 'false');
    await page.locator('h1').tap();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.tap();
    await page.setViewportSize({ ...phone, height: 700 });
    await page.getByRole('link', { name: 'Projects', exact: true }).tap();
    await expect(page.locator('#site-nav [aria-current="page"]')).toHaveText('Projects');
    await page.locator('#cherry-currency a').tap();
    await page.getByRole('link', { name: 'Help & Support' }).tap();
    await expect(page.locator('h1')).toHaveText('Help & Support');
    await expect(page.locator('#site-nav [aria-current="true"]')).toHaveText('Projects');
  });

  test('theme follows the system until selected and stays in sync across pages', async ({ page }) => {
    await page.goto('/');
    const theme = page.getByRole('button', { name: 'Dark mode' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(theme).toHaveAttribute('aria-pressed', 'true');
    await theme.tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.goto('/now/');
    await expect(theme).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content', '#de7536');
    await theme.tap();
    await expect(theme).toHaveAttribute('aria-pressed', 'true');
    await page.goBack();
    await expect(theme).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content', '#141414');
  });

  test('the selected theme survives a page restore when storage is full', async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const theme = page.getByRole('button', { name: 'Dark mode' });
    await theme.tap();
    await expect(theme).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('rapid theme changes work even with storage blocked', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Storage blocked', 'SecurityError'); },
      });
    });
    await page.goto('/');
    const theme = page.getByRole('button', { name: 'Dark mode' });
    await theme.evaluate(button => {
      for (let i = 0; i < 3; i++) {
        button.dispatchEvent(new MouseEvent('click', { detail: 1, clientX: 350, clientY: 36 }));
      }
    });
    await expect(theme).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await theme.tap();
    await expect(theme).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false, viewport: phone });

  test('navigation and contact links are available', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button')).toHaveCount(0);
    await expect(page.locator('#site-nav a:visible')).toHaveCount(6);
    await expect(page.getByRole('link', { name: 'Email' })).toBeVisible();
    await page.getByRole('link', { name: 'Projects', exact: true }).click();
    await expect(page.locator('h1')).toHaveText('Projects');
    await page.getByRole('link', { name: 'Back to top' }).click();
    await expect(page).toHaveURL(/#top$/);
  });

  test('Now shows the current note and RSS link without JavaScript', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lately' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Now', exact: true }).click();
    const latest = page.locator('.journal-note');
    await expect(latest).toHaveCount(1);
    await expect(latest.locator('p').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: /^(Elsewhere on the site|Archive)$/ })).toHaveCount(0);
    await expect(page.locator('a[href="#archive"]')).toHaveCount(0);
    await expect(page.locator('#xbox-activity-title')).toBeVisible();
    await expect(page.locator('link[type="application/rss+xml"]')).toHaveAttribute('href', '/feed.xml');
    await expect(latest.getByRole('link', { name: 'RSS' })).toHaveAttribute('href', '/feed.xml');
    await latest.locator('h2 a').click();
    await expect(page).toHaveURL(/\/now\/#\d{4}-\d{2}$/);
    await expect(latest).toBeInViewport();
  });

  test('the stock table and pie share a complete allocation', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Stocks', exact: true }).click();
    await expect(page.locator('#site-nav [aria-current="page"]')).toHaveText('Stocks');
    const table = page.getByRole('table', { name: 'Stocks by portfolio weight' });
    await expect(table.getByRole('columnheader')).toHaveText(['Ticker', 'Company', 'Weight']);
    const rows = table.locator('tbody tr');
    const count = await rows.count();
    await expect(page.locator('.stock-intro strong')).toHaveText(count === 1 ? 'one stock' : count + ' stocks');
    const chart = page.getByRole('img', { name: /Pie chart/ });
    await page.getByRole('link', { name: 'Allocation' }).click();
    await expect(page).toHaveURL(/#allocation$/);
    await expect(chart).toBeInViewport();
    await expect(chart.locator('g')).toHaveCount(count);
    const weights = [];
    for (const [i, row] of (await rows.all()).entries()) {
      const ticker = await row.locator('.stock-mark').getAttribute('data-ticker');
      await expect(row.getByRole('rowheader')).toHaveAccessibleName(ticker);
      const [company, weight] = await row.getByRole('cell').allTextContents();
      expect(company).toBeTruthy();
      if (ticker === 'BRK.B') expect(company).toBe('Berkshire Hathaway Inc. (Class B)');
      if (ticker === 'AMZN') expect(company).toBe('Amazon.com, Inc.');
      expect(weight).toMatch(/^\d+\.\d%$/);
      weights.push(parseFloat(weight));
      const slice = chart.locator('g').nth(i);
      await expect(slice.locator('text')).toContainText(ticker);
      await expect(slice.locator('text')).toContainText(weight);
      await expect(slice.locator('title')).toContainText(company);
    }
    expect(weights).toEqual([...weights].sort((a, b) => b - a));
    expect(weights.reduce((sum, w) => sum + w * 10, 0)).toBe(1000);
  });

  test('monthly position changes follow cumulative returns and precede the disclaimer', async ({ page }) => {
    await page.goto('/stocks/#position-changes');
    const log = page.getByRole('region', { name: 'Position changes' });
    await expect(log).toBeInViewport();
    await expect(page.locator('[aria-labelledby="cumulative-returns"] + .stock-changes + .stock-disclaimer')).toHaveCount(1);
    await expect(log.locator('img')).toHaveJSProperty('naturalWidth', 320);
    const months = await log.locator('h3 time').evaluateAll(nodes => nodes.map(time => time.dateTime));
    const heading = log.locator('.stock-changes__heading');
    const upcoming = heading.locator('time');
    if (await upcoming.count()) {
      const last = await page.locator('.stock-intro time').getAttribute('datetime');
      const due = new Date(last);
      due.setUTCMonth(due.getUTCMonth() + 1, 1);
      await expect(upcoming).toHaveAttribute('datetime', due.toISOString().slice(0, 10));
      await expect(heading).toContainText(months.length ? 'my next update' : 'my first update');
    } else {
      await expect(heading.getByRole('paragraph')).toHaveText('I update this log on the first of each month.');
    }
    expect(months).toEqual([...new Set(months)].sort().reverse());
    for (const row of await log.getByRole('listitem').all()) {
      const ticker = await row.locator('.stock-mark').getAttribute('data-ticker');
      await expect(row.locator('strong')).toHaveText('$' + ticker);
      await expect(row.locator('.stock-mark svg')).toBeVisible();
      await expect(row.locator('.stock-action svg path')).toBeAttached();
      if (await page.locator(`[id="holding-${ticker}"]`).count()) {
        await expect(row.getByRole('link')).toHaveAttribute('href', '#holding-' + ticker);
      } else {
        await expect(row.getByRole('link')).toHaveCount(0);
      }
    }
    const first = log.getByRole('link').first();
    if (await first.count()) {
      await first.focus();
      await first.press('Enter');
      await expect(page.locator('.stock-holdings tr:target')).toBeInViewport();
    }
  });

  test('annual returns compare the portfolio with both benchmarks', async ({ page }) => {
    await page.goto('/stocks/');
    await page.getByRole('link', { name: 'Annual returns' }).click();
    await expect(page).toHaveURL(/#annual-returns$/);
    const table = page.getByRole('table', { name: 'Annual returns' });
    await expect(table).toBeInViewport();
    await expect(table.getByRole('rowheader')).toHaveText(['My Portfolio', 'S&P 500', 'Berkshire Hathaway']);
    const rows = table.locator('tbody tr');
    const cutoff = table.locator('thead time');
    const date = await cutoff.count() ? await cutoff.getAttribute('datetime') : null;
    const headings = table.getByRole('columnheader');
    const years = ['Year', '2023', '2024', '2025', date ? '2026 YTD' : '2026'];
    await expect(headings).toHaveCount(years.length);
    for (const [i, label] of years.entries()) await expect(headings.nth(i)).toHaveAccessibleName(label);
    if (date) {
      expect(date).toMatch(/^2026-\d\d-\d\d$/);
      const cutoffs = page.locator('.returns-through time');
      await expect(cutoffs).toHaveCount(2);
      for (const cutoff of await cutoffs.all()) await expect(cutoff).toHaveAttribute('datetime', date);
    }

    const returns = [
      ['+35.4%', '+26.29%', '+15.77%'],
      ['+26.6%', '+25.02%', '+25.49%'],
      ['+11.0%', '+17.88%', '+10.85%'],
    ];
    if (date === '2026-12-18') returns.push(['+23.5%', '+7.87%', '+14.37%']);
    for (let i = 0; i < years.length - 1; i++) {
      const cell = series => rows.nth(series).getByRole('cell').nth(i);
      const missing = await cell(0).locator('.returns-missing').count();
      if (missing) await expect(cell(0)).toHaveAccessibleName('Not yet reported');
      const bars = headings.nth(i + 1).locator('.returns-plot span');
      await expect(bars).toHaveCount(3 - missing);
      if (returns[i]) {
        const heights = await bars.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().height));
        for (const [j, value] of returns[i].entries()) {
          await expect(cell(j)).toHaveAccessibleName(value);
          expect(heights[j] / heights[0]).toBeCloseTo(parseFloat(value) / parseFloat(returns[i][0]), 2);
        }
      }
    }
  });

  test('cumulative lines and figures compound from the same starting point through YTD', async ({ page }) => {
    await page.goto('/stocks/#cumulative-returns');
    await expect(page.locator('.stocks > :last-child small')).toHaveText(
      'These are my personal investments. Nothing on this page constitutes investment advice or represents the views of my employer.'
    );
    await expect(page.getByText('Each column shows the compounded return', { exact: false })).toHaveCount(0);
    const annual = page.getByRole('table', { name: 'Annual returns' });
    const totals = page.getByRole('table', { name: 'Cumulative returns' });
    await expect(totals.getByRole('rowheader')).toHaveText(['My Portfolio', 'S&P 500', 'Berkshire Hathaway']);
    const plots = totals.locator('.returns-growth');
    await expect(plots).toHaveCount(4);
    const number = label => parseFloat(label.replace('−', '-'));
    const ticks = (await totals.locator('.returns-scale span').allInnerTexts()).map(number);
    const low = Math.min(...ticks);
    const high = Math.max(...ticks);
    const position = value => ((value - low) / (high - low) * 100).toFixed(4) + '%';
    for (const [s, key] of ['portfolio', 'sp500', 'brk_a'].entries()) {
      const cells = table => table.locator('tbody tr').nth(s).getByRole('cell');
      const values = await cells(annual).allInnerTexts();
      let growth = 1;
      let previous = position(0);
      for (const [i, value] of values.entries()) {
        const segment = plots.nth(i).locator('.return-' + key);
        growth *= 1 + number(value) / 100;
        if (Number.isNaN(growth)) {
          await expect(cells(totals).nth(i)).toHaveAccessibleName('Not yet reported');
          await expect(segment).toHaveCount(0);
          continue;
        }
        const compounded = (growth - 1) * 100;
        expect(number(await cells(totals).nth(i).innerText())).toBeCloseTo(compounded, 2);
        await expect(segment.locator('line')).toHaveAttribute('y1', previous);
        previous = position(compounded);
        await expect(segment.locator('line')).toHaveAttribute('y2', previous);
        await expect(segment.locator('circle')).toHaveAttribute('cy', previous);
      }
    }
  });
});
