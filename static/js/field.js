import { clamp, prefersReducedMotion } from './util.js';

/* The pixel meadow and the cat that lives in it.

   Everything is drawn on small canvases whose backing store is measured in
   "art pixels"; CSS stretches them over the strip and `image-rendering:
   pixelated` keeps the edges hard at any resolution. */

const CAT = {
  o: '#3a322b',
  k: '#6d5d4b',
  h: '#8a7a66',
  d: '#55483a',
  w: '#faf5ec',
  s: '#e5dac9',
  p: '#dda49c',
  e: '#221d18',
  y: '#f2c451',
};

const MEADOW = {
  grass: '#8dc25b',
  grassDark: '#74a946',
  grassDeep: '#5f8f39',
  grassLight: '#a8d375',
  blade: '#6fa340',
  soil: '#8a5f3f',
  soilDark: '#6f4a2f',
  soilLight: '#9d7150',
  stone: '#cbc5b8',
  stoneDark: '#a29a8c',
  petal: '#f8f5ea',
  pollen: '#f0c451',
  stem: '#6d9a42',
};

/* 30 x 21, sitting and facing the reader: tall pointed ears with a pink inner
   ear, a wide head with two eyes, a muzzle with whiskers, a white bib and two
   front paws split down the middle. The body is wider than the head, which is
   what stops the sprite reading as a helmet on a stick. */
const SIT = [
  '............o....o............',
  '...........opo..opo...........',
  '...........pphoohpp...........',
  '..........opphhhhppo..........',
  '..........ohhhhhhhhho.........',
  '.........okkkkkkkkkkko........',
  '.........okkkkkkkkkkko........',
  '.........okwekkkkkewko........',
  '.........okeekkkkkeeko........',
  '.........okeekkkkkeeko........',
  '.........sskwwppwwkss.........',
  '...........swwoowwks..........',
  '............owwwwwo...........',
  '...........okkkkkkko..........',
  '..........okkkwwwkkko.........',
  '..........okkwwwwwkko.........',
  '.........okkwwwwwwwkko........',
  '.........oddwwwwwwwddo........',
  '........owwwwwwowwwwwwo.......',
  '........owwwwwwowwwwwwo.......',
  '........oosooooooooosoo.......',
];

/* The same cat, asleep: the eyes close into a line and the head settles a
   little lower. Keeping one sprite means the cat never turns into another
   animal when it naps. */
function closeEyes(rows) {
  return rows.map((row, y) => {
    if (y < 7 || y > 9) return row;
    const line = row.split('');
    for (const x of [10, 11, 12, 13, 17, 18, 19, 20]) {
      if (line[x] && line[x] !== 'o') line[x] = 'k';
    }
    if (y === 8) for (const x of [11, 12, 18, 19]) line[x] = 'e';
    return line.join('');
  });
}

const SIT_BLINK = closeEyes(SIT);

const Z_GLYPH = ['#####', '...##', '..##.', '.##..', '#####'];
const SPARK_GLYPH = ['.#.', '###', '.#.'];

/* The nap outlives the page: the schedule lives in localStorage, so a reload
   or a walk to another country entry continues the same sleep instead of
   starting a new one. Only a real departure — no heartbeat for this long —
   resets it. */
const STORE_KEY = 'catlas.cat.v1';
const SLEEP_MIN = 10 * 60 * 1000;
const SLEEP_MAX = 20 * 60 * 1000;
const AWAKE_MIN = 45 * 1000;
const AWAKE_MAX = 150 * 1000;
const LEAVE_MS = 90 * 1000;
const HEARTBEAT_MS = 5 * 1000;

function randomSleep() {
  return SLEEP_MIN + Math.random() * (SLEEP_MAX - SLEEP_MIN);
}

function randomAwake() {
  return AWAKE_MIN + Math.random() * (AWAKE_MAX - AWAKE_MIN);
}

