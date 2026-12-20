(function () {
  'use strict';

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

  // This script is deferred. Leave the static, wrapping navigation in place
  // until the interactive bundle has loaded.
  document.documentElement.classList.replace('no-js', 'js');
  const nav = document.getElementById('site-nav');
  if (nav) initNav(nav);

  const follow = document.querySelector('.author__urls-wrapper button');
  if (follow) {
    const close = initDisclosure(follow);
    // Reset the mobile disclosure when switching to the permanent sidebar.
    window.addEventListener('resize', () => {
      if (!follow.offsetWidth) close();
    });
  }
}());
