// Canonical public Render origin for dashboard links.
const PUBLIC_BASE_URL = "https://hexguard-4uhp.onrender.com";

// Public UptimeRobot Status Page URL used by the footer badge and status page.
const STATUS_PAGE_URL = "https://stats.uptimerobot.com/EArcGFCPnl";

for (const link of document.querySelectorAll("[data-panel-link]")) {
  link.href = new URL("/dashboard", PUBLIC_BASE_URL).href;
}

const statusUrl = STATUS_PAGE_URL.trim();
document.querySelectorAll("[data-status-link]").forEach((link) => {
  if (!statusUrl) {
    link.hidden = true;
    return;
  }
  link.href = statusUrl;
  link.hidden = false;
});
const statusBadge = document.getElementById("status-badge");
if (statusBadge) {
  if (statusUrl) {
    statusBadge.href = statusUrl;
    statusBadge.hidden = false;
  } else {
    statusBadge.hidden = true;
  }
}
const statusPageLink = document.getElementById("status-page-link");
if (statusPageLink) {
  if (statusUrl) {
    statusPageLink.href = statusUrl;
    statusPageLink.hidden = false;
  } else {
    statusPageLink.hidden = true;
  }
}
