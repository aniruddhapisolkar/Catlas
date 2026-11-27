import { clamp, prefersReducedMotion } from './util.js';

/* The pixel meadow and the cat that lives in it.

   Everything is drawn on small canvases whose backing store is measured in
   "art pixels"; CSS stretches them over the strip and `image-rendering:
   pixelated` keeps the edges hard at any resolution. */

const CAT = {
  o: '#3b332b',
  k: '#544b40',
  h: '#6a5f50',
  w: '#f7f3ea',
  s: '#e8e0d1',
  p: '#e2a49e',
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

/* 28 × 24, sitting and facing the reader. Ears, brow, muzzle, chest and
   paws are all separate shapes so the silhouette reads as a cat, not a
   rounded square. */
const SIT = [
  '.....oo..............oo.....',
  '....okko............okko....',
  '....okpko..........okpko....',
  '...okkpkkoo......ookkpkk....',
  '...okkkkkkkooooookkkkkkk....',
  '..okhhkkkkkkkkkkkkkkkkhko...',
  '..okhhkkkwwwwwwwwwwkkhhko...',
  '..okhkkwwwwwwwwwwwwwwkhko...',
  '..okhkwwoowwwwwwowwkkhhko...',
  '..okhkwwoowwwwwwowwkkhhko...',
  '..okhkkwwwwooppwwwkkkhhko...',
  '..okhkkwwwwwwppwwwwkkhhko...',
  '..okhkkwwwwwwoowwwwwkhkko...',
  '...okhkkwwwwwwwwwwkkhhko....',
  '....okhhkkkkkkkkkkhhkko.....',
  '.....okkkkkkkkkkkkkkko......',
  '....okhkkkkwwwwkkkkkhko.....',
  '...okhhkkkwwwwwwkkkhhkko....',
  '...okhkkkkwwwwwwkkkkhkko....',
  '...okhkkkkwwwwwwkkkkhkko....',
  '..okhhkkkkkwwwwkkkkkhhkko...',
  '..okkkkkkkkkkkkkkkkkkkkkko..',
  '..okkkkkkkkkkkkkkkkkkkkkko..',
  '..oooooooooooooooooooooooo..',
];

const SIT_BLINK = SIT.map((row, index) => {
  if (index === 8 || index === 9) return '..okhkwwoowwwwwwowwkkhhko...';
  return row;
});

/* 34 × 13, curled up in the bed: ears, back, tail and tucked paws */
const SLEEP = [
  '...........oo......oo.............',
  '..........okko....okko............',
  '........ookkpkkookkpkkoo..........',
  '......okkkkkkkkkkkkkkkkkko........',
  '....okhhkkkkkkkkkkkkkkkkkhko......',
  '...okhhkkkwwwwwwwwwwwwwwkkhko.....',
  '..okhkkkwwwwwwwwwwwwwwwwwwkhko....',
  '.okhkkwwwwwwwwsssswwwwwwwwkhkko...',
  '.okhkkwwwwwwwsssssswwwwwwhkhkko...',
  '.okhkkwwwwwwwoooooowwwwwwhkhkko...',
  '..okhkkwwwwwwwwwwwwwwwwwwkkhko....',
  '...ookhkkkkkkkkkkkkkkkkkhkko......',
  '.....oooooookkkkkkkkooooo.........',
];

const Z_GLYPH = ['#####', '...##', '..##.', '.##..', '#####'];
const SPARK_GLYPH = ['.#.', '###', '.#.'];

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
    facing: 1,
    state: 'sit',
    timer: 2.2,
    targetX: 0,
    goal: 'sit',
    blink: 0,
    blinkIn: 3.2,
    phase: 0,
  };

  let zzz = [];
  let sparks = [];
  let zzzTimer = 0;
  let running = false;
  let last = 0;

  function bedLevel() {
    return cat.state === 'sleep' || cat.state === 'settle' || cat.state === 'wake';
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
    box.bedCX = Math.min(w - 30, Math.max(48, Math.round(w * 0.7)));
    box.bedCY = box.grassTop + 5;
    box.minX = Math.round(w * 0.06);
    box.maxX = Math.max(box.minX + 26, box.bedCX - SLEEP[0].length / 2 - 4);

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
      const life = particle.life / 2.4;
      if (life >= 1) continue;
      const alpha =
        life < 0.22 ? life / 0.22 : Math.max(0, 1 - (life - 0.22) / 0.78);
      drawGlyph(c, Z_GLYPH, particle.x, particle.y, '#6f665a', alpha * 0.85);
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

    if (bedLevel()) {
      const height = SLEEP.length;
      const width = SLEEP[0].length;
      const breathe = reduced ? 0 : Math.round(Math.sin(cat.phase * 1.5) * 0.5);
      drawSprite(
        c,
        SLEEP,
        Math.round(box.bedCX - width / 2),
        Math.round(box.bedCY - height + 2 + breathe),
        CAT,
      );
      drawBedFront();
      drawZzz();
      return;
    }

    const rows = cat.blink > 0 || cat.state === 'pet' ? SIT_BLINK : SIT;
    const width = rows[0].length;
    const height = rows.length;
    const hop = cat.state === 'walk' ? -Math.abs(Math.sin(cat.phase * 7)) * 2.4 : 0;
    const x = Math.round(cat.x);
    const y = Math.round(box.groundY - height + 1 + hop);

    fillEllipse(
      c,
      x + width / 2,
      box.groundY + 1,
      Math.max(3, width * 0.3),
      1,
      'rgba(74, 56, 34, 0.16)',
    );
    drawSprite(c, rows, x, y, CAT);
    drawBedFront();

    if (cat.state === 'pet') drawSparks(x, y, width);
  }

  function bounds() {
    if (bedLevel()) {
      return {
        x: box.bedCX - SLEEP[0].length / 2,
        y: box.bedCY - SLEEP.length + 1,
        w: SLEEP[0].length,
        h: SLEEP.length,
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

  function enter(state) {
    cat.state = state;
    if (state === 'sit') cat.timer = 3 + Math.random() * 4.5;
    else if (state === 'settle') cat.timer = 0.7;
    else if (state === 'sleep') {
      cat.timer = 9 + Math.random() * 8;
      zzzTimer = 0.35;
    } else if (state === 'wake') cat.timer = 1.7;
    else if (state === 'pet') cat.timer = 1.5;
  }

  function startWalk(target, goal) {
    cat.targetX = clamp(target, box.minX, box.maxX);
    cat.goal = goal;
    cat.state = 'walk';
  }

  function next() {
    const roll = Math.random();
    if (reduced) {
      enter(roll > 0.55 ? 'sleep' : 'sit');
      return;
    }
    if (roll < 0.5) {
      startWalk(box.minX + Math.random() * Math.max(1, box.maxX - box.minX), 'sit');
    } else if (roll < 0.76) {
      startWalk(box.bedCX - 12, 'settle');
    } else {
      enter('sit');
    }
  }

  function pet() {
    if (cat.state === 'sleep' || cat.state === 'settle') {
      enter('wake');
      return;
    }
    if (cat.state === 'pet') return;
    cat.state = 'pet';
    cat.timer = 1.5;
    sparks = [0, 1, 2].map((slot) => ({ slot, life: slot * 0.18 }));
    zzz = [];
  }

  function update(delta) {
    cat.phase += delta;

    if (cat.state === 'sit' || cat.state === 'walk') {
      cat.blinkIn -= delta;
      if (cat.blinkIn <= 0) {
        cat.blink = 0.12;
        cat.blinkIn = 2.4 + Math.random() * 4.2;
      }
    }
    if (cat.blink > 0) cat.blink = Math.max(0, cat.blink - delta);

    switch (cat.state) {
      case 'sit':
        cat.timer -= delta;
        if (cat.timer <= 0) next();
        break;
      case 'walk': {
        const remaining = cat.targetX - cat.x;
        if (Math.abs(remaining) < 0.7) {
          cat.x = cat.targetX;
          enter(cat.goal);
        } else {
          cat.facing = remaining > 0 ? 1 : -1;
          cat.x += Math.sign(remaining) * Math.min(Math.abs(remaining), 15 * delta);
        }
        break;
      }
      case 'settle':
        cat.timer -= delta;
        if (cat.timer <= 0) enter('sleep');
        break;
      case 'sleep':
        cat.timer -= delta;
        if (!reduced) {
          zzzTimer -= delta;
          if (zzzTimer <= 0) {
            zzz.push({
              x: Math.round(box.bedCX + 3),
              y: Math.round(box.bedCY - 10),
              life: 0,
            });
            zzzTimer = 0.8 + Math.random() * 0.5;
          }
        }
        if (cat.timer <= 0) enter('wake');
        break;
      case 'wake':
        cat.timer -= delta;
        if (cat.timer <= 0) {
          cat.x = clamp(box.bedCX - 12, box.minX, box.maxX);
          enter('sit');
        }
        break;
      case 'pet':
        cat.timer -= delta;
        if (cat.timer <= 0) enter('sit');
        break;
      default:
        break;
    }

    for (const particle of zzz) {
      particle.life += delta;
      particle.y -= delta * 2.6;
    }
    zzz = zzz.filter((particle) => particle.life < 2.4);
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
    if (!last) last = now;
    const delta = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    update(delta);
    drawCat();
    requestAnimationFrame(loop);
  }

  function start() {
    if (running || document.hidden) return;
    running = true;
    last = 0;
    requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else start();
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(layout).observe(root);
  } else {
    window.addEventListener('resize', layout);
  }

  layout();
  start();

  return { start, stop, pet };
}
