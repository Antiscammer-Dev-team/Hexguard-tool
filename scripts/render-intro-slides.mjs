import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const outputDirectory = path.join('docs', 'social', 'intro');
await fs.mkdir(outputDirectory, { recursive: true });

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
const mascotData = `data:image/png;base64,${(
  await fs.readFile(path.resolve('docs/Centinel.png'))
).toString('base64')}`;
const slides = [
  {
    eyebrow: 'DISCORD SECURITY',
    heading: 'Misconfiguration is the real attack surface.',
    body: 'Dangerous @everyone permissions, overpowered roles, stale invites and forgotten webhooks create risk long before an exploit is needed.',
    number: '01',
    detail: 'KNOW WHAT IS EXPOSED',
  },
  {
    eyebrow: '31 SECURITY CHECKS',
    heading: 'See your server clearly.',
    body: 'Hexguard audits configuration, ranks findings by severity and turns dozens of settings into one clear security posture score.',
    number: '02',
    detail: 'AUDIT · SCORE · PRIORITISE',
  },
  {
    eyebrow: 'HUMAN APPROVAL',
    heading: 'No changes behind your back.',
    body: 'Every supported fix follows preview, explicit confirmation, a full audit log and one-click rollback. You stay in control.',
    number: '03',
    detail: 'PREVIEW · CONFIRM · UNDO',
  },
  {
    eyebrow: 'MEET HEXGUARD',
    heading: 'Build a safer Discord community.',
    body: 'Free and open source security posture management, with a web dashboard and an AI assistant in your DMs.',
    number: '04',
    detail: 'FREE · OPEN SOURCE · LEAST PRIVILEGE',
  },
];
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({
    viewport: { width: 1080, height: 1350 },
    deviceScaleFactor: 1,
  });

  for (const slide of slides) {
    const html = `<!doctype html>
      <html lang="en">
      <head>
        <meta charset="utf-8">
        <style>
          *{box-sizing:border-box}
          html,body{margin:0;width:1080px;height:1350px;background:#07111d;color:#effaff;font-family:Inter,Arial,sans-serif}
          body{position:relative;overflow:hidden;padding:88px 84px;background:radial-gradient(ellipse at 88% 12%,#0c5263 0,transparent 38%),linear-gradient(145deg,#07111d,#0b1b2b 62%,#07111d)}
          .grid{position:absolute;inset:0;opacity:.16;background-image:linear-gradient(#36d8e622 1px,transparent 1px),linear-gradient(90deg,#36d8e622 1px,transparent 1px);background-size:54px 54px}
          .brand{position:relative;display:flex;align-items:center;gap:18px;color:#8beeff;font-size:25px;font-weight:800;letter-spacing:8px}
          .mark{width:54px;height:54px;border:2px solid #27d5e8;display:grid;place-items:center;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);font-size:25px}
          .eyebrow{position:relative;margin-top:142px;color:#36dce9;font-size:21px;font-weight:700;letter-spacing:5px}
          h1{position:relative;max-width:870px;margin:32px 0 28px;font-size:78px;line-height:1.04;letter-spacing:-3px}
          p{position:relative;max-width:790px;color:#a9c3d2;font-size:31px;line-height:1.42}
          .rule{position:relative;margin-top:62px;width:180px;height:7px;background:linear-gradient(90deg,#20d5e5,#087f9b);border-radius:8px}
          .detail{position:relative;margin-top:30px;color:#8beeff;font-size:17px;font-weight:700;letter-spacing:4px}
          .mascot{position:absolute;right:65px;bottom:145px;width:290px;height:290px;object-fit:contain;border-radius:48px;clip-path:inset(0 round 48px);mask-image:linear-gradient(to bottom,#fff 0%,#fff 75%,transparent 100%);-webkit-mask-image:linear-gradient(to bottom,#fff 0%,#fff 75%,transparent 100%);filter:drop-shadow(0 0 35px #12bfd455) drop-shadow(0 0 60px #20d5e555)}
          .footer{position:absolute;left:84px;right:84px;bottom:70px;display:flex;justify-content:space-between;color:#608294;font-size:16px;letter-spacing:3px}
          .index{color:#43dce9}
        </style>
      </head>
      <body>
        <div class="grid"></div>
        <div class="brand"><span class="mark">H</span> HEXGUARD</div>
        <div class="eyebrow">${escapeHtml(slide.eyebrow)}</div>
        <h1>${escapeHtml(slide.heading)}</h1>
        <p>${escapeHtml(slide.body)}</p>
        <div class="rule"></div>
        <div class="detail">${escapeHtml(slide.detail)}</div>
        <img class="mascot" src="${mascotData}" alt="Centinel mascot">
        <div class="footer"><span>DISCORD SECURITY</span><span class="index">${slide.number} / 04</span></div>
      </body>
      </html>`;
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({
      path: path.join(outputDirectory, `intro-${slide.number}.png`),
      type: 'png',
    });
  }
} finally {
  await browser.close();
}