function hash(value) {
  let x = Math.imul(value | 0, 0x27d4eb2d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

function fillEllipse(context, cx, cy, rx, ry, color) {
  context.fillStyle = color;
  for (let y = -ry; y <= ry; y += 1) {
    const span = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry))));
    if (span <= 0) continue;
    context.fillRect(Math.round(cx - span), Math.round(cy + y), span * 2 + 1, 1);
  }
}

function drawGlyph(context, glyph, x, y, color, alpha) {
  context.globalAlpha = alpha;
  context.fillStyle = color;
  for (let row = 0; row < glyph.length; row += 1) {
    const line = glyph[row];
    for (let column = 0; column < line.length; column += 1) {
      if (line[column] === '#') context.fillRect(x + column, y + row, 1, 1);
    }
  }
  context.globalAlpha = 1;
}

function drawSprite(context, rows, x, y, palette, alpha = 1) {
  context.globalAlpha = alpha;
  for (let row = 0; row < rows.length; row += 1) {
    const line = rows[row];
    let run = '';
    let runStart = 0;
    for (let column = 0; column <= line.length; column += 1) {
      const character = column === line.length ? '.' : line[column];
      if (character === run) continue;
      if (run && run !== '.') {
        context.fillStyle = palette[run] || '#000000';
        context.fillRect(x + runStart, y + row, column - runStart, 1);
      }
      run = character;
      runStart = column;
    }
  }
  context.globalAlpha = 1;
}

