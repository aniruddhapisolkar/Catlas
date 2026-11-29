#!/usr/bin/env node
/* Catlas content build step.

   Reads every country entry in countries/, checks it against the content
   standard, and writes static/data/countries.json for the search field, the
   globe, and the galleries.

   Run it before `leafpress build`:
     node scripts/build-content-index.mjs
     node scripts/build-content-index.mjs --strict   (fails on any warning) */

import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const countriesDir = join(root, 'countries');
const outFile = join(root, 'static', 'data', 'countries.json');
const strict = process.argv.includes('--strict');

const STANDARD = {
  images: 8,
  facts: ['People', 'Capital', 'Currency', 'Languages', 'Location'],
  sections: [
    { title: 'Geography, Landscape & Weather', min: 200, max: 400 },
    { title: 'History & Culture', min: 400, max: 500 },
    { title: 'Daily Life, Food & Lifestyle', min: 400, max: 500 },
  ],
  total: { min: 1000, max: 1400 },
};

const problems = [];

function note(file, message) {
  problems.push(`${file}: ${message}`);
}

/* leafpress turns a folder name into its URL segment: letters, numbers, dots,
   underscores and hyphens stay, each other run becomes one hyphen, and leading
   or trailing hyphens and trailing dots are dropped. */
function urlSegment(name) {
  return name
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/\.+$/g, '');
}

function scalar(value) {
  let text = String(value).trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1);
  }
  if (text === 'true') return true;
  if (text === 'false') return false;
  return text;
}

/* A deliberately small YAML subset: scalars, inline lists, and block lists. */
function parseFrontmatter(source) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(source);
  if (!match) return { data: {}, body: source };

  const data = {};
  let key = null;

  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const item = /^\s*-\s*(.*)$/.exec(line);
    if (item && key) {
      if (!Array.isArray(data[key])) data[key] = [];
      data[key].push(scalar(item[1]));
      continue;
    }

    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) continue;

    key = pair[1];
    const value = pair[2].trim();

    if (!value) {
      data[key] = [];
      continue;
    }

    if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value
        .slice(1, -1)
        .split(',')
        .map((entry) => scalar(entry))
        .filter((entry) => entry !== '');
    } else {
      data[key] = scalar(value);
    }
  }

  return { data, body: source.slice(match[0].length) };
}

