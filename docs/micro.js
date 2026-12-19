// Microinteractions: hold-to-confirm, magnetic CTA. Respects reduced motion; keyboard-safe.
(function () {
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var es = function () {
    return document.documentElement.lang === 'es';
  };

  // 1) Hold-to-confirm: [data-hold] buttons need a press-and-hold (pointer, Enter or Space).
  var HOLD_MS = 1200;
  document.querySelectorAll('[data-hold]').forEach(function (btn, n) {
    var hint = document.createElement('span');
    hint.className = 'sr-only';
    hint.id = 'hold-hint-' + n;
    btn.after(hint);
    btn.setAttribute('aria-describedby', ((btn.getAttribute('aria-describedby') || '') + ' ' + hint.id).trim());
    var setHint = function () {
      btn.setAttribute('data-hold-label', es() ? 'mantén pulsado' : 'hold');
      hint.textContent = es()
        ? 'Mantén pulsado (ratón, dedo, Intro o Espacio) para confirmar.'
        : 'Press and hold (mouse, finger, Enter or Space) to confirm.';
    };
    setHint();
    document.addEventListener('hexguard:language', setHint);
    btn.classList.add('hold-button');
    var progress = 0;
    var holding = false;
    var last = 0;
    var raf = 0;
    var passing = false;
    var paint = function () {
      btn.style.setProperty('--hold', progress.toFixed(3));
      btn.setAttribute('data-hold-state', progress >= 1 ? 'done' : progress > 0 ? 'filling' : 'idle');
    };
    var step = function (now) {
      var dt = now - last;
      last = now;
      // Fill while held; drain twice as fast when released early.
      progress += holding ? dt / HOLD_MS : -dt / (HOLD_MS / 2);
      progress = Math.max(0, Math.min(1, progress));
      paint();
      if (holding && progress >= 1) {
        holding = false;
        passing = true;
        btn.click();
        passing = false;
        setTimeout(function () {
          progress = 0;
          paint();
        }, 400);
        raf = 0;
        return;
      }
      if (holding || progress > 0) raf = requestAnimationFrame(step);
      else raf = 0;
    };
    var start = function () {
      if (btn.disabled || holding) return;
      holding = true;
      last = performance.now();
      if (!raf) raf = requestAnimationFrame(step);
    };
    var stop = function () {
      if (!holding) return;
      holding = false;
      last = performance.now();
      if (!raf) raf = requestAnimationFrame(step);
    };
    btn.addEventListener(
      'click',
      function (event) {
        if (passing) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
    btn.addEventListener('pointerdown', function (event) {
      if (event.button !== 0) return;
      btn.setPointerCapture && btn.setPointerCapture(event.pointerId);
      start();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (type) {
      btn.addEventListener(type, stop);
    });
    btn.addEventListener('contextmenu', function (event) {
      if (holding) event.preventDefault();
    });
    btn.addEventListener('keydown', function (event) {
      if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
        event.preventDefault();
        start();
      } else if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
    });
    btn.addEventListener('keyup', function (event) {
      if (event.key === 'Enter' || event.key === ' ') stop();
    });
    btn.addEventListener('blur', stop);
    paint();
  });

  // 3) Magnetic main CTA: desktop/fine pointer only, never with reduced motion.
  var cta = document.querySelector('[data-magnetic]');
  if (cta && !reduced && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    var label = document.createElement('span');
    label.className = 'magnetic-label';
    ['data-en', 'data-es'].forEach(function (attr) {
      if (cta.hasAttribute(attr)) {
        label.setAttribute(attr, cta.getAttribute(attr));
        cta.removeAttribute(attr);
      }
    });
    while (cta.firstChild) label.appendChild(cta.firstChild);
    cta.appendChild(label);
    cta.classList.add('is-magnetic');
    var RANGE = 90;
    var frame = 0;
    var move = function (x, y) {
      var r = cta.getBoundingClientRect();
      var cx = r.left + r.width / 2;
      var cy = r.top + r.height / 2;
      var dx = x - cx;
      var dy = y - cy;
      var inside = Math.abs(dx) < r.width / 2 + RANGE && Math.abs(dy) < r.height / 2 + RANGE;
      if (!inside) dx = dy = 0;
      var clamp = function (v, m) {
        return Math.max(-m, Math.min(m, v));
      };
      cta.style.transform = 'translate(' + clamp(dx * 0.18, 8) + 'px,' + clamp(dy * 0.25, 6) + 'px)';
      label.style.transform = 'translate(' + clamp(dx * 0.1, 5) + 'px,' + clamp(dy * 0.14, 4) + 'px)';
    };
    window.addEventListener(
      'pointermove',
      function (event) {
        if (event.pointerType !== 'mouse') return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(function () {
          move(event.clientX, event.clientY);
        });
      },
      { passive: true },
    );
    document.addEventListener('mouseleave', function () {
      move(-9999, -9999);
    });
  }
})();
