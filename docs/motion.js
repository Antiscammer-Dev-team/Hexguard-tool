// Hexguard microanimations: odometer, decode, checkmark, toasts, collapse. No dependencies.
(function () {
  'use strict';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var SVGNS = 'http://www.w3.org/2000/svg';

  function odometer(el, value) {
    var text = String(value != null ? value : el.textContent);
    el.setAttribute('aria-label', text);
    if (reduce) {
      el.textContent = text;
      return;
    }
    var wrap = document.createElement('span');
    wrap.className = 'hg-odo';
    wrap.setAttribute('aria-hidden', 'true');
    var cols = [];
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (!/[0-9]/.test(ch)) {
        wrap.appendChild(document.createTextNode(ch));
        continue;
      }
      var d = document.createElement('span');
      d.className = 'hg-odo-d';
      var col = document.createElement('span');
      col.className = 'hg-odo-col';
      for (var n = 0; n <= 19; n++) {
        var s = document.createElement('span');
        s.textContent = String(n % 10);
        col.appendChild(s);
      }
      d.appendChild(col);
      wrap.appendChild(d);
      cols.push([col, 10 + Number(ch), i]);
    }
    el.textContent = '';
    el.appendChild(wrap);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        cols.forEach(function (c) {
          c[0].style.transitionDelay = c[2] * 70 + 'ms';
          c[0].style.transform = 'translateY(-' + c[1] * 1.15 + 'em)';
        });
      });
    });
  }

  function whenVisible(el, fn) {
    if (!('IntersectionObserver' in window)) return fn();
    var io = new IntersectionObserver(
      function (es) {
        if (
          es.some(function (e) {
            return e.isIntersecting;
          })
        ) {
          io.disconnect();
          fn();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(el);
  }

  function decode(root) {
    if (reduce) return;
    var glyphs = '▓▒░<>/\\#%&@$01⬡';
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode())
      if (walker.currentNode.nodeValue.trim()) nodes.push(walker.currentNode);
    var originals = nodes.map(function (n) {
      return n.nodeValue;
    });
    var total = originals.join('').length,
      start = null,
      dur = 900;
    root.classList.add('hg-decode');
    if (!root.getAttribute('aria-label'))
      root.setAttribute('aria-label', root.textContent.replace(/\s+/g, ' ').trim());
    function frame(t) {
      if (start === null) start = t;
      var p = Math.min(1, (t - start) / dur),
        shown = Math.floor(p * total),
        k = 0;
      nodes.forEach(function (n, idx) {
        var o = originals[idx],
          out = '';
        for (var i = 0; i < o.length; i++, k++)
          out += k < shown || o[i] === ' ' ? o[i] : glyphs[(Math.random() * glyphs.length) | 0];
        n.nodeValue = out;
      });
      if (p < 1) requestAnimationFrame(frame);
      else {
        nodes.forEach(function (n, i) {
          n.nodeValue = originals[i];
        });
        root.classList.remove('hg-decode');
      }
    }
    requestAnimationFrame(frame);
  }

  function check() {
    var w = document.createElement('span');
    w.className = 'hg-check';
    w.setAttribute('aria-hidden', 'true');
    var svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 28 28');
    var c = document.createElementNS(SVGNS, 'circle');
    c.setAttribute('cx', '14');
    c.setAttribute('cy', '14');
    c.setAttribute('r', '12');
    var p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', 'M8 14.5l4 4 8-9');
    svg.appendChild(c);
    svg.appendChild(p);
    w.appendChild(svg);
    return w;
  }

  var stack;
  function toast(text, kind) {
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'hg-toasts';
      stack.setAttribute('role', 'status');
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    var t = document.createElement('div');
    t.className = 'hg-toast' + (kind === 'error' ? ' error' : '');
    if (kind !== 'error') t.appendChild(check());
    t.appendChild(document.createTextNode(text));
    stack.appendChild(t);
    while (stack.children.length > 4) stack.removeChild(stack.firstChild);
    setTimeout(
      function () {
        if (reduce) return t.remove();
        t.classList.add('out');
        setTimeout(function () {
          t.remove();
        }, 260);
      },
      kind === 'error' ? 6000 : 3200,
    );
    return t;
  }

  function collapse(el) {
    return new Promise(function (resolve) {
      if (!el || !el.parentNode) return resolve();
      if (reduce) {
        el.remove();
        return resolve();
      }
      el.style.height = el.offsetHeight + 'px';
      el.classList.add('hg-collapse');
      void el.offsetHeight;
      el.classList.add('go');
      setTimeout(function () {
        el.remove();
        resolve();
      }, 320);
    });
  }

  // Save feedback: spinner only if the request takes > delay ms; pulse + check on success.
  function busy(btn, delay) {
    if (!btn) return function () {};
    var timer = setTimeout(
      function () {
        btn.classList.add('hg-busy');
        btn.setAttribute('aria-busy', 'true');
      },
      delay == null ? 400 : delay,
    );
    return function () {
      clearTimeout(timer);
      btn.classList.remove('hg-busy');
      btn.removeAttribute('aria-busy');
    };
  }
  function saved(btn) {
    if (!btn) return;
    btn.classList.remove('hg-saved');
    void btn.offsetWidth;
    btn.classList.add('hg-saved');
    var c = check();
    c.classList.add('hg-saved-check');
    btn.prepend(c);
    setTimeout(
      function () {
        btn.classList.remove('hg-saved');
        c.remove();
      },
      reduce ? 900 : 1400,
    );
  }
  // Icon swap: crossfade with scale + blur. `next` is a string or a Node.
  function swap(el, next) {
    if (!el) return;
    var apply = function () {
      if (typeof next === 'string') el.textContent = next;
      else {
        el.textContent = '';
        el.appendChild(next);
      }
    };
    if (reduce) return apply();
    el.classList.add('hg-swap', 'hg-swap-out');
    setTimeout(function () {
      apply();
      el.classList.remove('hg-swap-out');
      el.classList.add('hg-swap-in');
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          el.classList.remove('hg-swap-in');
        });
      });
    }, 140);
  }
  // Accessible confirm dialog with dimmed, blurred backdrop. Resolves true/false.
  function confirmDialog(text, opts) {
    opts = opts || {};
    var es =
      document.documentElement.lang === 'es' ||
      (function () {
        try {
          return localStorage.getItem('hexguard-language') === 'es';
        } catch (e) {
          return false;
        }
      })();
    return new Promise(function (resolve) {
      var prev = document.activeElement;
      var back = document.createElement('div');
      back.className = 'hg-dialog-backdrop';
      var box = document.createElement('div');
      box.className = 'hg-dialog' + (opts.danger ? ' danger' : '');
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-modal', 'true');
      var msg = document.createElement('p');
      msg.id = 'hg-dialog-msg-' + Date.now();
      msg.textContent = text;
      box.setAttribute('aria-describedby', msg.id);
      var row = document.createElement('div');
      row.className = 'hg-dialog-actions';
      var no = document.createElement('button');
      no.type = 'button';
      no.className = 'hg-dialog-cancel';
      no.textContent = opts.cancel || (es ? 'Cancelar' : 'Cancel');
      var yes = document.createElement('button');
      yes.type = 'button';
      yes.className = 'hg-dialog-ok';
      yes.textContent = opts.ok || (es ? 'Confirmar' : 'Confirm');
      row.appendChild(no);
      row.appendChild(yes);
      box.appendChild(msg);
      box.appendChild(row);
      back.appendChild(box);
      document.body.appendChild(back);
      document.documentElement.classList.add('hg-dialog-open');
      function close(v) {
        document.removeEventListener('keydown', key, true);
        document.documentElement.classList.remove('hg-dialog-open');
        back.classList.add('out');
        setTimeout(
          function () {
            back.remove();
          },
          reduce ? 0 : 180,
        );
        if (prev && prev.focus) prev.focus();
        resolve(v);
      }
      function key(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          close(false);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          (document.activeElement === yes ? no : yes).focus();
        }
      }
      document.addEventListener('keydown', key, true);
      no.addEventListener('click', function () {
        close(false);
      });
      yes.addEventListener('click', function () {
        close(true);
      });
      back.addEventListener('click', function (e) {
        if (e.target === back) close(false);
      });
      (opts.danger ? no : yes).focus();
    });
  }

  // Horizontal shake for a field with an error; skipped with reduced motion.
  function shake(el) {
    if (!el || reduce) return;
    el.classList.remove('hg-shake');
    void el.offsetWidth;
    el.classList.add('hg-shake');
    el.addEventListener(
      'animationend',
      function () {
        el.classList.remove('hg-shake');
      },
      { once: true },
    );
  }
  document.addEventListener(
    'invalid',
    function (e) {
      shake(e.target);
    },
    true,
  );

  window.HGMotion = {
    shake: shake,
    odometer: odometer,
    decode: decode,
    check: check,
    toast: toast,
    collapse: collapse,
    busy: busy,
    saved: saved,
    swap: swap,
    confirm: confirmDialog,
    reduced: reduce,
  };

  function init() {
    document.querySelectorAll('[data-odometer]').forEach(function (el) {
      whenVisible(el, function () {
        odometer(el);
      });
    });
    document.querySelectorAll('[data-decode]').forEach(function (el) {
      decode(el);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
