/* Catlas' own theme switch.
   leafpress ships an Auto / Light / Dark button, but its cycle folds an
   explicit choice back into "system" whenever that choice matches the OS
   appearance, so on a dark desktop the dark state can never be reached.
   Catlas keeps the same three states and visits all of them in order.
   The icons and the label come from leafpress' markup; the click handling
   and the storage contract are ours. */

const ORDER = ['system', 'light', 'dark'];
const STORE = 'theme';
const NAME = { system: 'Auto', light: 'Light', dark: 'Dark' };

function systemTheme() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function effective(preference) {
  return preference === 'system' ? systemTheme() : preference;
}

function readPreference() {
  const attr = document.documentElement.getAttribute('data-theme-preference');
  if (ORDER.includes(attr)) return attr;
  try {
    const stored = window.localStorage.getItem(STORE);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch (error) {
    /* Storage can be unavailable in private browsing; the attribute wins. */
  }
  return 'system';
}

function paint(preference) {
  const theme = effective(preference);
  document.documentElement.setAttribute('data-theme-preference', preference);
  document.documentElement.setAttribute('data-theme', theme);
  try {
    if (preference === 'system') window.localStorage.removeItem(STORE);
    else window.localStorage.setItem(STORE, preference);
  } catch (error) {
    /* Keep switching functional when storage is blocked. */
  }
  /* The globe, meadow and gallery repaint on this event. */
  document.dispatchEvent(
    new CustomEvent('lp:themechange', { detail: { theme } }),
  );
}

export function mountThemeToggle(nav) {
  const original = document.querySelector('.lp-theme-toggle');
  if (!original || !nav) return null;

  /* Renaming the class detaches leafpress' own button handling, and cloning
     drops the listener it already attached. */
  const button = original.cloneNode(true);
  button.classList.remove('lp-theme-toggle');
  button.classList.add('ct-theme-toggle');
  original.replaceWith(button);
  nav.append(button);

  const label = button.querySelector('.lp-nav-tool-label');

  function render() {
    const preference = readPreference();
    const next = ORDER[(ORDER.indexOf(preference) + 1) % ORDER.length];
    const caption = `Switch to ${NAME[next]} theme`;
    if (label) label.textContent = NAME[preference];
    button.setAttribute('aria-label', caption);
    button.setAttribute('title', caption);
    button.dataset.preference = preference;
    return preference;
  }

  button.addEventListener('click', () => {
    const preference = readPreference();
    const next = ORDER[(ORDER.indexOf(preference) + 1) % ORDER.length];
    paint(next);
    render();
  });

  /* The label reflects the resolved theme, so a system change has to move it. */
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const onSystem = () => {
    if (readPreference() !== 'system') return;
    paint('system');
    render();
  };
  if (media.addEventListener) media.addEventListener('change', onSystem);
  else if (media.addListener) media.addListener(onSystem);

  window.addEventListener('storage', (event) => {
    if (event.key !== STORE && event.key !== null) return;
    paint(readPreference());
    render();
  });

  render();
  return button;
}
