(function () {
  'use strict';

  const root = document.documentElement;

  // Both disclosures use aria-expanded as their only source of open state.
  // Wait for the next focus target. Safari can blur a button on pointer down
  // before the link inside its menu receives the click.
  function initDisclosure(button) {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    const expanded = () => button.getAttribute('aria-expanded') === 'true';
    const close = () => button.setAttribute('aria-expanded', 'false');

    function dismissOutside(event) {
      if (expanded() && !button.contains(event.target) && !panel.contains(event.target)) {
        close();
      }
    }

    button.addEventListener('click', () => {
      button.setAttribute('aria-expanded', String(!expanded()));
    });
    document.addEventListener('click', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && expanded()) {
        close();
        button.focus({ preventScroll: true });
      }
    });
    return close;
  }

  function initNav(nav) {
    const button = nav.querySelector('button');
    const visible = nav.querySelector('.visible-links');
    const overflow = nav.querySelector('.hidden-links');
    const close = initDisclosure(button);

    function fitLinks() {
      const focused = document.activeElement;
      const available = nav.getBoundingClientRect().width;
      // Measure the full row once, then move only the trailing links. The
      // wordmark stays put even at very narrow widths.
      visible.append(...overflow.children);
      const items = Array.from(visible.children);
      const ends = items.map(item => item.getBoundingClientRect().right);
      const left = visible.getBoundingClientRect().left;
      button.hidden = ends[ends.length - 1] <= left + available;
      if (button.hidden) {
        close();
      } else {
        const limit = button.getBoundingClientRect().left - 4;
        const first = ends.findIndex((end, i) => i > 0 && end > limit);
        if (first > 0) overflow.append(...items.slice(first));
      }

      if (focused === button && button.hidden) {
        const current = visible.querySelector('a[aria-current]') || visible.querySelector('a');
        current.focus({ preventScroll: true });
      } else if (overflow.contains(focused) && !overflow.offsetWidth) {
        button.focus({ preventScroll: true });
      } else if (nav.contains(focused) && focused !== document.activeElement) {
        focused.focus({ preventScroll: true });
      }
    }

    fitLinks();
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(fitLinks);
      observer.observe(nav);
      observer.observe(visible.firstElementChild);
    } else {
      window.addEventListener('resize', fitLinks);
    }
    if (document.fonts) document.fonts.ready.then(fitLinks);
  }

  function initTheme(button) {
    const icon = button.querySelector('i');
    const chromeColor = document.querySelector('meta[name="theme-color"]');
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let selected = root.dataset.theme;
    let transition = null;
    let localOverride = null;

    function applyTheme() {
      const dark = selected === 'dark';
      root.dataset.theme = selected;
      icon.classList.toggle('fa-sun', dark);
      icon.classList.toggle('fa-moon', !dark);
      button.setAttribute('aria-pressed', String(dark));
      chromeColor.content = dark ? '#141414' : '#de7536';
    }

    function syncTheme() {
      let stored;
      try { stored = localOverride || localStorage.getItem('theme'); } catch (e) {}
      selected = stored === 'dark' || stored === 'light'
        ? stored : (system.matches ? 'dark' : 'light');
      applyTheme();
    }

    button.addEventListener('click', function (event) {
      selected = selected === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('theme', selected);
        localOverride = null;
      } catch (e) {
        // A full store can still return a stale preference on pageshow.
        localOverride = selected;
      }

      if (transition) transition.skipTransition();
      if (!document.startViewTransition || reducedMotion.matches || event.detail === 0) {
        applyTheme();
        return;
      }

      root.style.setProperty('--theme-origin', event.clientX + 'px ' + event.clientY + 'px');
      try {
        const current = document.startViewTransition(applyTheme);
        transition = current;
        // Interrupting a reveal rejects ready even when the update succeeds.
        current.ready.catch(() => {});
        current.finished.finally(function () {
          if (transition !== current) return;
          transition = null;
          root.style.removeProperty('--theme-origin');
        });
      } catch (error) {
        root.style.removeProperty('--theme-origin');
        applyTheme();
      }
    });

    // Refresh restored pages and other open tabs without replaying the reveal.
    window.addEventListener('pageshow', syncTheme);
    window.addEventListener('storage', function (event) {
      if (event.key === 'theme' || event.key === null) {
        localOverride = null;
        syncTheme();
      }
    });
    if (system.addEventListener) system.addEventListener('change', syncTheme);
    else system.addListener(syncTheme);
    applyTheme();
  }

  function initScreens(gallery) {
    const track = gallery.querySelector('.cherry-screens__track');
    const slides = Array.from(track.children);
    const controls = gallery.querySelector('.cherry-screens__controls');
    const [previous, next] = controls.querySelectorAll('button');
    const title = controls.querySelector('span span');
    const count = controls.querySelector('small');
    let current = -1;
    let width;

    // Native scrolling, swipes and keyboard navigation all use the same snap points.
    function sync() {
      // Rotation can leave the old pixel offset halfway between two screens.
      const newWidth = track.getBoundingClientRect().width;
      if (newWidth !== width) {
        width = newWidth;
        if (current >= 0) {
          track.scrollTo({ left: current * width, behavior: 'instant' });
          return;
        }
      }
      const index = Math.round(track.scrollLeft / width);
      if (index === current || !slides[index]) return;
      const focused = track.contains(document.activeElement);
      current = index;
      slides.forEach((slide, i) => { slide.inert = i !== index; });
      title.textContent = slides[index].dataset.name;
      count.textContent = (index + 1) + ' of ' + slides.length;
      if (focused) {
        const image = Array.from(slides[index].querySelectorAll('a')).find(link => link.offsetWidth);
        if (image) image.focus({ preventScroll: true });
      }
    }

    function move(step) {
      const index = (current + step + slides.length) % slides.length;
      // Wrap directly instead of scrolling past all the other screenshots.
      track.scrollTo({
        left: index * width,
        behavior: Math.abs(index - current) > 1 ? 'instant' : 'auto',
      });
    }

    previous.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    gallery.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    });
    track.addEventListener('scroll', sync);
    if (window.ResizeObserver) new ResizeObserver(sync).observe(track);
    else window.addEventListener('resize', sync);
    sync();
    gallery.querySelector('nav').hidden = true;
    controls.hidden = false;
  }

  function initProgress(bar) {
    const scroller = document.scrollingElement || root;
    const nativeTimeline = window.CSS && CSS.supports('animation-timeline: scroll(root block)');
    let range = 0;
    let pending = false;

    function paint() {
      pending = false;
      if (bar.hidden) return;
      // Safari's rubber-band scrolling can take scrollY outside the document.
      const progress = Math.max(0, Math.min(1, window.scrollY / range));
      bar.style.transform = 'scaleX(' + progress + ')';
    }

    function measure() {
      range = scroller.scrollHeight - scroller.clientHeight;
      bar.hidden = range <= 160;
      if (!nativeTimeline && !bar.hidden) paint();
    }

    if (nativeTimeline) {
      bar.classList.add('site-progress--native');
    } else {
      window.addEventListener('scroll', function () {
        if (pending || bar.hidden) return;
        pending = true;
        requestAnimationFrame(paint);
      }, { passive: true });
    }

    measure();
    window.addEventListener('pageshow', measure);
    window.addEventListener('resize', measure);
    if (window.ResizeObserver) new ResizeObserver(measure).observe(document.body);
  }

  // The head script can be blocked independently of this bundle.
  root.classList.remove('no-js', 'js-pending');
  root.classList.add('js');
  const nav = document.getElementById('site-nav');
  if (nav) initNav(nav);

  // Mobile Safari can leave :active on SVG labels after a long press.
  // Follow the touch without interfering with scrolling or pinch zoom.
  const stocks = document.querySelector('.stocks');
  if (stocks) {
    let pressed;
    function release() {
      if (pressed) pressed.classList.remove('is-pressed');
      pressed = null;
    }

    stocks.addEventListener('pointerdown', event => {
      release();
      if (!event.isPrimary || event.pointerType === 'mouse') return;
      pressed = event.target.closest('.stock-pie g, .stocks-table tbody tr, .returns-plot > *');
      if (pressed) pressed.classList.add('is-pressed');
    });
    stocks.addEventListener('pointerup', release);
    stocks.addEventListener('pointercancel', release);
    stocks.addEventListener('pointerleave', release);
  }

  const follow = document.querySelector('.author__urls-wrapper button');
  if (follow) {
    const close = initDisclosure(follow);
    // Reset the mobile disclosure when switching to the permanent sidebar.
    window.addEventListener('resize', () => {
      if (!follow.offsetWidth) close();
    });
  }

  const theme = document.getElementById('theme-toggle');
  if (theme) initTheme(theme);

  const screens = document.querySelector('.cherry-screens');
  if (screens) initScreens(screens);

  const bar = document.querySelector('.site-progress');
  if (bar) initProgress(bar);

  for (const image of document.querySelectorAll('img[data-resilient-image]')) {
    function showFallback() {
      // A CDN can reject a thumbnail while the original still works.
      if (image.srcset && image.currentSrc !== image.src) {
        image.removeAttribute('srcset');
      } else {
        image.hidden = true;
      }
    }

    image.addEventListener('error', showFallback);
    if (image.complete && !image.naturalWidth) showFallback();
  }
}());
