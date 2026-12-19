// "Run the drill": client-side simulation of an anti-nuke incident. No network calls.
// Timings follow speed.html: attacker stopped in ~1-2.5 s, channels restored in ~10 s.
(function () {
  var root = document.querySelector('[data-drill]');
  if (!root) return;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $ = function (s) {
    return root.querySelector(s);
  };
  var clock = $('[data-drill-clock]'),
    log = $('[data-drill-log]'),
    actor = $('[data-drill-actor]');
  var actorState = $('[data-drill-actor-state]');
  var runBtn = $('[data-drill-run]'),
    undoBtn = $('[data-drill-undo]'),
    resetBtn = $('[data-drill-reset]');
  var timers = [],
    tick = null,
    start = 0;

  function ch(name) {
    return root.querySelector('[data-ch="' + name + '"]');
  }
  function line(t, text, kind) {
    var li = document.createElement('li');
    li.className = 'drill-line' + (kind ? ' is-' + kind : '');
    var time = document.createElement('span');
    time.className = 'drill-t';
    time.textContent = t.toFixed(1) + ' s';
    li.appendChild(time);
    li.appendChild(document.createTextNode(' ' + text));
    log.appendChild(li);
    log.scrollTop = log.scrollHeight;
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
  function reset() {
    clear();
    log.textContent = '';
    setClock(0);
    ['announcements', 'rules'].forEach(function (n) {
      ch(n).className = '';
    });
    actor.className = 'drill-actor';
    actorState.textContent = 'Admin role';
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
        actorState.textContent = 'deleting channels';
        line(0, 'alex_mod deleted #announcements', 'bad');
      },
    ],
    [
      0.6,
      function () {
        ch('rules').className = 'is-deleted';
        line(0.6, 'alex_mod deleted #rules', 'bad');
      },
    ],
    [
      1.8,
      function () {
        actor.className = 'drill-actor is-contained';
        actorState.textContent = 'quarantined · roles removed';
        line(
          1.8,
          'Hexguard: mass channel deletion. alex_mod quarantined, Admin role removed. Case posted in #hex-logs.',
          'ok',
        );
      },
    ],
    [
      4.0,
      function () {
        line(4.0, 'Rollback: rebuilding 2 channels from the restore point…');
      },
    ],
    [
      10.0,
      function () {
        ['announcements', 'rules'].forEach(function (n) {
          ch(n).className = 'is-restored';
        });
        line(
          10.0,
          'Restored #announcements and #rules with permissions and slowmode (new IDs).',
          'ok',
        );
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
      if (t < 10) tick = requestAnimationFrame(frame);
    };
    tick = requestAnimationFrame(frame);
    steps.forEach(function (s) {
      timers.push(setTimeout(s[1], s[0] * 1000));
    });
  }
  function undo() {
    undoBtn.disabled = true;
    actor.className = 'drill-actor';
    actorState.textContent = 'Admin role (given back by the owner)';
    line(
      10.0,
      "Owner pressed Undo: alex_mod's roles were given back. The case is marked reverted.",
      'info',
    );
  }
  runBtn.addEventListener('click', run);
  undoBtn.addEventListener('click', undo);
  resetBtn.addEventListener('click', reset);
})();
