import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from '../static/js/util.js';
import { SOVEREIGN } from '../static/js/sovereign.js';

/* Creates one editable entry for every sovereign state, from the Norway
   template. Existing articles are never overwritten, so this is safe to rerun
   after a country is written. Flags and the eight placeholder images are added
   by scripts/add-country-assets.mjs. */

const root = new URL('../', import.meta.url);
const rootPath = fileURLToPath(root);
const geography = JSON.parse(await readFile(new URL('static/data/countries-50m.geojson', root)));
const template = await readFile(new URL('countries/Norway/norway.md', root), 'utf8');
const body = template.slice(template.indexOf('<div class="ct-rail"'));
const seen = new Set(['norway']);
let created = 0;

for (const feature of geography.features) {
  const p = feature.properties;
  if (!SOVEREIGN.has(p.NAME)) continue;
  const name = p.NAME_LONG || p.ADMIN || p.NAME;
  const slug = normalize(name).replaceAll(' ', '-');
  if (seen.has(slug)) {
    if (p.NAME === 'Norway') continue;
    throw new Error(`Duplicate country slug: ${slug}`);
  }
  seen.add(slug);
  const dir = join(rootPath, 'countries', name);
  const target = join(dir, `${slug}.md`);
  if (existsSync(target)) continue;

  const quote = (value) => JSON.stringify(String(value));
  const aliases = [...new Set([
    p.NAME,
    p.ADMIN,
    p.NAME_LONG,
    p.NAME_SORT,
    p.FORMAL_EN,
    p.NAME_CIAWF,
  ].filter((value) => value && value !== name && !value.includes(',')))];
  const code =
    p.ISO_A2_EH && p.ISO_A2_EH !== '-99'
      ? p.ISO_A2_EH
      : p.ISO_A2 && p.ISO_A2 !== '-99'
        ? p.ISO_A2
        : '';
  const images = Array.from({ length: 8 }, (_, index) =>
    `${String(index + 1).padStart(2, '0')}.svg`,
  );

  let page = body
    .replaceAll('data-country="norway"', `data-country="${slug}"`)
    .replace('# Norway / Norge', `# ${name}`)
    .replace(/<dd>[\s\S]*?<\/dd>/g, '<dd>—</dd>');

  const front = [
    '---',
    `title: ${quote(name)}`,
    `slug: ${slug}`,
    `description: ${quote(`An unfinished Catlas entry for ${name}.`)}`,
    `country: ${quote(name)}`,
    `code: ${code}`,
    `aliases: [${aliases.map(quote).join(', ')}]`,
    code ? `flag: ${quote(`${code.toLowerCase()}.svg`)}` : null,
    'images:',
    ...images.map((image) => `  - ${image}`),
    '---',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');

  await mkdir(dir, { recursive: true });
  await writeFile(target, `${front}\n${page}`, { flag: 'wx' });
  created++;
}

console.log(`Created ${created} country templates; preserved existing articles.`);
