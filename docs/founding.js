// Founding 100 live counter. Data comes from the bot (GET /founding.json); falls back quietly.
(function () {
  var base = "https://hexguard-4uhp.onrender.com";
  var MIN_TAKEN = 10;
  var targets = document.querySelectorAll("[data-founding-left]");
  var banner = document.getElementById("founding-banner");
  if (!targets.length) return;
  fetch(base + "/founding.json", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data || data.available === false || typeof data.left !== "number") return;
      if (banner) banner.hidden = data.left <= 0;
      // A visible "100/100 left" reads as empty: show the count only from 10 claimed spots.
      var total = typeof data.total === "number" ? data.total : 100;
      if (total - data.left < MIN_TAKEN) return;
      var counter = document.getElementById("counter");
      if (counter) counter.hidden = false;
      document.querySelectorAll("[data-founding-count]").forEach(function (el) { el.hidden = false; });
      targets.forEach(function (el) {
        if (window.HGMotion) window.HGMotion.odometer(el, data.left); else el.textContent = String(data.left);
      });
    })
    .catch(function () {});
})();
