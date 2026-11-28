import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { versionAssets } from './version-assets.mjs';

const root = mkdtempSync(join(tmpdir(), 'catlas-assets-'));
try {
  mkdirSync(join(root, 'static/js'), { recursive: true });
  mkdirSync(join(root, 'countries/norway'), { recursive: true });
  const write = (file, content) => writeFileSync(join(root, file), content);
  const read = file => readFileSync(join(root, file), 'utf8');
  write('style.css', '.ct-globe { color: #d8d4cb; }');
  write('static/js/catlas.js', "import { boot } from './globe.js'; boot();");
  write('static/js/globe.js', "import './util.js'; export function boot() {}");
  write('static/js/util.js', "export const root = new URL('../../', import.meta.url);");
  write('index.html', '<link rel="stylesheet" href="/Catlas/style.css"><script type="module" src="static/js/catlas.js"></script>');
  write('countries/norway/index.html', '<link rel="stylesheet" href="../../style.css"><script type="module" src="../../static/js/catlas.js"></script>');
  const first = versionAssets(root);
  assert.match(first, /^[a-f0-9]{12}$/);
  for (const page of ['index.html', 'countries/norway/index.html']) {
    assert.ok(read(page).includes(`style.${first}.css`));
    assert.ok(read(page).includes(`catlas.${first}.js`));
  }
  assert.ok(read(`static/js/catlas.${first}.js`).includes(`./globe.${first}.js`));
  assert.ok(read(`static/js/globe.${first}.js`).includes(`./util.${first}.js`));
  assert.equal(read(`static/js/util.${first}.js`), read('static/js/util.js'));
  assert.equal(read(`style.${first}.css`), read('style.css'));
  assert.equal(versionAssets(root), first, 'unchanged builds have the same release ID');
  write('static/js/globe.js', "import './util.js'; export function boot() { return true; }");
  const second = versionAssets(root);
  assert.notEqual(second, first, 'changing a dependency must invalidate the entry and stylesheet too');
  assert.ok(read('index.html').includes(`catlas.${second}.js`));
  assert.ok(read('index.html').includes(`style.${second}.css`));
  assert.ok(read(`static/js/catlas.${second}.js`).includes(`./globe.${second}.js`));
  console.log('Asset cache busting: consistent module graph, nested pages, stable unchanged builds and invalidated dependencies passed.');
} finally {
  rmSync(root, { recursive: true });
}
