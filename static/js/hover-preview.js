import { clamp, el, prefersReducedMotion, siteURL } from './util.js';

/* Cursor-side country image preview for the main page globe.

   Shows one randomly chosen image from the hovered country's 8 gallery images
   after the cursor settles. Switching countries fades the current card out
   before the next image fades in; rapid cursor sweeps or wheel scrolls across
   many countries suppress intermediate previews completely until the cursor
   comes to rest. */

const DWELL_MS = 50;
const RAPID_HOP_MS = 170;
const HOP_WINDOW_MS = 450;
const RAPID_HOP_COUNT = 2;

const FAST_SPEED_PX_MS = 0.85;
const FAST_MOVE_MIN_PX = 3;
const FAST_SETTLE_MS = 120;
const WHEEL_SETTLE_MS = 140;
const OCEAN_GRACE_MS = 45;

const FADE_OUT_MS = 130;
const FOLLOW_RATE = 22;
const SNAP_THRESHOLD_PX = 0.25;

const OFFSET_X = 20;
const OFFSET_Y = 18;
const EDGE_MARGIN = 16;
const SIDE_HYSTERESIS = 48;

const DEFAULT_WIDTH = 200;
const DEFAULT_HEIGHT = 150;
const PLACEHOLDER_RE = /\/0[1-8]\.svg$/;

function defaultLoadImage(src, doc) {
  const img = doc.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  if (PLACEHOLDER_RE.test(src)) img.classList.add('is-placeholder');

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(img);
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      reject(new Error(`failed to load ${src}`));
    };

    img.addEventListener('load', () => {
      if (typeof img.decode === 'function') {
        img.decode().then(finish, finish);
      } else {
        finish();
      }
    }, { once: true });
    img.addEventListener('error', fail, { once: true });
    img.src = siteURL(src);

    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img.decode().then(finish, finish);
      } else {
        finish();
      }
    }
  });
}