function decode(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function countWords(markdown) {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .replace(/[#>*_`|~]/g, ' ')
    .replace(/-{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.split(' ').filter(Boolean).length : 0;
}

function readSections(body) {
  const sections = new Map();
  const parts = body.split(/\r?\n##\s+/);
  for (let index = 1; index < parts.length; index += 1) {
    const lines = parts[index].split(/\r?\n/);
    const title = decode(lines.shift().trim());
    sections.set(title, lines.join('\n'));
  }
  return sections;
}

function readFacts(body) {
  const labels = [];
  const pattern = /<dt[^>]*>([\s\S]*?)<\/dt>/gi;
  let match = pattern.exec(body);
  while (match) {
    labels.push(decode(match[1].replace(/<[^>]+>/g, '')).trim());
    match = pattern.exec(body);
  }
  return labels;
}

async function buildEntry(file) {
  const source = await readFile(join(countriesDir, file), 'utf8');
  const { data, body } = parseFrontmatter(source);
  const slug = String(data.slug || file.replace(/\.md$/, '')).trim();
  const dir = file.includes('/') ? file.split('/')[0] : '';
  const url = dir
    ? `countries/${urlSegment(dir)}/${slug}/`
    : `countries/${slug}/`;

  if (!data.title) note(file, 'missing `title`');
  if (!data.country) note(file, 'missing `country` (English name)');
  if (!data.images || !Array.isArray(data.images)) note(file, 'missing `images` list');

  const images = Array.isArray(data.images) ? data.images : [];
  if (images.length !== STANDARD.images) {
    note(file, `${images.length} images, expected ${STANDARD.images}`);
  }
  for (const image of images) {
    const path = join(root, 'static', 'images', slug, image);
    if (!existsSync(path)) note(file, `missing image file static/images/${slug}/${image}`);
  }

  if (data.flag) {
    if (!existsSync(join(root, 'static', 'flags', data.flag))) {
      note(file, `missing flag static/flags/${data.flag}`);
    }
  } else {
    note(file, 'missing `flag`');
  }

  const facts = readFacts(body);
  for (const field of STANDARD.facts) {
    if (!facts.includes(field)) note(file, `missing fact "${field}"`);
  }

  const sections = readSections(body);
  let total = 0;
  const counts = {};
  for (const section of STANDARD.sections) {
    const text = sections.get(section.title);
    if (text == null) {
      note(file, `missing section "${section.title}"`);
      continue;
    }
    const words = countWords(text);
    counts[section.title] = words;
    total += words;
    if (words < section.min || words > section.max) {
      note(file, `"${section.title}" is ${words} words, expected ${section.min}–${section.max}`);
    }
  }
  if (total < STANDARD.total.min || total > STANDARD.total.max) {
    note(file, `${total} words in total, expected ${STANDARD.total.min}–${STANDARD.total.max}`);
  }

  if (!/<div class="ct-rail"[^>]*data-country="([^"]+)"/.test(body)) {
    note(file, 'missing the media rail: <div class="ct-rail" data-country="…" data-gallery>');
  } else {
    const rail = /<div class="ct-rail"[^>]*data-country="([^"]+)"/.exec(body);
    if (rail && rail[1] !== slug) {
      note(file, `the media rail says data-country="${rail[1]}", expected "${slug}"`);
    }
  }

  if (!/src="(?:\.\.\/)+static\/js\/catlas\.js"/.test(body)) {
    note(file, 'missing <script type="module" src="../../static/js/catlas.js"></script> at the end');
  }

  return {
    entry: {
      slug,
      name: String(data.country || data.title || slug),
      title: String(data.title || data.country || slug),
      native: data.native ? String(data.native) : '',
      code: data.code ? String(data.code) : '',
      aliases: Array.isArray(data.aliases) ? data.aliases.map(String) : [],
      description: data.description ? String(data.description) : '',
      url,
      flag: data.flag ? `static/flags/${data.flag}` : '',
      images: images.map((image, index) => ({
        src: `static/images/${slug}/${image}`,
        alt: `${data.title || slug}, image ${index + 1}`,
      })),
    },
    report: { file, slug, images: images.length, facts: facts.length, counts, total },
  };
}

async function main() {
  if (!existsSync(countriesDir)) {
    console.error('No countries/ folder found.');
    process.exitCode = 1;
    return;
  }

  const files = [];
  for (const dirent of await readdir(countriesDir, { withFileTypes: true })) {
    if (dirent.isFile()) {
      if (dirent.name.endsWith('.md') && dirent.name !== '_index.md') {
        files.push(dirent.name);
      }
      continue;
    }
    if (!dirent.isDirectory() || dirent.name.startsWith('_')) continue;
    const inner = await readdir(join(countriesDir, dirent.name));
    for (const name of inner) {
      if (name.endsWith('.md') && name !== '_index.md') {
        files.push(`${dirent.name}/${name}`);
      }
    }
  }
  files.sort();

  const entries = [];
  const reports = [];
  const seen = new Map();

  for (const file of files) {
    const { entry, report } = await buildEntry(file);
    if (seen.has(entry.slug)) {
      note(file, `slug "${entry.slug}" is already used by ${seen.get(entry.slug)}`);
    }
    seen.set(entry.slug, file);
    entries.push(entry);
    reports.push(report);
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  await writeFile(
    outFile,
    `${JSON.stringify({ countries: entries }, null, 2)}\n`,
    'utf8',
  );

  console.log('\nCatlas content check\n');
  for (const report of reports) {
    const sections = STANDARD.sections
      .map((section) => `${report.counts[section.title] ?? 0}`)
      .join(' + ');
    console.log(
      `  ${report.file.padEnd(34)} images ${report.images}/${STANDARD.images}` +
        `   facts ${report.facts}/${STANDARD.facts.length}` +
        `   words ${report.total} (${sections})`,
    );
  }
  console.log(`\n  ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} → static/data/countries.json`);

  if (problems.length) {
    console.log(`\n  ${problems.length} thing${problems.length === 1 ? '' : 's'} to finish:\n`);
    for (const problem of problems) console.log(`   · ${problem}`);
    if (strict) {
      console.error('\n--strict: failing the build on unfinished entries.');
      process.exitCode = 1;
      return;
    }
  }
  console.log('');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
