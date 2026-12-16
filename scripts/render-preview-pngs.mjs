import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const directory = path.join('docs', 'social', 'preview');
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

  for (let index = 1; index <= 4; index += 1) {
    const name = `slide-0${index}`;
    const svg = await fs.readFile(path.join(directory, `${name}.svg`), 'utf8');
    let embedded = svg.replace('../../centinel-transparent.png', mascotData);

    await page.setContent(
      `<!doctype html><html><head><style>html,body{margin:0;width:1080px;height:1350px;overflow:hidden}</style></head><body>${embedded}</body></html>`,
      { waitUntil: 'load' },
    );
    await page.screenshot({
      path: path.join(directory, `${name}.png`),
      type: 'png',
    });
  }
} finally {
  await browser.close();
}