export function mountHoverPreview(host, options = {}) {
  if (!host) {
    return {
      setTarget() {},
      hide() {},
      stop() {},
      getState: () => ({ state: 'hidden', shownCountry: null, desiredCountry: null }),
    };
  }

  const doc = options.document || document;
  const win = options.window || window;
  const container = options.container || doc.body;
  const nowFn = options.now || (() => performance.now());
  const randomFn = options.random || Math.random;
  const reducedMotionFn = options.prefersReducedMotion || prefersReducedMotion;
  const loadImage = options.loadImage || ((src) => defaultLoadImage(src, doc));
  const raf = options.requestAnimationFrame || ((cb) => win.requestAnimationFrame(cb));
  const caf = options.cancelAnimationFrame || ((id) => win.cancelAnimationFrame(id));

  const imgHost = el('div', { class: 'ct-hover-preview-frame' });
  const card = el(
    'div',
    { class: 'ct-hover-preview', 'aria-hidden': 'true' },
    imgHost,
  );
  container.append(card);

  // State: 'hidden' | 'visible' | 'fading-out'
  let state = 'hidden';
  let desiredFeature = null;
  let desiredCountry = null;
  let shownCountry = null;
  let readyPreview = null;
  let loadToken = 0;
  let stopped = false;

  let settleTimer = 0;
  let fadeOutTimer = 0;
  let oceanGraceTimer = 0;
  let revealFrame = 0;

  let pointerPos = null;
  let prevMovePos = null;
  let prevMoveAt = 0;
  let lastFastMoveAt = -Infinity;
  let lastWheelAt = -Infinity;
  const recentHops = [];
  const lastImageIndex = new Map();

  let sideX = 'right';
  let sideY = 'below';
  let currentX = 0;
  let currentY = 0;
  let targetX = 0;
  let targetY = 0;
  let followFrame = 0;
  let followLastAt = 0;

  function clearSettleTimer() {
    if (settleTimer) {
      win.clearTimeout(settleTimer);
      settleTimer = 0;
    }
  }

  function clearFadeOutTimer() {
    if (fadeOutTimer) {
      win.clearTimeout(fadeOutTimer);
      fadeOutTimer = 0;
    }
  }

  function clearOceanGrace() {
    if (oceanGraceTimer) {
      win.clearTimeout(oceanGraceTimer);
      oceanGraceTimer = 0;
    }
  }

  function clearRevealFrame() {
    if (revealFrame) {
      caf(revealFrame);
      revealFrame = 0;
    }
  }

  function stopFollow() {
    if (followFrame) {
      caf(followFrame);
      followFrame = 0;
    }
    followLastAt = 0;
  }

  function cardDimensions() {
    return {
      width: card.offsetWidth || DEFAULT_WIDTH,
      height: card.offsetHeight || DEFAULT_HEIGHT,
    };
  }

  function viewportSize() {
    return {
      width: win.innerWidth || doc.documentElement?.clientWidth || 1280,
      height: win.innerHeight || doc.documentElement?.clientHeight || 800,
    };
  }

  function computeTargetPosition(clientX, clientY, resetSides) {
    const { width, height } = cardDimensions();
    const { width: vw, height: vh } = viewportSize();

    if (resetSides) {
      sideX = clientX + OFFSET_X + width > vw - EDGE_MARGIN &&
        clientX - OFFSET_X - width >= EDGE_MARGIN
        ? 'left'
        : 'right';
      sideY = clientY + OFFSET_Y + height > vh - EDGE_MARGIN &&
        clientY - OFFSET_Y - height >= EDGE_MARGIN
        ? 'above'
        : 'below';
    } else {
      if (
        sideX === 'right' &&
        clientX + OFFSET_X + width > vw - EDGE_MARGIN &&
        clientX - OFFSET_X - width >= EDGE_MARGIN
      ) {
        sideX = 'left';
      } else if (
        sideX === 'left' &&
        clientX - OFFSET_X - width < EDGE_MARGIN &&
        clientX + OFFSET_X + width <= vw - EDGE_MARGIN
      ) {
        sideX = 'right';
      } else if (
        sideX === 'left' &&
        clientX + OFFSET_X + width <= vw - EDGE_MARGIN - SIDE_HYSTERESIS
      ) {
        sideX = 'right';
      }

      if (
        sideY === 'below' &&
        clientY + OFFSET_Y + height > vh - EDGE_MARGIN &&
        clientY - OFFSET_Y - height >= EDGE_MARGIN
      ) {
        sideY = 'above';
      } else if (
        sideY === 'above' &&
        clientY - OFFSET_Y - height < EDGE_MARGIN &&
        clientY + OFFSET_Y + height <= vh - EDGE_MARGIN
      ) {
        sideY = 'below';
      } else if (
        sideY === 'above' &&
        clientY + OFFSET_Y + height <= vh - EDGE_MARGIN - SIDE_HYSTERESIS
      ) {
        sideY = 'below';
      }
    }

    const rawX = sideX === 'right'
      ? clientX + OFFSET_X
      : clientX - OFFSET_X - width;
    const rawY = sideY === 'below'
      ? clientY + OFFSET_Y
      : clientY - OFFSET_Y - height;

    return {
      x: clamp(rawX, EDGE_MARGIN, Math.max(EDGE_MARGIN, vw - width - EDGE_MARGIN)),
      y: clamp(rawY, EDGE_MARGIN, Math.max(EDGE_MARGIN, vh - height - EDGE_MARGIN)),
    };
  }

  function applyTransform(x, y) {
    card.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  function snapPosition() {
    if (!pointerPos) return;
    stopFollow();
    const pos = computeTargetPosition(pointerPos.x, pointerPos.y, true);
    currentX = pos.x;
    currentY = pos.y;
    targetX = pos.x;
    targetY = pos.y;
    applyTransform(currentX, currentY);
  }

  function tickFollow(now) {
    followFrame = 0;
    if (stopped || state !== 'visible') return;
    const dt = followLastAt ? Math.min(0.05, Math.max(0.001, (now - followLastAt) / 1000)) : 0.016;
    followLastAt = now;

    const alpha = 1 - Math.exp(-FOLLOW_RATE * dt);
    currentX += (targetX - currentX) * alpha;
    currentY += (targetY - currentY) * alpha;

    if (
      Math.abs(targetX - currentX) < SNAP_THRESHOLD_PX &&
      Math.abs(targetY - currentY) < SNAP_THRESHOLD_PX
    ) {
      currentX = targetX;
      currentY = targetY;
      applyTransform(currentX, currentY);
      followLastAt = 0;
      return;
    }

    applyTransform(currentX, currentY);
    followFrame = raf(tickFollow);
  }

  function updateFollowTarget() {
    if (!pointerPos || state !== 'visible') return;
    const pos = computeTargetPosition(pointerPos.x, pointerPos.y, false);
    targetX = pos.x;
    targetY = pos.y;
    if (reducedMotionFn()) {
      currentX = targetX;
      currentY = targetY;
      applyTransform(currentX, currentY);
      return;
    }
    if (!followFrame) {
      followLastAt = nowFn();
      followFrame = raf(tickFollow);
    }
  }

  function validImages(country) {
    if (!country || !Array.isArray(country.images)) return [];
    return country.images.filter((item) => item && typeof item.src === 'string' && item.src);
  }

  function pickRandomImage(country) {
    const images = validImages(country);
    if (!images.length) return null;
    if (images.length === 1) return images[0];

    const key = country.slug || country.name;
    const previous = lastImageIndex.get(key);
    let chosen = Math.floor(clamp(randomFn(), 0, 0.999999) * images.length);
    if (previous !== undefined && chosen === previous) {
      const offset = 1 + Math.floor(clamp(randomFn(), 0, 0.999999) * (images.length - 1));
      chosen = (chosen + offset) % images.length;
    }
    lastImageIndex.set(key, chosen);
    return images[chosen];
  }

  function pruneHops(now) {
    while (recentHops.length && now - recentHops[0] > HOP_WINDOW_MS) {
      recentHops.shift();
    }
  }

  function quietRemaining(now) {
    const fastWait = lastFastMoveAt + FAST_SETTLE_MS - now;
    const wheelWait = lastWheelAt + WHEEL_SETTLE_MS - now;
    return Math.max(0, fastWait, wheelWait);
  }

  function revealReady() {
    if (stopped || state !== 'hidden' || !readyPreview) return;
    const { country, img, token } = readyPreview;
    if (token !== loadToken || country !== desiredCountry || !pointerPos) {
      readyPreview = null;
      return;
    }
    const wait = quietRemaining(nowFn());
    if (wait > 10) {
      scheduleSettle(wait);
      return;
    }
    readyPreview = null;
    clearFadeOutTimer();
    recentHops.length = 0;
    imgHost.replaceChildren(img);
    shownCountry = country;
    state = 'visible';
    snapPosition();
    // Commit opacity: 0 and the snapped position before raising .is-visible.
    void card.offsetWidth;
    card.classList.add('is-visible');
  }

  function completeFadeOut() {
    if (state !== 'fading-out') return;
    clearFadeOutTimer();
    stopFollow();
    state = 'hidden';
    shownCountry = null;
    card.classList.remove('is-visible');
    imgHost.replaceChildren();
    if (readyPreview && desiredCountry === readyPreview.country) {
      clearRevealFrame();
      revealFrame = raf(() => {
        revealFrame = 0;
        revealReady();
      });
    }
  }

  function beginFadeOut() {
    clearOceanGrace();
    if (state === 'hidden') return;
    if (state === 'fading-out') return;

    stopFollow();
    state = 'fading-out';
    card.classList.remove('is-visible');
    clearFadeOutTimer();

    if (reducedMotionFn()) {
      completeFadeOut();
      return;
    }
    fadeOutTimer = win.setTimeout(completeFadeOut, FADE_OUT_MS + 30);
  }

  function startLoading() {
    if (stopped || !desiredCountry || !pointerPos) return;
    const targetCountry = desiredCountry;
    const wait = quietRemaining(nowFn());
    if (wait > 10) {
      scheduleSettle(wait);
      return;
    }

    const image = pickRandomImage(targetCountry);
    if (!image) return;

    const token = ++loadToken;
    readyPreview = null;
    loadImage(image.src)
      .then((img) => {
        if (stopped || token !== loadToken || desiredCountry !== targetCountry) return;
        const remaining = quietRemaining(nowFn());
        if (remaining > 10) {
          readyPreview = { country: targetCountry, img, token };
          scheduleSettle(remaining);
          return;
        }
        readyPreview = { country: targetCountry, img, token };
        if (state === 'hidden') {
          revealReady();
        }
      })
      .catch(() => {
        if (token === loadToken) readyPreview = null;
      });
  }

  function scheduleSettle(delayOverride = null) {
    clearSettleTimer();
    if (stopped || !desiredCountry) return;
    const now = nowFn();
    pruneHops(now);
    const dwell = recentHops.length >= RAPID_HOP_COUNT ? RAPID_HOP_MS : DWELL_MS;
    const delay = delayOverride != null
      ? Math.max(0, delayOverride)
      : Math.max(dwell, quietRemaining(now));
    settleTimer = win.setTimeout(() => {
      settleTimer = 0;
      if (readyPreview && readyPreview.country === desiredCountry && readyPreview.token === loadToken) {
        if (state === 'hidden') revealReady();
        return;
      }
      startLoading();
    }, delay);
  }

  function setTarget({ feature = null, country = null } = {}) {
    if (stopped) return;
    const usableCountry = validImages(country).length ? country : null;
    const nextFeature = feature || usableCountry || null;
    const now = nowFn();

    if (nextFeature !== desiredFeature) {
      desiredFeature = nextFeature;
      if (nextFeature) {
        recentHops.push(now);
        pruneHops(now);
      }
    }

    if (usableCountry === desiredCountry) {
      if (usableCountry && usableCountry === shownCountry) {
        clearOceanGrace();
      }
      return;
    }

    desiredCountry = usableCountry;
    readyPreview = null;
    loadToken += 1;
    clearRevealFrame();
    clearSettleTimer();

    if (!usableCountry) {
      if (state === 'visible') {
        if (!oceanGraceTimer) {
          oceanGraceTimer = win.setTimeout(() => {
            oceanGraceTimer = 0;
            if (!desiredCountry && state === 'visible') {
              beginFadeOut();
            }
          }, OCEAN_GRACE_MS);
        }
      }
      return;
    }

    clearOceanGrace();

    if (state === 'visible') {
      if (shownCountry !== usableCountry) {
        beginFadeOut();
        scheduleSettle();
      }
      return;
    }

    scheduleSettle();
  }

  function hide() {
    if (stopped) return;
    desiredFeature = null;
    desiredCountry = null;
    readyPreview = null;
    loadToken += 1;
    clearRevealFrame();
    clearSettleTimer();
    clearOceanGrace();
    if (state === 'visible') beginFadeOut();
  }

  function onTransitionEnd(event) {
    if (event.target === card && event.propertyName === 'opacity' && state === 'fading-out') {
      completeFadeOut();
    }
  }

  function onPointerMove(event) {
    if (stopped) return;
    if (event.pointerType === 'touch') {
      pointerPos = null;
      hide();
      return;
    }

    const now = nowFn();
    const x = event.clientX;
    const y = event.clientY;
    pointerPos = { x, y };

    if (prevMovePos) {
      const dist = Math.hypot(x - prevMovePos.x, y - prevMovePos.y);
      const dt = Math.max(1, now - prevMoveAt);
      if (dist > FAST_MOVE_MIN_PX && dist / dt > FAST_SPEED_PX_MS) {
        lastFastMoveAt = now;
      }
    }
    prevMovePos = { x, y };
    prevMoveAt = now;

    if (state === 'visible') {
      updateFollowTarget();
    }
  }

  function onPointerDown() {
    prevMovePos = null;
    hide();
  }

  function onPointerLeave() {
    pointerPos = null;
    prevMovePos = null;
    hide();
  }

  function onWheel(event) {
    if (stopped) return;
    if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      pointerPos = { x: event.clientX, y: event.clientY };
    }
    lastWheelAt = nowFn();
    readyPreview = null;
    loadToken += 1;
    clearRevealFrame();
    if (state === 'visible') {
      updateFollowTarget();
    } else if (desiredCountry) {
      scheduleSettle();
    }
  }

  function onVisibilityChange() {
    if (doc.hidden) hide();
  }

  function onWindowBlur() {
    hide();
  }

  card.addEventListener('transitionend', onTransitionEnd);
  host.addEventListener('pointermove', onPointerMove, { passive: true });
  host.addEventListener('pointerdown', onPointerDown, { passive: true });
  host.addEventListener('pointerleave', onPointerLeave, { passive: true });
  host.addEventListener('wheel', onWheel, { passive: true });
  doc.addEventListener('visibilitychange', onVisibilityChange);
  win.addEventListener('blur', onWindowBlur);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearSettleTimer();
    clearFadeOutTimer();
    clearOceanGrace();
    clearRevealFrame();
    stopFollow();
    loadToken += 1;
    readyPreview = null;
    desiredCountry = null;
    desiredFeature = null;
    shownCountry = null;
    state = 'hidden';
    card.removeEventListener('transitionend', onTransitionEnd);
    host.removeEventListener('pointermove', onPointerMove);
    host.removeEventListener('pointerdown', onPointerDown);
    host.removeEventListener('pointerleave', onPointerLeave);
    host.removeEventListener('wheel', onWheel);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    win.removeEventListener('blur', onWindowBlur);
    card.remove();
  }

  return {
    setTarget,
    hide,
    stop,
    getState() {
      return {
        state,
        shownCountry,
        desiredCountry,
        pointerPos,
        targetX,
        targetY,
        card,
      };
    },
  };
}
