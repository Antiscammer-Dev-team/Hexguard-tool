import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs/promises';
import path from 'node:path';

const mode = process.env.MODE || 'release';
const rawTag = process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME || 'preview';
const tag = rawTag.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.\./g, '-');
const base = (
  process.env.PUBLIC_BASE_URL || 'https://hexdrifter0.github.io/Hexguard-Discord-Bot'
).replace(/\/$/, '');
const directory = mode === 'intro' ? 'docs/social/intro' : path.join('docs', 'social', tag);
const pattern = mode === 'intro' ? /^intro-[1-4]\.png$/ : /^slide-\d+\.jpg$/;
const files = (await fs.readdir(directory))
  .filter((file) => pattern.test(file))
  .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));

// Generated release/intro carousels have four slides; prebuilt carousels may have 2–10 (Instagram limit).
const expected = mode === 'prebuilt' ? null : 4;
if (expected ? files.length !== expected : files.length < 2 || files.length > 10) {
  throw new Error(`Unexpected number of carousel images: ${files.length}.`);
}

for (const file of files) {
  const folder = mode === 'intro' ? 'intro' : `social/${encodeURIComponent(tag)}`;
  const url = `${base}/${folder}/${file}`;
  let ready = false;

  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
      });

      if (response.status === 200) {
        ready = true;
        break;
      }
    } catch {
      // GitHub Pages may still be deploying.
    }

    await delay(10_000);
  }

  if (!ready) {
    throw new Error(`Public slide URL did not return HTTP 200: ${url}`);
  }
}
