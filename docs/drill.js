// "Run the drill": client-side simulation of an anti-nuke incident. No network calls.
// Timings follow speed.html: attacker stopped in ~1-2.5 s, channels restored in ~10 s.
(function () {
  var root = document.querySelector('[data-drill]');
  if (!root) return;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $ = function (s) {
    return root.querySelector(s);
  };
  var clock = $('[data-drill-clock]');
  var log = $('[data-drill-log]');
  var actor = $('[data-drill-actor]');
  var actorState = $('[data-drill-actor-state]');
  var runBtn = $('[data-drill-run]');
  var undoBtn = $('[data-drill-undo]');
  var resetBtn = $('[data-drill-reset]');
  var timers = [];
  var tick = null;
  var start = 0;
  var entries = [];
  var stateKey = 'admin';

  var TEXT = {
    en: {
      admin: 'Admin role',
      deleting: 'deleting channels',
      contained: 'quarantined · roles removed',
      returned: 'Admin role (given back by the owner)',
      del1: 'alex_mod deleted #announcements',
      del2: 'alex_mod deleted #rules',
      caught:
        'Hexguard: mass channel deletion. alex_mod quarantined, Admin role removed. Case posted in #hex-logs.',
      rebuild: 'Rollback: rebuilding 2 channels from the restore point…',
      restored: 'Restored #announcements and #rules with permissions and slowmode (new IDs).',
      undone: "Owner pressed Undo: alex_mod's roles were given back. The case is marked reverted.",
    },
    es: {
      admin: 'Rol de admin',
      deleting: 'borrando canales',
      contained: 'en cuarentena · roles quitados',
      returned: 'Rol de admin (devuelto por el dueño)',
      del1: 'alex_mod borró #announcements',
      del2: 'alex_mod borró #rules',
      caught:
        'Hexguard: borrado masivo de canales. alex_mod en cuarentena, rol de admin quitado. Caso publicado en #hex-logs.',
      rebuild: 'Rollback: reconstruyendo 2 canales desde el punto de restauración…',
      restored: 'Restaurados #announcements y #rules con permisos y slowmode (IDs nuevos).',
      undone: 'El dueño pulsó Deshacer: alex_mod recupera sus roles. El caso queda revertido.',
    },
  };
  function lang() {
    return document.documentElement.lang === 'es' ? 'es' : 'en';
  }
  function tr(key) {
    return TEXT[lang()][key];
  }
  function ch(name) {
    return root.querySelector('[data-ch="' + name + '"]');
  }
  function render() {
    log.textContent = '';
    entries.forEach(function (e) {
      var li = document.createElement('li');
      li.className = 'drill-line' + (e.kind ? ' is-' + e.kind : '');
      var time = document.createElement('span');
      time.className = 'drill-t';
      time.textContent = e.t.toFixed(1) + ' s';
      li.appendChild(time);
      li.appendChild(document.createTextNode(' ' + tr(e.key)));
      log.appendChild(li);
    });
    log.scrollTop = log.scrollHeight;
    actorState.textContent = tr(stateKey);
  }
  function line(t, key, kind) {
    entries.push({ t: t, key: key, kind: kind });
    render();
  }
  function setState(key) {
    stateKey = key;
    actorState.textContent = tr(key);
  }
  function setClock(t) {
    clock.textContent = 't = ' + t.toFixed(1) + ' s';
  }
  function clear() {
    timers.forEach(clearTimeout);
    timers = [];
    if (tick) cancelAnimationFrame(tick);
    tick = null;
  }
  var runLabel = null;
  function progress(t) {
    // Button-to-progress: the Run button becomes the rollback bar, then turns back.
    if (runLabel === null) runLabel = runBtn.textContent;
    runBtn.classList.add('is-progress');
    runBtn.style.setProperty('--p', String(Math.min(1, t / 10)));
    runBtn.textContent =
      (t < 1.8
        ? lang() === 'es'
          ? 'Atacando… '
          : 'Attack… '
        : lang() === 'es'
          ? 'Rollback… '
          : 'Rolling back… ') +
      t.toFixed(1) +
      ' s';
  }
  function unprogress() {
    runBtn.classList.remove('is-progress');
    runBtn.style.removeProperty('--p');
    runBtn.textContent = runBtn.getAttribute(lang() === 'es' ? 'data-es' : 'data-en') || runLabel || runBtn.textContent;
  }
  function reset() {
    clear();
    unprogress();
    entries = [];
    render();
    setClock(0);
    ['announcements', 'rules'].forEach(function (n) {
      ch(n).className = '';
    });
    actor.className = 'drill-actor';
    setState('admin');
    runBtn.disabled = false;
    undoBtn.disabled = true;
    resetBtn.hidden = true;
  }
  var steps = [
    [
      0.0,
      function () {
        ch('announcements').className = 'is-deleted';
        actor.className = 'drill-actor is-attacking';
        setState('deleting');
        line(0, 'del1', 'bad');
      },
    ],
    [
      0.6,
      function () {
        ch('rules').className = 'is-deleted';
        line(0.6, 'del2', 'bad');
      },
    ],
    [
      1.8,
      function () {
        actor.className = 'drill-actor is-contained';
        setState('contained');
        line(1.8, 'caught', 'ok');
      },
    ],
    [
      4.0,
      function () {
        line(4.0, 'rebuild');
      },
    ],
    [
      10.0,
      function () {
        ['announcements', 'rules'].forEach(function (n) {
          ch(n).className = 'is-restored';
        });
        line(10.0, 'restored', 'ok');
        undoBtn.disabled = false;
        resetBtn.hidden = false;
      },
    ],
  ];
  function run() {
    reset();
    runBtn.disabled = true;
    if (reduced) {
      steps.forEach(function (s) {
        s[1]();
      });
      setClock(10);
      return;
    }
    start = performance.now();
    var frame = function (now) {
      var t = Math.min(10, (now - start) / 1000);
      setClock(t);
      progress(t);
      if (t < 10) tick = requestAnimationFrame(frame);
      else timers.push(setTimeout(unprogress, 600));
    };
    tick = requestAnimationFrame(frame);
    steps.forEach(function (s) {
      timers.push(setTimeout(s[1], s[0] * 1000));
    });
  }
  function undo() {
    undoBtn.disabled = true;
    actor.className = 'drill-actor';
    setState('returned');
    line(10.0, 'undone', 'info');
  }
  runBtn.addEventListener('click', run);
  undoBtn.addEventListener('click', undo);
  resetBtn.addEventListener('click', reset);
  document.addEventListener('hexguard:language', render);
  render();
})();
