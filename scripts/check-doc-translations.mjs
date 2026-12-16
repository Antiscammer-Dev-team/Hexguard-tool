import { readFile } from 'node:fs/promises';
import path from 'node:path';

const docsDir = path.resolve('docs');
const requiredPages = [
  'index.html',
  'features.html',
  'guide.html',
  'commands.html',
  'dashboard.html',
  'roadmap.html',
  'community.html',
  'privacy.html',
  'terms.html',
  'legal.html',
  'changelog.html',
];
const failures = [];
const read = (file) => readFile(path.join(docsDir, file), 'utf8');
const css = await read('style.css');
const siteJs = await read('site.js');
const navPattern = /<nav id="home-navigation"[\s\S]*?<\/nav>/;
const footerPattern = /<footer class="site-footer wrap">[\s\S]*?<\/footer>/;
const homeFooterPattern = /<footer class="home-footer">[\s\S]*?<\/footer>/;
const expectedOrder = [
  'index.html#inicio',
  'index.html#funciones',
  'guide.html',
  'dashboard.html',
  'roadmap.html',
  'community.html',
  'privacy.html',
  'terms.html',
  'legal.html',
];

let expectedNav;
let expectedFooter;
for (const page of requiredPages) {
  const source = await read(page);
  const isHome = page === 'index.html';
  const nav = source.match(navPattern)?.[0];
  const footer = source.match(isHome ? homeFooterPattern : footerPattern)?.[0];
  if (!nav || !footer) {
    failures.push(page + ': page navigation or footer is missing');
    continue;
  }
  if (isHome) {
    const requiredHomeLinks = [
      'index.html#inicio',
      'index.html#funciones',
      'guide.html',
      'dashboard.html',
      'roadmap.html',
      'community.html',
      'privacy.html',
      'terms.html',
      'legal.html',
    ];
    const homeLinks = [...nav.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    for (const href of requiredHomeLinks) {
      if (!homeLinks.includes(href))
        failures.push('index.html: homepage navigation is missing ' + href);
    }
    const requiredFooterLinks = [
      'guide.html',
      'roadmap.html',
      'privacy.html',
      'terms.html',
      'legal.html',
      'changelog.html',
      'dashboard.html',
      'commands.html',
    ];
    for (const href of requiredFooterLinks) {
      if (!footer.includes('href="' + href + '"'))
        failures.push('index.html: homepage footer is missing ' + href);
    }
    if (
      !footer.includes('https://discord.gg/MTAwtMN7Fz') ||
      !footer.includes('mailto:hexguard.bot@gmail.com')
    )
      failures.push('index.html: homepage footer is missing community or support links');
  } else {
    if (expectedNav === undefined) {
      expectedNav = nav;
      expectedFooter = footer;
    } else {
      if (nav !== expectedNav)
        failures.push(page + ': navigation markup differs from the shared version');
      if (footer !== expectedFooter)
        failures.push(page + ': footer markup differs from the shared version');
    }
    const navLinks = [...nav.matchAll(/<a href="([^"]+)" data-en=/g)]
      .map((match) => match[1])
      .slice(0, expectedOrder.length);
    if (JSON.stringify(navLinks) !== JSON.stringify(expectedOrder))
      failures.push(page + ': navigation order is incorrect');
  }
  if (!source.includes('<meta name="viewport"'))
    failures.push(page + ': responsive viewport metadata is missing');
  if (!source.includes('data-title-en=') || !source.includes('data-title-es='))
    failures.push(page + ': bilingual document title is missing');
  const translationAttribute = /\bdata-(?:en|es)\s*=\s*"([^"]*)"/g;
  for (const match of source.matchAll(translationAttribute)) {
    if (/[<>]/.test(match[1]))
      failures.push(page + ': HTML markup found inside a translation attribute');
  }
}

const features = await read('features.html');
const catalog = JSON.parse(await readFile(path.resolve('src/data/check-catalog.json'), 'utf8'));
const cards = [
  ...features.matchAll(/<article class="feature-card" data-check-id="([^"]+)"[\s\S]*?<\/article>/g),
];
const cardIds = cards.map((match) => match[1]);
const catalogIds = catalog.map((check) => check.id);
if (cards.length !== catalog.length)
  failures.push(
    `Features must contain one card per catalog check (expected ${catalog.length}, found ${cards.length})`,
  );
if (new Set(cardIds).size !== cardIds.length)
  failures.push('Features contains duplicate check card IDs');
