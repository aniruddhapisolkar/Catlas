import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/* GitHub Pages may retain a previous release's files in the browser or CDN.
   Version the whole app module graph and stylesheet as one release. New HTML
   always references matching assets, even if old unversioned files are cached. */
export function versionAssets(outputDir) {
  const jsDir = join(outputDir, 'static/js');
  const names = readdirSync(jsDir).filter(name => /^[a-z][a-z0-9-]*\.js$/.test(name)).sort();
  if (!names.includes('catlas.js')) throw new Error('Catlas entry module missing from build');

  const css = readFileSync(join(outputDir, 'style.css'), 'utf8');
  const sources = new Map(names.map(name => [name, readFileSync(join(jsDir, name), 'utf8')]));
  const hash = createHash('sha256').update('catlas-assets-v1\0').update(css);
  for (const [name, content] of sources) hash.update('\0' + name + '\0' + content);
  const release = hash.digest('hex').slice(0, 12);
  const versioned = name => name.replace(/\.(js|css)$/, `.${release}.$1`);

  // Keep filenames at their original depth so import.meta.url still resolves
  // the site root correctly. Every relative import receives the same version.
  for (const [name, content] of sources) {
    const rewritten = content.replace(/(['"])\.\/([a-z][a-z0-9-]*\.js)\1/g, (_, quote, dependency) => {
      if (!sources.has(dependency)) throw new Error(`Missing module ${dependency} imported by ${name}`);
      return `${quote}./${versioned(dependency)}${quote}`;
    });
    writeFileSync(join(jsDir, versioned(name)), rewritten);
  }
  writeFileSync(join(outputDir, versioned('style.css')), css);

  let styles = 0;
  let entries = 0;
  function rewritePages(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        rewritePages(path);
      } else if (entry.name.endsWith('.html')) {
        const old = readFileSync(path, 'utf8');
        // Preserve the generator's absolute/relative paths. Only change the
        // exact Catlas filenames, not Leafpress's already hashed assets.
        const html = old
          .replace(/(<link\b[^>]*?\bhref\s*=\s*["'])((?:[^"']*\/)?)(style(?:\.[0-9a-f]{12})?\.css)(["'])/gi,
            (_, tag, prefix, file, quote) => {
              styles++;
              return tag + prefix + versioned('style.css') + quote;
            })
          .replace(/(<script\b[^>]*?\bsrc\s*=\s*["'])([^"']*?static\/js\/)(catlas(?:\.[0-9a-f]{12})?\.js)(["'])/gi,
            (_, tag, prefix, file, quote) => {
              entries++;
              return tag + prefix + versioned('catlas.js') + quote;
            });
        if (old !== html) writeFileSync(path, html);
      }
    }
  }
  rewritePages(outputDir);
  if (!styles || !entries) throw new Error('Did not find both Catlas stylesheet and entry script in generated HTML');
  console.log(`Catlas release ${release}: ${names.length} modules, ${styles} stylesheet links, ${entries} entry scripts`);
  return release;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] || '')).href) {
  versionAssets(resolve(process.argv[2] || '_site'));
}
