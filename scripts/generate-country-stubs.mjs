import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { normalize } from '../static/js/util.js';
import { SOVEREIGN } from '../static/js/sovereign.js';

const root = new URL('../', import.meta.url);
const geography = JSON.parse(await readFile(new URL('static/data/countries-50m.geojson', root)));
const template = await readFile(new URL('countries/norway.md', root), 'utf8');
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
  const target = new URL(`countries/${slug}.md`, root);
  if (existsSync(target)) continue;
  const quote = value => JSON.stringify(String(value));
  const aliases = [...new Set([p.NAME, p.ADMIN, p.NAME_LONG, p.NAME_SORT]
    .filter(value => value && value !== name && !value.includes(',')))];
  const code = p.ISO_A2 && p.ISO_A2 !== '-99' ? p.ISO_A2 : '';
  let page = body.replaceAll('data-country="norway"', `data-country="${slug}"`)
    .replace('# Norway / Norge', `# ${name}`)
    .replace(/<dd>[\s\S]*?<\/dd>/g, '<dd>—</dd>');
  // Preserve the editorial instructions, but remove Norway's example facts.
  const front = [
    '---', `title: ${quote(name)}`, `slug: ${slug}`,
    `description: ${quote(`An unfinished Catlas entry for ${name}.`)}`,
    `country: ${quote(name)}`, `code: ${code}`,
    `aliases: [${aliases.map(quote).join(', ')}]`,
    'images: []', '---', '',
  ].join('\n');
  await writeFile(target, front + '\n' + page, { flag: 'wx' });
  created++;
}
console.log(`Created ${created} country templates; preserved existing articles.`);
