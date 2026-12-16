import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const event = process.env.GITHUB_EVENT_PATH
  ? JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH, 'utf8'))
  : {};
const release = event.release ?? {};
const rawTag =
  release.tag_name || process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME || 'preview';
const tag = rawTag.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.\./g, '-');
const title = release.name || process.env.RELEASE_TITLE || tag;
const notes =
  release.body ||
  process.env.RELEASE_NOTES ||
  'Practical Discord server security auditing with focused configuration checks and human-approved fixes.';
const outDir = path.join('docs', 'social', tag);
await fs.mkdir(outDir, { recursive: true });

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char],
  );
const bullets = notes
  .split(/\n+/)
  .map((line) => line.replace(/^\s*(?:[-*+] |\d+\. )/, '').trim())
  .filter(Boolean)
  .slice(0, 5);
const slides = [
  {
    eyebrow: 'RELEASE UPDATE',
    heading: title,
    body: `Hexguard ${tag} is here. A clearer view of your Discord server's security posture.`,
    number: '01',
  },
  {
    eyebrow: 'AUDIT WITH PURPOSE',
    heading: 'See the risks that matter.',
    body:
      bullets.slice(0, 2).join(' · ') ||
      'Review risky permissions, exposed staff channels and configuration issues.',
    number: '02',
  },
  {
    eyebrow: 'SAFER BY DESIGN',
    heading: 'Human approval stays in control.',
    body:
      bullets.slice(2, 4).join(' · ') ||
      'Every fix is previewed, confirmed and reversible. Nothing changes without your approval.',
    number: '03',
  },
  {
    eyebrow: 'SECURITY, WITHOUT THE NOISE',
    heading: 'Make your next move a safer one.',
    body: 'Explore Hexguard, review the release and help build safer Discord communities.',
    number: '04',
  },
];
// Prefer the transparent mascot; retain the legacy masked asset until it is available on this branch.
const transparentMascot = path.resolve('docs/centinel-transparent.png');
const fallbackMascot = path.resolve('docs/Centinel.png');
let mascot = transparentMascot;

try {
  await fs.access(transparentMascot);
} catch {
  mascot = fallbackMascot;
}

const mascotData = `data:image/png;base64,${(await fs.readFile(mascot)).toString('base64')}`;
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({
    viewport: { width: 1080, height: 1350 },
    deviceScaleFactor: 1,
  });

  for (const slide of slides) {
    const html = `<!doctype html><html><head><meta charset='utf-8'><style>
      *{box-sizing:border-box}html,body{margin:0;width:1080px;height:1350px;background:#07111d;color:#effaff;font-family:Inter,Arial,sans-serif}
      body{position:relative;overflow:hidden;padding:92px 86px;background:radial-gradient(ellipse at 88% 12%,#0c5263 0,transparent 38%),linear-gradient(145deg,#07111d,#0b1b2b 62%,#07111d)}
      .grid{position:absolute;inset:0;opacity:.16;background-image:linear-gradient(#36d8e622 1px,transparent 1px),linear-gradient(90deg,#36d8e622 1px,transparent 1px);background-size:54px 54px}
      .brand{position:relative;display:flex;align-items:center;gap:18px;color:#8beeff;font-size:25px;font-weight:800;letter-spacing:8px}
      .mark{width:54px;height:54px;border:2px solid #27d5e8;display:grid;place-items:center;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);font-size:25px}
      .eyebrow{position:relative;margin-top:170px;color:#36dce9;font-size:22px;font-weight:700;letter-spacing:5px}
      h1{position:relative;max-width:880px;margin:35px 0 28px;font-size:88px;line-height:1.02;letter-spacing:-4px}
      p{position:relative;max-width:800px;color:#a9c3d2;font-size:34px;line-height:1.42}
      .rule{position:relative;margin-top:74px;width:180px;height:7px;background:linear-gradient(90deg,#20d5e5,#087f9b);border-radius:8px}
      .mascot{position:absolute;right:64px;bottom:130px;width:310px;height:310px;object-fit:contain;opacity:.96;-webkit-mask-image:linear-gradient(to bottom,#fff 0%,#fff 75%,transparent 100%);mask-image:linear-gradient(to bottom,#fff 0%,#fff 75%,transparent 100%);filter:drop-shadow(0 0 35px #12bfd455) drop-shadow(0 0 60px #20d5e555)}
      .footer{position:absolute;left:86px;right:86px;bottom:72px;display:flex;justify-content:space-between;color:#608294;font-size:17px;letter-spacing:3px}
      .index{color:#43dce9}
    </style></head><body><div class="grid"></div><div class="brand"><span class="mark">H</span> HEXGUARD</div><div class="eyebrow">${escapeHtml(slide.eyebrow)}</div><h1>${escapeHtml(slide.heading)}</h1><p>${escapeHtml(slide.body)}</p><div class="rule"></div><img class="mascot" src="${mascotData}" alt="Centinel mascot"><div class="footer"><span>DISCORD SECURITY · ${escapeHtml(tag)}</span><span class="index">${slide.number} / 04</span></div></body></html>`;
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({
      path: path.join(outDir, `slide-${slide.number}.jpg`),
      type: 'jpeg',
      quality: 92,
    });
  }
} finally {
  await browser.close();
}
