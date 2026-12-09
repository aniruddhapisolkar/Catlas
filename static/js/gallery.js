import { clamp, el, prefersReducedMotion, siteURL } from './util.js';

/* 3D CoverFlow gallery for 4:3 country images: drag or swipe, click a
   neighbouring card, or use the arrow keys. */

/* Critically damped spring matching CardCoverFlow (stiffness 200, damping 28):
   brisk, fluid response with zero overshoot. */
const SPRING = 200;
const DAMPING = 28;
const SUBSTEP_SEC = 0.008;

const COVERFLOW = {
  spread: 0.215,
  depthFront: 0.11,
  depthStep: 0.25,
  tiltY: 38,
  tiltSlope: 1.9,
  shrink: 0.12,
  minScale: 0.68,
  fadeStep: 0.25,
  fadeTail: 0.75,
  /* Depth of field: each step away from the focused card adds blur, so the
     fan reads as one sharp print among receding soft ones. */
  blurStep: 2.4,
  blurMax: 11,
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
  let lastDragAt = 0;
  let suppressClickUntil = 0;
  let shownIndex = 0;
  let stopped = false;

  const cards = list.map((image, position_) => {
    const img = el('img', {
      src: siteURL(image.src),
      alt: image.alt || '',
      loading: position_ < 3 ? 'eager' : 'lazy',
      decoding: 'async',
      draggable: 'false',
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
      if (Math.abs(position_ - position) < 0.5) return;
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
      const x = distance * width * COVERFLOW.spread;
      const z =
        width *
        (COVERFLOW.depthFront -
          COVERFLOW.depthStep * Math.min(2.6, Math.pow(absolute, 0.9)));
      const rotateY =
        -COVERFLOW.tiltY * Math.tanh(distance * COVERFLOW.tiltSlope);
      const scale = Math.max(
        COVERFLOW.minScale,
        1 - absolute * COVERFLOW.shrink,
      );
      const opacity =
        absolute <= 2
          ? 1 - absolute * COVERFLOW.fadeStep
          : clamp(0.5 * (1 - (absolute - 2) / COVERFLOW.fadeTail), 0, 0.5);
      /* Defocus grows with distance, easing in softly so neighbours stay
         legible while the tail melts away. */
      const blur = Math.min(
        COVERFLOW.blurMax,
        Math.pow(absolute, 1.15) * COVERFLOW.blurStep,
      );
      const visible = opacity > 0.005;
      const pressable = visible && absolute < 2.2;

      const card = cards[i];
      card.style.transform = `translate3d(${x.toFixed(2)}px, 0px, ${z.toFixed(2)}px) rotateY(${rotateY.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      card.style.opacity = opacity.toFixed(3);
      if (blur > 0.01) card.style.filter = `blur(${blur.toFixed(2)}px)`;
      else if (card.style.filter) card.style.filter = '';
      card.style.zIndex = String(100 - Math.round(absolute * 10));
      card.style.pointerEvents = pressable ? 'auto' : 'none';
      card.disabled = !visible;
    }

    const shown = clamp(Math.round(position), 0, max);
    if (shown !== shownIndex) {
      shownIndex = shown;
      paintIndicator(shown);
    }
  }

  function paintIndicator(active = shownIndex) {
    indicator.replaceChildren(
      el('strong', { text: String(active + 1).padStart(2, '0') }),
      el('span', { class: 'ct-gallery-indicator-sep', text: '/' }),
      el('span', { text: String(cards.length).padStart(2, '0') }),
    );
    cards.forEach((card, i) => {
      card.classList.toggle('is-active', i === active);
      if (i === active) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    });
  }

  function settle() {
    position = index;
    velocity = 0;
    shownIndex = index;
    paintIndicator(index);
    render();
    frame = 0;
  }

  function animate(now) {
    if (stopped) {
      frame = 0;
      return;
    }
    if (!last) last = now;
    const delta = Math.min(0.05, Math.max(0.001, (now - last) / 1000 || 0.016));
    last = now;

    if (!dragging) {
      let remaining = delta;
      while (remaining > 0) {
        const step = Math.min(remaining, SUBSTEP_SEC);
        remaining -= step;
        velocity += ((index - position) * SPRING - velocity * DAMPING) * step;
        position += velocity * step;
      }
      if (Math.abs(index - position) < 0.001 && Math.abs(velocity) < 0.003) {
        settle();
        return;
      }
    }

    render();
    frame = requestAnimationFrame(animate);
  }

  function wake() {
    if (stopped || frame) return;
    last = 0;
    frame = requestAnimationFrame(animate);
  }

  function go(next) {
    dragging = false;
    index = clamp(next, 0, max);
    if (prefersReducedMotion()) settle();
    else wake();
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = event.clientX;
    lastX = event.clientX;
    lastDragAt = performance.now();
    startPosition = position;
    velocity = 0;
    /* No pointer capture here: capture retargets pointerup to the stage,
       which stops the card's click from firing. Dragging still works via the
       window listener below. */
    wake();
  }

  function onPointerMove(event) {
    if (!dragging) return;
    const now = performance.now();
    const dx = event.clientX - startX;
    if (Math.abs(dx) > 12) moved = true;
    const span = width * 0.45 || 1;
    const raw = startPosition - dx / span;
    position =
      raw < 0 ? raw * 0.35 : raw > max ? max + (raw - max) * 0.35 : raw;
    const dt = (now - lastDragAt) / 1000;
    if (dt > 0.001 && dt < 0.08) {
      const instant = -(event.clientX - lastX) / (span * dt);
      velocity = clamp(velocity * 0.65 + instant * 0.35, -10, 10);
    } else if (dt >= 0.08) {
      velocity = 0;
    }
    lastX = event.clientX;
    lastDragAt = now;
  }

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (performance.now() - lastDragAt > 75) velocity = 0;
    if (moved) {
      suppressClickUntil = performance.now() + 260;
      go(Math.round(position + velocity * 0.14));
    }
  }

  function onKeyDown(event) {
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
  }

  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', endDrag);
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  stage.addEventListener('keydown', onKeyDown);

  let observer = null;
  const onResize = () => {
    measure();
    render();
  };
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(onResize);
    observer.observe(track);
  } else {
    window.addEventListener('resize', onResize);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    stage.removeEventListener('pointerdown', onPointerDown);
    stage.removeEventListener('pointermove', onPointerMove);
    stage.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    stage.removeEventListener('keydown', onKeyDown);
    if (observer) observer.disconnect();
    else window.removeEventListener('resize', onResize);
  }

  measure();
  paintIndicator(0);
  render();

  return {
    go,
    next: () => go(index + 1),
    previous: () => go(index - 1),
    stop,
    getState() {
      return {
        index,
        position,
        velocity,
        shownIndex,
        animating: Boolean(frame),
        cards,
      };
    },
  };
}
