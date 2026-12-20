(function () {
  'use strict';

  const root = document.documentElement;
  const button = document.getElementById('theme-toggle');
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
    let stored = localOverride;
    try { stored = localStorage.getItem('theme'); } catch (e) {}
    selected = stored === 'dark' || stored === 'light'
      ? stored : (system.matches ? 'dark' : 'light');
    applyTheme();
  }

  button.addEventListener('click', function (event) {
    selected = selected === 'dark' ? 'light' : 'dark';
    localOverride = selected;
    try { localStorage.setItem('theme', selected); } catch (e) {}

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
    if (event.key === 'theme' || event.key === null) syncTheme();
  });
  if (system.addEventListener) system.addEventListener('change', syncTheme);
  else system.addListener(syncTheme);
  applyTheme();
}());
