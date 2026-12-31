import { clamp, prefersReducedMotion } from './util.js';

/* The pixel meadow and the cat that lives in it.

   Everything is drawn on small canvases whose backing store is measured in
   "art pixels"; CSS stretches them over the strip and `image-rendering:
   pixelated` keeps the edges hard at any resolution. */

/* Two meadows: warm daylight, and a moonlit one with the same cat. */
const PALETTE = {
  light: {
    cat: {
      o: '#3a322b',
      k: '#6d5d4b',
      h: '#8a7a66',
      d: '#55483a',
      w: '#faf5ec',
      s: '#e5dac9',
      p: '#dda49c',
      e: '#221d18',
      y: '#f2c451',
    },
    meadow: {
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
    },
    bed: {
      rim: '#8b4638',
      outer: '#b5604f',
      inner: '#874336',
      lip: '#c67865',
      shine: '#dc9a88',
      shine2: '#d99280',
      front: '#c97867',
      frontDark: '#a8564a',
      paw: '#c17a6a',
    },
    shade: 'rgba(58, 38, 24, 0.16)',
    zzz: '#8c8377',
    catShadow: 'rgba(74, 56, 34, 0.16)',
  },
  dark: {
    cat: {
      o: '#1b1714',
      k: '#7a6a55',
      h: '#9d8b73',
      d: '#5e5041',
      w: '#efe6d6',
      s: '#c9bba7',
      p: '#d69a92',
      e: '#141210',
      y: '#f4c95d',
    },
    meadow: {
      grass: '#3d5a34',
      grassDark: '#324b2b',
      grassDeep: '#243a20',
      grassLight: '#567b46',
      blade: '#5f8749',
      soil: '#3a2b21',
      soilDark: '#2c2018',
      soilLight: '#4b392c',
      stone: '#6b655c',
      stoneDark: '#4d4841',
      petal: '#e6ddcb',
      pollen: '#e3bc5c',
      stem: '#4f7a3c',
    },
    bed: {
      rim: '#4a241f',
      outer: '#74392f',
      inner: '#43201b',
      lip: '#8f4a3c',
      shine: '#a95f4d',
      shine2: '#9c5645',
      front: '#8a4a3c',
      frontDark: '#6d352c',
      paw: '#8f5040',
    },
    shade: 'rgba(0, 0, 0, 0.24)',
    zzz: '#b3a99a',
    catShadow: 'rgba(0, 0, 0, 0.26)',
  },
};

function palette() {
  const theme = typeof document !== 'undefined'
    ? document.documentElement?.dataset?.theme
    : null;
  return theme === 'dark' ? PALETTE.dark : PALETTE.light;
}

// One small tabby, in three recognizable poses. All frames share a 24-pixel
// footprint, with deliberately aligned eyes, ears, paws and tail.
const sprite = rows => rows.map(row => row.padEnd(24, '.'));
const SIT = sprite([
  '....oo......oo',
  '...ohpo....opho',
  '...ohhpoooophho',
  '...ohhhhhhhhhho',
  '..ohhkhhhkhhhho',
  '..ohhhhhhhhhhho',
  '..ohhehhhhhehho',
  '..ohhehhhhhehho',
  '..okkkwwwwkkkko',
  '...okwwppwwkko',
  '....oswwwwsooo',
  '.....okwwwkkko...oo',
  '....ohkwwwkkkko.okho',
  '....ohkwwwwkkko.okho',
  '....okkwwwwkkkookho',
  '....okwwowwkkkookko',
  '....owwwoowwwwooooo',
  '.....oooooooooo',
]);
const SIT_BLINK = SIT.map((row, y) => y === 6
  ? row.replaceAll('e', 'h') : y === 7
    ? row.replace('hhehhhhhehh', 'heehhheehhh') : row);

const SLEEP = sprite([
  '......oo',
  '.....ohpo...oooooo',
  '....ohhhpooohhhhhkoo',
  '...ohhhhhhhhhkhhhhkko',
  '..ohhhkhhhhkhhhhhhkkko',
  '..ohheehhhkkhhhhhhkkko',
  '.okwwwhhhkkkhhhhhkkkko',
  '.okwpwwkkkwwkkkkkkkko',
  '..oswwwwwkkkkkooooooo',
  '...ooswwwwwwwwokkkko',
  '.....oooooooookkko',
  '........ooooooooo',
]);

