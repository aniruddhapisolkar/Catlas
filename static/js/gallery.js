import { clamp, el, prefersReducedMotion, siteURL } from './util.js';

/* The fanned gallery from component.html, rebuilt for 4:3 images: no autoplay,
   no card flipping, a tighter fan so neighbouring cards stay inside the rail.
   Only the centred card is in focus; the rest blur and drift outward. Drag or
   swipe, click a neighbour, or use the arrow keys. */

/* Spring for the fan: soft enough that a card glides into place instead of
   snapping, critically damped so it never bounces past. */
const SPRING = 40;
const DAMPING = 11.5;

const FAN = {
  spread: 0.155,
  rise: 0.03,
  tilt: 4.2,
  shrink: 0.13,
  minScale: 0.62,
  /* Out-of-focus cards drift a little further out than the resting fan would
     put them, so losing focus reads as a retreat rather than a plain fade. */
  retreat: 0.03,
  blur: 1.8,
  blurMax: 5.5,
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
  let shownIndex = 0;

  const cards = list.map((image, position_) => {
    const img = el('img', {
      src: siteURL(image.src),
      alt: image.alt || '',
      loading: position_ < 3 ? 'eager' : 'lazy',
      decoding: 'async',
    });
    /* The numbered SVGs are stand-in images; dark mode tones them down without
       touching real artwork that replaces them later. */
    if (/\/0[1-8]\.svg$/.test(image.src)) img.classList.add('is-placeholder');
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
      /* However far out the card that was pressed sits, step exactly one place
         in its direction: pressing "the next card" must never skip one. */
      if (Math.abs(position_ - position) < 0.5) return;
      go(position_ < position ? index - 1 : index + 1);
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
    /* The card nearest the centre sits on top. It used to be chosen by a
       quantised z-index, so the two overlapping centre cards swapped paint
       order in one frame and the focus pull read as a cut. */
    let nearest = 0;
    for (let i = 1; i < cards.length; i += 1) {
      if (Math.abs(i - position) < Math.abs(nearest - position)) nearest = i;
    }
    for (let i = 0; i < cards.length; i += 1) {
      const distance = i - position;
      const absolute = Math.abs(distance);
      /* Losing focus means sliding outward as well as blurring. The retreat
         saturates at one card, so the resting fan stays inside the rail while
         whichever direction a card leaves in gets the same push. */
      const retreat =
        Math.sign(distance) * Math.min(1, absolute) * width * FAN.retreat;
      const x = distance * width * FAN.spread + retreat;
      const y = Math.pow(absolute, 1.7) * width * FAN.rise;
      const rotate = distance * FAN.tilt;
      const scale = Math.max(FAN.minScale, 1 - absolute * FAN.shrink);
      /* The centred card is the only one in focus; sharpness falls away with
         distance. A little extra blur at the handoff keeps the two overlapping
         photos soft through the cross-fade, so the change reads as a focus pull
         rather than a sharp double exposure. */
      const handoffBlur = Math.exp(-Math.pow((absolute - 0.5) / 0.16, 2));
      const blur = Math.min(
        FAN.blurMax,
        FAN.blur * Math.pow(absolute, 1.15) + 1.4 * handoffBlur,
      );
      /* Neighbours stay readable much longer and fade out further from the
         centre, so the fan reads as a row of cards rather than a pulse. */
      const faded =
        absolute < 0.55 ? 1 : absolute < 3.6 ? 1 - (absolute - 0.55) / 3.05 : 0;
      /* The nearest card is on top. Hold both cards at an even blend across
         the handoff, so swapping which one is on top cannot change a frame;
         then let the incoming card become opaque again as it settles. */
      const handoffMix =
        1 - clamp((Math.abs(absolute - 0.5) - 0.05) / 0.1, 0, 1);
      const opacity = i === nearest ? 1 - 0.5 * handoffMix : faded;
      const visible = opacity > 0;
      /* Only the cards beside the focused one take a press: a card two places
         out looks like "the next one" but would step further. */
      const pressable = visible && absolute < 2.5;

      const card = cards[i];
      card.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${rotate.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      card.style.filter =
        visible && blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : '';
      card.style.opacity = opacity.toFixed(3);
      card.style.zIndex =
        i === nearest ? '1000' : String(100 - Math.round(absolute * 10));
      card.style.pointerEvents = pressable ? 'auto' : 'none';
      card.disabled = !visible;
    }
    /* The number follows the fan, so it turns over while the cards travel
       instead of jumping the moment a press lands. */
    const shown = Math.round(position);
    if (shown !== shownIndex) {
      shownIndex = shown;
      paintIndicator();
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
      let remaining = delta;
      while (remaining > 0) {
        const step = Math.min(remaining, 0.016);
        remaining -= step;
        velocity += ((index - position) * SPRING - velocity * DAMPING) * step;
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
