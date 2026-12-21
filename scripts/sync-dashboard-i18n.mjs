// Embeds docs/i18n/dashboard.<locale>.json into docs/dashboard-app.html so the
// dashboard works on both Pages and Render without an extra request.
// Edit the JSON files, then run: node scripts/sync-dashboard-i18n.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const htmlUrl = new URL('../docs/dashboard-app.html', import.meta.url);
let html = readFileSync(htmlUrl, 'utf8');
for (const code of ['en', 'es']) {
  const data = JSON.parse(
    readFileSync(new URL(`../docs/i18n/dashboard.${code}.json`, import.meta.url), 'utf8'),
  );
  const tag = `<script type="application/json" id="i18n-${code}">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
  const re = new RegExp(`<script type="application/json" id="i18n-${code}">[\\s\\S]*?</script>`);
  html = re.test(html) ? html.replace(re, tag) : html.replace('</head>', tag + '</head>');
}
writeFileSync(htmlUrl, html);
