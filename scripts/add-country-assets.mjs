import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { normalize } from '../static/js/util.js';
import { SOVEREIGN } from '../static/js/sovereign.js';

/* Gives every generated country entry the assets the template expects: eight
   placeholder images (copied from Norway's) and a flag SVG from flagcdn.com.
   Existing files are kept, so a real image or flag is never overwritten. */

const root = new URL('../', import.meta.url);
const geography = JSON.parse(await readFile(new URL('static/data/countries-50m.geojson', root)));
const countries = [];

for (const feature of geography.features) {
  const p = feature.properties;
  if (!SOVEREIGN.has(p.NAME)) continue;
  const name = p.NAME_LONG || p.ADMIN || p.NAME;
  countries.push({
    slug: normalize(name).replaceAll(' ', '-'),
    code:
      p.ISO_A2_EH && p.ISO_A2_EH !== '-99'
        ? p.ISO_A2_EH
        : p.ISO_A2 && p.ISO_A2 !== '-99'
          ? p.ISO_A2
          : '',
  });
}

let images = 0;
let flags = 0;
let skippedFlags = 0;

for (const { slug } of countries) {
  const dir = new URL(`static/images/${slug}/`, root);
  await mkdir(dir, { recursive: true });
  for (let index = 1; index <= 8; index += 1) {
    const file = `${String(index).padStart(2, '0')}.svg`;
    if (existsSync(new URL(file, dir))) continue;
    await copyFile(new URL(`static/images/norway/${file}`, root), new URL(file, dir));
    images += 1;
  }
}

async function fetchFlag({ code }) {
  if (!code) return;
  const target = new URL(`static/flags/${code.toLowerCase()}.svg`, root);
  if (existsSync(target)) {
    skippedFlags += 1;
    return;
  }
  const response = await fetch(`https://flagcdn.com/${code.toLowerCase()}.svg`);
  if (!response.ok) throw new Error(`${code}: HTTP ${response.status}`);
  const svg = await response.text();
  if (!svg.trimStart().startsWith('<svg')) throw new Error(`${code}: not an SVG`);
  await writeFile(target, svg);
  flags += 1;
}

const queue = [...countries];
const workers = Array.from({ length: 8 }, async () => {
  while (queue.length) {
    const country = queue.shift();
    await fetchFlag(country);
  }
});
await Promise.all(workers);

const flagDir = new URL('static/flags/', root);
const flagBytes = (await Promise.all(
  countries.map(async ({ code }) => {
    if (!code) return 0;
    try {
      return (await stat(new URL(`${code.toLowerCase()}.svg`, flagDir))).size;
    } catch {
      return 0;
    }
  }),
)).reduce((sum, size) => sum + size, 0);

console.log(
  `Country assets: ${images} placeholder images, ${flags} flags downloaded ` +
    `(${skippedFlags} already present, ${(flagBytes / 1024).toFixed(0)} KB of flags).`,
);