// Profile faces right; mirror for leftward travel. A 4-frame diagonal walk
// matching SIT/SLEEP proportions, with depth-shaded far legs and tail sway.
const WALK_FRAMES = [
  sprite([
    '..............oo...oo',
    '.............ohpo.opho',
    '.oo..........ohhpoohho',
    'okho........ohhhhhhhhhho',
    '.okho.......ohhkhhkhhhho',
    '.okho.......ohhhhhhhehho',
    '..okooooooooohhhhhhhehho',
    '....ohhkhhkhhkhhhhhhwwwo',
    '...ohhhkhhkhhkhhhhhwwpwo',
    '...ohhhhhhhhhhhhhhhwwwo',
    '...okkhhhhhhkhhhhhwsso',
    '...oddo.ohho.oddo.ohho',
    '..oddo..ohho.oddo..ohho',
    '..osso..owwo.osso..owwo',
    '...oo....oo...oo....oo',
  ]),
  sprite([
    '..............oo...oo',
    '..oo.........ohpo.opho',
    '.okho........ohhpoohho',
    '.okho.......ohhhhhhhhhho',
    '..okho......ohhkhhkhhhho',
    '..okho......ohhhhhhhehho',
    '...okoooooooohhhhhhhehho',
    '....ohhkhhkhhkhhhhhhwwwo',
    '...ohhhkhhkhhkhhhhhwwpwo',
    '...ohhhhhhhhhhhhhhhwwwo',
    '...okkhhhhhhkhhhhhwsso',
    '....ohho.oddo.ohho.oddo',
    '....ohho.oddo.ohho.oddo',
    '....owwo.osso.owwo.osso',
    '.....oo...oo...oo...oo',
  ]),
  sprite([
    '..............oo...oo',
    '.............ohpo.opho',
    'oo...........ohhpoohho',
    'okho........ohhhhhhhhhho',
    'okho........ohhkhhkhhhho',
    '.okho.......ohhhhhhhehho',
    '..okooooooooohhhhhhhehho',
    '....ohhkhhkhhkhhhhhhwwwo',
    '...ohhhkhhkhhkhhhhhwwpwo',
    '...ohhhhhhhhhhhhhhhwwwo',
    '...okkhhhhhhkhhhhhwsso',
    '...ohho.oddo.ohho.oddo',
    '..ohho..oddo.ohho..oddo',
    '..owwo..osso.owwo..osso',
    '...oo....oo...oo....oo',
  ]),
  sprite([
    '..............oo...oo',
    '..oo.........ohpo.opho',
    '.okho........ohhpoohho',
    '.okho.......ohhhhhhhhhho',
    '..okho......ohhkhhkhhhho',
    '..okho......ohhhhhhhehho',
    '...okoooooooohhhhhhhehho',
    '....ohhkhhkhhkhhhhhhwwwo',
    '...ohhhkhhkhhkhhhhhwwpwo',
    '...ohhhhhhhhhhhhhhhwwwo',
    '...okkhhhhhhkhhhhhwsso',
    '....oddo.ohho.oddo.ohho',
    '....oddo.ohho.oddo.ohho',
    '....osso.owwo.osso.owwo',
    '.....oo...oo...oo...oo',
  ]),
];
const CAT_WIDTH = 24;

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

  let theme = palette();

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
    timer: 0,
    blink: 0,
    blinkIn: 3.4,
    walkFrom: 0,
    walkTo: 0,
    walkT: 0,
    walkTime: 0,
    direction: 1,
    goal: 'sit',
  };

  const schedule = { mode: 'sleep', until: 0 };

  let zzz = [];
  let sparks = [];
  let zzzTimer = 0;
  let running = false;
  let loopTimer = 0;
  let last = 0;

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
    box.minX = Math.max(13, Math.round(w * 0.06));
    box.maxX = Math.max(box.minX, box.bedCX - 25);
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

    if (inBed()) cat.x = box.bedCX;
    else {
      cat.x = clamp(cat.x || box.minX, box.minX, box.w - 13);
      if (cat.state === 'walk') {
        cat.walkFrom = cat.x;
        cat.walkTo = cat.goal === 'settle' ? box.bedCX : clamp(cat.walkTo, box.minX, box.maxX);
        cat.walkT = 0;
        cat.walkTime = Math.abs(cat.walkTo - cat.x) / 26;
      }
    }

    if (reallocated) {
      g.imageSmoothingEnabled = false;
      c.imageSmoothingEnabled = false;
      drawGround();
    }
    drawCat();
  }

  /* Scenery ------------------------------------------------------------ */

  function drawFlower(x, y) {
    g.fillStyle = theme.meadow.stem;
    g.fillRect(x, y - 2, 1, 3);
    g.fillStyle = theme.meadow.petal;
    g.fillRect(x - 1, y - 4, 3, 1);
    g.fillRect(x, y - 5, 1, 3);
    g.fillStyle = theme.meadow.pollen;
    g.fillRect(x, y - 4, 1, 1);
  }

  function drawStone(x, y) {
    fillEllipse(g, x, y, 3, 2, theme.meadow.stoneDark);
    fillEllipse(g, x, y - 1, 2, 1, theme.meadow.stone);
  }

  function drawBed() {
    const cx = box.bedCX;
    const cy = box.bedCY;
    fillEllipse(g, cx, cy + 2, 21, 7, theme.bed.rim);
    fillEllipse(g, cx, cy + 1, 21, 7, theme.bed.outer);
    fillEllipse(g, cx, cy, 17, 5, theme.bed.inner);
    fillEllipse(g, cx, cy - 1, 16, 4, theme.bed.lip);
    fillEllipse(g, cx - 5, cy - 2, 5, 1, theme.bed.shine);
    fillEllipse(g, cx + 6, cy - 1, 3, 1, theme.bed.shine2);
  }

  /* The front lip of the bed is drawn over the cat, so a sleeping cat sits
     inside the nest instead of on top of a flat disc. */
  function drawBedFront() {
    const cx = box.bedCX;
    const cy = box.bedCY;
    for (let y = 2; y <= 7; y += 1) {
      const span = Math.round(21 * Math.sqrt(Math.max(0, 1 - (y * y) / 49)));
      if (span <= 0) continue;
      c.fillStyle = y <= 3 ? theme.bed.front : theme.bed.frontDark;
      c.fillRect(Math.round(cx - span), Math.round(cy + y), span * 2 + 1, 1);
    }
    fillEllipse(c, cx - 12, cy + 4, 4, 1, theme.bed.paw);
  }

  function drawGround() {
    const { w, h, grassTop, soilTop } = box;
    g.clearRect(0, 0, w, h);

    g.fillStyle = theme.meadow.soil;
    g.fillRect(0, soilTop, w, h - soilTop);

    for (let y = soilTop; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const n = hash(x * 37 + y * 911);
        if (n < 0.09) {
          g.fillStyle = theme.meadow.soilDark;
          g.fillRect(x, y, 1, 1);
        } else if (n > 0.955) {
          g.fillStyle = theme.meadow.soilLight;
          g.fillRect(x, y, 1, 1);
        }
      }
    }

    const deepFrom = Math.round((soilTop + h) / 2);
    g.fillStyle = theme.shade;
    g.fillRect(0, deepFrom, w, h - deepFrom);

    g.fillStyle = theme.meadow.grass;
    g.fillRect(0, grassTop, w, soilTop - grassTop);

    for (let y = grassTop; y < soilTop; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const n = hash(x * 17 + y * 613);
        if (n < 0.14) {
          g.fillStyle = theme.meadow.grassDark;
          g.fillRect(x, y, 1, 1);
        } else if (n > 0.93) {
          g.fillStyle = theme.meadow.grassLight;
          g.fillRect(x, y, 1, 1);
        }
      }
    }

    g.fillStyle = theme.meadow.grassLight;
    g.fillRect(0, grassTop, w, 1);
    g.fillStyle = theme.meadow.grassDeep;
    g.fillRect(0, soilTop - 1, w, 1);

    for (let x = 0; x < w; x += 1) {
      if (hash(x * 7 + 1) > 0.7) {
        const tall = 1 + Math.floor(hash(x * 11 + 3) * 3);
        g.fillStyle = hash(x * 5 + 9) > 0.5 ? theme.meadow.blade : theme.meadow.grassLight;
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
      drawGlyph(c, Z_GLYPH, Math.round(particle.x), Math.round(particle.y), theme.zzz, alpha * 0.8);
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
        theme.cat.y,
        Math.max(0, alpha),
      );
    }
  }

  function pose() {
    let rows = SIT;
    if (cat.state === 'sleep' || cat.state === 'settle') rows = SLEEP;
    else if (cat.state === 'walk') {
      rows = WALK_FRAMES[Math.floor(cat.walkT * 8) % WALK_FRAMES.length];
      if (cat.direction < 0) rows = rows.map(row => [...row].reverse().join(''));
    } else if (cat.blink > 0 || cat.state === 'pet') rows = SIT_BLINK;
    // The bed floor is slightly lower than the grass. Blend that difference
    // along the path into the bed so the paws never jump or disappear.
    const bedWeight = clamp(1 - Math.abs(cat.x - box.bedCX) / 22, 0, 1);
    const floor = box.groundY + (box.bedCY + 2 - box.groundY) * bedWeight;
    const x = Math.round(cat.x - CAT_WIDTH / 2);
    const y = Math.round(floor - rows.length + 1);
    return { rows, x, y, w: CAT_WIDTH, h: rows.length, floor };
  }

  function drawCat() {
    c.clearRect(0, 0, box.w, box.h);
    if (!box.w) return;
    const { rows, x, y, w, floor } = pose();
    if (!inBed()) fillEllipse(c, cat.x, floor + 1, 7, 1, theme.catShadow);
    drawSprite(c, rows, x, y, theme.cat);
    if (Math.abs(cat.x - box.bedCX) < 15) drawBedFront();
    if (cat.state === 'sleep') drawZzz();
    if (cat.state === 'pet') drawSparks(x, y, w);
  }

  /* Behaviour ---------------------------------------------------------- */

  function enter(state, timer = 0) {
    cat.state = state;
    cat.timer = timer;
  }

  function walkTo(target, goal) {
    const from = cat.x;
    const to = goal === 'settle' ? box.bedCX : clamp(target, box.minX, box.maxX);
    if (Math.abs(to - from) < 1 || reduced) {
      cat.x = to;
      if (goal === 'settle') enter('settle', 1.1);
      else enter('sit', 2.5 + Math.random() * 5);
      return;
    }
    cat.walkFrom = from;
    cat.walkTo = to;
    cat.walkT = 0;
    cat.goal = goal;
    cat.direction = to > from ? 1 : -1;
    cat.walkTime = Math.abs(to - from) / 26;
    enter('walk');
  }

  function goToBed() {
    if (cat.state === 'walk' && cat.goal === 'settle') return;
    walkTo(box.bedCX, 'settle');
  }

  function awakeSpot() {
    const span = Math.max(1, box.maxX - box.minX);
    return box.minX + Math.random() * span;
  }

  /* While the cat is up it mostly sits; now and then it strolls nearby. */
  function awakeStep() {
    const roll = Math.random();
    if (reduced || roll < 0.45) {
      enter('sit', 4 + Math.random() * 7);
    } else if (roll < 0.88) {
      walkTo(awakeSpot(), 'sit');
    } else {
      walkTo(cat.x + (Math.random() - 0.5) * 24, 'sit');
    }
  }

  function pet() {
    if (cat.state === 'sleep' || cat.state === 'settle') {
      /* Stroking a sleeping cat wakes it: a short spell up, then a new nap. */
      enter('wake', 0.7);
      zzz = [];
      schedule.mode = 'awake';
      schedule.until = Date.now() + randomAwake();
      remember();
      return;
    }
    if (cat.state !== 'sit') return;
    enter('pet', 1.4);
    sparks = [0, 1, 2].map((slot) => ({ slot, life: slot * 0.18 }));
    zzz = [];
  }

  function update(delta) {
    if (cat.state === 'sit') {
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
          walkTo(awakeSpot(), 'sit');
        }
        break;
      case 'settle':
        cat.timer -= delta;
        if (cat.timer <= 0) {
          cat.x = box.bedCX;
          enter('sleep');
          zzzTimer = 0.3;
        }
        break;
      case 'sit':
        cat.timer -= delta;
        if (cat.timer <= 0) awakeStep();
        break;
      case 'walk': {
        cat.walkT += delta;
        const t = clamp(cat.walkT / Math.max(0.01, cat.walkTime), 0, 1);
        cat.x = cat.walkFrom + (cat.walkTo - cat.walkFrom) * t;
        if (t >= 1) {
          cat.x = cat.walkTo;
          if (cat.goal === 'settle') {
            enter('settle', 1.1);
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
    const area = pose();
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

  function loop() {
    if (!running) return;
    const now = performance.now();
    if (!last) last = now;
    const delta = Math.min(0.25, (now - last) / 1000 || 0.08);
    last = now;
    update(delta);
    drawCat();
    // Pixel art only needs a handful of discrete frames each second, not a
    // second 60 Hz animation loop competing with the globe's renderer.
    loopTimer = window.setTimeout(loop, reduced ? 250 : 80);
  }

  function start() {
    if (running || document.hidden) return;
    running = true;
    last = 0;
    loop();
  }

  function stop() {
    running = false;
    window.clearTimeout(loopTimer);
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

  document.addEventListener('lp:themechange', () => {
    theme = palette();
    drawGround();
    drawCat();
  });

  beginVisit();
  layout();
  start();

  return { start, stop, pet, schedule, getState: () => ({ ...cat }) };
}
