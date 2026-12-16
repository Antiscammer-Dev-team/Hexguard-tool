// Canonical public Render origin for dashboard links.
const PUBLIC_BASE_URL = "https://hexguard-4uhp.onrender.com";

// Paste the public UptimeRobot Status Page URL here when it is ready.
// Leave empty to keep the status badge hidden.
const STATUS_PAGE_URL = "";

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
