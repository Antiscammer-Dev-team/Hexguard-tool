import fs from 'node:fs/promises';
import path from 'node:path';

const token = process.env.IG_ACCESS_TOKEN;
const userId = process.env.IG_USER_ID;
const mode = process.env.MODE || 'release';
const tag = process.env.RELEASE_TAG || 'release';
const directory = mode === 'intro' ? 'docs/social/intro' : path.join('docs', 'social', tag);
const captionPath = path.join(directory, 'caption.txt');
const caption = (await fs.readFile(captionPath, 'utf8')).trim();
const base = (
  process.env.PUBLIC_BASE_URL || 'https://hexdrifter0.github.io/Hexguard-Discord-Bot'
).replace(/\/$/, '');

if (!token || !userId) {
  throw new Error('Instagram credentials are not configured.');
}

const files = (await fs.readdir(directory))
  .filter((file) =>
    mode === 'intro' ? /^intro-[1-4]\.png$/.test(file) : /^slide-\d+\.jpg$/.test(file),
  )
  .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));

// Generated release/intro carousels have four slides; prebuilt carousels may have 2–10 (Instagram limit).
const expected = mode === 'prebuilt' ? null : 4;
if (expected ? files.length !== expected : files.length < 2 || files.length > 10) {
  throw new Error(`Unexpected number of carousel images: ${files.length}.`);
}

const api = 'https://graph.facebook.com/v22.0';

async function post(endpoint, fields) {
  const body = new URLSearchParams({ ...fields, access_token: token });
  const response = await fetch(`${api}/${endpoint}`, {
    method: 'POST',
    body,
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok || data.error) {
    const code = data.error?.code ? ` (code ${data.error.code})` : '';
    throw new Error(
      `Instagram Graph API request failed${code}; response details intentionally omitted.`,
    );
  }

  return data;
}

async function poll(containerId) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const url = new URL(`${api}/${containerId}`);
    url.searchParams.set('fields', 'status_code');
    url.searchParams.set('access_token', token);

    const response = await fetch(url);
    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.error) {
      throw new Error('Instagram container status request failed; details omitted.');
    }
    if (data.status_code === 'FINISHED') return;
    if (['ERROR', 'EXPIRED'].includes(data.status_code)) {
      throw new Error(`Instagram container processing ended with ${data.status_code}.`);
    }

    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }

  throw new Error('Timed out waiting for Instagram media processing.');
}

const children = [];

for (const file of files) {
  const imageUrl = `${base}/social/${mode === 'intro' ? 'intro' : encodeURIComponent(tag)}/${file}`;
  const child = await post(`${userId}/media`, {
    image_url: imageUrl,
    is_carousel_item: 'true',
  });

  if (!child.id) {
    throw new Error('Instagram did not return a child container ID.');
  }

  children.push(child.id);
  await poll(child.id);
}

const parent = await post(`${userId}/media`, {
  media_type: 'CAROUSEL',
  children: children.join(','),
  caption,
});

if (!parent.id) {
  throw new Error('Instagram did not return a carousel container ID.');
}

await poll(parent.id);

const published = await post(`${userId}/media_publish`, {
  creation_id: parent.id,
});

if (!published.id) {
  throw new Error('Instagram did not confirm the published media ID.');
}

console.log('Instagram carousel published successfully.');
