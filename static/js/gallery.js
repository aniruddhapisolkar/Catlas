import { clamp, el, prefersReducedMotion, siteURL } from './util.js';

/* The fanned gallery from component.html, rebuilt for 4:3 images: no autoplay,
   no card flipping, a tighter fan so neighbouring cards stay inside the rail.
   Drag or swipe, click a neighbour, or use the arrow keys. */

const FAN = {
  spread: 0.155,
  rise: 0.03,
  tilt: 4.2,
  shrink: 0.13,
  minScale: 0.62,
};

export function mountGallery(host, images, options = {}) {
  if (!host) return null;

  const list = (images || []).slice(0, 8);
  if (!list.length) {
    host.append(
      el('p', {
        class: 'ct-gallery-empty',
        text: 'No images yet. Add eight files to this country’s image folder.',
      }),
    );
    return null;
  }

  const track = el('div', { class: 'ct-gallery-track' });
  const stage = el(
    'div',
    {
      class: 'ct-gallery-stage',
      tabindex: '0',
      role: 'group',
      'aria-roledescription': 'carousel',
      'aria-label': options.label || 'Country images',
    },
    track,
  );
  const indicator = el('p', { class: 'ct-gallery-indicator' });
  host.append(stage, indicator);

  let index = 0;
  let position = 0;
  let velocity = 0;
  let width = 0;
  let frame = 0;
  let last = 0;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startPosition = 0;
  let lastX = 0;
  let suppressClickUntil = 0;

  const cards = list.map((image, position_) => {
    const img = el('img', {
      src: siteURL(image.src),
      alt: image.alt || '',
      loading: position_ < 3 ? 'eager' : 'lazy',
      decoding: 'async',
    });
    const card = el(
      'button',
      {
        class: 'ct-gallery-card',
        type: 'button',
        'aria-label': `Image ${position_ + 1} of ${list.length}`,
      },
      el('span', { class: 'ct-gallery-frame' }, img),
    );
    card.addEventListener('click', (event) => {
      event.stopPropagation();
      if (performance.now() < suppressClickUntil) return;
      go(position_);
    });
    track.append(card);
    return card;
  });

  const max = cards.length - 1;

  function measure() {
    width = track.getBoundingClientRect().width || 0;
  }

  function render() {
    if (!width) return;
    for (let i = 0; i < cards.length; i += 1) {
      const distance = i - position;
      const absolute = Math.abs(distance);
      const x = distance * width * FAN.spread;
      const y = Math.pow(absolute, 1.7) * width * FAN.rise;
      const rotate = distance * FAN.tilt;
      const scale = Math.max(FAN.minScale, 1 - absolute * FAN.shrink);
      const opacity =
        absolute < 0.4 ? 1 : absolute < 2.2 ? 1 - (absolute - 0.4) * 0.24 : 0;
      const visible = opacity > 0;

      const card = cards[i];
      card.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${rotate.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      card.style.opacity = opacity.toFixed(3);
      card.style.zIndex = String(100 - Math.round(absolute * 10));
      card.style.pointerEvents = visible ? 'auto' : 'none';
      card.disabled = !visible;
    }
  }

  function paintIndicator() {
    indicator.replaceChildren(
      el('strong', { text: String(index + 1).padStart(2, '0') }),
      el('span', { class: 'ct-gallery-indicator-sep', text: '/' }),
      el('span', { text: String(cards.length).padStart(2, '0') }),
    );
    cards.forEach((card, i) => {
      card.classList.toggle('is-active', i === index);
      if (i === index) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    });
  }

  function settle() {
    position = index;
    velocity = 0;
    render();
    frame = 0;
  }

  function animate(now) {
    if (!last) last = now;
    const delta = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;

    if (!dragging) {
      /* Fixed-size sub-steps keep the spring stable on slow frames. */
      const spring = 150;
      const damping = 26;
      let remaining = delta;
      while (remaining > 0) {
        const step = Math.min(remaining, 0.016);
        remaining -= step;
        velocity += ((index - position) * spring - velocity * damping) * step;
        position += velocity * step;
      }
      if (Math.abs(index - position) < 0.001 && Math.abs(velocity) < 0.002) {
        settle();
        return;
      }
    }

    render();
    frame = requestAnimationFrame(animate);
  }

  function wake() {
    if (frame) return;
    last = 0;
    frame = requestAnimationFrame(animate);
  }

  function go(next) {
    /* A programmatic move also releases a drag that never saw its pointerup. */
    dragging = false;
    index = clamp(next, 0, max);
    paintIndicator();
    if (prefersReducedMotion()) settle();
    else wake();
  }

  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = event.clientX;
    lastX = event.clientX;
    startPosition = position;
    velocity = 0;
    /* No pointer capture here: capture retargets pointerup to the stage,
       which stops the card's click from firing. Dragging still works via the
       window listener below. */
    wake();
  });

  stage.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const dx = event.clientX - startX;
    if (Math.abs(dx) > 14) moved = true;
    const raw = startPosition - dx / (width * 0.55 || 1);
    position =
      raw < 0 ? raw * 0.35 : raw > max ? max + (raw - max) * 0.35 : raw;
    velocity = -(event.clientX - lastX) / (width * 0.55 || 1);
    lastX = event.clientX;
  });

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (moved) {
      suppressClickUntil = performance.now() + 320;
      go(Math.round(position + velocity * 0.3));
    }
  }

  stage.addEventListener('pointerup', endDrag);
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  stage.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      go(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      go(max);
    }
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      measure();
      render();
    }).observe(track);
  } else {
    window.addEventListener('resize', () => {
      measure();
      render();
    });
  }

  measure();
  paintIndicator();
  render();

  return {
    go,
    next: () => go(index + 1),
    previous: () => go(index - 1),
  };
}
