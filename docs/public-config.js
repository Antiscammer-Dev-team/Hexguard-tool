// Canonical public Render origin for dashboard links.
const PUBLIC_BASE_URL = "https://hexguard-4uhp.onrender.com";
for (const link of document.querySelectorAll("[data-panel-link]")) {
  link.href = new URL("/dashboard", PUBLIC_BASE_URL).href;
}
