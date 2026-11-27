import { el, clamp, normalize, siteURL, svg, ICONS } from './util.js';

let counter = 0;

/* Country search. Mounted into the nav on every page; the navigation overlay
   mounts a second instance of the same component. */

export function mountSearch(host, countries, options = {}) {
  if (!host) return null;

  counter += 1;
  const id = `ct-search-${counter}`;
  const rows = (countries || []).map((country) => ({
    country,
    keys:
      Array.isArray(country.keys) && country.keys.length
        ? country.keys
        : [normalize(country.name)],
  }));

  const listbox = el('ul', {
    class: 'ct-search-results',
    id: `${id}-results`,
    role: 'listbox',
    'aria-label': 'Countries',
    hidden: '',
  });

  const input = el('input', {
    class: 'ct-search-input',
    type: 'search',
    placeholder: options.placeholder || 'Search a country…',
    'aria-label': options.placeholder || 'Search a country',
    autocomplete: 'off',
    spellcheck: 'false',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': listbox.id,
  });

  const root = el(
    'div',
    { class: 'ct-search', role: 'search' },
    el(
      'div',
      { class: 'ct-search-field' },
      svg(ICONS.search, 'ct-search-icon'),
      input,
      el('kbd', { class: 'ct-search-kbd', text: '⌘K' }),
    ),
    listbox,
  );

  let active = -1;
  let open = false;
  let options$ = [];

  function score(row, query) {
    let best = Infinity;
    for (const key of row.keys) {
      if (key === query) best = Math.min(best, 0);
      else if (key.startsWith(query)) best = Math.min(best, 1);
      else if (key.split(' ').some((word) => word.startsWith(query))) {
        best = Math.min(best, 2);
      } else if (key.includes(query)) best = Math.min(best, 3);
    }
    return best;
  }

  function matching() {
    const query = normalize(input.value);
    if (!query) {
      return rows
        .slice()
        .sort((a, b) => a.country.name.localeCompare(b.country.name));
    }
    return rows
      .map((row) => ({ row, rank: score(row, query) }))
      .filter((hit) => hit.rank !== Infinity)
      .sort(
        (a, b) =>
          a.rank - b.rank || a.row.country.name.localeCompare(b.row.country.name),
      )
      .map((hit) => hit.row);
  }

  function paintActive() {
    options$.forEach((option, position) => {
      const on = position === active;
      option.classList.toggle('is-active', on);
      option.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (active >= 0 && options$[active]) {
      input.setAttribute('aria-activedescendant', options$[active].id);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function render() {
    listbox.replaceChildren();
    options$ = [];
    const found = matching();

    if (!found.length) {
      listbox.append(
        el('li', {
          class: 'ct-search-empty',
          text: rows.length ? 'No country matches.' : 'No entries yet.',
        }),
      );
      active = -1;
      paintActive();
      return;
    }

    found.slice(0, 40).forEach((row, position) => {
      const option = el(
        'li',
        {
          class: 'ct-search-result',
          id: `${id}-option-${position}`,
          role: 'option',
          'aria-selected': 'false',
        },
        el('span', { class: 'ct-search-result-name', text: row.country.name }),
        row.country.native && row.country.native !== row.country.name
          ? el('span', {
              class: 'ct-search-result-native',
              text: row.country.native,
            })
          : null,
      );
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => choose(row.country));
      listbox.append(option);
      options$.push(option);
    });

    active = 0;
    paintActive();
  }

  function show() {
    if (open) return;
    open = true;
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    render();
  }

  function hide() {
    if (!open) return;
    open = false;
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function choose(country) {
    if (!country || !country.url) return;
    hide();
    window.location.assign(siteURL(country.url));
  }

  function move(step) {
    if (!open) show();
    if (!options$.length) return;
    active = (active + step + options$.length) % options$.length;
    paintActive();
    options$[active].scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('focus', () => {
    show();
  });

  input.addEventListener('input', () => {
    if (!open) show();
    else render();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = active >= 0 ? options$[active] : options$[0];
      if (option) option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hide();
      input.blur();
    } else if (event.key === 'Tab') {
      hide();
    }
  });

  root.addEventListener('focusout', (event) => {
    if (!root.contains(event.relatedTarget)) hide();
  });

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!root.contains(event.target)) hide();
    },
    true,
  );

  if (options.shortcut !== false) {
    document.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        input.focus();
        input.select();
      }
    });
  }

  host.append(root);

  return {
    root,
    input,
    focus() {
      input.focus();
      input.select();
    },
  };
}
