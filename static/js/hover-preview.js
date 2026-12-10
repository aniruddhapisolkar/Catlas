import { clamp, prefersReducedMotion, siteURL } from './util.js';

/* Cursor-side country image preview for the main page globe.

   Shows one randomly chosen image from the hovered country's 8 gallery images
   after the cursor settles. Switching countries retires the outgoing card to
   its own gentle blur-out layer while the incoming country loads and blooms in
   immediately beside the cursor; rapid sweeps or wheel scrolls suppress
   intermediate previews completely until the cursor comes to rest. */

const DWELL_MS = 0;
const RAPID_HOP_MS = 0;
const HOP_WINDOW_MS = 280;
const RAPID_HOP_COUNT = 3;

const FAST_SPEED_PX_MS = 1.8;
const FAST_MOVE_MIN_PX = 3;
const FAST_SETTLE_MS = 0;
const WHEEL_SETTLE_MS = 0;
const OCEAN_GRACE_MS = 30;

const FADE_OUT_MS = 120;
const MAX_LEAVING_CARDS = 4;
const FOLLOW_RATE = 24;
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
      getState: () => ({
        state: 'hidden',
        shownCountry: null,
        desiredCountry: null,
        leavingCount: 0,
      }),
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

  let activeCard = null;
  const leavingCards = new Set();

  let desiredFeature = null;
  let desiredCountry = null;
  let readyPreview = null;
  let loadToken = 0;
  let stopped = false;

  let settleTimer = 0;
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

  function createCard(img) {
    const frame = doc.createElement('div');
    frame.className = 'ct-hover-preview-frame';
    frame.append(img);

    const node = doc.createElement('div');
    node.className = 'ct-hover-preview';
    node.setAttribute('aria-hidden', 'true');
    node.append(frame);
    return { node, frame };
  }

  function cardDimensions(node) {
    return {
      width: node?.offsetWidth || DEFAULT_WIDTH,
      height: node?.offsetHeight || DEFAULT_HEIGHT,
    };
  }

  function viewportSize() {
    return {
      width: win.innerWidth || doc.documentElement?.clientWidth || 1280,
      height: win.innerHeight || doc.documentElement?.clientHeight || 800,
    };
  }

  function computeTargetPosition(clientX, clientY, node, resetSides) {
    const { width, height } = cardDimensions(node);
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

  function applyTransform(node, x, y) {
    node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  function snapPosition(node) {
    if (!pointerPos || !node) return;
    stopFollow();
    const pos = computeTargetPosition(pointerPos.x, pointerPos.y, node, true);
    currentX = pos.x;
    currentY = pos.y;
    targetX = pos.x;
    targetY = pos.y;
    applyTransform(node, currentX, currentY);
  }

  function tickFollow(now) {
    followFrame = 0;
    if (stopped || !activeCard) return;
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
      applyTransform(activeCard.node, currentX, currentY);
      followLastAt = 0;
      return;
    }

    applyTransform(activeCard.node, currentX, currentY);
    followFrame = raf(tickFollow);
  }

  function updateFollowTarget() {
    if (!pointerPos || !activeCard) return;
    const pos = computeTargetPosition(pointerPos.x, pointerPos.y, activeCard.node, false);
    targetX = pos.x;
    targetY = pos.y;
    if (reducedMotionFn()) {
      currentX = targetX;
      currentY = targetY;
      applyTransform(activeCard.node, currentX, currentY);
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

  function disposeLeavingCard(card) {
    if (!leavingCards.has(card)) return;
    leavingCards.delete(card);
    if (card.fadeOutTimer) {
      win.clearTimeout(card.fadeOutTimer);
      card.fadeOutTimer = 0;
    }
    if (card.onTransitionEnd) {
      card.node.removeEventListener('transitionend', card.onTransitionEnd);
    }
    card.node.remove();
  }

  function retireActiveCard() {
    clearOceanGrace();
    clearRevealFrame();
    if (!activeCard) return;

    const card = activeCard;
    activeCard = null;
    stopFollow();

    if (!card.revealed || reducedMotionFn()) {
      card.node.remove();
      return;
    }

    while (leavingCards.size >= MAX_LEAVING_CARDS) {
      const oldest = leavingCards.values().next().value;
      if (oldest) disposeLeavingCard(oldest);
      else break;
    }

    card.node.classList.add('is-leaving');
    card.node.classList.remove('is-visible');
    card.onTransitionEnd = (event) => {
      if (event.target === card.node && event.propertyName === 'opacity') {
        disposeLeavingCard(card);
      }
    };
    card.node.addEventListener('transitionend', card.onTransitionEnd);
    card.fadeOutTimer = win.setTimeout(() => disposeLeavingCard(card), FADE_OUT_MS + 40);
    leavingCards.add(card);
  }

  function revealReady() {
    if (stopped || !readyPreview) return;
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
    if (activeCard) retireActiveCard();
    recentHops.length = 0;

    const { node, frame } = createCard(img);
    const card = {
      node,
      frame,
      country,
      revealed: false,
      fadeOutTimer: 0,
      onTransitionEnd: null,
    };
    activeCard = card;
    container.append(node);
    snapPosition(node);

    if (reducedMotionFn()) {
      card.revealed = true;
      node.classList.add('is-visible');
      return;
    }

    // Commit initial opacity: 0 and blur before raising .is-visible.
    void node.offsetWidth;
    clearRevealFrame();
    revealFrame = raf(() => {
      revealFrame = 0;
      if (stopped || activeCard !== card) return;
      card.revealed = true;
      node.classList.add('is-visible');
    });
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
        revealReady();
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
    if (delay === 0) {
      if (readyPreview && readyPreview.country === desiredCountry && readyPreview.token === loadToken) {
        revealReady();
      } else {
        startLoading();
      }
      return;
    }
    settleTimer = win.setTimeout(() => {
      settleTimer = 0;
      if (readyPreview && readyPreview.country === desiredCountry && readyPreview.token === loadToken) {
        revealReady();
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
      if (usableCountry && activeCard && activeCard.country === usableCountry) {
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
      if (activeCard) {
        if (!oceanGraceTimer) {
          oceanGraceTimer = win.setTimeout(() => {
            oceanGraceTimer = 0;
            if (!desiredCountry && activeCard) {
              retireActiveCard();
            }
          }, OCEAN_GRACE_MS);
        }
      }
      return;
    }

    clearOceanGrace();

    if (activeCard) {
      if (activeCard.country === usableCountry) return;
      retireActiveCard();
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
    if (activeCard) retireActiveCard();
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

    if (activeCard) {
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
    if (activeCard) {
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
    clearOceanGrace();
    clearRevealFrame();
    stopFollow();
    loadToken += 1;
    readyPreview = null;
    desiredCountry = null;
    desiredFeature = null;
    if (activeCard) {
      activeCard.node.remove();
      activeCard = null;
    }
    for (const card of [...leavingCards]) {
      disposeLeavingCard(card);
    }
    host.removeEventListener('pointermove', onPointerMove);
    host.removeEventListener('pointerdown', onPointerDown);
    host.removeEventListener('pointerleave', onPointerLeave);
    host.removeEventListener('wheel', onWheel);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    win.removeEventListener('blur', onWindowBlur);
  }

  function currentCardNode() {
    if (activeCard) return activeCard.node;
    let last = null;
    for (const card of leavingCards) last = card.node;
    return last;
  }

  return {
    setTarget,
    hide,
    stop,
    getState() {
      const state = activeCard
        ? 'visible'
        : leavingCards.size
          ? 'fading-out'
          : 'hidden';
      return {
        state,
        shownCountry: activeCard ? activeCard.country : null,
        desiredCountry,
        leavingCount: leavingCards.size,
        pointerPos,
        targetX,
        targetY,
        card: currentCardNode(),
      };
    },
  };
}