export function mountField(root) {
  if (!root) return null;

  const ground = document.createElement('canvas');
  ground.className = 'ct-field-ground';
  ground.setAttribute('aria-hidden', 'true');
  const layer = document.createElement('canvas');
  layer.className = 'ct-field-cat';
  layer.setAttribute('aria-hidden', 'true');
  root.append(ground, layer);

  const g = ground.getContext('2d');
  const c = layer.getContext('2d');
  if (!g || !c) return null;

  const reduced = prefersReducedMotion();
  const box = {
    w: 0,
    h: 0,
    pixel: 3,
    grassTop: 0,
    soilTop: 0,
    groundY: 0,
    bedCX: 0,
    bedCY: 0,
    minX: 0,
    maxX: 0,
  };

  const cat = {
    x: 0,
    state: 'sleep',
    phase: 0,
    timer: 0,
    blink: 0,
    blinkIn: 3.4,
    hopFrom: 0,
    hopTo: 0,
    hopT: 0,
    hopTime: 0.45,
    goal: 'sit',
  };

  const schedule = { mode: 'sleep', until: 0 };

  let zzz = [];
  let sparks = [];
  let zzzTimer = 0;
  let running = false;
  let last = 0;
  let lastDraw = 0;

  const inBed = () =>
    cat.state === 'sleep' || cat.state === 'settle' || cat.state === 'wake';

  /* Schedule ----------------------------------------------------------- */

  function remember() {
    try {
      window.localStorage.setItem(
        STORE_KEY,
        JSON.stringify({
          mode: schedule.mode,
          until: schedule.until,
          seen: Date.now(),
        }),
      );
    } catch (error) {
      /* Storage can be unavailable; the cat then simply sleeps this visit. */
    }
  }

  function beginVisit() {
    let saved = null;
    try {
      const raw = window.localStorage.getItem(STORE_KEY);
      saved = raw ? JSON.parse(raw) : null;
    } catch (error) {
      saved = null;
    }

    const now = Date.now();
    if (!saved || typeof saved.until !== 'number') {
      schedule.mode = 'sleep';
      schedule.until = now + randomSleep();
    } else if (now - (saved.seen || 0) > LEAVE_MS) {
      /* They left the site and came back: a new nap starts now. */
      schedule.mode = 'sleep';
      schedule.until = now + randomSleep();
    } else if (now < saved.until) {
      schedule.mode = saved.mode === 'awake' ? 'awake' : 'sleep';
      schedule.until = saved.until;
    } else {
      /* The phase ran out while the page was closed or in the background. */
      schedule.mode = saved.mode === 'awake' ? 'sleep' : 'awake';
      schedule.until =
        now + (schedule.mode === 'sleep' ? randomSleep() : randomAwake());
    }
    remember();
  }

  function advanceSchedule(now) {
    if (now < schedule.until) return;
    schedule.mode = schedule.mode === 'sleep' ? 'awake' : 'sleep';
    schedule.until =
      now + (schedule.mode === 'sleep' ? randomSleep() : randomAwake());
    remember();
  }

  /* Layout ------------------------------------------------------------- */

  function layout() {
    const rect = root.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const pixel = clamp(Math.round(rect.height / 42), 2, 6);
    const w = Math.max(80, Math.ceil(rect.width / pixel));
    const h = Math.max(26, Math.ceil(rect.height / pixel));

    box.w = w;
    box.h = h;
    box.pixel = pixel;
    box.grassTop = Math.round(h * 0.5);
    box.soilTop = Math.round(h * 0.78);
    box.groundY = box.grassTop + 2;
    box.bedCX = Math.min(w - 24, Math.max(46, Math.round(w * 0.7)));
    box.bedCY = box.grassTop + 5;
    box.minX = Math.round(w * 0.06);
    box.maxX = Math.max(box.minX + 26, box.bedCX - SIT[0].length / 2 - 6);
    /* Assigning width or height clears the canvas, so only do it when the
       backing store actually changes — and repaint the meadow when it does. */
    let reallocated = false;
    for (const canvas of [ground, layer]) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        reallocated = true;
      }
    }

    cat.x = clamp(cat.x || box.minX + 12, box.minX, box.maxX);

    if (reallocated) {
      g.imageSmoothingEnabled = false;
      c.imageSmoothingEnabled = false;
      drawGround();
    }
    drawCat();
  }

  /* Scenery ------------------------------------------------------------ */

  function drawFlower(x, y) {
    g.fillStyle = MEADOW.stem;
    g.fillRect(x, y - 2, 1, 3);
    g.fillStyle = MEADOW.petal;
    g.fillRect(x - 1, y - 4, 3, 1);
    g.fillRect(x, y - 5, 1, 3);
    g.fillStyle = MEADOW.pollen;
    g.fillRect(x, y - 4, 1, 1);
  }

  function drawStone(x, y) {
    fillEllipse(g, x, y, 3, 2, MEADOW.stoneDark);
    fillEllipse(g, x, y - 1, 2, 1, MEADOW.stone);
  }

  function drawBed() {
    const cx = box.bedCX;
    const cy = box.bedCY;
    fillEllipse(g, cx, cy + 2, 21, 7, '#8b4638');
    fillEllipse(g, cx, cy + 1, 21, 7, '#b5604f');
    fillEllipse(g, cx, cy, 17, 5, '#874336');
    fillEllipse(g, cx, cy - 1, 16, 4, '#c67865');
    fillEllipse(g, cx - 5, cy - 2, 5, 1, '#dc9a88');
    fillEllipse(g, cx + 6, cy - 1, 3, 1, '#d99280');
  }

  /* The front lip of the bed is drawn over the cat, so a sleeping cat sits
     inside the nest instead of on top of a flat disc. */
  function drawBedFront() {
    const cx = box.bedCX;
    const cy = box.bedCY;
    for (let y = 2; y <= 7; y += 1) {
      const span = Math.round(21 * Math.sqrt(Math.max(0, 1 - (y * y) / 49)));
      if (span <= 0) continue;
      c.fillStyle = y <= 3 ? '#c97867' : '#a8564a';
      c.fillRect(Math.round(cx - span), Math.round(cy + y), span * 2 + 1, 1);
    }
    fillEllipse(c, cx - 12, cy + 4, 4, 1, '#c17a6a');
  }

  function drawGround() {
    const { w, h, grassTop, soilTop } = box;
    g.clearRect(0, 0, w, h);

    g.fillStyle = MEADOW.soil;
    g.fillRect(0, soilTop, w, h - soilTop);

    for (let y = soilTop; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const n = hash(x * 37 + y * 911);
        if (n < 0.09) {
          g.fillStyle = MEADOW.soilDark;
          g.fillRect(x, y, 1, 1);
        } else if (n > 0.955) {
          g.fillStyle = MEADOW.soilLight;
          g.fillRect(x, y, 1, 1);
        }
      }
    }

    const deepFrom = Math.round((soilTop + h) / 2);
    g.fillStyle = 'rgba(58, 38, 24, 0.16)';
    g.fillRect(0, deepFrom, w, h - deepFrom);

    g.fillStyle = MEADOW.grass;
    g.fillRect(0, grassTop, w, soilTop - grassTop);

    for (let y = grassTop; y < soilTop; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const n = hash(x * 17 + y * 613);
        if (n < 0.14) {
          g.fillStyle = MEADOW.grassDark;
          g.fillRect(x, y, 1, 1);
        } else if (n > 0.93) {
          g.fillStyle = MEADOW.grassLight;
          g.fillRect(x, y, 1, 1);
        }
      }
    }

    g.fillStyle = MEADOW.grassLight;
    g.fillRect(0, grassTop, w, 1);
    g.fillStyle = MEADOW.grassDeep;
    g.fillRect(0, soilTop - 1, w, 1);

    for (let x = 0; x < w; x += 1) {
      if (hash(x * 7 + 1) > 0.7) {
        const tall = 1 + Math.floor(hash(x * 11 + 3) * 3);
        g.fillStyle = hash(x * 5 + 9) > 0.5 ? MEADOW.blade : MEADOW.grassLight;
        g.fillRect(x, grassTop - tall, 1, tall);
      }
    }

    for (let x = 5; x < w - 5; x += 1) {
      if (hash(x * 29 + 5) > 0.972) drawFlower(x, grassTop);
    }

    for (let x = 8; x < w - 8; x += 1) {
      if (hash(x * 31 + 7) > 0.987) drawStone(x, grassTop + 2);
    }

    drawBed();
  }

  /* Cat ---------------------------------------------------------------- */

  function drawZzz() {
    for (const particle of zzz) {
      const life = particle.life / 2.6;
      if (life >= 1) continue;
      const alpha =
        life < 0.22 ? life / 0.22 : Math.max(0, 1 - (life - 0.22) / 0.78);
      drawGlyph(c, Z_GLYPH, particle.x, particle.y, '#8c8377', alpha * 0.8);
    }
  }

  function drawSparks(x, y, width) {
    const spots = [
      [-4, 1],
      [width + 1, 0],
      [width - 4, -4],
    ];
    for (const sparkle of sparks) {
      const spot = spots[sparkle.slot % spots.length];
      const alpha = Math.sin(Math.min(1, sparkle.life / 1.05) * Math.PI);
      drawGlyph(
        c,
        SPARK_GLYPH,
        x + spot[0],
        y + spot[1] - Math.round(sparkle.life * 2),
        CAT.y,
        Math.max(0, alpha),
      );
    }
  }

  function drawCat() {
    c.clearRect(0, 0, box.w, box.h);
    if (!box.w) return;

    if (inBed()) {
      const width = SIT_BLINK[0].length;
      const height = SIT_BLINK.length;
      const breathe = reduced ? 0 : Math.round(Math.sin(cat.phase * 1.2) * 0.6);
      drawSprite(
        c,
        SIT_BLINK,
        Math.round(box.bedCX - width / 2),
        Math.round(box.bedCY + 2 - height + breathe),
        CAT,
      );
      /* Only now, with the cat inside the nest, does the bed's front lip go
         over it. Drawing it while the cat stands elsewhere buried its feet. */
      drawBedFront();
      drawZzz();
      return;
    }

    const rows = cat.blink > 0 || cat.state === 'pet' ? SIT_BLINK : SIT;
    const width = rows[0].length;
    const height = rows.length;
    let lift = 0;
    if (cat.state === 'hop' && cat.hopTime > 0) {
      const t = clamp(cat.hopT / cat.hopTime, 0, 1);
      lift = -Math.sin(t * Math.PI) * 3.2;
    }
    const x = Math.round(cat.x);
    const y = Math.round(box.groundY - height + 1 + lift);

    fillEllipse(
      c,
      x + width / 2,
      box.groundY + 1,
      Math.max(3, width * 0.3),
      1,
      'rgba(74, 56, 34, 0.16)',
    );
    drawSprite(c, rows, x, y, CAT);

    if (cat.state === 'pet') drawSparks(x, y, width);
  }

  function bounds() {
    if (inBed()) {
      return {
        x: box.bedCX - SIT_BLINK[0].length / 2,
        y: box.bedCY + 2 - SIT_BLINK.length,
        w: SIT_BLINK[0].length,
        h: SIT_BLINK.length,
      };
    }
    return {
      x: cat.x,
      y: box.groundY - SIT.length + 1,
      w: SIT[0].length,
      h: SIT.length,
    };
  }

  /* Behaviour ---------------------------------------------------------- */

  function enter(state, timer = 0) {
    cat.state = state;
    cat.timer = timer;
  }

  function hopTo(target, goal) {
    const from = cat.x;
    const to = clamp(target, box.minX, box.maxX);
    if (Math.abs(to - from) < 2.5) {
      if (goal === 'settle') enter('settle', 1.1);
      else enter('sit', 2.5 + Math.random() * 5);
      return;
    }
    cat.hopFrom = from;
    cat.hopTo = to;
    cat.hopT = 0;
    cat.goal = goal;
    cat.hopTime = clamp(0.3 + Math.abs(to - from) * 0.012, 0.3, 0.62);
    enter('hop');
  }

  function bedX() {
    return clamp(box.bedCX, box.minX, box.maxX);
  }

  function goToBed() {
    const distance = bedX() - cat.x;
    hopTo(cat.x + Math.max(-46, Math.min(46, distance)), 'settle');
  }

  function awakeSpot() {
    const span = Math.max(1, box.maxX - box.minX);
    return box.minX + Math.random() * span;
  }

  /* While the cat is up it mostly sits; now and then it hops somewhere else. */
  function awakeStep() {
    const roll = Math.random();
    if (reduced || roll < 0.45) {
      enter('sit', 4 + Math.random() * 7);
    } else if (roll < 0.88) {
      hopTo(awakeSpot(), 'sit');
    } else {
      hopTo(cat.x + (Math.random() - 0.5) * 24, 'sit');
    }
  }

  function pet() {
    if (inBed()) {
      /* Stroking a sleeping cat wakes it: a short spell up, then a new nap. */
      enter('wake', 0.7);
      schedule.mode = 'awake';
      schedule.until = Date.now() + randomAwake();
      remember();
      return;
    }
    if (cat.state === 'pet' || cat.state === 'hop') return;
    enter('pet', 1.4);
    sparks = [0, 1, 2].map((slot) => ({ slot, life: slot * 0.18 }));
    zzz = [];
  }

  function update(delta) {
    cat.phase += delta;

    if (cat.state === 'sit' || cat.state === 'hop') {
      cat.blinkIn -= delta;
      if (cat.blinkIn <= 0) {
        cat.blink = 0.12;
        cat.blinkIn = 2.4 + Math.random() * 4.2;
      }
    }
    if (cat.blink > 0) cat.blink = Math.max(0, cat.blink - delta);

    switch (cat.state) {
      case 'sleep':
        if (!reduced) {
          zzzTimer -= delta;
          if (zzzTimer <= 0) {
            zzz.push({
              x: Math.round(box.bedCX + 16),
              y: Math.round(box.bedCY - 9),
              life: 0,
            });
            zzzTimer = 0.9 + Math.random() * 0.7;
          }
        }
        break;
      case 'wake':
        cat.timer -= delta;
        if (cat.timer <= 0) {
          hopTo(Math.min(awakeSpot(), bedX() - 26), 'sit');
        }
        break;
      case 'settle':
        cat.timer -= delta;
        if (cat.timer <= 0) {
          cat.x = bedX();
          enter('sleep');
          zzzTimer = 0.3;
        }
        break;
      case 'sit':
        cat.timer -= delta;
        if (cat.timer <= 0) awakeStep();
        break;
      case 'hop': {
        cat.hopT += delta;
        const t = clamp(cat.hopT / cat.hopTime, 0, 1);
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        cat.x = cat.hopFrom + (cat.hopTo - cat.hopFrom) * eased;
        if (t >= 1) {
          cat.x = cat.hopTo;
          if (cat.goal === 'settle') {
            if (Math.abs(bedX() - cat.x) > 3) goToBed();
            else enter('settle', 1.1);
          } else {
            enter('sit', 2.5 + Math.random() * 5);
          }
        }
        break;
      }
      case 'pet':
        cat.timer -= delta;
        if (cat.timer <= 0) enter('sit', 3 + Math.random() * 4);
        break;
      default:
        break;
    }

    /* The schedule is the authority: it is what survives a reload. */
    const now = Date.now();
    advanceSchedule(now);
    if (schedule.mode === 'sleep') {
      if (!inBed()) goToBed();
    } else if (cat.state === 'sleep') {
      enter('wake', 1.4);
    }

    for (const particle of zzz) {
      particle.life += delta;
      particle.y -= delta * 2.4;
    }
    zzz = zzz.filter((particle) => particle.life < 2.6);
    for (const sparkle of sparks) sparkle.life += delta;
    sparks = sparks.filter((sparkle) => sparkle.life < 1.05);
  }

  /* Interaction -------------------------------------------------------- */

  function toArtSpace(event) {
    const rect = layer.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: (event.clientX - rect.left) * (box.w / rect.width),
      y: (event.clientY - rect.top) * (box.h / rect.height),
    };
  }

  function hits(point) {
    if (!point) return false;
    const area = bounds();
    return (
      point.x >= area.x - 2 &&
      point.x <= area.x + area.w + 2 &&
      point.y >= area.y - 2 &&
      point.y <= area.y + area.h + 2
    );
  }

  layer.addEventListener('pointerdown', (event) => {
    if (hits(toArtSpace(event))) pet();
  });

  layer.addEventListener('pointermove', (event) => {
    layer.classList.toggle('is-pettable', hits(toArtSpace(event)));
  });

  layer.addEventListener('pointerleave', () => {
    layer.classList.remove('is-pettable');
  });

  /* Loop --------------------------------------------------------------- */

  function loop(now) {
    if (!running) return;
    window.requestAnimationFrame(loop);
    if (!last) last = now;
    const delta = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    update(delta);
    /* A sleeping cat barely moves; there is no reason to repaint at 60 fps. */
    if (inBed() && !reduced && now - lastDraw < 70) return;
    lastDraw = now;
    drawCat();
  }

  function start() {
    if (running || document.hidden) return;
    running = true;
    last = 0;
    window.requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      remember();
      stop();
    } else {
      start();
    }
  });

  window.addEventListener('pagehide', remember);
  window.setInterval(() => {
    if (!document.hidden) remember();
  }, HEARTBEAT_MS);

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(layout).observe(root);
  } else {
    window.addEventListener('resize', layout);
  }

  beginVisit();
  layout();
  start();

  return { start, stop, pet, schedule };
}
