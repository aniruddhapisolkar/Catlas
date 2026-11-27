/* Shared helpers for the Catlas front-end.
   Every asset and data URL is derived from this module's own location, so the
   site keeps working whether it is served from a domain root or from the
   /Catlas/ path of a GitHub Pages project site. */

export const SITE_ROOT = new URL('../../', import.meta.url);

export function siteURL(path) {
  return new URL(path, SITE_ROOT).href;
}

export async function getJSON(path) {
  const response = await fetch(siteURL(path), { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

export function normalize(value) {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/* Tiny DOM builder: el('div', { class: 'x', text: 'hi' }, child, 'text') */
export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else node.setAttribute(key, value);
    }
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    node.append(child);
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/* Literal icon markup only: never pass data from a document through here. */
export function svg(markup, className) {
  const wrapper = document.createElement('span');
  wrapper.innerHTML = `<svg xmlns="${SVG_NS}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${markup}</svg>`;
  const node = wrapper.firstElementChild;
  if (className) node.setAttribute('class', className);
  return node;
}

export const ICONS = {
  search: '<circle cx="11" cy="11" r="6.5"></circle><line x1="16" y1="16" x2="20.5" y2="20.5"></line>',
};
