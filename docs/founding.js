// Founding 100 live counter. Data comes from the bot (GET /founding.json); falls back quietly.
(function () {
  var base = "https://hexguard-4uhp.onrender.com";
  var targets = document.querySelectorAll("[data-founding-left]");
  var banner = document.getElementById("founding-banner");
  if (!targets.length) return;
  fetch(base + "/founding.json", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data || data.available === false || typeof data.left !== "number") return;
      targets.forEach(function (el) {
        if (window.HGMotion) window.HGMotion.odometer(el, data.left); else el.textContent = String(data.left);
      });
      if (banner) banner.hidden = data.left <= 0;
    })
    .catch(function () {});
})();
