(function () {
  'use strict';

  function initProgress(bar) {
    const root = document.scrollingElement || document.documentElement;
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
      range = root.scrollHeight - root.clientHeight;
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

  const bar = document.querySelector('.site-progress');
  if (bar) initProgress(bar);

  for (const image of document.querySelectorAll('img[data-resilient-image]')) {
    function showFallback() {
      image.hidden = true;
    }

    if (image.complete && !image.naturalWidth) showFallback();
    else image.addEventListener('error', showFallback, { once: true });
  }
}());