for (const check of catalog) {
  const card = cards.find((match) => match[1] === check.id)?.[0];
  if (!card) failures.push(`Features is missing catalog check: ${check.id}`);
  else if (!card.includes(`data-en="${check.en}"`) || !card.includes(`data-es="${check.es}"`))
    failures.push(`Feature card is missing bilingual catalog text: ${check.id}`);
}
for (const id of cardIds)
  if (!catalogIds.includes(id)) failures.push(`Feature card is not in the catalog: ${id}`);

const commandDocs = JSON.parse(await read('commands.json'));
const registeredCommands = (await import('../dist/commands.js')).commands.map((builder) =>
  builder.toJSON(),
);
if (commandDocs.length !== registeredCommands.length)
  failures.push('Command reference does not match the slash command registry count');
for (const registered of registeredCommands) {
  const doc = commandDocs.find((entry) => entry.name === registered.name);
  if (!doc) failures.push('Command reference is missing registered command: ' + registered.name);
  else {
    if (doc.nameEs !== registered.name_localizations?.['es-ES'])
      failures.push('Command reference Spanish name is out of sync: ' + registered.name);
    if (
      doc.description.en !== registered.description_localizations?.['en-US'] ||
      doc.description.es !== registered.description_localizations?.['es-ES']
    )
      failures.push('Command reference descriptions are out of sync: ' + registered.name);
    for (const option of registered.options ?? []) {
      if (option.type === 1) {
        const documentedSub = (doc.subcommands ?? []).find((item) => item.name === option.name);
        if (documentedSub && documentedSub.nameEs !== option.name_localizations?.['es-ES'])
          failures.push(
            'Command reference subcommand name is out of sync: ' +
              registered.name +
              '/' +
              option.name,
          );
        for (const nested of option.options ?? []) {
          const documentedOption = documentedSub?.options?.find(
            (item) => item.name === nested.name,
          );
          if (documentedOption && documentedOption.nameEs !== nested.name_localizations?.['es-ES'])
            failures.push(
              'Command reference nested option name is out of sync: ' +
                registered.name +
                '/' +
                option.name +
                '/' +
                nested.name,
            );
        }
      } else {
        const documentedOption = (doc.options ?? []).find((item) => item.name === option.name);
        if (documentedOption && documentedOption.nameEs !== option.name_localizations?.['es-ES'])
          failures.push(
            'Command reference option name is out of sync: ' + registered.name + '/' + option.name,
          );
      }
    }
  }
}
const commandPage = await read('commands.html');
if (
  !commandPage.includes('id="command-search"') ||
  !commandPage.includes('id="command-category"') ||
  !/src="commands\.js(?:\?[^"]*)?"/.test(commandPage)
)
  failures.push('Commands page search, category filter or renderer is missing');

const community = await read('community.html');
if ((community.match(/<article class="feature-card">/g) || []).length !== 3)
  failures.push('Community must contain exactly three cards');
if (!community.includes('https://discord.gg/MTAwtMN7Fz'))
  failures.push('Community Discord invitation is missing');
for (const page of ['guide.html', 'community.html', 'privacy.html', 'terms.html', 'legal.html']) {
  if (!(await read(page)).includes('href="mailto:hexguard.bot@gmail.com"'))
    failures.push(page + ': contact email link is missing');
}
if (!css.includes('overflow-x:clip') || !css.includes('.ambient-two'))
  failures.push('Horizontal overflow safeguards are missing');
if (
  !css.includes('.page > h1') ||
  !css.includes('.page .section-intro h2') ||
  !css.includes('background-clip:text')
)
  failures.push('Shared gradient heading accents are missing from interior pages');
if (!css.includes('fonts.googleapis.com/css2?family=Inter'))
  failures.push('Inter font is not loaded');
if (!css.includes('.top.menu-open .menu-toggle span:nth-child(1)'))
  failures.push('Hamburger-to-close animation is missing');
if (
  !siteJs.includes('document.title=title') ||
  !siteJs.includes('Cerrar navegación') ||
  !siteJs.includes('aria-current')
)
  failures.push('Language-aware titles or accessible navigation state are missing');
for (const file of ['404.html', 'robots.txt', 'sitemap.xml']) {
  try {
    await read(file);
  } catch {
    failures.push(file + ': required site file is missing');
  }
}

if (failures.length) {
  console.error('Site consistency checks failed:\n' + failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Site consistency checks passed across all eleven canonical pages.');
}
