process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const Combat = require('../public/combat.js');
const Terrain = require('../public/terrain.js');
const fs = require('fs');
const path = require('path');

const CLIENT = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
require('../public/i18n-ja.js'); // globalThis.I18N_JA: el japonés (v0.24), se carga antes que i18n.js como en la página
require('../public/i18n.js'); // globalThis.I18n: los textos en español, inglés y japonés
const I18N = globalThis.I18n;
const EN = Object.values(I18N.TEXT).map((e) => e.en).join('\n'); // todo el HTML en inglés
const SIZE = Number(CLIENT.match(/const SIZE = ([\d.]+)/)[1]); // tamaño del campeón (coordenadas 0..1)
const champ = (id, element, x, y, extra = {}) => ({
  id, element, x, y, size: SIZE, level: 1, hp: 100, maxHp: 100, dead: false, shieldUntil: 0, ...extra,
});

let server;
let base;

before(async () => {
  ({ server } = createServer());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('does not expose server source or config files', async () => {
  for (const file of ['/server.js', '/package.json', '/config.js', '/.env']) {
    assert.equal((await fetch(base + file)).status, 404, file);
  }
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await (await fetch(`${base}/health`)).json()).status, 'ok');
});

test('terrain: lava blocks, rocks and bridges do not', () => {
  // puntos del mapa (píxeles de la imagen de 795x555; las dos coordenadas se dividen por el ancho)
  const at = (px, py) => Terrain.isWalkable(px / 795, py / 795, 'FIRE');
  assert.equal(at(400, 20), false, 'lava de arriba');
  assert.equal(at(255, 250), false, 'foso de lava izquierdo');
  assert.equal(at(530, 330), false, 'foso de lava derecho');
  assert.equal(at(410, 520), false, 'río de lava de abajo');
  assert.equal(at(400, 270), true, 'plataforma central');
  assert.equal(at(80, 300), true, 'piedra de la izquierda');
  assert.equal(at(700, 300), true, 'piedra de la derecha');
  assert.equal(at(530, 275), true, 'puente derecho');
  for (let i = 0; i < 200; i++) {
    const p = Terrain.randomSpot(SIZE);
    assert.ok(Terrain.canStand(p.x, p.y, SIZE));
  }
});

test('the 6 drawn arenas match their terrain: hazard colors only where you cannot walk', () => {
  const ArenaArt = require('../public/arena-art.js');
  // una arena por elemento, la neutra y la de sombra (guardada para los jefes)
  assert.deepEqual(Object.keys(Terrain.MAPS).sort(), [...Object.keys(Combat.BEATS), 'NEUTRAL', 'SHADOW', 'MEADOW', 'DARK'].sort(), 'one arena per element, a neutral one, the shadow one, the level 1 meadow and the big darkness');
  for (const [id, map] of Object.entries(Terrain.MAPS)) {
    const theme = map.theme || id;
    const rows = map.grid.length;
    const cols = map.grid[0].length;
    for (let phase = 0; phase < 4; phase++) {
      const art = ArenaArt.render(map.grid, phase, theme);
      assert.equal(art.width, cols * ArenaArt.CELL);
      assert.ok(Math.abs(art.height / art.width - map.h / map.w) < 0.001, 'same proportions as the map');
      // los colores de lo que no se pisa (lava, agua, espinas, grietas, vacío, árboles) y del suelo no se mezclan.
      // En la pradera las copas se redondean, así que se mira solo el píxel del centro de cada celda.
      const colors = { hazard: new Set(), ground: new Set() };
      const pts = theme === 'MEADOW' ? [2] : [0, 1, 2, 3, 4];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (map.grid[r][c] === '=') continue; // puentes de tablones
          const kind = map.grid[r][c] === '.' ? 'hazard' : 'ground';
          for (const dy of pts) {
            for (const dx of pts) {
              const i = ((r * ArenaArt.CELL + dy) * art.width + c * ArenaArt.CELL + dx) * 4;
              colors[kind].add((art.data[i] << 16) | (art.data[i + 1] << 8) | art.data[i + 2]);
            }
          }
        }
      }
      const mixed = [...colors.hazard].filter((rgb) => colors.ground.has(rgb));
      assert.deepEqual(mixed, [], `${id} phase ${phase}`);
    }
    assert.deepEqual(ArenaArt.render(map.grid, 0, theme).data, ArenaArt.render(map.grid, 0, theme).data, `${id} always draws the same`);
  }
});

test('every arena is fair: mostly walkable, all of it connected, and spawns work', () => {
  for (const [id, map] of Object.entries(Terrain.MAPS)) {
    const cells = [];
    const rows = map.grid.length;
    const cols = map.grid[0].length;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (map.grid[r][c] !== '.') cells.push([c, r]);
    assert.ok(cells.length / (rows * cols) > 0.6, `${id} has enough room`);
    // todo lo pisable está conectado: nadie queda encerrado en una isla
    const seen = new Set([cells[0].join()]);
    const queue = [cells[0]];
    while (queue.length) {
      const [c, r] = queue.pop();
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const key = `${c + dc},${r + dr}`;
        if (!seen.has(key) && map.grid[r + dr]?.[c + dc] !== undefined && map.grid[r + dr][c + dc] !== '.') {
          seen.add(key);
          queue.push([c + dc, r + dr]);
        }
      }
    }
    assert.equal(seen.size, cells.length, `${id} is all connected`);
    for (let i = 0; i < 50; i++) {
      const spot = Terrain.nearestSpot(Math.random() * (map.w - 0.05), Math.random() * (map.h - 0.05), SIZE, id);
      assert.ok(Terrain.canStand(spot.x, spot.y, SIZE, id), `${id} nearest spot is walkable`);
    }
  }
});

test('the arena follows the highest level champion; a tie keeps the current arena', () => {
  const c = (element, level) => ({ element, level });
  assert.equal(Combat.pickMap([c('FIRE', 1)], 'NEUTRAL'), 'NEUTRAL', 'level 1: nobody has earned an arena yet');
  assert.equal(Combat.pickMap([c('FIRE', 1), c('WATER', 1)], 'NEUTRAL'), 'NEUTRAL');
  assert.equal(Combat.pickMap([c('FIRE', 2), c('WATER', 1)], 'NEUTRAL'), 'FIRE', 'alone at the top: its arena');
  assert.equal(Combat.hasMapBonus(c('FIRE', 5), 'NEUTRAL'), false, 'the neutral arena gives no bonus');
  assert.equal(Combat.pickMap([c('WATER', 3), c('FIRE', 2)], 'FIRE'), 'WATER');
  assert.equal(Combat.pickMap([c('WATER', 3), c('WATER', 3), c('FIRE', 1)], 'FIRE'), 'WATER', 'same element at the top');
  assert.equal(Combat.pickMap([c('WATER', 3), c('SHADOW', 3)], 'NATURE'), 'NATURE', 'tie: stays');
  assert.equal(Combat.pickMap([], 'LIGHTNING'), 'LIGHTNING', 'nobody: stays');
});

test('arena bonus: +20% damage (shots and ultimate) and the ultimate charges 10% faster', () => {
  const water = { id: 'w', element: 'WATER', level: 1, x: 0.4, y: 0.3, size: 0.05 };
  assert.equal(Combat.fire(water, 0, 1, false, 'FIRE').power || 1, 1, 'no bonus in another arena');
  const shot = Combat.fire(water, 0, 1, false, 'WATER');
  assert.ok(Math.abs(shot.power - 1.2) < 1e-9);
  assert.equal(Combat.damage('WATER', 'WATER', 1, shot.power), 14, '12 → 14 (neutral)');
  const balls = Combat.ultimate({ ...water, nextUltimateAt: 0 }, 1000, 1, 'WATER');
  assert.ok(balls.every((b) => Math.abs(b.power - Combat.ULTIMATE_POWER * 1.2) < 1e-9));
  // carga del ultimate: 15 s normales; en su arena, unos 13,6 s
  const timeToCharge = (mapId) => {
    const ch = { ...water, nextUltimateAt: Combat.ULTIMATE_COOLDOWN_MS };
    let now = 0;
    while (ch.nextUltimateAt > now) { now += 50; Combat.chargeUltimate(ch, 0.05, now, mapId); }
    return now;
  };
  assert.equal(timeToCharge('FIRE'), 15000);
  const fast = timeToCharge('WATER');
  assert.ok(fast > 13500 && fast < 13700, `charged in ${fast} ms`);
});

test('element cycle: fire > nature > lightning > water > fire, each beats 1 and loses to 1', () => {
  const beats = Combat.BEATS;
  const elements = Object.keys(beats);
  assert.deepEqual(elements.sort(), ['FIRE', 'LIGHTNING', 'NATURE', 'WATER']);
  assert.deepEqual(beats.FIRE, ['NATURE']);
  assert.deepEqual(beats.NATURE, ['LIGHTNING']);
  assert.deepEqual(beats.LIGHTNING, ['WATER']);
  assert.deepEqual(beats.WATER, ['FIRE']);
  for (const e of elements) {
    assert.equal(beats[e].length, 1, `${e} beats 1`);
    assert.equal(elements.filter((o) => beats[o].includes(e)).length, 1, `${e} loses to 1`);
    assert.ok(!beats[e].includes(e));
  }
  // nunca hay dos elementos que se venzan mutuamente
  for (const a of elements) for (const b of beats[a]) assert.ok(!beats[b].includes(a), `${a}<->${b}`);
});

test('damage follows the elements: more with advantage, less with disadvantage', () => {
  assert.equal(Combat.damage('FIRE', 'NATURE', 1), 18, 'fire beats nature: x1.5');
  assert.equal(Combat.damage('FIRE', 'WATER', 1), 9, 'water beats fire: x0.75');
  assert.equal(Combat.damage('FIRE', 'LIGHTNING', 1), 12, 'fire and lightning are opposite: neutral');
  assert.equal(Combat.damage('FIRE', 'SHADOW', 1), 12, 'shadow is out of the cycle: neutral');
  assert.equal(Combat.damage('FIRE', 'FIRE', 1), 12, 'same element: neutral');
  assert.equal(Combat.damage('FIRE', 'NATURE', 3), 20, '+5% per level above 1');
  assert.equal(Combat.damage('FIRE', 'FIRE', 40), 35, 'level 40: x2.95');
  assert.equal(Combat.damage('FIRE', 'FIRE', 99), 35, 'nothing above level 40');
});

test('the main attack starts every 2 s and gets faster with each level, up to level 40', () => {
  assert.equal(Combat.shotEveryMs(1), 2000);
  assert.equal(Combat.shotEveryMs(40), 800);
  assert.equal(Combat.shotEveryMs(99), 800, 'capped at level 40');
  for (let l = 2; l <= 40; l++) assert.ok(Combat.shotEveryMs(l) < Combat.shotEveryMs(l - 1), `faster at ${l}`);
});

test('life grows with the level', () => {
  assert.equal(Combat.maxHp(1), 100);
  assert.equal(Combat.maxHp(2), 107);
  assert.equal(Combat.maxHp(40), 373);
  assert.equal(Combat.maxHp(41), 373, 'max level is 40');
  const c = { level: 1, hp: 40, maxHp: 100, dead: false };
  Combat.levelUp(c, 2);
  assert.deepEqual([c.level, c.hp, c.maxHp], [2, 47, 107], 'level up adds the extra life');
  Combat.levelUp(c, 45);
  assert.equal(c.level, 40, 'never above 40');
});

test('ultimate: 12 big balls in every direction, 1.5x damage, then 15 s to recharge', () => {
  const me = champ('me', 'FIRE', 0.5, 0.3, { nextUltimateAt: 0 });
  assert.ok(Combat.canUltimate(me, 0));
  const balls = Combat.ultimate(me, 1000, 10);
  assert.equal(balls.length, 12);
  assert.deepEqual(balls.map((b) => b.id), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  const angles = balls.map((b) => Math.atan2(b.vy, b.vx)).sort((a, b) => a - b);
  for (let i = 1; i < angles.length; i++) assert.ok(Math.abs(angles[i] - angles[i - 1] - Math.PI / 6) < 1e-9, 'every 30 degrees');
  assert.equal(Combat.ultimate(me, 1000 + Combat.ULTIMATE_COOLDOWN_MS - 1, 30), null, 'still recharging');
  assert.ok(Combat.ultimate(me, 1000 + Combat.ULTIMATE_COOLDOWN_MS, 30), 'ready again after 15 s');

  const target = champ('t', 'FIRE', 0.62, 0.3);
  const ball = Combat.fire(me, 0, 1, true);
  let list = [ball];
  for (let i = 0; i < 40 && list.length; i++) ({ projectiles: list } = Combat.step(list, [me, target], 0.05, 0, Terrain.MAP_H));
  assert.equal(target.hp, 100 - 18, 'neutral ultimate ball: 12 x 1.5');

  // Andres: el rayo de luz del caballero atraviesa: sigue de largo y le pega una vez a cada uno a su paso
  const t1 = champ('t1', 'FIRE', 0.6, 0.3), t2 = champ('t2', 'FIRE', 0.7, 0.3);
  const bolt = Combat.fire(me, 0, 2); bolt.pierce = true;
  let plist = [bolt], phits = [];
  for (let i = 0; i < 60 && plist.length; i++) { const r = Combat.step(plist, [me, t1, t2], 0.05, 0, Terrain.MAP_H); plist = r.projectiles; phits.push(...r.hits); }
  assert.deepEqual(phits.map((h) => h.target.id).sort(), ['t1', 't2'], 'both hit, once each');
  assert.equal(plist.length, 0, 'it ends at its range, not at the first enemy');

  // la CPU lo usa solo con un rival cerca
  const cpu = champ('cpu', 'WATER', 0.5, 0.3, { nextUltimateAt: 0 });
  assert.equal(Combat.cpuWantsUltimate(cpu, [cpu, champ('far', 'FIRE', 0.9, 0.3)], 0), false);
  assert.equal(Combat.cpuWantsUltimate(cpu, [cpu, champ('near', 'FIRE', 0.6, 0.3)], 0), true);
});

test('fireballs fly over lava, hit others but never their owner, and stop at the edge', () => {
  const shooter = champ('a', 'FIRE', 0.3, 0.3);
  const target = champ('b', 'NATURE', 0.4, 0.3);
  // dispara hacia la derecha: pasa sobre el propio tirador y golpea a B
  let list = [Combat.fire(shooter, 0, 1)];
  let hits = [];
  for (let i = 0; i < 40 && !hits.length; i++) ({ projectiles: list, hits } = Combat.step(list, [shooter, target], 0.05, 0, Terrain.MAP_H));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].target.id, 'b');
  assert.equal(target.hp, 100 - 18);
  assert.equal(shooter.hp, 100);
  assert.equal(list.length, 0, 'the ball disappears on impact');

  // sobre la lava de arriba no se frena (las bolas vuelan)
  const flyer = Combat.fire(champ('c', 'WATER', 400 / 795, 30 / 795), 0, 2);
  ({ projectiles: list } = Combat.step([flyer], [], 0.05, 0, Terrain.MAP_H));
  assert.equal(list.length, 1);

  // en el borde del mapa se apaga
  list = [Combat.fire(champ('d', 'WATER', 0.97, 0.3), 0, 3)];
  for (let i = 0; i < 10; i++) ({ projectiles: list } = Combat.step(list, [], 0.05, 0, Terrain.MAP_H));
  assert.equal(list.length, 0);
});

test('a champion with the spawn shield takes no damage', () => {
  const shooter = champ('a', 'FIRE', 0.3, 0.3);
  const target = champ('b', 'NATURE', 0.4, 0.3, { shieldUntil: 5000 });
  let list = [Combat.fire(shooter, 0, 1)];
  for (let i = 0; i < 40; i++) ({ projectiles: list } = Combat.step(list, [shooter, target], 0.05, 1000, Terrain.MAP_H));
  assert.equal(target.hp, 100);
});

test('life regenerates slowly only after 3.5 s without damage', () => {
  const c = champ('a', 'FIRE', 0.3, 0.3, { hp: 50, lastHitAt: 1000 });
  Combat.regen(c, 1, 1000 + 3000);
  assert.equal(c.hp, 50, 'not yet: hit 3 s ago');
  Combat.regen(c, 1, 1000 + 3500);
  assert.equal(c.hp, 53, '3% of max life per second');
  c.hp = 99.5;
  Combat.regen(c, 1, 10000);
  assert.equal(c.hp, 100, 'never above max');
  const dead = champ('b', 'FIRE', 0.3, 0.3, { hp: 0, dead: true });
  Combat.regen(dead, 1, 10000);
  assert.equal(dead.hp, 0, 'the dead do not heal');
});

test('aim: nearest rival in range, nobody in range means no shot', () => {
  const me = champ('me', 'FIRE', 0.3, 0.3);
  const near = champ('near', 'WATER', 0.4, 0.3);
  const far = champ('far', 'NATURE', 0.3, 0.55);
  assert.ok(Math.abs(Combat.aim(me, [me, near, far], 0)) < 1e-9, 'aims right, at the nearest');
  assert.equal(Combat.aim(me, [me, champ('x', 'WATER', 0.3 + Combat.ATTACK_RANGE + 0.05, 0.3)], 0), null, 'out of range');
  assert.equal(Combat.aim(me, [me, champ('s', 'WATER', 0.35, 0.3, { shieldUntil: 5000 })], 1000), null, 'shielded is not a target');
  assert.equal(Combat.aim(me, [me, champ('d', 'WATER', 0.35, 0.3, { dead: true })], 0), null, 'dead is not a target');
});

test('balls fly straight: a target that moves away dodges them', () => {
  const me = champ('me', 'FIRE', 0.3, 0.3);
  const target = champ('t', 'NATURE', 0.45, 0.3);
  let list = [Combat.fire(me, Combat.aim(me, [me, target], 0), 1)];
  const { vx, vy } = list[0];
  target.y += 0.15; // se corre apenas sale la bola
  let hits = [];
  for (let i = 0; i < 40 && list.length; i++) ({ projectiles: list, hits } = Combat.step(list, [me, target], 0.05, 0, Terrain.MAP_H));
  assert.equal(target.hp, 100, 'dodged');
  assert.equal(hits.length, 0);
  const again = Combat.fire(me, 0, 2);
  assert.deepEqual([vx, vy], [again.vx, again.vy], 'direction fixed at firing time');
});

test('champion direction rows follow the pack order E, SE, S, SW, W, NW, N, NE', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/retro-arena.js'), 'utf8');
  const dirRow = eval(src.match(/const dirRow = (\(angle\) => [^\n]+)/)[1]);
  const q = Math.PI / 4;
  // ángulos en pantalla (y hacia abajo): E, SE, S, SW, W, NW, N, NE
  assert.deepEqual([0, q, 2 * q, 3 * q, Math.PI, -3 * q, -2 * q, -q].map(dirRow), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('camera: the world is always bigger than the view, in portrait and landscape', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/retro-arena.js'), 'utf8');
  const WORLD_MIN = +src.match(/const WORLD_MIN = (\d+)/)[1];
  const WORLD_MAX = +src.match(/const WORLD_MAX = (\d+)/)[1];
  const CAMERA_ZOOM = +src.match(/const CAMERA_ZOOM = ([\d.]+)/)[1];
  assert.ok(CAMERA_ZOOM > 0.7 && CAMERA_ZOOM < 1, 'the camera is a little farther than before');
  const VIEW = { byH: 2.23 };
  const worldScale = eval(src.match(/const worldScale = (\(w, h, wrap = Terrain\.wraps\(\), camK = 1, free = false\) => \{[\s\S]*?\n\})/)[1]);
  for (const [w, h] of [[360, 600], [360, 800], [390, 700], [800, 1200], [1280, 640], [1500, 760], [1900, 900]]) {
    // arena con bordes: el mapa siempre llena la pantalla
    const world = worldScale(w, h, false);
    assert.ok(world > w, `${w}x${h}: map wider than the view (${world})`);
    assert.ok(world * Terrain.MAP_H > h, `${w}x${h}: map taller than the view (${world})`);
    assert.ok(world >= WORLD_MIN * CAMERA_ZOOM && world <= WORLD_MAX);
    // mapas que dan la vuelta (todos los modos): el zoom entero, y el mapa sigue siendo más grande que la pantalla
    const wide = worldScale(w, h, true);
    const plain = Math.min(WORLD_MAX, Math.max(WORLD_MIN, Math.min(w, h) * 2.23, (h / Terrain.MAP_H) * 1.15));
    assert.equal(wide, Math.round(plain * CAMERA_ZOOM), `${w}x${h}: same zoom everywhere`);
    assert.ok(wide * Terrain.WIDE_K > w && wide * Terrain.MAP_H * Terrain.WIDE_K > h);
  }
  // Andres: 1920 × 1080 en ventana (más baja) se ve como en pantalla completa: el zoom sale del alto, no del ancho
  const full = worldScale(1890, 974, true), windowed = worldScale(1890, 830, true);
  assert.ok(Math.abs(full - 1848) < 10, `fullscreen stays as before (${full})`);
  assert.ok(Math.abs(974 / full - 830 / windowed) < 0.01, 'same map height in view, windowed or fullscreen');
  // Andres: con el zoom de Chrome al 25% nadie tiene que ver más mapa (sería ventaja): en la compu el mundo es
  // proporcional a la vista con cualquier zoom, también pasando WORLD_MAX
  for (const k of [0.87, 1]) {
    const ref = 830 / worldScale(1544, 830, true, k, true);
    for (const z of [0.5, 0.67, 1, 1.5, 2, 3, 4]) {
      const h = Math.round(830 * z), w = Math.round(1544 * z);
      assert.ok(Math.abs(h / worldScale(w, h, true, k, true) - ref) < 0.002, `same view at browser zoom ${Math.round(100 / z)}% (${k})`);
    }
  }
  assert.ok(worldScale(1544 * 4, 830 * 4, true, 0.87, true) > WORLD_MAX, 'at 25% the world grows past the old cap');
  assert.match(src, /state\.camFree = !touch/);
  assert.match(src, /spotNear\(spawnRange\(\), \[\]\)/, 'rats are born farther when the view is wider');
  assert.ok(!src.includes('spotNear(FOE.spawn'), 'every spawn uses the view');
  // un solo cálculo de cámara para todos los modos (demos, prueba, VIP, New Game+), también al cambiar de mapa y en el fondo
  assert.equal(src.match(/state\.world = worldScale\(/g).length >= 2, true);
  assert.match(src, /state\.mapId = Terrain\.setMap\(mapId\)\n    if \(dom\.canvas\?\.width\) state\.world = worldScale/);
  assert.match(src, /\(Terrain\.WIDE_K \|\| 3\) \* CAMERA_ZOOM : mapId === 'VILLAGE' \? VILLAGE_CROP : 1/);
  // las ratas salen más lejos en la misma proporción, así siguen naciendo fuera de la pantalla
  assert.match(src, /spawn: \[0\.34 \/ CAMERA_ZOOM, 0\.46 \/ CAMERA_ZOOM\]/);
  assert.match(src, /const r = 0\.36 \/ CAMERA_ZOOM/);
  // el campeón queda en el centro: la cámara no se recorta contra los bordes
  assert.match(src, /const camX = \(p\.x \+ p\.size \/ 2\) \* world - width \/ 2\n/);
  assert.match(src, /const camY = \(p\.y \+ p\.size \/ 2\) \* world - height \/ 2\n/);
});

test('a champion walking at random never ends up standing on a hazard (terrain slide)', () => {
  for (const id of Object.keys(Terrain.MAPS)) {
    Terrain.setMap(id);
    let { x, y } = Terrain.randomSpot(SIZE);
    for (let i = 0; i < 1500; i++) {
      const a = Math.random() * Math.PI * 2;
      const nx = Math.min(Math.max(x + Math.cos(a) * 0.012, 0), 1 - SIZE);
      const ny = Math.min(Math.max(y + Math.sin(a) * 0.012, 0), Terrain.MAP_H - SIZE);
      ({ x, y } = Terrain.slide(x, y, nx, ny, SIZE));
      assert.ok(Terrain.canStand(x, y, SIZE, id), `${id}: on a hazard at ${x},${y}`);
    }
  }
  Terrain.setMap('NEUTRAL');
});

test('one knight: no rivals, no multiplayer code left in the client', () => {
  assert.doesNotMatch(CLIENT, /WebSocket|spawnCpuEnemies|state\.mode/);
  assert.match(CLIENT, /state\.enemies = \[\]/);
  assert.ok(!fs.existsSync(path.join(__dirname, '../lib/game.js')), 'server game logic removed');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.doesNotMatch(html, /Multiplayer|data-mode="multi"|select-champion/);
});

test('armor stages and wings follow the level; every stage sheet exists with the right size', () => {
  const ARMOR_STAGES = JSON.parse(CLIENT.match(/const ARMOR_STAGES = (\[[^\]]+\])/)[1]);
  const WINGS_FROM = +CLIENT.match(/const WINGS_FROM = (\d+)/)[1];
  const stageFor = (level) => ARMOR_STAGES.filter((from) => level >= from).length;
  const wingSize = eval(CLIENT.match(/const wingSize = (\(level\) => [^\n]+)/)[1]);
  assert.deepEqual([1, 4, 5, 14, 15, 29, 30, 40].map(stageFor), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.equal(wingSize(1), 0);
  assert.equal(wingSize(WINGS_FROM - 1), 0);
  assert.ok(wingSize(WINGS_FROM) > 0);
  assert.ok(wingSize(30) > wingSize(29) && wingSize(40) > wingSize(30), 'wings grow with the golden armor');

  const dir = path.join(__dirname, '../public/assets/champions');
  const frameW = +CLIENT.match(/frameW: (\d+)/)[1];
  const frameH = +CLIENT.match(/frameH: (\d+)/)[1];
  const SHEET_ANIMS = Object.fromEntries([...CLIENT.slice(CLIENT.indexOf("anims: {"), CLIENT.indexOf("},\n}", CLIENT.indexOf("anims: {"))).matchAll(/(\w+): \{ row: (\d+)/g)].map((m) => [m[1], +m[2]]));
  const frames = +CLIENT.match(/frames: (\d+)/)[1];
  const pngSize = (file) => {
    const b = fs.readFileSync(path.join(dir, file));
    assert.equal(b.toString('ascii', 1, 4), 'PNG', `${file} is a PNG`);
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  for (const skin of ['knight', 'paladin']) {
    for (let n = 1; n <= ARMOR_STAGES.length; n++) {
      assert.deepEqual(pngSize(`${skin}-${n}.png`), [frameW * frames, frameH * Object.keys(SHEET_ANIMS).length * 8], `${skin} stage ${n} sheet`);
    }
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['knight-1.png', 'knight-2.png', 'knight-3.png', 'knight-4.png', 'paladin-0.png', 'paladin-1.png', 'paladin-2.png', 'paladin-3.png', 'paladin-4.png', 'paladin-5.png']);
});

test('the illuminated paladin is the only player look, with a golden glow by armor stage (classic only for the Titán)', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(CLIENT, /paladin: \{ file: 'paladin', get label\(\) \{ return L\('Paladin', 'Paladín'\) \}, glow: \[null(, \[\d+, [\d.]+\]){5}\] \}/);
  assert.doesNotMatch(CLIENT, /classic: \{ file: 'knight'/, 'no classic player armor');
  assert.doesNotMatch(CLIENT, /setKnightSkin/);
  assert.match(CLIENT, /const CLASS_IDS = \['paladin'\]/);
  assert.match(CLIENT, /const knightSkin = \(\) => playerClass\.id/);
  assert.ok(fs.existsSync(path.join(__dirname, '../scripts/build-paladin-extra.py')));
  assert.match(html, /id="inv-button"[^>]*>🎒 Inventario</);
  assert.ok(fs.existsSync(path.join(__dirname, '../scripts/build-paladin.py')));
});

test('demo mode: the knight plays by itself at max level against a huge horde', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /data-mode="demo"/);
  assert.doesNotMatch(CLIENT, /class Dummy/, 'no practice dummies anymore');
  assert.match(CLIENT, /if \(state\.demo && !state\.demo\.manual\) afkThink\(now, state\.demo\.bot, demoBotCfg\(now\)\)/, 'the demo plays with the Expert AFK AI');
  assert.match(CLIENT, /function demoHorde/);
  assert.match(CLIENT, /if \(c\.foe\) continue \/\/ los enemigos no disparan/, 'foes never shoot');
  assert.match(CLIENT, /if \(demoLink\(\)\) \(window\.TitanBoot\?\.whenShown \?\? \(\(fn\) => fn\(\)\)\)\(\(\) => startGame\('demo'\)\)/, '?demo=1 starts it once the connect screen goes');
  assert.doesNotMatch(CLIENT, /function demoThink|function demoBlocked/, 'the old demo AI is gone');
  assert.match(CLIENT, /level: demo \? DEMO\.maxLevel/, 'the demo starts at max level');
  assert.match(CLIENT, /for \(const slot of Object\.keys\(GEAR_SLOTS\)\) state\.player\.gear\[slot\] = GEAR_MAX/, 'all gear maxed');
  assert.match(CLIENT, /for \(const piece of Object\.keys\(EXC_SET\)\) state\.player\.exc\[piece\] = true/, 'full Excellent set');
  assert.match(CLIENT, /horde: 110,/, 'a big horde');
  assert.match(CLIENT, /const dmg = state\.demo\s*\? Math\.max\(1, Math\.round\(p\.maxHp \* DEMO\.hurt\.bite/, 'the demo knight takes a share of his life per bite');
  assert.match(CLIENT, /maxLevel: 60,/, 'the demo starts at level 60: 50 upgrades (10 pieces x Lv 5), one per level');
  assert.match(CLIENT, /wingsFrom: 5,/, 'wings show from level 5 in the demo');
});

test('play and demo share an XP bar and a frame in the arena colors', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(html, /id="xp-bar"/);
  assert.match(CLIENT, /function updateXpBar/);
  assert.match(CLIENT, /function paintFrame/);
  assert.match(CLIENT, /wrap\.dataset\.arena = themeOf\(state\.mapId\)/);
  for (const id of ['FIRE', 'WATER', 'NATURE', 'LIGHTNING', 'SHADOW', 'MEADOW']) {
    assert.match(css, new RegExp(`\\.map-wrap\\[data-arena='${id}'\\]`), `${id} frame colors`);
  }
  assert.match(css, /\.map-wrap \{[^}]*transition:/, 'the frame changes color with a transition');
});

test('teams: foes of one wave never aim at or hit each other', () => {
  const a = { id: 'a', team: 'foes', element: 'FIRE', level: 1, x: 0.4, y: 0.3, size: 0.05, hp: 50 };
  const b = { id: 'b', team: 'foes', element: 'WATER', level: 1, x: 0.45, y: 0.3, size: 0.05, hp: 50 };
  assert.equal(Combat.aim(a, [a, b], 0), null);
  let list = [Combat.fire(a, 0, 1)];
  for (let i = 0; i < 20; i++) ({ projectiles: list } = Combat.step(list, [a, b], 0.05, 0, Terrain.MAP_H, 1));
  assert.equal(b.hp, 50);
});

test('play mode: a big meadow that wraps around, plain rats and special elemental rats with effects, food', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.doesNotMatch(html, /id="element-button"/, 'no buff indicator anymore');
  assert.doesNotMatch(CLIENT, /function swapElement/, 'no manual element switch anymore');
  assert.match(CLIENT, /class Foe/);
  assert.match(CLIENT, /function spawnPack/);
  assert.match(CLIENT, /function spawnRing/);
  assert.doesNotMatch(CLIENT, /PLAY_ARENA_MS/, 'the level 1 map does not change element');
  assert.doesNotMatch(CLIENT, /arenaMs:/, 'no arena rotation anymore');
  assert.match(CLIENT, /const LEVEL_1 = \{ map: 'MEADOW' \}/);
  assert.doesNotMatch(CLIENT, /function growRules|const GROW = /, 'the map no longer grows');
  assert.equal(Terrain.MAPS.MEADOW.wrap, true, 'the meadow wraps around like Pac-Man');
  assert.equal(Terrain.MAPS.DARK.wrap, true, 'the big darkness (the demo) wraps around too');
  assert.equal(Terrain.MAPS.DARK.theme, 'SHADOW', 'and is drawn as the darkness');
  assert.notDeepEqual(Terrain.MAPS.DARK.grid, Terrain.MAPS.MEADOW.grid, 'with its own layout');
  assert.equal(Terrain.MAPS.SHADOW.wrap, false, 'the small arenas keep their edges');
  Terrain.setMap('MEADOW');
  for (const [x, y] of [[0.5, 0.5], [1.2, 0.9]]) {
    assert.equal(Terrain.isWalkable(x, y), Terrain.isWalkable(x + Terrain.width(), y - Terrain.height()), 'a point and its copy across the edge are the same ground');
  }
  assert.match(CLIENT, /function wrapWorld\(\)/);
  assert.match(CLIENT, /wrapWorld\(\)\n\s+waveRules\(now, dt\)/, 'the world wraps every frame');
  assert.match(CLIENT, /function drawMinimap\(view\)/, 'a minimap in a corner');
  assert.match(CLIENT, /const TOUGH = \{ from: 5,/, 'rats get tougher from halfway through (5 of the 10-minute curve)');
  assert.match(CLIENT, /const curveMin = \(ms\) => \(ms \/ 60000\) \* \(10 \/ MATCH_MIN\)/, 'the horde curve stretches over the whole match');
  assert.match(CLIENT, /const tier = ratTier\(w\.n, realMin\)/, 'bats, slimes and mimics keep their real minutes');
  assert.equal(Terrain.MAPS.MEADOW.w, Terrain.WIDE_K, 'the meadow is bigger than the other arenas');
  assert.match(CLIENT, /const SPECIAL = \{ firstMs: 20000,/);
  for (const el of ['WATER', 'FIRE', 'NATURE', 'LIGHTNING', 'SHADOW']) assert.match(CLIENT, new RegExp(`\\n    ${el}: \\{ icon: `), `${el} effect`);
  assert.match(CLIENT, /if \(e\.special && !state\.demo\) applyHex\(p, e\.element, now\)/, 'special rats leave their effect when they bite');
  assert.match(CLIENT, /const ARENA_FOE = \{ power: 2 \}/, 'the old arena constant stays for the arena message');
  assert.doesNotMatch(CLIENT, /function spawnOrb|const BUFF =/, 'no buff orbs anymore');
  assert.match(css, /\.map-wrap\.frame-warn/);
  assert.match(CLIENT, /this\.team = 'foes'/);
  // ratas del pack de luizmelo (CC0): una hoja por elemento, 4 filas de cuadros de 70x24
  const foes = path.join(__dirname, '../public/assets/foes');
  assert.deepEqual(fs.readdirSync(foes).sort(), ['bat.png', 'mimic.png', 'rat-fire.png', 'rat-lightning.png', 'rat-nature.png', 'rat-plain.png', 'rat-shadow.png', 'rat-water.png', 'slime.png']);
  const size = { 'bat.png': [87 * 11, 62 * 4], 'mimic.png': [75 * 12, 50 * 4], 'slime.png': [80 * 11, 42 * 4] };
  for (const f of fs.readdirSync(foes)) {
    const b = fs.readFileSync(path.join(foes, f));
    assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], size[f] || [70 * 12, 24 * 4], f);
  }
  assert.match(CLIENT, /drawRat\(/);
  const drawRat = CLIENT.slice(CLIENT.indexOf('    drawRat('), CLIENT.indexOf('// ================= JEFE DEL MAPA 1'));
  assert.doesNotMatch(drawRat, /fillText/, 'rats carry no element icon: only their color shows it');
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  assert.match(readme, /luizmelo[^\n]*CC0/, 'the rats are credited');
});

test('match: 15 minutes, then the boss; beating it wins and unlocks New Game+, dying ends the match', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(CLIENT, /const MATCH_MIN = 15\n[\s\S]*?const MATCH = \{ bossAt: MATCH_MIN \* 60 \* 1000,/);
  assert.match(CLIENT, /get name\(\) \{ return L\('Titan Paladin', 'Paladín Titán'\) \}/);
  assert.match(CLIENT, /function bossDefeated/);
  assert.match(CLIENT, /function endMatch/);
  assert.match(CLIENT, /if \(c === state\.player && state\.match\) continue/, 'no respawn in a match');
  assert.ok(!/wingsAt/.test(CLIENT), 'the boss and New Game+ no longer give wings (Inventory, Master level 400)');
  assert.match(html, /data-mode="single"[^]*Nueva partida/);
  assert.match(html, /class="mode-card is-locked" data-mode="ngplus"[^]*Se desbloquea al terminar una Nueva partida/, 'New Game+ is locked: it says how to unlock it');
  assert.equal(I18N.TEXT['mode.ng.locked'].en, 'Unlocks after finishing a New Game');
  assert.match(html, /id="match-timer"/);
  // reloj y ratas eliminadas arriba al centro del mapa, siempre a la vista
  assert.match(html, /class="map-wrap">[^]*id="match-hud"[^]*id="match-timer"[^]*id="kill-count"/, 'the timer sits on the map');
  assert.match(CLIENT, /\$\{fmtTime\(MATCH\.bossAt\)\}/, 'the timer counts up to 10:00');
});

test('menu knight: wings drawn only when the Wings of Paladin are equipped (v0.27: no more max look)', () => {
  const hero = CLIENT.slice(CLIENT.indexOf('const heroKnight'));
  assert.match(hero, /drawWings\(/);
  assert.match(hero, /const wings = wingsOn\(\)/);
});

test('roll: Shift or the button, invulnerable while rolling, cooldown 10 s at level 1 down to 4 s at level 10, pack roll animation', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /id="roll-button"/);
  assert.match(CLIENT, /cooldownMs: \[10000, 4000\]/);
  assert.match(CLIENT, /roll: \{ row: 6/);
  assert.match(CLIENT, /p\.shieldUntil = Math\.max\(p\.shieldUntil \|\| 0, p\.rollUntil\)/, 'shots pass through while rolling');
  assert.match(CLIENT, /play && state\.enemies\.some\(\(e\) => !e\.dead\) \? c\.face : null/, 'the light bolt goes where you last faced when nobody is in range');
});

test('late game powers: Heaven\'s Lightning and Radiant Blades, offered from halfway through the match, maxed in the demo', () => {
  assert.match(CLIENT, /sky: \{ icon: '🌩️', get label\(\) \{ return L\("Heaven's Lightning", 'Rayo celestial'\) \}, per: 0, late: true/);
  assert.match(CLIENT, /blades: \{ icon: '🗡️', get label\(\) \{ return L\('Radiant Blades', 'Espadas radiantes'\) \}, per: 0, late: true/);
  assert.match(CLIENT, /const LATE = \{ fromMs: \(MATCH_MIN \/ 2\) \* 60 \* 1000/);
  assert.match(CLIENT, /late \|\| !GEAR_SLOTS\[slot\]\.late/, 'late powers stay out of the picks before minute 5');
  assert.match(CLIENT, /function skyRules\(p, now\)/);
  assert.match(CLIENT, /function bladeRules\(p, now\)/);
  assert.match(CLIENT, /skyRules\(c, now\)\n\s+bladeRules\(c, now\)/);
  assert.match(CLIENT, /drawStrikes\(view\)/);
  assert.match(CLIENT, /drawBlades\(view\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8'), /thunder\(\) \{/);
  assert.match(CLIENT, /map: 'DARK', \/\/ la demo se juega en la oscuridad grande/);
  assert.match(CLIENT, /setArena\(demo \? DEMO\.map : LEVEL_1\.map\)/);
});

test('gear: each level up pauses Play and offers 3 pieces; each piece gives a stat and goes up to Lv 5', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /id="gear-pick"/);
  assert.match(html, /id="gear-bar"/);
  assert.match(CLIENT, /const GEAR_CHOICES = 3/);
  for (const slot of ['weapon', 'shield', 'helmet', 'armor', 'gloves', 'pants', 'boots']) assert.match(CLIENT, new RegExp(`${slot}: \\{ icon`));
  assert.match(CLIENT, /queueGearPicks\(gained\)/, 'one pick per level gained');
  assert.match(CLIENT, /if \(state\.choice \|\| state\.options \|\| state\.over \|\| introHold\(\) \|\| ts < \(state\.hitstopUntil \|\| 0\)\) \{\n[\s\S]{0,1100}?\n\s+state\.pausedMs \+=/, 'the game is paused while picking');
  assert.match(CLIENT, /const GEAR_MAX = 10/); // v0.31: Andres eligió piezas de 10 niveles
  assert.match(CLIENT, /bolt: \{ icon: '✨', get label\(\) \{ return L\('Light bolt', 'Rayo de luz'\) \}/, 'the light bolt is a gear piece');
  assert.match(CLIENT, /function swordRules/, 'the sword swings by itself');
  assert.doesNotMatch(CLIENT, /function gearElementOf/, 'gear has no element anymore');
});

test('food: the only way to heal in Play, rare, a little more likely with low life', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(CLIENT, /if \(!state\.waves\) Combat\.regen\(c, dt, now\)/, 'no passive regen in Play');
  assert.match(CLIENT, /const FOOD = \{/);
  assert.match(CLIENT, /heal: 0\.25,/);
  assert.match(CLIENT, /lowHp: 0\.3,/);
  assert.match(CLIENT, /if \(p\.hp < p\.maxHp \* FOOD\.lowHp\) chance \+= FOOD\.lowBonus/, 'a small extra chance with low life');
  assert.match(CLIENT, /if \(killer && killer === state\.player && victim\.foe && state\.waves && !state\.demo\) \{ maybeDropFood\(victim, now\); maybeDropExcellent\(victim, now\) \}/, 'rats can drop food and, rarely, Excellent pieces');
  assert.match(CLIENT, /p\.hp = Math\.min\(p\.maxHp, p\.hp \+ p\.maxHp \* heal\)/, 'never above max');
  assert.match(CLIENT, /function eatFood\(now, heal = FOOD\.heal\)/, 'Play food heals FOOD.heal');
  assert.match(CLIENT, /function drawFood/);
  assert.match(html, /Solo los muslos de pollo te curan/);
  assert.match(EN, /Only chicken legs heal you/);
  assert.match(CLIENT, /mercyMs: 900,/, 'a short pause between bites since life does not heal by itself');
  assert.match(CLIENT, /touch: 0\.35,/, 'bite 4 at level 1 so Praderas can be finished (Andres, v0.23)');
  assert.match(CLIENT, /demoMercyMs: 500,/, 'the demo keeps its old pause so its death time does not move');
  assert.match(CLIENT, /helmet: \{ icon: HELM_ICON,/, 'the helmet is an original pixel-art knight helm, not an emoji');
  assert.doesNotMatch(CLIENT, /⛑/);
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(css, /font-family: 'Oswald';[\s\S]*src: url\('\.\/assets\/fonts\/oswald-700\.woff2'\)/, 'damage numbers use a self-hosted Oswald Bold');
  assert.ok(fs.existsSync(path.join(__dirname, '../public/assets/fonts/OFL.txt')), 'the Oswald license ships with the font');
  assert.doesNotMatch(css + CLIENT, /fonts\.googleapis\.com|fonts\.gstatic\.com/, 'nothing is loaded from Google');
  assert.match(CLIENT, /neutral: \{ size: 1, top: '#ffaa2a', bottom: '#ff9a1a' \}/, 'normal damage is a flat golden orange');
  assert.match(CLIENT, /if \(state\.waves && !p\.dead\) p\.hp = Math\.max\(1, Math\.round\(p\.maxHp \* ratio\)\)/, 'leveling up does not heal in Play');
  assert.match(CLIENT, /boosted\(c, now, \[Combat\.fire\(armed\(c, now\)/);
  assert.match(CLIENT, /state\.waves && !state\.demo && this === state\.player\) \? 0/, 'no aura in Play (the demo keeps it)');
  assert.equal(Combat.ADVANTAGE, 1.5);
  assert.equal(Combat.DISADVANTAGE, 0.75);
});

test('sound: an original epic theme and effects made with Web Audio, starting on the first interaction, with a remembered mute', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const audio = fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8');
  assert.match(html, /<script src="\.\/audio\.js[^"]*" defer><\/script>/);
  assert.match(html, /id="sound-button"/);
  assert.match(audio, /localStorage\?\.setItem\(KEY/, 'mute is remembered');
  assert.match(audio, /GESTURES = \['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'\]/, 'starts on the first interaction, also on touch screens');
  assert.match(audio, /ac\.state === 'running'\) \{\s*GESTURES\.forEach\(\(type\) => root\.removeEventListener/, 'keeps trying until the audio really runs');
  assert.match(audio, /audioSession\.type = 'playback'/, 'plays even with the iPhone silent switch on');
  // el audio de terceros: temas de PeriTune y el sonido de subir de nivel de Universfield, con licencia y créditos (ver README)
  assert.match(audio, /menu: \{ src: '\.\/assets\/music\/epic\.mp3'/, 'menu song: Epic by PeriTune');
  assert.match(audio, /level1: \{ loop: '\.\/assets\/music\/prairie3-loop\.ogg', src: '\.\/assets\/music\/prairie3\.mp3'/, 'level 1 song: Prairie3 by PeriTune, the loop version with the mp3 as a fallback');
  assert.match(audio, /boss: \{ loop: '\.\/assets\/music\/epic-battle-loop\.ogg', src: '\.\/assets\/music\/epic-battle\.mp3'/, 'the Titan Paladin plays Epic Battle in a seamless loop, with the mp3 as a fallback');
  assert.match(audio, /\/\/ gothic: \{ intro: '\.\/assets\/music\/gothic-dark-intro\.ogg'/, 'Gothic Dark is kept for map 2 but not used yet');
  assert.doesNotMatch(audio.replace(/^\s*\/\/.*$/gm, ''), /gothic-dark/, 'Gothic Dark plays nowhere for now');
  assert.match(audio, /b\.loop = true[\s\S]*?if \(introLeft > 0\) b\.start\(t \+ introLeft\)/, 'the loop starts right when the intro ends');
  assert.match(audio, /songOut\(name, true, true\)/, 'low HP: the current song pauses where it was (resumes after Crisis)');
  assert.match(audio, /elementSongReady\(n\) \/\/ no se pudo/, 'falls back to the mp3');
  assert.match(audio, /dark: \{ src: '\.\/assets\/music\/battlefield4\.mp3'/, 'darkness map song: BattleField4 by PeriTune');
  assert.match(audio, /crisis: \{ src: '\.\/assets\/music\/crisis\.mp3'/, 'low-HP song: Crisis by PeriTune');
  assert.deepEqual(fs.readdirSync(path.join(__dirname, '../public/assets/music')).sort(), ['battlefield4.mp3', 'crisis.mp3', 'epic-battle-loop.ogg', 'epic-battle.mp3', 'epic.mp3', 'gothic-dark-intro.ogg', 'gothic-dark-loop.ogg', 'gothic-dark.mp3', 'prairie3-loop.ogg', 'prairie3.mp3'], 'only the licensed songs');
  // efectos: level-up (Universfield, Pixabay), los del 400 Sounds Pack (CC0) y los propios de scripts/build-sfx.py
  const sfxFiles = ['bite.mp3', 'clone-death.mp3', 'curse.mp3', 'dash.mp3', 'death-bat.mp3', 'death-boss.mp3', 'death-mimic.mp3', 'death-rat-1.mp3', 'death-rat-2.mp3', 'death-rat-3.mp3', 'death-rat-big-1.mp3', 'death-rat-big-2.mp3', 'death-slime.mp3', 'gem-soft.mp3', 'gem.mp3', 'harsh-thud.mp3', 'hit-1.mp3', 'hit-2.mp3', 'hit-3.mp3', 'level-up.mp3', 'roll.mp3', 'sword-clash-1.mp3', 'sword-clash-2.mp3', 'sword-light.mp3', 'sword-slice.mp3', 'sword-unsheath.mp3', 'titan-charge.mp3', 'titan-cry.mp3', 'titan-slash.mp3', 'titan-voice.mp3', 'titan-warning.mp3', 'titan-wave.mp3', 'ult-spin.mp3', 'ultimate.mp3', 'weapon-equip.mp3', 'weapon-upgrade.mp3'];
  const songFiles = ['battlefield4.mp3', 'crisis.mp3', 'epic-battle-loop.ogg', 'epic-battle.mp3', 'epic.mp3', 'gothic-dark-intro.ogg', 'gothic-dark-loop.ogg', 'gothic-dark.mp3', 'prairie3-loop.ogg', 'prairie3.mp3', ...sfxFiles];
  assert.deepEqual(fs.readdirSync(path.join(__dirname, '../public/assets/sfx')).sort(), sfxFiles, 'only the licensed or self-made sound effects');
  for (const [, file] of audio.matchAll(/'[^']*?([\w-]+\.(?:mp3|ogg|wav|m4a))'/g)) assert.ok(songFiles.includes(file), `no other audio files (${file})`);
  for (const fx of ['swing', 'slash', 'blade', 'thunder', 'squeak', 'bite', 'chitter', 'ratHiss']) assert.match(audio, new RegExp(`\\b${fx}\\([^)]*\\) \\{`), `sound effect: ${fx}`);
  assert.match(CLIENT, /sound\?\.slash\?\.\(Boolean\(e\.boss\)\)/, 'the sword sounds when it lands (steel on steel against the Titan)');
  assert.match(CLIENT, /function hordeNoise/, 'the horde squeaks now and then');
  assert.match(CLIENT, /sound\?\.bite\?\.\(\)/, 'rats bite with a sound');
  // pantalón al máximo: la rodada pasa a ser un salto de rayo que lastima en el camino (también en la demo)
  assert.match(CLIENT, /const hasDash = \(p\) => hasFx\(p, 'pants'\)/, 'lightning dash from pants Lv 5 (FX_FROM)');
  assert.match(CLIENT, /if \(hasDash\(p\)\) \{\s*lightningDash\(p,/, 'the roll becomes the dash');
  assert.match(CLIENT, /if \(hasDash\(p\)\) \{\n\s*lightningDash\(p, p\.face/, 'the demo bot (Expert AFK AI) rolls, and dashes when maxed');
  assert.doesNotMatch(CLIENT, /rollBar\.hidden = Boolean\(state\.demo\)/, 'the roll bar shows in the demo too');
  assert.match(audio, /\bzap\(\) \{/, 'the dash has its own sound');
  // música y efectos por separado: dos niveladores en el menú y en las opciones de la partida (⚙️ o Esc)
  assert.match(audio, /musicOut\.connect\(master\)/, 'music has its own volume');
  assert.match(audio, /sfxOut\.connect\(master\)/, 'effects have their own volume');
  assert.match(audio, /LEVELS_KEY = 'titanhorde\.volume'/, 'the volumes are remembered');
  assert.equal((html.match(/data-level="music"/g) || []).length, 2, 'a music slider in the menu and in the options');
  assert.equal((html.match(/data-level="sfx"/g) || []).length, 2, 'an effects slider in the menu and in the options');
  assert.match(html, /id="options-button"/, 'Options button during the match');
  assert.match(CLIENT, /e\.key === 'Escape' && inArena\(\)/, 'Esc opens the options');
  assert.match(CLIENT, /state\.choice \|\| state\.options \|\| state\.over/, 'the options pause the match');
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  assert.match(readme, /Epic.*PeriTune/, 'the menu song is credited');
  assert.match(readme, /Crisis.*PeriTune/, 'the low-HP song is credited');
  assert.match(readme, /BattleField4.*PeriTune/, 'the darkness song is credited');
  assert.match(readme, /Epic Battle.*PeriTune/, 'the boss song is credited');
  assert.match(readme, /"Gothic Dark" \(guardada para el mapa 2/, 'Gothic Dark is kept for map 2');
  assert.match(readme, /"Prairie3".*PeriTune.*CC BY 4\.0/, 'the level 1 song is credited with its license');
  assert.match(audio, /const BPM = 132/, 'a driving, epic tempo');
  assert.match(audio, /const PHRASES = \[/, 'a fixed melody of our own');
  assert.match(audio, /const MENU_TRACK = /, 'an original rock theme for the menu');
  assert.match(audio, /const BPM = 152/, 'the menu theme is faster');
  assert.match(audio, /createWaveShaper/, 'distorted guitar');
  assert.match(audio, /const TRACKS = \{ menu: MENU_TRACK, level1: LEVEL1_TRACK, dark: LEVEL1_TRACK, boss: BOSS_TRACK, epic: MATCH_TRACK \}/);
  assert.match(audio, /const BPM = 144/, 'an original level 1 theme');
  assert.match(CLIENT, /sound\?\.music\?\.play\?\.\(themeOf\(demo \? DEMO\.map : LEVEL_1\.map\) === 'SHADOW' \? 'dark' : 'level1'\)/, 'the match switches to the map theme');
  assert.match(CLIENT, /sound\?\.music\?\.play\?\.\('boss'\)/, 'the boss has its own theme');
  assert.match(CLIENT, /sound\?\.music\?\.intensity\?\.\(elapsed \/ MATCH\.bossAt\)/, 'the level theme builds up with the minutes');
  for (const fx of ['step', 'shot', 'ultimate', 'roll', 'hurt', 'parry']) assert.match(audio, new RegExp(`\\n        ${fx}\\(`), fx);
  assert.match(CLIENT, /sound\?\.step\(\)/);
  assert.match(CLIENT, /if \(c === state\.player\) sound\?\.shot\(/);
});

test('controls: Space is the ultimate and there is no parry anymore', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.doesNotMatch(html, /id="parry-button"/);
  // v0.27: la línea larga de controles pasó a los consejos que se desplazan
  assert.match(CLIENT, /'<kbd>Space<\/kbd> or ⚡: class skill when its bar is full\. It calls the divine guardian\.', '<kbd>Espacio<\/kbd> o ⚡: habilidad de clase/);
  assert.match(CLIENT, /if \(isSpace\(e\) && inArena\(\) && !state\.choice\) \{\n\s+e\.preventDefault\(\)\n\s+if \(!e\.repeat\) useUltimate\(\)/);
  assert.doesNotMatch(CLIENT, /const PARRY = /);
});

test('the menu has a short How to play section with the controls and the goal', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const howto = html.slice(html.indexOf('<details class="howto">'), html.indexOf('</details>', html.indexOf('<details class="howto">')));
  assert.ok(howto.length > 0, 'How to play is on the menu');
  for (const words of ['Espacio', 'Shift', 'la espada pega sola', 'Paladín Titán', 'Nueva partida+', 'el hielo te congela', 'como en Pac-Man', 'minimapa', 'Opciones', 'salto de rayo', 'Lv 5', 'Créditos']) assert.ok(howto.includes(words), words);
  // Andres: sección de Créditos en el menú, con los autores de todo lo que no es propio (misma ventana que Cómo jugar)
  const credits = html.slice(html.indexOf('<details class="howto credits">'), html.indexOf('</details>', html.indexOf('<details class="howto credits">')));
  assert.ok(credits.length > 0, 'Credits are on the menu');
  assert.equal(credits.includes(I18N.TEXT['credits.list'].es), true);
  for (const words of ['Andrés Cabrera', 'Small Scale Interactive', 'luizmelo', 'PeriTune', 'Prairie3', 'CC BY 4.0', 'creativecommons.org/licenses/by/4.0', '400 Sounds Pack', 'Universfield', 'Pixabay', 'Oswald', 'Open Font License', 'DotGothic16'])
    for (const lang of ['es', 'en', 'ja']) assert.ok(I18N.TEXT['credits.list'][lang].includes(words), `${lang}: ${words}`);
  assert.match(CLIENT, /for \(const howto of document\.querySelectorAll\('\.howto'\)\) setupHowtoOne\(howto\)/, 'Close, Esc and tapping outside close it too');
  // Andres: los créditos suben como en una película, en bucle; se frenan con el mouse o el dedo; sin animaciones, lista fija
  assert.ok(credits.includes('class="credits-roll"') && credits.includes('class="credits-track"'));
  assert.match(CLIENT, /const CREDITS = \{ pxPerSec: 38 \}/);
  // Andres: el cartel de Navidad dice que es una prueba especial, no un evento
  assert.match(CLIENT, /L\('Special holiday test', 'Prueba especial por fiestas'\)/);
  assert.match(CLIENT, /t\.textContent = L\('Merry Christmas!', '¡Feliz Navidad!'\)/);
  assert.match(CLIENT, /sub\.textContent = L\('Special holiday test', 'Prueba especial por fiestas'\)/);
  assert.ok(html.includes('<small data-xmas-sub>Prueba especial por fiestas</small><strong data-xmas-title>¡Feliz Navidad!</strong>'));
  assert.doesNotMatch(html + CLIENT, /Evento de Navidad|Christmas event/);
  assert.match(CLIENT, /box\.addEventListener\('toggle', start\)/);
  const cssC = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(cssC, /\.credits-track\.is-rolling \{ animation: credits-roll var\(--roll-dur, 40s\) linear infinite; \}/);
  assert.match(cssC, /\.credits-roll:has\(a:hover\) \.credits-track,/);
  assert.doesNotMatch(cssC, /\.credits-roll:hover/);
  assert.match(CLIENT, /if \(e\.pointerType !== 'mouse'\) hold\(true\)\(\)/);
  assert.match(cssC, /prefers-reduced-motion: reduce\) \{\n    \.credits-roll \{ overflow-y: auto;/);
  const en = I18N.TEXT['howto.list'].en;
  for (const words of ['Space', 'Shift', 'sword swings by itself', 'Titan Paladin', 'New Game+', 'ice freezes you', 'like Pac-Man', 'minimap', 'Options', 'lightning dash', 'Lv 5', 'Credits']) assert.ok(en.includes(words), words);
  assert.equal(howto.includes(I18N.TEXT['howto.list'].es), true, 'the menu shows the Spanish list until the script runs');
});

test('excellent damage: a small base chance, raised by the Excellent set that drops very rarely and is picked up by walking near', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(CLIENT, /chance: 0\.04, \/\/ 4% de base/);
  assert.match(CLIENT, /const excellent = Math\.random\(\) < excChance\(p\)/, 'every sword hit rolls for excellent damage');
  assert.match(CLIENT, /excellent: \{ size: 1\.3, top: '#6dff45', bottom: '#14cc1e' \}/, 'excellent damage is green');
  assert.match(CLIENT, /if \(f\.heal\) g\.fillStyle = '#7fe6ff'/, 'healing is light blue so it does not look like excellent damage');
  for (const name of ['Excellent Helm', 'Excellent Armor', 'Excellent Gloves', 'Excellent Pants', 'Excellent Boots']) assert.match(CLIENT, new RegExp(`'${name}'`));
  assert.match(CLIENT, /cooldownMs: 90000,/, 'never two pieces back to back');
  assert.match(CLIENT, /filter\(\(k\) => !owned\.has\(k\)\)/, 'never a piece you already have');
  assert.match(CLIENT, /function drawLoot/, 'the piece lies on the ground with its name above it');
  assert.match(html, /set Excelente/);
  assert.match(EN, /Excellent set/);
});

test('the main menu fits in one screen with no scroll: modes, volume, language, armor and How to play all in sight', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(css, /body:not\(\.in-game\) \{\s*height: 100dvh;\s*overflow: hidden;/, 'the menu page does not scroll');
  assert.match(css, /\.menu-screen \.hero-knight \{\s*flex: 1 1 0;/, 'the knight takes the space that is left and shrinks on short screens');
  assert.match(css, /\.menu-screen \.modes \{\s*grid-template-columns: none;\s*grid-auto-flow: column;\s*grid-auto-columns: minmax\(0, 1fr\)/, 'the visible modes side by side');
  assert.match(css, /\.mode-card\[hidden\] \{ display: none; \}/, 'hidden modes take no room');
  assert.match(html, /class="menu-settings">[^]*id="inv-button"[^]*class="lang-switch lang-drop menu-lang"[^]*data-lang="ja"[^]*<details class="howto options-howto">[^]*data-volumes[^]*data-fullscreen[^]*data-fps-toggle[^]*<\/details>[^]*class="howto"[^]*<\/details>\s*<\/div>\s*<\/section>/, 'all the settings in one block on the menu; music, effects, fullscreen and FPS inside Options');
  const menuBlock = html.slice(html.indexOf('class="menu-settings"'), html.indexOf('<details class="howto options-howto">'));
  assert.doesNotMatch(menuBlock, /data-volumes|data-fps-toggle|data-fullscreen/, 'only the language stays in sight on the menu (Andres)');
  assert.match(css, /grid-template-areas:\s*"nick knight options"\s*"howto credits lang";/, 'desktop: two rows of buttons');
  assert.match(css, /grid-template-areas:\s*"nick lang"\s*"knight options"\s*"howto credits";/, 'phone: two columns');
  assert.match(css, /\.menu-settings \.howto\.options-howto \{ grid-area: options; \}/);
  assert.match(html, /class="howto-panel" role="dialog"/, 'How to play opens over the menu');
  assert.match(css, /\.howto-panel \{\s*position: fixed;/);
  assert.match(CLIENT, /function setupHowto\(\)/, 'Close, Esc or a tap outside close How to play');
});

test('the lightning dash is a visible trip, not a blink: the knight travels the path and hurts the rats as he passes', () => {
  assert.match(CLIENT, /const DASH = \{ dist: 0\.38, travelMs: 340,/, 'Andres (v0.25): longer');
  assert.match(CLIENT, /const steps = Math\.ceil\(DASH\.dist \/ DASH\.stepLen\)/, 'short steps: stops at bushes and pits');
  assert.match(CLIENT, /function drawDashResidue\(d, view, g\)/, 'lingering electric trail along the path');
  assert.match(CLIENT, /function dashSteer\(p, now\)/);
  assert.match(CLIENT, /function dashStep\(p, now, x0, y0\)/);
  assert.match(CLIENT, /dashSteer\(p, now\)[^]*const free = p\.move\(dt\)\s*dashStep\(p, now, x0, y0\)/, 'moves every frame and hits along the way');
  assert.match(CLIENT, /function drawDashGhosts/, 'afterimages along the path');
});

test('Japanese (v0.24): every line has its Japanese, in a pixel font with an open license that has every kanji the game uses', () => {
  const dir = path.join(__dirname, '../public');
  const css = fs.readFileSync(path.join(dir, 'styles.css'), 'utf8');
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const jaSrc = fs.readFileSync(path.join(dir, 'i18n-ja.js'), 'utf8');
  assert.match(jaSrc, /Machine translation by Claude \(v0\.24\): a native speaker still has to check it/);
  // cada L('English', 'Español') fijo del juego tiene su japonés en la lista
  const fixed = [...CLIENT.matchAll(/\bL\('((?:[^'\\\n]|\\.)*)', '(?:[^'\\\n]|\\.)*'\)/g)].map((m) => m[1].replace(/\\'/g, "'"));
  assert.ok(fixed.length > 100);
  for (const en of fixed) assert.ok(globalThis.I18N_JA.phrases[en], en);
  // los que llevan números o nombres traen el japonés como tercer argumento
  const withNumbers = [...CLIENT.matchAll(/\bL\(`/g)].length;
  assert.ok(withNumbers > 50);
  // la letra: DotGothic16 (SIL OFL 1.1), recortada, con su licencia al lado y solo para letras japonesas
  assert.ok(fs.statSync(path.join(dir, 'assets/fonts/dotgothic16-ja.woff2')).size < 120 * 1024, 'small: only what the game uses');
  assert.match(fs.readFileSync(path.join(dir, 'assets/fonts/OFL-DotGothic16.txt'), 'utf8'), /The DotGothic16 Project Authors[^]*SIL Open Font License, Version 1\.1/);
  assert.match(css, /font-family: 'TH Japanese';[^}]*src: url\('\.\/assets\/fonts\/dotgothic16-ja\.woff2'\) format\('woff2'\);\s*unicode-range: U\+3000-303F, U\+3040-30FF, U\+4E00-9FFF, U\+FF00-FFEF;/);
  assert.match(css, /--font: "Press Start 2P", "TH Japanese", ui-monospace, monospace;/, 'Latin letters stay in Press Start 2P');
  assert.doesNotMatch(css, /'Press Start 2P', monospace/, 'every pixel text can show Japanese');
  assert.doesNotMatch(CLIENT, /"Press Start 2P", (?:ui-)?monospace/, 'the map (canvas) too');
  const inFont = new Set(fs.readFileSync(path.join(dir, 'assets/fonts/dotgothic16-ja.kanji.txt'), 'utf8'));
  const used = new Set([...(jaSrc + CLIENT + html)].filter((c) => c >= '\u4e00' && c <= '\u9fff'));
  for (const c of used) assert.ok(inFont.has(c), `the kanji ${c} is missing from the font: run scripts/build-ja-font.py`);
});

test('three languages (v0.24): browser language by default, a 🌐 dropdown with Español / English / 日本語 in the menu and in Options, saved between visits', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const i18nSrc = fs.readFileSync(path.join(__dirname, '../public/i18n.js'), 'utf8');
  assert.equal(I18N.lang, 'en', 'a browser in any other language opens in English; a saved choice still wins');
  assert.deepEqual(I18N.LANGS, ['es', 'en', 'ja']);
  assert.deepEqual({ ...I18N.NAMES }, { es: 'Español', en: 'English', ja: '日本語' });
  assert.match(i18nSrc, /if \(\/\^es\\b\/i\.test\(String\(first\)\)\) return 'es'\n\s*if \(\/\^ja\\b\/i\.test\(String\(first\)\)\) return 'ja'\n\s*return 'en'/, 'es* opens in Spanish, ja* in Japanese, the rest in English');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<script src="\.\/i18n-ja\.js[^"]*" defer><\/script>\s*<script src="\.\/i18n\.js[^"]*" defer><\/script>\s*<script src="\.\/terrain\.js/, 'the texts load before the game, Japanese first');
  assert.equal((html.match(/data-lang-drop/g) || []).length, 2, 'one dropdown in the menu and one in Options');
  for (const l of ['es', 'en', 'ja']) assert.equal((html.match(new RegExp(`role="menuitemradio" data-lang="${l}"`, 'g')) || []).length, 2, l);
  assert.match(html, /aria-haspopup="menu" aria-expanded="false" data-lang-toggle/);
  assert.match(html, /var lang = \/\^es\\b\/i\.test\(first\) \? 'es' : \/\^ja\\b\/i\.test\(first\) \? 'ja' : 'en'/, 'the loading screen picks the same language before the game loads');
  // cada texto marcado en el HTML tiene su versión en los tres idiomas
  const keys = [...html.matchAll(/data-i18n(?:-html|-aria|-content)?="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length > 30);
  for (const k of keys) assert.ok(I18N.TEXT[k] && I18N.TEXT[k].es && I18N.TEXT[k].en && I18N.TEXT[k].ja, k);
  assert.match(i18nSrc, /const KEY = 'titanhorde\.lang'/, 'the choice is saved');
  assert.match(CLIENT, /const L = \(en, es, ja\) => \(globalThis\.I18n \? globalThis\.I18n\.L\(en, es, ja\) : es\)/);
  assert.match(CLIENT, /function setupLanguage\(refresh\)/);
  assert.match(CLIENT, /if \(drop && e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); close\(drop, true\) \}/, 'Esc closes the list without touching the pause menu');
  assert.equal(I18N.L('Victory!', '¡Victoria!'), 'Victory!', 'English by default');
  I18N.set('ja');
  assert.equal(I18N.lang, 'ja');
  assert.equal(I18N.L('Victory!', '¡Victoria!'), '勝利！', 'plain lines come from the Japanese list, by their English text');
  assert.equal(I18N.L('Lv 3', 'Nv 3', 'レベル3'), 'レベル3', 'lines with numbers pass the Japanese as a third argument');
  assert.equal(I18N.L('Not translated yet', 'Sin traducir'), 'Not translated yet', 'a missing line shows in English, never empty');
  assert.equal(I18N.t('mode.single.name'), 'ニューゲーム');
  assert.equal(I18N.locale, 'ja-JP');
  I18N.set('en');
});

test('in a match the page background is the map being played, never the old fire arena', () => {
  const dir = path.join(__dirname, '../public');
  const css = fs.readFileSync(path.join(dir, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(dir, 'retro-arena.js'), 'utf8');
  assert.doesNotMatch(css, /arena-fire\.png/);
  assert.equal(fs.existsSync(path.join(dir, 'assets/arena-fire.png')), false);
  assert.match(js, /function paintGame\(\)[\s\S]*?paint\(state\.mapId, 0\)/);
  assert.match(js, /if \(bg && inGame\(\)\) paintGame\(\)/);
  assert.match(js, /menuBackground\.refresh\(\) \/\/ el fondo de la página pasa a ser el mapa de la partida/);
  // el menú ya no pasa por las arenas viejas por elemento: solo la pradera y la oscuridad
  assert.match(js, /const order = globalThis\.VillageArt \? \['VILLAGE', 'MEADOW', 'DARK'\] : \['MEADOW', 'DARK'\]/);
  assert.doesNotMatch(js, /order = \['NEUTRAL', 'FIRE'/);
});

test('New Game opens a level select: level 1 playable, forest, ruins and volcano coming soon, darkness last', () => {
  const dir = path.join(__dirname, '../public');
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(dir, 'retro-arena.js'), 'utf8');
  const screen = html.match(/<section id="select-level"[\s\S]*?<\/section>/)[0];
  const cards = screen.match(/<button class="level-card[\s\S]*?<\/button>/g);
  assert.equal(cards.length, 5);
  assert.match(cards[0], /data-level-start="1"/);
  assert.doesNotMatch(cards[0], /disabled/);
  for (const c of cards.slice(1)) assert.match(c, /is-locked" type="button" aria-disabled="true" data-level-locked data-aura="\w+"[\s\S]*level\.soon/);
  assert.match(cards[1], /level\.forest\.name/);
  assert.match(cards[2], /level\.ruins\.name/);
  assert.match(cards[3], /level\.volcano\.name/);
  assert.match(cards[4], /data-level-thumb="DARK"[\s\S]*level\.final\.name/);
  assert.match(js, /btn\.dataset\.mode === 'single' \? runSelect\.open\(\) : btn\.dataset\.mode === 'afk' && screens\.afk \? afkSelect\.open\(\)\n\s*: btn\.dataset\.mode === 'demoplay' \? \(ENABLE_DEMO_PLAY && secretDemo\.tap\(btn\)\) : btn\.dataset\.mode === 'buy' \? buyCard\.tap\(btn\) : btn\.dataset\.mode === 'ngplus' && btn\.classList\.contains\('is-locked'\) \? ngLockedCard\.tap\(btn\) : btn\.dataset\.mode === 'full' && ENABLE_FULL_MODE \? secretFull\.tap\(btn\) : startGame\(btn\.dataset\.mode\)/);
  assert.match(js, /\[data-level-start\]'\)\.forEach\(\(btn\) => btn\.addEventListener\('click', \(\) => startGame\('single'\)\)\)/);
  I18n.set('en');
  assert.equal(I18n.t('level.soon'), '🔒 Coming soon');
  assert.equal(I18n.t('level.final.name'), '🌑 Abyss');
  assert.equal(I18n.t('level.volcano.name'), '🌋 Volcano');
  I18n.set('es');
  assert.equal(I18n.t('level.final.num'), 'Nivel final');
});

test('your knight has a golden ring on the ground, in Play and in the demo', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(js, /function drawHeroRing\(cx, feet, s, time, t = 1, boost = 0\)[\s\S]*?AURA_COLORS\.HOLY[\s\S]*?ctx\.ellipse\(cx, feet/);
  assert.match(js, /const HERO_RING = \{ fromLevel: 20, appearMs: 900 \}/);
  assert.match(js, /const RING = \{ spikes: 14, turnS: 14, rippleS: 1\.8, flat: 0\.3, tilt: 0\.6 \}/, 'floor ring: spikes, slow spin and ripples (Andres)');
  assert.match(js, /const ringStill = /, 'floor ring stays still with reduced motion');
  assert.match(js, /drawHeroRing\(cx, feet - lift, s, view\.time/, 'ring rises with the flying knight (Andres)');
  assert.match(js, /drawEnergyAura\(cx, feet - lift, s \* vs, aura/, 'aura rises with the flying knight (Andres)');
  assert.match(js, /if \(this\.level < from\) this\.ringAt = null/);
  assert.match(js, /this\.ringAt = this\.ringSeenLow \? view\.time : -Infinity/);
  assert.match(js, /drawHeroRing\(cx, feet - lift, s, view\.time, this\.ringAt != null \? clamp\(\(view\.time - this\.ringAt\) \/ HERO_RING\.appearMs, 0, 1\) : 1, boost\)/);
});

test('three rat tiers in every map: normal, big (x2) and elite with the red ring (x3)', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(js, /big: \{ hp: 2, dmg: 2,/);
  assert.match(js, /elite: \{ hp: 3, dmg: 3,/);
  assert.match(js, /const ratTier = \(n, m = 10\) => \(n % HORDE\.eliteEvery === 0 \? 'elite'/);
  assert.match(js, /const hasArenaBonus = \(c\) => Boolean\(c && c\.foe && c\.elite\)/, 'the red ring marks elites, not the map element');
  assert.doesNotMatch(js, /arena \? ARENA_FOE\.power/, 'no more double damage for the map element');
  assert.match(js, /new Foe\(w\.n, DEMO\.foeLevel, element, spot, ratTier\(w\.n, DEMO\.foeMinute\)\)/, 'the demo has elites too');
  I18n.set('en');
  assert.match(I18n.t('howto.list'), /Elite rats, with a red ring/);
  I18n.set('es');
  assert.match(I18n.t('howto.list'), /Las élite, con un aro rojo debajo, el triple/);
});

test('green rats poison, red rats burn, ice rats freeze, each with its own tint', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(js, /NATURE: \{ icon: '☠️'/, 'nature bites poison now, not thorns');
  assert.match(js, /\[\['FIRE', 'burnAt', 'burn'\], \['NATURE', 'poisonAt', 'poison'\]\]/, 'burn and poison both drain health over time');
  assert.match(js, /function hexFilter[\s\S]*?NATURE[\s\S]*?hue-rotate/);
  I18n.set('es');
  assert.match(I18n.t('howto.list'), /el veneno te saca vida/);
  I18n.set('en');
  assert.match(I18n.t('howto.list'), /poison drains your health/);
  I18n.set('es');
});

test('the other three luizmelo creatures join the hordes: bat from minute 1, slime from 2, mimic from 3', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(js, /bat: \{ hp: 0\.5,[^\n]*flies: true[^\n]*from: 1/);
  assert.match(js, /slime: \{ hp: 1\.6,[^\n]*hops: true[^\n]*from: 2/);
  assert.match(js, /mimic: \{ hp: 4,[^\n]*from: 3/);
  assert.match(js, /this\.flies \? \{ x: nx, y: ny \} : Terrain\.slide/, 'bats fly over trees and rocks');
  for (const kind of ['bat', 'slime', 'mimic']) {
    assert.ok(fs.existsSync(path.join(__dirname, `../public/assets/foes/${kind}.png`)), `${kind} sheet`);
  }
  assert.ok(!fs.existsSync(path.join(__dirname, '../public/assets/foes/Monsters Creatures Fantasy 2')), 'never the raw pack');
  I18n.set('en');
  assert.match(I18n.t('howto.list'), /Other creatures:[\s\S]*bats[\s\S]*slimes[\s\S]*mimics/);
  I18n.set('es');
  assert.match(I18n.t('howto.list'), /Otros bichos:[\s\S]*murciélagos[\s\S]*slimes[\s\S]*mímicos/);
});

test('the sword swing plays a real sword strike, the light bolt keeps the shield move, and the minimap is bigger', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(js, /melee: \{ row: 7, ms: 40 \}/);
  assert.match(js, /p\.act\('melee', now, angle\)/, 'the sword uses the strike');
  assert.match(js, /c\.act\('attack', now, angle\)/, 'the bolt keeps the shield move');
  assert.match(js, /else if \(kind === 'melee'\) this\.swingAt = now/);
  assert.match(js, /\?v=fk2`/, 'browsers fetch the new sheets');
  for (const f of ['knight-1', 'knight-4', 'paladin-0', 'paladin-1', 'paladin-4', 'paladin-5']) {
    const b = fs.readFileSync(path.join(__dirname, `../public/assets/champions/${f}.png`));
    assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [84 * 8, 78 * 8 * 8], `${f}: 8 animations x 8 directions`);
  }
  assert.match(fs.readFileSync(path.join(__dirname, '../scripts/build-champions.py'), 'utf8'), /\('melee', 'Melee2'\)/);
  assert.match(js, /const MINIMAP = \{ css: 240, maxFrac: 0\.34/);
});

test('trial: the wings turn with the knight (narrower and toward the back in profile), easy to switch off', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(js, /const WING_TURN = true/);
  assert.match(js, /const WING_SIDE_NARROW = 0\.2 /, 'in profile they keep 80% of their width');
  assert.match(js, /function drawWings\(c, cx, sy, d, size, t, dir = 2\)/);
  assert.match(js, /lookWings\(this\.level\), view\.time \/ 1000, this\.dir\)/);
});

test('wings on the back (v0.24): facing away they go in front of the body, inside the sprite; flap synced with the flight; easy to switch off', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(js, /const WING_BACK = true/, 'false goes back to v0.23 (always behind)');
  assert.match(js, /const wingsInFront = \(dir\) => WING_BACK && Math\.sin\(\(dir \* Math\.PI\) \/ 4\) < -0\.3/, 'rows NW, N and NE show the back');
  assert.match(js, /WING_BACK \? WING_STEPS \/ 2 : 0/, 'half a flap shifted: down when the body is up');
  assert.match(js, /function drawWingsFront\(owner, before, k, cx, sy, d, size, t, dir/);
  assert.match(js, /if \(!this\.dead && !wingsInFront\(this\.dir\)\) drawWings\(ctx/, 'on the canvas only when they go behind');
  assert.match(js, /drawWingsFront\(this, tag, k,/, 'between the knight and its name tag');
  assert.match(css, /\.map-sprite \.map-wings \{ image-rendering: pixelated; \}/);
});

test('a playable demo: the same demo as the automatic one, but you control the knight (off for now)', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /data-mode="demo"/, 'the automatic demo stays');
  assert.match(html, /class="mode-card is-locked" data-mode="demoplay" type="button" aria-disabled="true" hidden>/, 'out of the menu for now');
  assert.match(js, /const ENABLE_DEMO_PLAY = false/, 'off, the code stays');
  assert.match(js, /\(mode === 'demoplay' && !ENABLE_DEMO_PLAY\)\) return/, 'nothing reaches it');
  assert.match(js, /const SECRET = \{ taps: 10, gapMs: 2500/, '10 taps in a row open it');
  assert.match(js, /btn\.dataset\.mode === 'demoplay' \? \(ENABLE_DEMO_PLAY && secretDemo\.tap\(btn\)\)/);
  assert.equal(I18n.t('mode.demo.name'), 'Demo');
  assert.equal(I18n.t('mode.demoplay.buy'), 'Para jugar con el paladín al máximo, primero tenés que comprarle el juego a Andrés.');
  assert.match(js, /if \(taps < need\) \{[\s\S]*?\$\{keys\}\.buy/, 'each locked tap shows the joke');
  assert.match(js, /const secretDemo = secretCard\('demoplay', SECRET\.taps, 'mode\.demoplay', '🎮'\)/);
  assert.match(js, /const demo = mode === 'demo' \|\| mode === 'demoplay'/, 'same setup as the demo');
  assert.match(js, /manual: mode === 'demoplay'/);
  assert.match(js, /if \(state\.demo && !state\.demo\.manual\) afkThink\(/, 'no autopilot when you play');
  assert.match(js, /function roll\(\) \{[\s\S]{0,80}?if \(!p \|\| p\.dead/, 'you can roll / dash, also with 🌀 in the automatic demo');
  I18n.set('en');
  assert.equal(I18n.t('mode.demoplay.name'), 'Playable demo');
  I18n.set('es');
  assert.equal(I18n.t('mode.demoplay.name'), 'Demo jugable');
});

test('a class select after New Game: only the paladin for now, necromancer and a mystery class coming soon (Andres: no sorcerer)', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const screen = html.match(/<section id="select-class"[\s\S]*?<\/section>/)[0];
  assert.equal((screen.match(/class="level-card class-card/g) || []).length, 3);
  assert.equal((screen.match(/data-class-start=/g) || []).length, 1, 'only the knight can be picked');
  assert.equal((screen.match(/is-locked" type="button" aria-disabled="true" data-class-locked/g) || []).length, 2, 'necromancer and the mystery class are locked (clickable only to center them)');
  assert.ok(screen.indexOf('data-class-thumb="necro"') < screen.indexOf('data-class-thumb="mystery"'), 'paladin, necromancer, assassin');
  assert.doesNotMatch(screen + js, /sorcerer/i, 'no sorcerer anymore');
  assert.doesNotMatch(screen + js + fs.readFileSync(path.join(__dirname, '../public/i18n.js'), 'utf8'), /assassin|asesino|\brogue\b|pícaro/i, 'the third class is not named anywhere');
  assert.match(js, /if \(i !== focusIdx\) \{ e\.preventDefault\(\); focusCard\(i\); return \}/, 'a card off center slides to the center first (carousel)');
  assert.match(js, /if \(card\.hasAttribute\('data-class-start'\)\) \{ playerClass\.set\('paladin'\); refreshButton\(\); back\(\) \}/, 'only the knight; picking it saves it and goes back to the lobby');
  assert.match(js, /function back\(\) \{\n\s*runSelect\.open\(\)/, 'back from levels returns to New Game / New Game+');
  I18n.set('en');
  assert.equal(I18n.t('class.title'), 'Choose your class');
  assert.equal(I18n.t('class.necro.name'), '💀 Necromancer');
  I18n.set('es');
  assert.equal(I18n.t('class.mystery.name'), '???');
  I18n.set('en');
  assert.equal(I18n.t('class.mystery.name'), '???');
  I18n.set('es');
});

test('trial: the normal match has no level cap, the floor aura comes at 15 and beating the boss ends it with thanks; full game and VIP off, Buy game instead', () => {
  const fs = require('fs'); const path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(js, /const TRIAL = \{ ringLevel: 15 \}/);
  assert.match(js, /state\.trial = demo \|\| state\.full \? null : \{\}/);
  assert.match(js, /const from = state\.trial \? TRIAL\.ringLevel : HERO_RING\.fromLevel/);
  assert.match(js, /if \(m\.winAt && now >= m\.winAt\) return state\.trial \? endTrial\(now\) : endMatch\(now, true\)/);
  assert.match(js, /Llegaste al final de la prueba\. El juego completo está en desarrollo y todavía no está a la venta\./);
  assert.match(js, /if \(!state\.trial\) \{\n\s*ngWon = /, 'the trial does not unlock New Game+');
  // los 5 mapas: niveles al terminar cada uno, y el mapa 1 ajustado a ~15
  assert.match(js, /const MAP_LEVELS = \[15, 26, 37, 48, 60\]/);
  assert.match(js, /xpToNext: \(level\) => Math\.round\(XP_CURVE\.first \* XP_CURVE\.grow \*\* \(level - 1\)\)/);
  // modo completo (y New Game+): apagados, fuera del menú y sin forma de llegar; el código queda para más adelante
  assert.doesNotMatch(html, /data-mode="full"/, 'no VIP card');
  assert.doesNotMatch(html, /VIP/);
  assert.match(js, /const ENABLE_FULL_MODE = false/);
  assert.match(js, /state\.full = ENABLE_FULL_MODE && mode === 'full'/);
  assert.match(js, /btn\.dataset\.mode === 'full' && ENABLE_FULL_MODE \? secretFull\.tap\(btn\)/);
  // Nueva partida+ se ve con candado (para dar ganas) y al tocarla avisa que es del juego completo
  assert.match(html, /class="mode-card is-locked" data-mode="ngplus" type="button" aria-disabled="true">/);
  assert.match(js, /const n = ENABLE_FULL_MODE \? ngUnlocked\(\) : 0/);
  assert.match(js, /btn\.dataset\.mode === 'ngplus' && btn\.classList\.contains\('is-locked'\) \? ngLockedCard\.tap\(btn\)/);
  assert.match(js, /const ngLockedCard = noticeCard\(\(\) => I18n\.t\('mode\.ng\.locked'\)\)/);
  // Comprar juego: cuesta 1000 TC y avisa saldo insuficiente
  assert.match(html, /data-mode="buy"/);
  assert.match(js, /btn\.dataset\.mode === 'buy' \? buyCard\.tap\(btn\)/);
  I18n.set('es');
  assert.equal(I18n.t('mode.buy.name'), 'Comprar juego');
  assert.equal(I18n.t('tc.poor'), 'Saldo insuficiente');
  I18n.set('en');
  assert.equal(I18n.t('mode.buy.name'), 'Buy game');
  assert.equal(I18n.t('tc.poor'), 'Insufficient balance');
  I18n.set('es');
});

test('boss: the Titan Paladin is a giant dark clone of your knight with telegraphed attacks and a rage phase', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.doesNotMatch(src, /Rey Slime|Slime King|drawCrown/, 'no trace of the old boss');
  assert.match(src, /drawK: 4\.6/, 'titan sized');
  assert.match(src, /const titanSheet = /, 'uses your own knight sheet, darkened');
  assert.match(src, /const TITAN_SHEET = '\.\/assets\/champions\/knight-1\.png/, 'built on the original classic armor, not the paladin look');
  assert.match(src, /img\.src = TITAN_SHEET/);
  assert.match(src, /TITAN_HEAD/, 'glowing red eyes');
  for (const k of ['slash', 'charge', 'wave']) assert.match(src, new RegExp(`${k}: \\{ reach: `), `${k} attack`);
  assert.match(src, /rageAt: 0\.5/);
  assert.match(src, /b\.busyUntil = now \+ windMs/, 'it stands still while it warns');
  assert.match(src, /if \(!Combat\.canBeHit\(p, now\)\) return false/, 'the roll dodges its hits');
  assert.match(src, /state\.bossIntroAt = now/, 'boss entry');
  assert.match(src, /sound\?\.music\?\.play\?\.\('boss'\)/, 'Epic Battle when it comes');
  for (const f of ['i18n.js', 'index.html']) {
    const txt = require('fs').readFileSync(require('path').join(__dirname, '../public', f), 'utf8');
    assert.doesNotMatch(txt, /Rey Slime|Slime King/, `${f} names the new boss`);
  }
});

test('subir de nivel suena con "Level Up 08" de Universfield, por el bus de efectos y con crédito', () => {
  const fs = require('fs');
  const path = require('path');
  const audio = fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8');
  const client = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  const i18n = fs.readFileSync(path.join(__dirname, '../public/i18n.js'), 'utf8');
  assert.ok(fs.existsSync(path.join(__dirname, '../public/assets/sfx/level-up.mp3')), 'the processed level-up sound is in the repo');
  assert.match(audio, /levelUp: \{ src: '\.\/assets\/sfx\/level-up\.mp3'/, 'the level-up sound file');
  assert.match(audio, /g\.connect\(sfxBus\)/, 'it goes through the effects bus, so the effects volume and mute apply');
  assert.match(audio, /if \(!playSample\('levelUp', t\)\) sfx\.fanfare\(true\)/, 'falls back to the synthesized fanfare');
  assert.equal((client.match(/sound\?\.levelUp\(/g) || []).length, 1, 'only a real level up plays it');
  assert.match(client, /if \(gained > 0\) sound\?\.levelUp\(\)/, 'played whenever the player gains a level');
  assert.match(readme, /"Level Up 08" de Universfield.*Pixabay/, 'credited in the README with its license');
  assert.match(i18n, /"Level Up 08" de Universfield, en <a href="https:\/\/pixabay\.com\/"/, 'credited in Credits');
});

test('FPS: un contador chico abajo a la izquierda, que se prende en Opciones o con ?fps=1', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(html, /<div id="fps-meter" class="fps-meter" aria-hidden="true" hidden><\/div>/, 'the meter is on the map and hidden by default');
  assert.equal((html.match(/data-fps-toggle/g) || []).length, 2, 'a Show FPS box in the menu and in the in-game options');
  assert.match(css, /\.fps-meter \{[^}]*left: 8px;[^}]*bottom: 8px;[^}]*pointer-events: none;/, 'bottom left, away from the clock, gear, minimap and controls, and not tappable');
  assert.match(CLIENT, /const FPS_KEY = 'titanhorde\.fps'/, 'remembered between visits');
  assert.match(CLIENT, /get\('fps'\) === '1'/, '?fps=1 turns it on');
  assert.match(CLIENT, /if \(on\) raf = requestAnimationFrame\(tick\)/, 'nothing runs while it is off');
  assert.match(CLIENT, /fpsMeter\.init\(\)/, 'set up on start');
  assert.equal(I18n.t('fps.label'), '📈 Mostrar FPS');
});

test('app: instalable (manifest y service worker) y con botón de pantalla completa', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/manifest.webmanifest'), 'utf8'));
  const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest" \/>/, 'the page links the manifest');
  assert.equal(man.display, 'fullscreen', 'opens full screen, without the browser bar');
  assert.deepEqual(man.display_override, ['fullscreen', 'standalone']);
  assert.equal(man.start_url, './', 'relative, so it stays inside /titanhorde/');
  assert.equal(man.scope, './');
  for (const icon of man.icons) assert.ok(fs.existsSync(path.join(__dirname, '../public', icon.src)), icon.src);
  assert.ok(man.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'), 'a maskable icon for Android');
  assert.ok(man.icons.some((i) => i.sizes === '192x192'), 'a 192 icon');
  assert.match(sw, /fetch\(req\)\s*\.then/, 'network first, so a deploy never leaves an old version');
  assert.match(sw, /url\.pathname\.startsWith\(scope\.pathname\)/, 'only its own folder, never the main site');
  assert.match(sw, /req\.headers\.has\('range'\)/, 'audio range requests go straight to the network');
  assert.match(CLIENT, /window\.top !== window/, 'not registered inside the preview frame');
  assert.equal((html.match(/data-fullscreen hidden/g) || []).length, 2, 'a full screen button in the menu and in the options, hidden until supported');
  assert.match(CLIENT, /docEl\.requestFullscreen \|\| docEl\.webkitRequestFullscreen/, 'uses the Fullscreen API, with the webkit fallback');
  assert.equal(I18n.t('fullscreen.enter'), '⛶ Pantalla completa');
  I18n.set('en'); assert.equal(I18n.t('fullscreen.exit'), '⛶ Exit full screen'); I18n.set('es');
});

test('celular: joystick flotante y botones grandes de ultimate y rodada; en la PC todo igual', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(html, /id="touch-stick" class="touch-stick" aria-hidden="true" hidden><div class="stick-knob"><\/div>/);
  assert.match(src, /if \(e\.pointerType === 'mouse'\) return/, 'the mouse keeps working as before');
  assert.match(src, /touchStick\.init\(\)/);
  assert.equal(src.split('state.pressed.clear()').length - 1, 1, 'every pause also lets go of the stick (only clearInput clears keys)');
  const STICK = eval('(' + src.match(/const STICK = (\{[^\n]+\})/)[1] + ')');
  const stickPush = eval('(' + src.match(/(function stickPush\(m\) \{[\s\S]*?\n\})/)[1] + ')');
  assert.equal(stickPush(0.1), 0, 'a small dead zone');
  assert.ok(stickPush(0.3) > 0.35 && stickPush(0.3) < 1, 'analog: further means faster');
  assert.equal(stickPush(1), 1);
  assert.match(css, /body\.is-touch \.map-wrap \.dpad-btn\[data-dir\] \{ display: none; \}/, 'no arrows on the phone');
  assert.match(css, /body\.is-touch \.map-wrap \{\n    touch-action: none;/);
  assert.match(html, /En el celular, apoyá el dedo en cualquier parte del mapa y arrastrá/);
});

test('alas: con la armadura de paladín quedan igual; con la clásica, carmesí con borde de acero', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(src, /paladin: \{ fill: \[\[12, 12, 28\], \[20, 20, 46\], \[30, 28, 66\], \[42, 38, 90\], \[56, 48, 112\]\], edge: \[\[226, 150, 72\], \[176, 104, 46\]\]/, 'paladin wings unchanged');
  assert.match(src, /classic: \{ fill: \[\[28, 6, 10\]/);
  assert.match(src, /let WING_COLORS = WING_PALETTES\.paladin \/\/ las alas son las del paladín/, 'Wings of Paladin: always the paladin wings');
});

test('sonido al morir: cada bicho el suyo, sintetizado, con límite de voces para las hordas', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(src, /else if \(killed && target\.foe\) sound\?\.death\?\.\(\.\.\.deathSound\(target\)\)/);
  const deathSound = eval(src.match(/const deathSound = (\(e\) => [^\n]+)/)[1]);
  assert.deepEqual(deathSound({ boss: true, kind: 'rat' }), ['boss']);
  assert.deepEqual(deathSound({ kind: 'mimic' }), ['mimic']);
  assert.deepEqual(deathSound({ kind: 'rat', elite: true, special: false, element: 'PLAIN' }), ['rat', { big: true, element: null }]);
  assert.deepEqual(deathSound({ kind: 'rat', special: true, element: 'FIRE' }), ['rat', { big: false, element: 'FIRE' }]);
  // audio.js con un AudioContext de mentira
  let T = 100;
  const node = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : (o[k] = typeof k === 'string' && /^(connect|disconnect|start|stop|setValueAtTime|exponentialRampToValueAtTime|linearRampToValueAtTime|setTargetAtTime|cancelScheduledValues)$/.test(k) ? () => {} : k === 'curve' || k === 'buffer' ? null : node())) });
  class AC { constructor() { this.state = 'running'; this.sampleRate = 8000; this.destination = node() } get currentTime() { return T }
    createGain() { return node() } createDelay() { return node() } createBiquadFilter() { return node() } createOscillator() { return node() }
    createBufferSource() { return node() } createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) } } createDynamicsCompressor() { return node() }
    createWaveShaper() { return node() } createConvolver() { return node() } createStereoPanner() { return node() } resume() {} suspend() {} }
  const sb = { AudioContext: AC, localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, Math, Promise, Object, console };
  sb.self = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8'), sb);
  sb.Sound.unlock();
  for (const k of ['rat', 'bat', 'slime', 'mimic', 'boss']) { T += 3; assert.equal(sb.Sound.death(k), true, k); }
  T += 3;
  let played = 0;
  for (let i = 0; i < 30; i++) { T += 0.01; if (sb.Sound.death('rat')) played++; }
  assert.ok(played >= 3 && played <= 6, `a horde of 30 deaths plays only a few sounds (${played})`);
  assert.equal(sb.Sound.death('boss'), true, 'the boss always sounds');
  assert.match(fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8'), /const DEATH = \{ voices: 4, gapMs: 45, vol: 0\.7 \}/, 'deaths a bit quieter than the other effects');
  sb.Sound.setMuted(true);
  T += 3;
  assert.equal(sb.Sound.death('rat'), false, 'muted');
});

test('efectos en archivo: muertes, espada, golpes y el Titán, con más cuerpo y la versión sintetizada de respaldo', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const audio = fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  assert.match(audio, /"400 Sounds Pack" de ci \(itch\.io, CC0\)/, 'the weapon sounds say where they come from');
  assert.match(fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8'), /400 Sounds Pack/, 'credited in the README');
  assert.ok(fs.existsSync(path.join(__dirname, '../scripts/build-sfx.py')), 'the script that builds the own sounds is in the repo');
  for (const call of ["titan?.('slash')", "titan?.('charge')", "titan?.('wave')", "titan?.('cry')", 'upgrade?.()', 'equip?.()', 'unsheath?.()']) assert.ok(src.includes('sound?.' + call), call);
  const run = async (files) => {
    let T = 100;
    const played = [];
    const node = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : (o[k] = typeof k === 'string' && /^(connect|disconnect|start|stop|setValueAtTime|exponentialRampToValueAtTime|linearRampToValueAtTime|setTargetAtTime|cancelScheduledValues)$/.test(k) ? () => {} : k === 'curve' || k === 'buffer' ? null : node())) });
    class AC { constructor() { this.state = 'running'; this.sampleRate = 8000; this.destination = node() } get currentTime() { return T }
      createGain() { return node() } createDelay() { return node() } createBiquadFilter() { return node() } createOscillator() { return node() }
      createBufferSource() { const n = { connect() {}, disconnect() {}, stop() {}, loop: false, playbackRate: { value: 1 }, start() { if (n.buffer?.name) played.push(n.buffer.name) } }; return n }
      createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) } } createDynamicsCompressor() { return node() }
      createWaveShaper() { return node() } createConvolver() { return node() } createStereoPanner() { return node() }
      decodeAudioData(d, ok) { ok({ duration: 0.4, name: d.name }) } resume() {} suspend() {} }
    const fetch = (u) => Promise.resolve({ ok: files, arrayBuffer: () => Promise.resolve(Object.assign(new ArrayBuffer(8), { name: u.split('/').pop() })) });
    const sb = { AudioContext: AC, fetch, localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, Math, Promise, Object, console };
    sb.self = sb;
    vm.createContext(sb);
    vm.runInContext(audio, sb);
    sb.Sound.unlock();
    await new Promise((r) => setTimeout(r, 20));
    const S = sb.Sound;
    const hear = (fn) => { T += 3; played.length = 0; assert.equal(fn(), true); return played.join(' ') };
    return { S, hear, step: (dt) => { T += dt } };
  };
  const { S, hear, step } = await run(true);
  assert.match(hear(() => S.swing()), /^sword-(light|slice)\.mp3$/, 'sword swing from the pack');
  assert.match(hear(() => S.slash()), /^hit-\d\.mp3$/, 'a hit with body');
  assert.match(hear(() => S.slash(true)), /^sword-clash-\d\.mp3$/, 'steel on steel against the Titan');
  assert.equal(hear(() => S.hurt()), 'harsh-thud.mp3');
  for (const [fn, file] of [[() => S.ultimate(), 'ultimate'], [() => S.roll(), 'roll'], [() => S.zap(), 'dash'], [() => S.bite(), 'bite'], [() => S.upgrade(), 'weapon-upgrade'], [() => S.equip(), 'weapon-equip'], [() => S.unsheath(), 'sword-unsheath']]) assert.equal(hear(fn), file + '.mp3');
  for (const k of ['slash', 'charge', 'wave', 'cry']) assert.equal(hear(() => S.titan(k)), `titan-${k}.mp3`);
  assert.equal(hear(() => S.titan('voice')), 'titan-voice.mp3', "Andrés's voice for the titan warning");
  assert.match(hear(() => S.death('rat')), /^death-rat-\d\.mp3$/);
  assert.match(hear(() => S.death('rat', { big: true })), /^death-rat-big-\d\.mp3$/);
  for (const k of ['bat', 'slime', 'mimic', 'boss']) assert.equal(hear(() => S.death(k)), `death-${k}.mp3`);
  step(3);
  let n = 0;
  for (let i = 0; i < 30; i++) { step(0.01); if (S.death('rat')) n++; }
  assert.ok(n >= 3 && n <= 6, `still only a few deaths at once in a horde (${n})`);
  // sin los archivos: suena lo sintetizado, nada se rompe
  const off = await run(false);
  for (const fn of [() => off.S.swing(), () => off.S.slash(true), () => off.S.titan('wave'), () => off.S.death('mimic'), () => off.S.upgrade()]) assert.equal(off.hear(fn), '');
});

test('menú: ícono propio de la demo, fondo que pasea y cambio de armadura sin recargar', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const svg = fs.readFileSync(path.join(__dirname, '../public/assets/icons/demo.svg'), 'utf8');
  assert.match(html, /<img class="pix-icon" alt="" src="\.\/assets\/icons\/demo\.svg\?v=\d+">/);
  assert.ok(!html.includes('🤖'));
  assert.match(svg, /^<svg [^>]*viewBox="0 0 16 16"/);
  assert.equal(I18n.t('mode.demo.desc'), 'Mirá al paladín jugar solo con su build máxima');
  // la cámara del fondo pasea, pero con "reducir movimiento" queda quieta
  assert.match(CLIENT, /const drift = still \? null : driftAt\(now\)/);
  // cambiar de armadura en el Inventario cambia solo el caballero: no recarga la página
  const eq = CLIENT.slice(CLIENT.indexOf('    function equip(slot, id) {'), CLIENT.indexOf('    function render() {'));
  assert.match(eq, /heroKnight\.reload\(\)/);
  assert.ok(!eq.includes('location.reload'));
});

test('demo: invasión de titanes con aviso, solo en la Demo automática', () => {
  const audio = fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8');
  assert.match(CLIENT, /invasion: \{\s*firstMs: 30000,/, 'first invasion at 0:30 of the demo clock (Andres v0.27)');
  assert.match(CLIENT, /state\.invasion = demo && mode !== 'demoplay' \?/, 'only in the auto demo');
  assert.match(CLIENT, /sound\?\.titan\?\.\('warning'\)/, 'the warning plays its own sound');
  assert.match(CLIENT, /if \(victim\.boss\) \(victim\.copy \? copyDefeated\(now\) : victim\.invader \? invaderDefeated\(now\) : bossDefeated\(now\)\)/, 'an invader or the dark copy does not end the match');
  assert.match(audio, /titanWarning: \{ src: \['titan-warning\.mp3'\]/);
  assert.match(audio, /titanVoice: \{ src: \['titan-voice\.mp3'\]/, 'the titan voice file');
  assert.match(CLIENT, /now - inv\.warnAt >= cfg\.voiceMs\) \{\s*inv\.voiced = true\s*sound\?\.titan\?\.\('voice'\)/, 'the voice comes in over the drums, once per warning');
  assert.match(CLIENT, /inv\.warnAt = now\s*inv\.voiced = false/, 'every warning has its voice');
  assert.match(CLIENT, /now - m\.darkWarnAt >= DEMO\.invasion\.voiceMs\) \{\s*m\.darkVoiced = true\s*sound\?\.titan\?\.\('voice'\)/, 'the dark copy warning has the voice too');
  assert.match(fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8'), /Voz del Titán:\*\* la voz .* es de Andrés Cabrera/, 'credited');
});

test('demo: el caballero recibe daño de verdad y puede morir (Andres)', () => {
  assert.match(CLIENT, /hurt: \{\s*bite: 0\.03,/, 'bites take a share of max hp');
  assert.match(CLIENT, /\* \(state\.demo \? \(state\.invasion\?\.active \? DEMO\.hurt\.tense\.titan : DEMO\.hurt\.titan\) : 1\)/, 'titans hit the demo knight (harder during an invasion)');
  assert.doesNotMatch(CLIENT, /demoSecondWind/, 'no second wind: the demo knight can die');
  assert.match(CLIENT, /const killed = p\.hp === 0\n/);
  assert.doesNotMatch(CLIENT, /demoRegen|regenDelayMs/, 'v0.29 (Andres): no passive regen in the demo, only the rescue chicken heals');
  assert.match(CLIENT, /\n    redFoodRules\(now\)\n    if \(state\.demo\) \{\n        demoFoodRules\(now\)/, 'chicken in red, same rule in play and demo');
});

test('nickname: se pide al abrir, se guarda solo en el navegador y online está deshabilitado', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(HTML, /<div id="nick-dialog"[^>]*hidden>/);
  assert.match(HTML, /<input id="nick-input"[^>]*maxlength="16"/);
  assert.match(HTML, /<div class="nick-card is-soon" aria-disabled="true">/);
  assert.match(HTML, /<button[^>]*disabled data-i18n="nick\.soon">/);
  assert.equal((HTML.match(/data-nick-edit/g) || []).length, 2, 'change it from the menu and from Options');
  assert.match(CLIENT, /const NICK_KEY = 'titanhorde\.nick'/);
  assert.match(CLIENT, /if \(!NICK && !demoLink\(\)\) open\(false\)/, 'asked first when there is none (not over the Demo link)');
  assert.doesNotMatch(CLIENT, /fetch\([^)]*nick/i, 'the nickname is not sent anywhere');
});

test('el cartel de entrada del mapa va en su propio lienzo, encima de nombres y barras de vida', () => {
  const INDEX = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const CSS = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(INDEX, /<div id="map-sprites" class="map-sprites" aria-hidden="true"><\/div>\s*<!--[^\n]*-->\s*<canvas id="map-intro" class="map-intro" aria-hidden="true"><\/canvas>/);
  assert.match(CSS, /\.map-intro \{[^}]*z-index: 15;/);
  assert.match(CLIENT, /const introCtx = dom\.intro\?\.getContext\?\.\('2d'\) \|\| null/);
});

test('daño recibido: número rojo chiquito sobre el caballero, en el lienzo de arriba, golpes seguidos sumados', () => {
  assert.match(CLIENT, /if \(target === state\.player\) return addHurtNumber\(target, damage\)/);
  assert.match(CLIENT, /const HURT = \{ mergeMs: 260, ms: 750, size: 0\.72, rise: 0\.035, max: 6 \}/);
  assert.match(CLIENT, /overlayBegin\(\)[^\n]*\n    drawBossBar\(\)\n    drawBossIntro\(\)\n    drawHurtNumbers\(view\)\n    drawMapIntro\(\)/);
});

test('gemas de experiencia: caen al morir, vuelan como imán y un imán las junta todas', () => {
  const audio = fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8');
  assert.match(CLIENT, /dropGems\(victim, state\.demo \? DEMO\.killXp\(killer\.level\) : \(victim\.xp \?\? 1\) \* \(victim\.boss \? 1 : FOE\.xpK\), now\)/, 'xp drops as a gem');
  assert.match(CLIENT, /if \(!g\.fly && d < GEM\.magnet && now - g\.at >= GEM\.restMs\) \{ g\.fly = true; g\.speed = -GEM\.hop \}/, 'gems rest on the floor, then fly to you when close');
  assert.match(CLIENT, /magnet: 0\.05,/, 'you walk near to pick them up, in every mode');
  assert.match(CLIENT, /if \(!p\.dead && !state\.over && !state\.magnets\.length && now >= \(state\.magnetAt \|\| 0\)\) \{/, 'the magnet spawns in every mode');
  assert.doesNotMatch(CLIENT, /maybeDropMagnet/);
  assert.match(CLIENT, /sound\?\.gemMagnet\?\.\(c\.n\)/, 'chained pickup sound with the magnet');
  assert.match(CLIENT, /sound\?\.magnet\?\.\(\)/, 'magnet pulls every gem');
  assert.match(audio, /gemMagnet\(n = 0\) \{/);
  assert.match(CLIENT, /`\$\{L\('Paladin', 'Paladín'\)\} Lv\. \$\{this\.level\}`/, 'name on top, class and level below');
});

test('play: la copia oscura invade a mitad del mapa con aviso', () => {
  assert.match(CLIENT, /atMs: MATCH\.bossAt \/ 2/, 'appears at half the map');
  assert.match(CLIENT, /darkCopyRules\(now, elapsed\)/, 'the match clock runs it');
  assert.match(CLIENT, /if \(!m \|\| m\.boss \|\| m\.darkAt\) return/, 'once per match, not after the boss');
  assert.match(CLIENT, /sheet: p\.sheet \|\| sheetOf\(lookStage\(p\.level\)\)/, 'copies your current look');
  assert.match(CLIENT, /const lookStage = \(level\) => \(state\.demo \? INV\.armor\[INV\.armor\.length - 1\]\.stage :/, 'demo always wears the best armor (Andres)');
  assert.match(CLIENT, /el\.hidden = !\(afkOn\(\) \|\| demo\)/, 'DEMO banner on top during the demo (Andres)');
  assert.match(CLIENT, /big\.textContent = 'DEMO'/);
  assert.match(CLIENT, /topClear\(width, height, half\) \+ px \* 1\.2/, 'the DEMO banner, minimap and gear strip never cover the titan warning (Andres)');
  assert.match(CLIENT, /topClear\(width, height, w \/ 2 \+ 3\) \+ label \+ 10 \* dpr/, 'nor the titans health bar (Andres)');
  assert.match(CLIENT, /const MINIMAP = \{ css: 240, maxFrac: 0\.34, maxH: 0\.4, margin: 8, bigFrac: 0\.72, bigAlpha: 0\.72 \}/, 'bigger minimap (Andres)');
  // Andres: Tab mantenido (o tocar el minimapa) lo agranda en el centro, semitransparente; el juego no se pausa
  assert.match(CLIENT, /if \(e\.key === 'Tab' && inArena\(\) && !state\.options && !state\.choice\) \{[^\n]*\n\s*e\.preventDefault\(\)\n\s*if \(!e\.repeat\) state\.bigMap = !state\.bigMap/, 'Tab toggles the big minimap, ignores auto-repeat and keeps browser focus');
  assert.doesNotMatch(CLIENT, /if \(e\.key === 'Tab'\) state\.bigMap = false/, 'releasing Tab no longer closes it');
  assert.match(CLIENT, /function endMatch\(now, won\) \{\n\s*state\.bigMap = false/, 'the end of the match closes it');
  assert.match(CLIENT, /if \(minimapTap\(e\)\) return/, 'tapping the minimap opens it on phones');
  assert.match(CLIENT, /function clearInput\(\) \{\n\s*state\.bigMap = false/);
  assert.doesNotMatch(CLIENT, /bigMap[^\n]*pausedMs/, 'the game does not pause');
  assert.match(CLIENT, /const base = Math\.max\(10, world \* 0\.0166\)/, 'damage numbers a bit smaller (Andres)');
  assert.match(CLIENT, /placeTopBadge\(view\.time\)/, 'the DEMO banner moves down if the gear strip or minimap sit above it');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(css, /\.gear-slot \{[^}]*width: 30px;\s*height: 30px;\s*font-size: 18px;/, 'bigger gear strip (Andres)');
  assert.match(css, /max-width: calc\(100% - var\(--mm, 0px\) - 28px\)/, 'gear strip stays left of the minimap');
  assert.match(css, /\.dpad-btn\.dpad-roll \{\s*grid-column: 1;\s*grid-row: 1;/, 'roll button top left of the d-pad (Andres)');
  assert.doesNotMatch(css, /body\.is-demo \.dpad-roll/, 'roll button shows in the demo too');
  assert.match(CLIENT, /const ULT_SPIRAL = \{ w: 2\.4, out: 0\.8, trailS: 0\.22 \}/, 'maxed ultimate spirals out (Andres)');
  assert.match(CLIENT, /const ultMaxed = \(c\) => hasFx\(c, 'helmet'\)/);
  assert.match(CLIENT, /sound\?\.ultSpin\(\)/, 'with its own spin sound');
  assert.match(fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8'), /\.afk-badge--demo \{/);
  assert.match(CLIENT, /Te ha invadido una copia oscura/, 'Spanish warning');
  assert.match(CLIENT, /const rk = b\.reachK \|\| 1/, 'knight-sized reach');
});

test('master level: persistente, hasta 1000, en paralelo con la XP y no en la demo', () => {
  assert.match(CLIENT, /const MASTER_KEY = 'titanhorde\.master'/);
  assert.match(CLIENT, /localStorage\.setItem\(key, raw\)/, 'progress is saved in the browser (Andres)');
  assert.match(CLIENT, /localStorage\.getItem\(key\)/, 'and loaded back on reload');
  const noWipe = CLIENT.slice(0, CLIENT.indexOf('const WIPE = {')) + CLIENT.slice(CLIENT.indexOf('const wipeDialog'));
  assert.doesNotMatch(noWipe, /localStorage\.removeItem\('retroarena\.master'|removeItem\(k\)/, 'saved progress is only wiped by Borrar progreso');
  assert.match(CLIENT, /const saveMaster = \(\) => progressStore\.save\(MASTER_KEY/, 'one place to plug a database in later');
  assert.match(CLIENT, /const MASTER = \{ max: 1000, base: 200, k: 4, pow: 0\.75, afk: 0\.33 \}/, 'curve and AFK share');
  assert.match(CLIENT, /gainMaster\(amount\) \/\/ el master level suma en paralelo/, 'every gem also counts for master');
  assert.match(CLIENT, /if \(state\.demo \|\| !state\.waves \|\| master\.lv >= MASTER\.max/, 'not in the demo');
  assert.match(CLIENT, /masterLine\(\)/, 'shown at the end of the match');
});

test('modo AFK: juega torpe toda la partida, XP de partida completa y 33% de master, no se toma el control', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(HTML, /data-mode="afk"/, 'menu card');
  assert.match(HTML, /id="afk-badge"/, 'visible AFK label');
  assert.match(CLIENT, /const afk = mode === 'afk'/, 'a normal match');
  assert.doesNotMatch(CLIENT, /amount \*= AFK\.xp/, 'match XP stays at 100%');
  assert.match(CLIENT, /master\.xp \+= amount \* \(afkOn\(\) \? MASTER\.afk : 1\)/, '33% master XP');
  assert.ok(!/afkTakeOver|afk\.manual/.test(CLIENT), 'no way to take control');
  assert.match(CLIENT, /if \(afkOn\(\) && inArena\(\) && \(KEY_DIRS\[e\.key\] \|\| isSpace\(e\) \|\| e\.key === 'Shift' \|\| \/\^\[1-3\]\$\/\.test\(e\.key\)\)\) \{\s*e\.preventDefault\(\)\s*return/, 'game keys do nothing in AFK');
  assert.match(CLIENT, /if \(afkOn\(\) \|\| \(state\.demo && !state\.demo\.manual\)\) return \/\/ AFK y Demo automática: tocar el mapa no mueve al caballero/, 'touch does nothing');
  assert.match(CLIENT, /if \(afkOn\(\)\) return \/\/ en AFK lo maneja el caballero/, 'ultimate button does nothing');
});

test('cartel de entrada del mapa: Praderas, Mapa 1', () => {
  assert.match(CLIENT, /MEADOW: \{ icon: '🌳', get label\(\) \{ return L\('Meadows', 'Praderas'\) \} \}/);
  assert.match(CLIENT, /MEADOW: \{ get sub\(\) \{ return L\('Map 1', 'Mapa 1'\) \}, top: '#e9ffb0'/, 'map colors (Andres)');
  assert.match(CLIENT, /DARK: \{ sub: '', top: '#f1dcff'/, 'Abismo: only the map name (Andres v0.27)');
  assert.match(CLIENT, /const slide = \(k\) => -\(\(1 - k\) \*\* 3\) \* width \* 0\.6 \+ outK \*\* 2 \* width \* 0\.35/, 'slides in from the left (Andres)');
  assert.match(CLIENT, /function mapIntroArt\(name, px, tw, pad, cfg, t, store = introArt\)/);
  assert.match(CLIENT, /state\.mapIntro = \{ at: performance\.now\(\) \+ MAP_INTRO\.delayMs, map: state\.mapId \}/);
  // Andres: se juega cuando termina el cartel (reloj del juego parado, sin teclas guardadas, sin rodar ni ultimate)
  assert.match(CLIENT, /const introHold = \(\) => Boolean\(state\.mapIntro\) && performance\.now\(\) < state\.mapIntro\.at \+ MAP_INTRO\.inMs \+ MAP_INTRO\.holdMs \+ MAP_INTRO\.outMs/);
  assert.match(CLIENT, /const t = performance\.now\(\) - it\.at/);
  assert.match(CLIENT, /if \(introHold\(\)\) return \/\/ durante el cartel del mapa/);
  assert.match(CLIENT, /state\.choice \|\| state\.options \|\| introHold\(\) \|\| !Combat\.canUltimate/);
  assert.match(CLIENT, /state\.choice \|\| state\.options \|\| introHold\(\)\) return\n\s+const now = clock\(\)\n\s+if \(now < \(p\.nextRollAt/);
  assert.match(CLIENT, /drawMapIntro\(\)/);
});

test('versión del juego en el menú y en la partida', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(CLIENT, /const GAME_VERSION = '0\.34'/);
  assert.equal((HTML.match(/data-version/g) || []).length, 3, 'entry logo, menu and map');
  assert.match(HTML, /<span class="game-version game-version--boot" data-version>v0\.34 alpha<\/span><\/span><span class="logo-wing logo-wing--right"/, 'v0.29 (Andres): the entry screen logo shows the version too');
});

test('inventario: master level desbloquea armaduras, espadas, escudos y las Wings of Paladin, con bonos chicos y tope', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(HTML, /id="inv-button"/, 'menu button');
  assert.match(HTML, /id="inv-dialog"/, 'dialog');
  assert.match(CLIENT, /const INV_KEY = 'titanhorde\.inventory'/, 'saved through progressStore');
  assert.match(CLIENT, /cap: \{ dmg: 0\.15, red: 0\.15 \}/, 'bonus cap 15%');
  assert.match(CLIENT, /\{ id: 'paladin-wings', ml: 400, dmg: 0\.05, red: 0\.05, name: 'Wings of Paladin' \}/, 'wings at Master level 400');
  const sets = CLIENT.match(/skin: '(classic|paladin)', stage: \d, ml: \d+/g);
  assert.equal(sets.length, 5, '5 sets, paladin line only');
  assert.deepEqual(sets.map((x) => Number(x.match(/stage: (\d)/)[1])), [0, 2, 3, 4, 5], 'from the plainest sheet to the best');
  assert.ok(sets.every((x) => x.startsWith("skin: 'paladin'")), 'no classic sets');
  assert.match(CLIENT, /previewPainter|armorPainter/, 'animated previews in the Inventario');
  assert.match(CLIENT, /focus\?\.\(\{ preventScroll: true \}\)/, 'opens at the top');
  assert.match(CLIENT, /const powerOf = \(c, now, kind\) => \(kind === 'sword' \? 1 \+ gearBonus\(c, 'weapon'\) : 1\) \* invDmgK\(c\)/, 'damage bonus');
  assert.match(CLIENT, /\* \(1 - gearBonus\(p, 'shield'\)\) \* \(1 - invRed\(p\)\)/, 'damage taken bonus');
  assert.match(CLIENT, /const invActive = \(c\) => Boolean\(c && c === state\.player && state\.waves\)/, 'Nueva partida, AFK and Demo');
  assert.match(CLIENT, /const runInv = \(\) => \(state\.demo \? DEMO_INV : inventory\)/, 'v0.29 (Andres): the demo uses the max Inventory, not yours');
  assert.match(CLIENT, /const DEMO_INV = \{ armor: INV\.armor\[INV\.armor\.length - 1\]\.id, wings: INV\.wings\[INV\.wings\.length - 1\]\.id \}/);
  assert.match(CLIENT, /const FLIGHT = \{ lift: 0\.09, bob: 0\.03, hz: 0\.5, speed: 0\.08 \}/, 'wings: visible flight and +8% speed');
  assert.match(CLIENT, /const HERO_ARMOR = \(\) => equippedArmor\(\)/, 'menu shows the equipped set (v0.27)');
  assert.match(CLIENT, /if \(lift > 0\) \{/, 'shadow only while flying');
  assert.match(CLIENT, /flightSpeedK\(p\)/);
  assert.match(CLIENT, /🔓 Nuevo en el Inventario/, 'unlock notice');
  assert.match(CLIENT, /const INV_GEAR = false\nconst INV_SLOTS = INV_GEAR \? \['armor', 'sword', 'shield', 'wings'\] : \['armor', 'wings'\]/, 'only armor and wings for now');
});

test('escala de poder: el daño y la vida crecen con el nivel y los enemigos nacen a tu escala', () => {
  assert.match(CLIENT, /const POWER = \{ grow: 1\.1, maxLevel: 40 \}/);
  assert.match(CLIENT, /const powerScale = \(level\) => POWER\.grow \*\* \(clamp\(Math\.floor\(level \|\| 1\), 1, POWER\.maxLevel\) - 1\)/);
  assert.match(CLIENT, /this\.pw = powerScale\(state\.player\?\.level\)[^\n]*\n\s+this\.maxHp = Math\.round\(this\.pw \* Combat\.maxHp/, 'rats');
  assert.match(CLIENT, /this\.pw = powerScale\(state\.player\?\.level\)[^\n]*\n\s+this\.maxHp = Math\.round\(this\.pw \* BOSS\.hp/, 'titans and the dark copy');
  assert.match(CLIENT, /Math\.round\(Combat\.maxHp\(c\.level\) \* powerScale\(c\.level\) \* \(1 \+ gearBonus\(c, 'armor'\)\)\)/, 'player HP');
  assert.match(CLIENT, /power \* powerScale\(p\.level\) \* \(excellent/, 'sword');
  assert.match(CLIENT, /power \* \(e\.pw \|\| 1\)\) \* \(e\.boss \? FOE\.bossTouch : FOE\.touch \* earlyK\(now, EARLY\.bite\)\)/, 'bites');
  const S = (l) => 1.1 ** (Math.min(40, Math.max(1, l)) - 1);
  assert.ok(Math.round(S(60) * 46) > 1000, 'demo hits in the thousands');
});

test('modo admin oculto: 15 toques en la versión, trucos escondidos', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(CLIENT, /const ADMIN = \{ taps: 15, gapMs: 1500, key: 'titanhorde\.admin' \}/);
  assert.match(CLIENT, /function stepLevel\(delta\) \{\n\s+const p = state\.player\n\s+if \(!p \|\| !adminOn\(\)\) return/, 'level buttons');
  assert.match(CLIENT, /m\.boss \|\| !adminOn\(\)\) return/, 'skip');
  assert.match(CLIENT, /if \(!adminOn\(\)\) return 1/, '?level only in admin');
  assert.match(CSS, /\.map-bar \.level-test \{ display: ?none/);
  assert.match(CSS, /body\.is-admin \.map-bar \.level-test/);
  // la versión va en una etiqueta bajo el logo (Andres), una sola vez en el menú; ahí están los 15 toques
  assert.match(HTML, /<h1 id="title-mode"[^\n]*class="game-version game-version--logo" data-version/);
  assert.doesNotMatch(HTML, /game-version--menu/);
  assert.match(CLIENT, /document\.querySelector\('\.game-version--logo'\)/);
});

test('navidad: cartel y nieve en el menú, por fecha y con interruptor', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(CLIENT, /const XMAS = \{ enabled: true, lights: true, from: \[12, 1\], to: \[1, 6\] \}/);
  assert.match(CLIENT, /const xmasLights = \(\) => XMAS\.lights && xmasOn\(\)/, 'bush lights only on those dates, with a switch (Andres)');
  assert.match(CLIENT, /ArenaArt\.render\(Terrain\.MAPS\[mapId\]\.grid, phase, themeOf\(mapId\), \{ lights, wrap: Terrain\.wraps\(mapId\) \}\)/);
  assert.match(HTML, /class="xmas-banner" data-xmas hidden/);
  assert.match(HTML, /class="xmas-snow" data-xmas/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'icons', 'xmas-tree.svg')));
});

test('espadazo y bolas de luz: crecen con el equipo, remate al máximo y destello que corta', () => {
  assert.match(CLIENT, /const swordK = \(c\) => 1 \+ gearLv\(c, 'weapon'\) \* MELEE\.perLv/);
  assert.match(CLIENT, /fxR: 1\.25, perLv: 0\.05, minK/);
  assert.match(CLIENT, /const reach = \(e\) => MELEE\.reach \* slashK\(p\) \+ e\.size \* 0\.35/, 'hit reach follows the drawn slash');
  assert.match(CLIENT, /minK: 0\.75, curve: 1\.3, slow: 0\.4 \}/, 'slash is half size without a sword and grows to the same max');
  assert.match(CLIENT, /const power = MELEE\.power \* slow \* powerOf\(p, now, 'sword'\)/, 'slower swings hit harder: same damage per second');
  assert.match(CLIENT, /if \(sl\.max\) drawSlashSpikes/);
  assert.match(CLIENT, /stabRaysHit\(p, pc, st\.rays, power, now, cut\)/, 'light stab rays cut once per enemy');
  assert.match(CLIENT, /const STAB = \{ ms: 460, meet: 0\.55, spread: 0\.8, len: 4\.2, width: 0\.007, power: 0\.4, rays: 12, tail: 0\.62, fwd: 3, fwdLen: 3\.2, fwdSide: 2\.5 \}/);
  // Andres: al cerrarse en la espalda, unas ráfagas siguen hacia adelante juntas en punta (no otro abanico) y cortan
  assert.match(CLIENT, /rays\.push\(\{ a: angle, len: reach \* STAB\.fwdLen \* \(0\.55 \+ 0\.45 \* sp\), fwd: true,/);
  assert.match(CLIENT, /const stabMax = \(p\) => hasFx\(p, 'weapon'\)/, 'electric gusts only at max sword or in the demo');
  assert.match(CLIENT, /if \(stabMax\(p\)\) \{/);
  assert.match(CLIENT, /state\.stabs = \(state\.stabs \|\| \[\]\)\.filter\(\(s\) => now - s\.at < STAB\.ms\)\.concat\(st\)/, 'each stab plays to the end and the next one starts on top (Andres)');
  assert.match(CLIENT, /for \(const st of state\.stabs\) drawOneStab\(view, st\)/);
  assert.doesNotMatch(CLIENT, /forward: true/, 'no forward stab line (Andres)');
  assert.doesNotMatch(CLIENT, /drawBackFlash/, 'no more arc behind the knight');
  assert.match(CLIENT, /b\.radius = Combat\.PROJECTILE_RADIUS \* \(1 \+ LIGHT_ORB\.perLv \* lv\)/, 'light bolts grow');
  assert.match(CLIENT, /if \(pr\.fancy\) drawLightOrb/);
  assert.match(CLIENT, /b\.fancy = true \/\/ el mismo aspecto/, 'ultimate balls too');
});

test('en la compu el mapa no pasa de la proporción de 1920x1080 en pantalla completa', () => {
  assert.match(CLIENT, /maxAspect: 1\.86/);
  assert.match(CLIENT, /touch \|\| full \? wide/);
  // el zoom del navegador no cuenta como pantalla completa: nada de innerWidth/innerHeight contra screen
  assert.match(CLIENT, /display-mode: fullscreen/);
  assert.match(CLIENT, /window\.outerHeight >= \(window\.screen\?\.height \?\? Infinity\) - 1 && window\.outerWidth >= \(window\.screen\?\.width \?\? Infinity\) - 1/);
  // Andres: en ventana la cámara un poco más lejos, como al 67%; pantalla completa y celulares igual
  assert.match(CLIENT, /windowK: 0\.87/);
  assert.match(CLIENT, /state\.camK = touch \|\| full \? 1 : VIEW\.windowK/);
  assert.match(CLIENT, /Math\.min\(w, h\) \* VIEW\.byH \* camK/);
  // el personaje es un paladín; 3 espadas en triángulo con la mitad del daño por espada
  assert.match(CLIENT, /label: demo \? L\('Paladin', 'Paladín'\)/);
  assert.match(CLIENT, /count: \(\) => 3,/);
  assert.match(CLIENT, /power: \(lv\) => 0\.2 \+ 0\.025 \* lv,/);
  assert.doesNotMatch(CLIENT, /window\.innerHeight >= screen\.height/);
  assert.match(CLIENT, /touch \|\| full \? wide : Math\.min\(wide, Math\.round\(dom\.canvas\.height \* VIEW\.maxAspect\)\)/);
  // ventana 1890x830 queda en 1544x830 (las líneas de Andres); en pantalla completa no hay tope
  assert.equal(Math.min(1890, Math.round(830 * 1.86)), 1544);
});

test('el juego se llama Titan Horde (antes RetroArena) y lo guardado en el navegador se conserva', () => {
  const vm = require('vm');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<title>TITAN HORDE<\/title>/);
  assert.match(html, /<h1 id="title-mode" class="game-title game-logo" aria-label="TITAN HORDE"><span class="logo-wing logo-wing--left" aria-hidden="true"><\/span><span class="logo-words"><img class="logo-word logo-titan" src="\.\/assets\/icons\/logo-titan\.png/);
  assert.match(html, /draggable="false">(<span class="game-version[^<]*<\/span>)?<\/span><span class="logo-wing logo-wing--right" aria-hidden="true"><\/span><\/(h1|div)>/, 'wings on both sides: navy left, crimson right');
  const cssL = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(cssL, /animation: logo-wing-flap 2s steps\(36\) infinite;/, 'the wings flap like the paladin wings, at 18 frames per second (Andres: 12 too choppy, smooth too fluid)');
  assert.match(cssL, /logo-wing--right \{ background-image: url\("\.\/assets\/icons\/logo-wing-crimson\.png/);
  assert.match(cssL, /to \{ background-position-x: 102\.8571%; \}/, '36/35: each step lands on a frame');
  assert.doesNotMatch(cssL, /logo-wing-left|logo-wing-right \{|logo-wing-feathers/, 'no smooth CSS turn');
  const size = (f) => { const b = fs.readFileSync(path.join(__dirname, '../public/assets/icons', f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  for (const f of ['logo-wing-navy.png', 'logo-wing-crimson.png']) assert.deepStrictEqual(size(f), [79 * 36, 110], f + ' is a strip of 36 frames of 79x110');
  assert.match(cssL, /aspect-ratio: 79 \/ 110;/);
  // v0.34 (Andres, imagen de referencia): letras gruesas propias con degradé y alas levantadas de filos finos
  assert.deepStrictEqual(size('logo-titan.png'), [50, 13]);
  assert.deepStrictEqual(size('logo-horde.png'), [51, 13]);
  assert.match(fs.readFileSync(path.join(__dirname, '../scripts/build-logo.py'), 'utf8'), /'titan': \[\(255, 246, 170\)/);
  const wingPy = fs.readFileSync(path.join(__dirname, '../scripts/build-logo-wing.py'), 'utf8');
  assert.match(wingPy, /flap=math\.sin\(phase\)\*0\.09/, 'same flap as wingSprite in the game');
  assert.match(wingPy, /STEPS=36\nROTATE=True/, 'the turn is drawn in the frames');
  assert.match(cssL, /prefers-reduced-motion: reduce\) \{\n    \.game-logo \.logo-wing \{ animation: none; \}/, 'still with reduced motion');
  assert.doesNotMatch(cssL, /logo-wing--right \{ transform: scaleX\(-1\)/);
  assert.ok(!fs.existsSync(path.join(__dirname, '../public/assets/icons/logo-wing-gold.png')) && !fs.existsSync(path.join(__dirname, '../public/assets/icons/logo-wing-red.png')), 'the old wings are gone');
  assert.match(html, /<img class="logo-word logo-horde" src="\.\/assets\/icons\/logo-horde\.png/);
  assert.match(html, /apple-mobile-web-app-title" content="Titan Horde"/);
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/manifest.webmanifest'), 'utf8'));
  assert.equal(man.name, 'Titan Horde');
  assert.equal(man.short_name, 'Titan Horde');
  for (const lang of ['es', 'en']) {
    assert.ok(I18N.TEXT['meta.description'][lang].startsWith('Titan Horde'), lang);
    assert.ok(I18N.TEXT['credits.list'][lang].includes('Titan Horde'), lang);
  }
  // ningún texto que se ve dice el nombre viejo
  const pub = ['index.html', 'i18n.js', 'manifest.webmanifest'].map((f) => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8')).join('\n');
  assert.doesNotMatch(pub.replace(/'retroarena\.'/g, '').replace(/se llamaba RetroArena/, '').replace(/retro-arena\.js/g, ''), /Retro ?Arena|RETRO/);
  // la app instalada se actualiza: caché nueva y la vieja se borra
  const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  assert.match(sw, /const CACHE = 'titanhorde-v1'/);
  assert.match(sw, /k\.startsWith\('retroarena-'\)/);
  // migración: las claves viejas se copian una vez, sin pisar las nuevas ni borrar las viejas
  const store = new Map([['retroarena.nick', 'Andres'], ['retroarena.master', '{"lv":120}'], ['retroarena.lang', 'es'], ['titanhorde.fps', '1'], ['retroarena.fps', '0'], ['otra.cosa', 'x']]);
  const localStorage = {
    get length() { return store.size },
    key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const sb = { localStorage };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/i18n.js'), 'utf8'), sb);
  assert.equal(store.get('titanhorde.nick'), 'Andres');
  assert.equal(store.get('titanhorde.master'), '{"lv":120}');
  assert.equal(store.get('titanhorde.fps'), '1', 'a new value is not overwritten');
  assert.equal(store.get('retroarena.nick'), 'Andres', 'the old keys stay');
  assert.equal(store.get('titanhorde.migrated'), '1');
  assert.equal(sb.I18n.lang, 'es', 'the saved language comes along');
});

test('maldición propia (hechizo analógico) al tirar la ultimate al máximo: anillo grande y +30% de daño', () => {
  // Andres: el clima de unas voces épicas, hecho de cero; no copia ni usa audio de otro juego
  const py = fs.readFileSync(path.join(__dirname, '../scripts/build-sfx.py'), 'utf8');
  assert.match(py, /def curse\(\):/);
  assert.match(py, /'curse': curse,/);
  assert.ok(fs.statSync(path.join(__dirname, '../public/assets/sfx/curse.mp3')).size > 5000);
  // Andres: suena al tirar la ultimate al máximo (siempre en la demo), agranda el anillo del piso y sube el daño
  assert.match(fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8'), /curse: \{ src: \['curse\.mp3'\]/);
  assert.match(CLIENT, /const CURSE = \{ dmg: 0\.3, ms: 4000, grow: 2\.3,/);
  assert.match(CLIENT, /c\.curseUntil = now \+ CURSE\.ms[^\n]*\n\s*sound\?\.curse\(\)/, 'only in the ultMaxed branch of castUltimate');
  assert.match(CLIENT, /invDmgK\(c\) \* curseK\(c\)/, 'sword, stab and balls');
  assert.match(CLIENT, /invDmgK\(p\) \* curseK\(p\)/, 'powers');
  assert.match(CLIENT, /s \*= 1 \+ \(CURSE\.grow - 1\) \* boost/, 'the floor ring grows');
  assert.doesNotMatch(py, /Diablo|Blizzard/i);
});

test('Nueva partida: ratas de dos golpes que muerden 6, barras distintas con la vida en números y cofre para revivir', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const STYLES = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  // balance (Andres): la primera rata (42 de vida) aguanta un espadazo de 22; muerde ~4 en nivel 1; el doble de XP
  assert.match(CLIENT, /hpFactor: 0\.42,/, 'más vida a las ratas');
  assert.match(CLIENT, /demoHpFactor: 0\.22,/, 'la demo como antes');
  assert.match(CLIENT, /\(state\.demo \? FOE\.demoHpFactor : FOE\.hpFactor\)/, 'vida según el modo');
  assert.match(CLIENT, /touch: 0\.35,/, 'mordida 4 (v0.23: Andres la bajó de 6 a 3 y después eligió 4)');
  assert.match(CLIENT, /bossTouch: 0\.13,/, 'titán y copia como antes');
  assert.match(CLIENT, /xpK: 2,/, 'doble de XP por bicho');
  assert.equal(Math.round(100 * 0.42), 42);
  assert.ok(Math.round(12 * 1.3 * 1.4) < 42 && Math.round(12 * 1.3 * 1.4 * 1.8) < 42, 'ni el golpe Excellent la mata de uno');
  assert.equal(Math.max(1, Math.round(12 * 0.5)), 6);
  // barras: vida alta con números; ultimate y rodada en una fila, con su ícono y otro color
  assert.match(CLIENT, /hpText\.className = 'hp-text'/, 'texto de la vida');
  assert.match(CLIENT, /skill\('roll-bar', '🌀'\), skill\('ult-bar', '⚡'\)/, 'íconos: rodada a la izquierda, ultimate a la derecha');
  assert.match(CLIENT, /const \[rollBar, ult\] = skills\.children/, 'mismo orden al leerlas');
  assert.match(CLIENT, /const hpNum = /, 'formato de la vida');
  const hpNum = new Function(`${CLIENT.match(/const hpNum = [^\n]+/)[0]}; return hpNum`)();
  assert.equal(hpNum(26814), '26.814', 'número entero con punto de miles');
  assert.equal(hpNum(42), '42');
  assert.equal(hpNum(999999), '999.999');
  assert.equal(hpNum(1234567), '1,2M', 'solo se acorta pasado 999.999');
  assert.match(CLIENT, /const hpNow = hpNum\(this\.dead \? 0 : Math\.ceil\(this\.hp\)\)\n/, 'solo la vida actual, sin el máximo');
  assert.match(STYLES, /\.map-tag \.hp-bar \.hp-text \{/, 'estilo del número');
  assert.match(STYLES, /\.hp-bar \{\n\s+position: relative;\n\s+width: 8\.6em;\n\s+height: 1\.4em;/, 'barras más grandes (Andres)');
  assert.match(STYLES, /\.map-tag \{\n\s+display: flex;\n\s+flex-direction: column;\n\s+align-items: center;\n\s+gap: 0\.12em;/, 'bloque junto');
  assert.match(CLIENT, /const TAG_RISE = 0\.88/, 'más cerca del caballero');
  assert.match(STYLES, /\.ult-bar \.skill-track > div \{\n\s+background: #9a7bff;/, 'ultimate violeta');
  assert.match(STYLES, /\.ult-bar\.is-ready \.skill-track > div \{\n\s+background: #8ff3ff;/, 'lista: celeste, no dorada como la rodada');
  // derrota: sin horda ni ratas, cofre de 10 toques, hasta 2 veces
  assert.doesNotMatch(CLIENT, /La horda te atrapó/, 'sin la horda');
  assert.match(HTML, /id="revive-chest"/, 'cofre en el cartel');
  assert.match(CLIENT, /const REVIVE = \{ max: 2, taps: 10, shieldMs: 3000/, 'reglas');
  assert.match(CLIENT, /const can = !won && m && !state\.demo && \(m\.revives \|\| 0\) < REVIVE\.max/, 'solo al caer, no en la demo, las dos primeras veces');
  assert.match(CLIENT, /dom\.againButton\.textContent = L\('Continue', 'Continuar'\)\n\s+dom\.againButton\.disabled = true/, 'Continuar apagado hasta abrir el cofre');
  assert.match(CLIENT, /dom\.againButton\.disabled = false\n\s+dom\.againButton\.focus\?\.\(\)\n\s+if \(afkOn\(\)\) revivePlayer\(\)/, 'el corazón prende Continuar');
  assert.match(CLIENT, /dataset\.revive === '1' \? revivePlayer\(\) : state\.demo \? startGame\(state\.demo\.manual \? 'demoplay' : 'demo'\) : startGame\(/, 'Continuar revive, Reintentar empieza de nuevo');
  assert.doesNotMatch(CLIENT, /vidas extra/, 'sin vidas extra de entrada');
  assert.match(CLIENT, /dom\.reviveChest\?\.addEventListener\('click', reviveTap\)/, 'toques');
  assert.match(CLIENT, /p\.hp = p\.maxHp\n\s+p\.shieldUntil = now \+ REVIVE\.shieldMs/, 'vida llena y escudo');
  assert.match(CLIENT, /if \(state\.over && afkOn\(\) && dom\.revive/, 'AFK toca el cofre solo');
});

test('AFK con pericia: Novato por defecto, Aprendiz/Veterano/Experto con master level y siempre al 33%', () => {
  const HTML = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const I18N = fs.readFileSync(path.join(__dirname, '../public/i18n.js'), 'utf8');
  assert.match(HTML, /<section id="select-afk"[\s\S]*?data-afk-ranks[\s\S]*?data-afk-back/, 'pantalla de pericia con volver');
  assert.match(I18N, /'afk\.title': \{ es: 'Pericia del caballero'/);
  for (const [id, ml] of [['novice', 1], ['apprentice', 100], ['veteran', 200], ['expert', 400]]) {
    assert.match(CLIENT, new RegExp(`id: '${id}', ml: ${ml},`), `${id} en ML ${ml}`);
  }
  // v0.30 (Andres: el Novato no atacaba, huía de todo): se arrima a pelear, el que menos (hunt 3 < 5 < 8 < 12)
  assert.match(CLIENT, /ai: \{ hunt: 3, dangerR: 0\.8, crowd: 1 \} \},/, 'el Novato pelea, torpe');
  const hunts = ['novice', 'apprentice', 'veteran', 'expert'].map((id) => Number(CLIENT.slice(CLIENT.indexOf(`id: '${id}'`)).match(/hunt: (\d+)/)[1]));
  assert.deepEqual(hunts, [3, 5, 8, 12], 'cada rango pelea más que el anterior');
  assert.match(CLIENT, /const afkCfg = \(rank = state\.afk\?\.rank\) => \(\{ \.\.\.AFK, panic: 0, panicHp: 0\.4, pickRandom: 0\.5, gemK: 1, hunt: 0, brave: 0\.45, dangerR: 0\.75, crowd: 0, wander: 1, heal: 0, \.\.\.afkRankOf\(rank\)\.ai \}\)/);
  assert.doesNotMatch(CLIENT, /\bAFK\.(thinkMs|wrong|danger|look|ultNear|ultLateMs|roll|pickMs|picks)\b/, 'el AFK lee la pericia, no los números fijos');
  assert.match(CLIENT, /rank: afkRankOf\(afkRankChoice\)\.id/, 'la partida guarda la pericia elegida');
  assert.match(CLIENT, /const open = master\.lv >= r\.ml/, 'se desbloquea con el master level');
  assert.match(CLIENT, /🔒 Master level \$\{r\.ml\}/, 'las bloqueadas dicen qué master level piden');
  assert.match(CLIENT, /btn\.dataset\.mode === 'afk' && screens\.afk \? afkSelect\.open\(\)/, 'elegir AFK abre la pericia');
  assert.match(CLIENT, /if \(cfg\.panic && p\.hp < p\.maxHp \* cfg\.panicHp && near >= 3/, 'rodada para escapar con poca vida');
  assert.match(CLIENT, /afk: 0\.33/, 'el master level sigue al 33% con cualquier pericia');
});

test('gemas: la normal suena fija y bajita (menu_blip) y las del imán en cadena (coin_2), del 400 Sounds Pack (CC0)', () => {
  const AUDIO = fs.readFileSync(path.join(__dirname, '../public/audio.js'), 'utf8');
  const PY = fs.readFileSync(path.join(__dirname, '../scripts/build-sfx.py'), 'utf8');
  for (const f of ['gem.mp3', 'gem-soft.mp3']) assert.ok(fs.existsSync(path.join(__dirname, '../public/assets/sfx/', f)), f);
  assert.ok(!fs.existsSync(path.join(__dirname, '../public/assets/sfx/coin_2.wav')), 'sin los .wav originales');
  assert.match(PY, /'Retro\/coin_2\.wav': 'gem'/);
  assert.match(PY, /'Retro\/menu_blip\.wav': 'gem-soft'/);
  assert.match(AUDIO, /gem: \{ src: \['gem-soft\.mp3'\], vol: 0\.1 \}/, 'normal: bajita');
  assert.match(AUDIO, /gemMagnet: \{ src: \['gem\.mp3'\], vol: 0\.3 \}/, 'imán: se nota');
  assert.match(AUDIO, /play\('gem', 120, \(t\) => \{\n\s*if \(playSample\('gem', t\)\) return/, 'normal: siempre el mismo tono');
  assert.match(AUDIO, /play\('gemMagnet', 60, \(t\) => \{\n\s*if \(playSample\('gemMagnet', t, \{ rate: Math\.pow\(2, \(n % 12\) \/ 12\)/, 'imán: sube de tono');
  assert.match(CLIENT, /g\.mag = true/, 'las gemas del imán quedan marcadas');
  assert.match(CLIENT, /if \(gotMag\) sound\?\.gemMagnet\?\.\(c\.n\)\n\s*else sound\?\.gem\?\.\(\)/);
});

test('pradera: no quedan huecos finos entre arbustos; todo el pasto se puede pisar (Andres)', () => {
  const T = require('../public/terrain.js');
  for (const id of ['MEADOW', 'DARK']) {
    const m = T.MAPS[id], g = m.grid, R = g.length, C = g[0].length;
    const comp = Array.from({ length: R }, () => Array(C).fill(-1));
    const w = (c, r) => [((c % C) + C) % C, ((r % R) + R) % R];
    let n = 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      if (g[r][c] !== '.' || comp[r][c] >= 0) continue;
      const st = [[c, r]]; comp[r][c] = n;
      while (st.length) {
        const [x, y] = st.pop();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const [a, b] = w(x + dx, y + dy); if (g[b][a] === '.' && comp[b][a] < 0) { comp[b][a] = n; st.push([a, b]); } }
      }
      n++;
    }
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      if (comp[r][c] < 0) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const [a, b] = w(c + dx, r + dy);
        assert.ok(comp[b][a] < 0 || comp[b][a] === comp[r][c], `${id}: two bushes almost touching near ${c},${r}`);
      }
    }
    T.setMap(id);
    const cw = m.w / C, S = 0.05;
    // cada celda de pasto la puede ocupar el caballero (con los pies o, en los mapas con arbustos, con el cuerpo)
    const up = m.tall ? T.BODY.up * S : 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      if (g[r][c] === '.') continue;
      let ok = false;
      for (let j = 0; j < 8 && !ok; j++) {
        const fy = (r + 0.05) * cw + (j / 7) * (0.9 * cw + up);
        for (let k = 0; k < 5 && !ok; k++) ok = T.canStand((c + (k + 0.5) / 5) * cw - S / 2, fy - S * 0.92, S);
      }
      assert.ok(ok, `${id}: grass at ${c},${r} looks walkable but the knight does not fit`);
    }
  }
  T.setMap('NEUTRAL');
});

test('todos los scripts del juego cargan sin errores de sintaxis', () => {
  const { execFileSync } = require('node:child_process');
  const dir = require('node:path').join(__dirname, '..', 'public');
  for (const f of require('node:fs').readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', require('node:path').join(dir, f)], { stdio: 'pipe' });
  }
});

test('al abrir: pantalla "Conectando al servidor" con barra que sigue la carga real (Andres)', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /<div id="boot-screen" class="boot-screen[ "]/, 'la pantalla va primero en el body');
  assert.ok(html.indexOf('id="boot-screen"') < html.indexOf('id="bg-arena"'), 'tapa el menú desde el primer momento');
  assert.match(html, /CONECTANDO AL SERVIDOR/);
  assert.match(html, /CONNECTING TO SERVER/);
  assert.match(html, /DOMContentLoaded/, 'la barra sigue la carga de los scripts');
  assert.match(html, /document\.fonts\.ready/, 'y la de la letra');
  assert.match(html, /var MIN = reduce \? 600 : 1500, MAX = 8000/, 'mínimo corto y tope por si algo no carga');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(css, /\.boot-screen \{[^}]*z-index: 200/, 'queda por encima de todo');
});

test('espadas radiantes: aro trabajado, no un círculo simple (Andres)', () => {
  const js = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  const body = js.slice(js.indexOf('function drawBlades('), js.indexOf('// ================= MINIMAPA'));
  assert.match(body, /setLineDash\(\[seg \* 0\.7, seg \* 0\.3\]\)/, 'anillo de segmentos');
  assert.match(body, /lineDashOffset = base \* r \* 0\.6/, 'que gira');
  assert.match(body, /runa en rombo/, 'runas entre las espadas');
  assert.match(body, /setLineDash\(\[\]\)/, 'no deja el trazo cortado para lo que sigue');
  assert.match(body, /\/\/ hoja/, 'las espadas siguen');
});

test('menú: el botón Inventario se destaca (dorado, brillo y pulso) porque ahí va a estar lo que se compra (Andres)', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(html, /id="inv-button" class="[^"]*\binv-cta\b/);
  assert.match(css, /\.menu-settings \.inv-cta \{[^}]*border: 2px solid var\(--gold\)/);
  assert.match(css, /animation: inv-cta-shine 3\.5s/);
  assert.match(css, /animation: inv-cta-pulse 2\.4s/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n\s*\.menu-settings \.inv-cta, \.menu-settings \.inv-cta::after \{ animation: none; \}/);
});

test('menú: el botón del nickname muestra solo el usuario, íconos grandes y medidas fijas en los dos idiomas', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8')
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8')
    const i18n = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8')
    assert.match(js, /btn\.append\(ico, name\)/) // sin corona ni master level en el botón
    assert.doesNotMatch(js, /className = 'ml-badge'/)
    assert.doesNotMatch(js, /Master \$\{master\.lv\} ✎/) // ya no dice "Master N ✎" en el botón
    assert.match(js, /name\.textContent = NICK/) // el nickname va como texto, nunca como HTML
    assert.match(js, /const menuSizes = /)
    assert.match(js, /'\.menu-screen \.modes', '\.mode-card'/)
    assert.match(js, /'\.nick-options', '\.nick-card'/)
    assert.match(css, /\.menu-settings \.btn-ico/)
    assert.doesNotMatch(css, /\.nick-switch \.ml-badge/)
    assert.match(i18n, /pueblos donde podés comunicarte con personas reales e intercambiar objetos\. Proyecto pensado a futuro\./)
    assert.match(i18n, /A project planned for the future\./)
})

test('idioma: la primera visita abre en el idioma del navegador; la elección guardada manda', () => {
    const file = require.resolve('../public/i18n.js')
    const run = (langs, saved) => {
        delete require.cache[file]
        const store = saved ? { 'titanhorde.lang': saved } : {}
        const prev = { ls: globalThis.localStorage, nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator'), i18n: globalThis.I18n }
        Object.defineProperty(globalThis, 'localStorage', { value: { length: 0, key: () => null, getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v } }, configurable: true, writable: true })
        Object.defineProperty(globalThis, 'navigator', { value: { languages: langs, language: langs[0] }, configurable: true })
        require(file)
        const lang = globalThis.I18n.lang
        Object.defineProperty(globalThis, 'localStorage', { value: prev.ls, configurable: true, writable: true })
        if (prev.nav) Object.defineProperty(globalThis, 'navigator', prev.nav); else delete globalThis.navigator
        globalThis.I18n = prev.i18n
        delete require.cache[file]
        return lang
    }
    assert.equal(run(['es-UY', 'en']), 'es')
    assert.equal(run(['es-AR']), 'es')
    assert.equal(run(['en-US', 'es']), 'en')
    assert.equal(run(['pt-BR']), 'en')
    assert.equal(run(['es-UY'], 'en'), 'en') // eligió EN: se respeta
    assert.equal(run(['fr'], 'es'), 'es')
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
    assert.match(html, /navigator\.languages/) // la pantalla de carga usa el mismo idioma
})

test('elegir clase: paladín animado y esencia oscura alrededor del nigromante', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8')
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
    assert.match(js, /function paintKnight\(/)
    assert.match(js, /SHEET\.anims\.melee/)
    assert.match(js, /function paintAuras\(/)
    assert.match(js, /light: \{ blobs:/) // aura de luz del paladín (Andres)
    assert.match(js, /dark: \{ blobs:/)
    assert.match(js, /prefers-reduced-motion/)
    assert.match(html, /data-class-aura/)
    assert.match(html, /data-class-start="knight" data-aura="light"/)
    assert.match(html, /data-aura="dark">\s*<canvas class="level-thumb class-thumb" data-class-thumb="necro"/)
})

test('elegir clase: el Paladín en el centro y las demás a la derecha; auras sin marcos rectos', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8')
    const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8')
    assert.match(css, /\.levels\.classes \{[\s\S]*padding-left: calc\(50% - var\(--cw\) \/ 2\)/)
    assert.match(css, /overflow-x: clip/)
    assert.doesNotMatch(js.slice(js.indexOf('const AURA = {'), js.indexOf('let raf = 0', js.indexOf('const AURA = {'))), /strokeRect/)
    assert.match(js, /g\.clip\('evenodd'\)/)
})

test('navidad: tocar el cartel hace una ráfaga con cascabeles, con límite', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8')
    const audio = fs.readFileSync(path.join(__dirname, '..', 'public', 'audio.js'), 'utf8')
    assert.match(js, /const BURST = \{ ms: 1500, cooldownMs: 4000, flakes: 18, stars: 8 \}/)
    assert.match(js, /if \(now < busyUntil \|\| !xmasOn\(\)\) return/)
    assert.match(audio, /jingle\(\) \{\n\s+return play\('jingle', 1200/)
})

test('menu shows a country DPS ranking card, all at 0 while online is off', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(html, /<aside class="rank-card"[^>]*>[\s\S]*data-rank-list[\s\S]*data-i18n="rank\.off"/);
  assert.match(CLIENT, /const rankCard = \(\(\) => \{/);
  const order = [...CLIENT.matchAll(/\{ id: '(\w\w)', es: '[^']+', en: '[^']+', dps: (\d+) \}/g)];
  assert.deepEqual(order.slice(0, 2).map((m) => m[1]), ['uy', 'ar'], 'Uruguay first, Argentina second');
  assert.ok(order.length >= 6 && order.every((m) => m[2] === '0'), 'every DPS is 0 for now');
  for (const m of order) assert.match(CLIENT, new RegExp(`${m[1]}: \\['[a-z]{12}'`), `own pixel flag for ${m[1]}`);
  assert.equal(I18N.TEXT['rank.off'].es, 'Online deshabilitado por el momento');
  assert.equal(I18N.TEXT['rank.off'].en, 'Online disabled for now');
  assert.match(html, /rank-ico" aria-hidden="true">🏆[\s\S]*rank-ico rank-ico--lock" aria-hidden="true">🔒/, 'cup and lock are their own bigger icons');
  assert.match(css, /\.rank-ico \{ display: block; flex: none; font-size: 18px;/);
  assert.match(css, /\.rank-card \{ display: none; \}/, 'hidden by default (phones, small screens, in game)');
  assert.match(css, /@media \(min-width: 1300px\) and \(min-height: 560px\) \{\s*body:not\(\.in-game\):has\(#select-mode\.is-active\) \.rank-card/);
  assert.match(CLIENT, /try \{ rankCard\.init\(\) \}/, "a failing card never breaks the menu");
});

test('ranking card: lock sits next to its notice and DPS lines up with the title', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(css, /\.rank-head \{[^}]*align-items: center;/, 'DPS on the same line as the title');
  assert.match(css, /\.rank-off \{[^}]*display: flex;[^}]*align-items: center;[^}]*justify-content: center;/, 'lock and text centered together');
  assert.match(css, /\.rank-off > \[data-i18n\] \{ max-width: 168px; text-align: center; \}/, 'text block stays compact next to the lock');
});

test('elegir mapa: carrusel como el de las clases, con un aura por mapa', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  const screen = html.match(/<section id="select-level"[\s\S]*?<\/section>/)[0];
  assert.match(screen, /<div class="levels maps">\s*<canvas class="map-aura" data-map-aura aria-hidden="true"><\/canvas>/);
  const auras = [...screen.matchAll(/class="level-card[^"]*"[^>]*data-aura="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(auras, ['meadow', 'forest', 'ruins', 'volcano', 'dark']);
  assert.doesNotMatch(screen, / disabled /, 'locked maps can be focused, they stay locked by aria-disabled');
  for (const k of auras) assert.match(CLIENT, new RegExp(`\\n    ${k}: \\{ blobs: \\[`), `aura look for ${k}`);
  assert.match(CLIENT, /function cardStage\(\{ screen, box, cardSel, canvas, looks, onPick \}\)/);
  assert.match(CLIENT, /if \(i !== focusIdx\) \{ e\.stopPropagation\(\); e\.preventDefault\(\); focus\(i\); return \}/, 'first tap centers the card');
  assert.match(CLIENT, /if \(card\.getAttribute\('aria-disabled'\) === 'true'\) \{ e\.stopPropagation\(\); e\.preventDefault\(\); return \}/, 'locked stays locked when centered');
  assert.match(CLIENT, /g\.clip\('evenodd'\)[\s\S]{0,700}?live\.forEach\(\(st\) => \{[\s\S]{0,600}?g\.drawImage\(layer, 0, 0, W, H\)\n\s*\}\)\n\s*g\.restore\(\)/, 'aura never under a card');
  assert.match(css, /\.app:has\(> #select-level\.is-active\) \{ max-width: none; \}/);
  assert.match(css, /\.levels\.maps \{[^}]*padding-left: calc\(50% - var\(--cw\) \/ 2\);[^}]*overflow-x: clip;/);
  assert.match(css, /\.levels\.maps > \.level-card \{ transition: none; \}/, 'reduced motion: no slide');
});

test('pradera: los arbustos frenan al caballero de todos lados, con el cuerpo y no solo con los pies (Andres)', () => {
  const T = require('../public/terrain.js');
  T.setMap('MEADOW');
  const m = T.MAPS.MEADOW, g = m.grid, R = g.length, C = g[0].length, cw = m.w / C, S = 0.05;
  assert.equal(m.tall, true);
  assert.equal(T.MAPS.DARK.tall, false, 'the dark map keeps feet-only collision (pits are flat)');
  // un arbusto grande suelto (5x5 sin esquinas) con pasto alrededor
  let pick = null;
  for (let r = 8; r < R - 8 && !pick; r++) for (let c = 8; c < C - 8 && !pick; c++) {
    if (g[r][c] !== '.') continue;
    let n = 0, around = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (g[r + dy][c + dx] === '.') n++;
    for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) if (g[r + dy][c + dx] === '.') around++;
    if (n === 21 && around === 21) pick = [c, r];
  }
  assert.ok(pick, 'found a lone bush');
  const bx = (pick[0] + 0.5) * cw, by = (pick[1] + 0.5) * cw;
  const top = (pick[1] - 2) * cw, bottom = (pick[1] + 3) * cw;
  // se acerca caminando desde las 4 direcciones y las 4 diagonales, con pasitos chicos como en el juego
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const len = Math.hypot(dx, dy);
    let x = bx + (dx / len) * 6 * cw - S / 2, y = by + (dy / len) * 6 * cw - S * 0.92;
    for (let k = 0; k < 400; k++) {
      const fx = x + S / 2, fy = y + S * 0.92, vx = bx - fx, vy = by - fy, d = Math.hypot(vx, vy) || 1;
      ({ x, y } = T.slide(x, y, x + (vx / d) * 0.0012, y + (vy / d) * 0.0012, S));
    }
    const feet = y + S * 0.92, body = feet - T.BODY.up * S, cx = x + S / 2;
    const inside = (px, py) => g[Math.floor(py / cw)][Math.floor(px / cw)] === '.';
    for (const px of [cx - 0.3 * S, cx, cx + 0.3 * S]) for (const py of [feet, (feet + body) / 2, body]) assert.ok(!inside(px, py), `from ${dx},${dy}: body inside the bush`);
    if (dx === 0 && dy === 1) assert.ok(body >= bottom - 1e-9, 'from below he stops with his body under the bush, not standing on it');
    if (dx === 0 && dy === -1) assert.ok(feet <= top + 1e-9, 'from above his feet stop at the top edge');
  }
  T.setMap('NEUTRAL');
});

test('avisos de titanes y copia oscura: el texto va en la capa de arriba, sobre el caballero y los números (Andres)', () => {
  const js = CLIENT;
  assert.match(js, /function topCtx\(\) \{\n    if \(!introCtx\) return ctx\n    introShown = true\n    return introCtx\n\}/);
  for (const fn of ['drawInvasionWarning', 'drawDarkWarning', 'drawBossIntro']) {
    const body = js.slice(js.indexOf(`function ${fn}(`), js.indexOf('\n}\n', js.indexOf(`function ${fn}(`)));
    assert.match(body, /const c = topCtx\(\)/, `${fn} draws its text on the top layer`);
    assert.doesNotMatch(body, /ctx\.fillText|ctx\.strokeText/, `${fn} has no text left on the map canvas`);
  }
  const bar = js.slice(js.indexOf('function drawBossBar('), js.indexOf('\n}\n', js.indexOf('function drawBossBar(')));
  assert.doesNotMatch(bar, /bossIntroAt/, 'the big intro left the boss bar');
  assert.match(js, /overlayBegin\(\)[^\n]*\n    drawBossBar\(\)\n    drawBossIntro\(\)\n    drawHurtNumbers\(view\)/, 'the top layer is cleared before the warnings draw on it');
  assert.match(js, /everyMs: 90000,/, 'demo invasions repeat every 90 s after the first');
  assert.match(js, /firstMs: 30000,/, 'the first one comes at 0:30');
});

test('árbol de habilidades: botón en el menú y ventana de muestra, todo bloqueado y sin efecto en el juego (Andres)', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(html, /<button id="skills-button" class="btn btn-ghost btn-sm knight-switch skills-btn" type="button" data-i18n="skills.button">/);
  assert.match(html, /<div id="skills-dialog" class="nick-dialog skills-dialog" role="dialog" aria-modal="true" aria-labelledby="skills-title" hidden>/);
  assert.match(html, /data-i18n="skills.soon">Próximamente</);
  for (const k of ['skills.button', 'skills.title', 'skills.soon', 'skills.note', 'skills.close']) {
    assert.ok(I18n.TEXT[k]?.es && I18n.TEXT[k]?.en, `${k} in both languages`);
  }
  assert.match(CLIENT, /const SKILL_TREE = \[/);
  assert.match(CLIENT, /li\.setAttribute\('aria-disabled', 'true'\)/, 'every node is locked');
  const mod = CLIENT.slice(CLIENT.indexOf('const skillsDialog'), CLIENT.indexOf('// Borrar progreso (Opciones'));
  assert.doesNotMatch(mod, /progressStore|localStorage|invBonus|state\./, 'nothing saved, nothing applied to the game');
  assert.doesNotMatch(CLIENT.slice(CLIENT.indexOf('const SKILL_TREE'), CLIENT.indexOf('const skillsDialog')), /League|Riot|Legends/i, 'own names only');
  assert.match(css, /"nick nick nick knight knight knight skills skills skills wiki wiki wiki"/);
  assert.match(css, /"knight skills"/, 'phones: Inventario and Habilidades side by side');
});

test('lobby: un pueblo propio se suma a Praderas y Oscuridad en el fondo animado (Andres)', () => {
  const VillageArt = require('../public/village-art.js');
  assert.ok(VillageArt.W > 0 && VillageArt.H > 0 && VillageArt.HOUSES.length >= 6);
  assert.equal(typeof VillageArt.draw, 'function');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<script src="\.\/village-art\.js\?v=\d+" defer><\/script>/);
  assert.match(CLIENT, /\['VILLAGE', 'MEADOW', 'DARK'\]/, 'village first, then map 1, then the dark');
  assert.match(CLIENT, /VillageArt\.draw\(/);
  const art = fs.readFileSync(path.join(__dirname, '../public/village-art.js'), 'utf8');
  assert.doesNotMatch(art, /\.png|\.jpg|\.gif|Image\(/, 'drawn in code, no third-party assets');
});

test('elegir mapa: tocar una tarjeta la trae al centro y el aura es redonda (Andres)', () => {
  const stage = CLIENT.slice(CLIENT.indexOf('function cardStage('), CLIENT.indexOf('const levelSelect'));
  assert.doesNotMatch(stage, /closest\?\.\(cardSel\)/, 'closest(":scope > …") never matched the card');
  assert.match(stage, /findIndex\(\(c\) => c\.contains\(e\.target\)\)/);
  assert.match(stage, /function maskFor\(/, 'each aura is cut by a soft rounded mask');
  assert.match(stage, /destination-in/);
});

test('cartel DEMO: dice que es una prueba de personaje con todo al máximo, en una línea (Andres)', () => {
  assert.match(CLIENT, /'Prueba de personaje con build completa y stats al máximo'/);
  assert.match(CLIENT, /'Full-build character test with maxed stats'/);
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(css, /\.demo-badge-sub \{[^}]*white-space: nowrap/);
});

test('Titan Coins: 0 TC always, top-up disabled, game costs 1000 TC, no real payments', () => {
  const fs = require('fs'), path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(js, /const TC = Object\.freeze\(\{ balance: 0, gamePrice: 1000 \}\)/);
  assert.match(js, /const buyCard = \{ tap: \(\) => tcDialog\.open\('buy'\) \}/);
  const tcBlock = js.slice(js.indexOf('const TC = Object.freeze'), js.indexOf('// Borrar progreso (Opciones'));
  assert.ok(tcBlock.length > 200);
  assert.doesNotMatch(tcBlock, /localStorage|fetch\(/, 'balance is never saved or sent');
  assert.match(html, /class="tc-pill"[^>]*data-tc-open="topup"/);
  assert.match(html, /id="tc-dialog"/);
  assert.doesNotMatch(html, /id="tc-button"/); // Andres: el saldo de arriba a la izquierda ya abre la recarga
  assert.match(html, /class="mode-price"><span class="tc-coin"[^>]*><\/span>1000 TC/);
  assert.doesNotMatch(html, /https?:\/\/[^"]*(pay|checkout|stripe)/i);
  assert.match(css, /url\('\.\/tc-coin\.svg'\)/);
  assert.ok(fs.existsSync(path.join(__dirname, '../public/tc-coin.svg')));
  I18n.set('es');
  assert.equal(I18n.t('tc.off'), '🔒 Recarga de Titan Coins deshabilitada momentáneamente');
  assert.equal(I18n.t('tc.title.topup'), 'Recarga de Titan Coins');
  I18n.set('en');
  assert.equal(I18n.t('tc.off'), '🔒 Titan Coins top-up temporarily disabled');
  I18n.set('es');
});

test('village: some villagers wave own pixel-art flags, Uruguay most often', () => {
  const V = require('../public/village-art.js');
  const flags = V.FOLKS.filter((f) => f.flag).map((f) => f.flag);
  assert.ok(flags.length >= 6);
  assert.ok(flags.filter((f) => f === 'uy').length >= 2);
  for (const f of flags) { assert.ok(V.FLAGS[f]); assert.equal(V.FLAGS[f].length, 8); V.FLAGS[f].forEach((r) => assert.equal(r.length, 12)) }
});

test('lobby: on wide screens (1600 px+) the knight moves to the free space on the left, centered below that', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '../public/styles.css'), 'utf8');
  const i = css.indexOf('@media (min-width: 1600px) and (min-height: 600px)');
  assert.ok(i > 0);
  const block = css.slice(i, i + 1400);
  assert.match(block, /#select-mode \.hero-knight \{[^}]*position: fixed/);
  assert.match(block, /animation-name: screenFade/, 'no slide, so the fixed knight does not jump');
});

test('lobby knight: nickname alone above the head, crown + master level under the feet, TC balance stays top-left', () => {
  const fs = require('fs'), path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(js, /const WIDE_HERO = window\.matchMedia\?\.\('\(min-width: 1600px\) and \(min-height: 600px\)'\)/);
  assert.match(js, /if \(NICK && d >= 45\) nickTag\(cx, feet - lift - d \* \(wings \? 1\.2 : 0\.9\), d\)/);
  assert.match(js, /if \(showMl\) mlBadge\(cx, Math\.round\(feet \+ d \* 0\.07 \+ 4\), d, W\)/);
  assert.match(js, /const ml = `Master Lv\.\$\{master\.lv\}`/, 'the badge reads Master Lv.N');
  assert.match(js, /if \(tw > room && room > 0\) \{ fs2 = Math\.max\(7/, 'long levels shrink to fit');
  const tag = js.slice(js.indexOf('function nickTag('), js.indexOf('function mlBadge('));
  assert.doesNotMatch(tag, /NICK_CROWN|master\.lv/, 'no crown above the head');
  const block = css.slice(css.indexOf('@media (min-width: 1600px) and (min-height: 600px)'));
  assert.doesNotMatch(block, /\.tc-pill/, 'Andres: TC stays where it was');
  assert.match(css, /--hk-w: clamp\(225px, calc\(\(\(100vw - 900px\) \/ 2 - 30px\) \* 0\.75\), 352px\)/, 'a quarter smaller than 300-470');
});

test('options: delete progress wipes only the game keys, after typing the nickname and holding 3 s', () => {
  const fs = require('fs'), path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /class="howto-box options-box"[\s\S]*?data-wipe-open[\s\S]*?howto-close/);
  assert.match(html, /id="wipe-dialog"[\s\S]*?data-wipe-input[\s\S]*?data-wipe-hold disabled/);
  assert.match(js, /const WIPE = \{ holdMs: 3000, prefixes: \['titanhorde\.', 'retroarena\.'\] \}/);
  assert.match(js, /const ok = \(\) => Boolean\(input && input\.value\.trim\(\) === word\(\)\)/);
  assert.match(js, /hold\.addEventListener\('click', \(e\) => e\.preventDefault\(\)\)/, 'a plain click never wipes');
  // the wipe itself: a fake localStorage with game keys and another site's keys
  const src = js.slice(js.indexOf('const WIPE = {'), js.indexOf('const wipeDialog'));
  const wipeSaved = new Function(src + '; return wipeSaved')();
  const data = { 'titanhorde.nick': 'Andres', 'titanhorde.master': '{}', 'titanhorde.lang': 'es', 'titanhorde.migrated': '1', 'retroarena.nick': 'old', 'site.theme': 'dark', 'other': 'x' };
  const ls = { get length() { return Object.keys(data).length; }, key: (i) => Object.keys(data)[i], removeItem: (k) => { delete data[k]; } };
  assert.equal(wipeSaved(ls), 5);
  assert.deepEqual(Object.keys(data).sort(), ['other', 'site.theme']);
  I18n.set('es');
  assert.equal(I18n.t('wipe.desc'), 'Borra tu nickname, Master Level, inventario y opciones guardadas en este navegador. No se puede deshacer.');
  I18n.set('en');
  assert.equal(I18n.t('wipe.button'), '🗑️ Delete progress');
  I18n.set('es');
});

test('corners: bigger TC balance and sound button, same style; bigger crown badge under the knight', () => {
  const fs = require('fs'), path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(css, /\.tc-pill \{[^}]*height: 52px/);
  assert.match(css, /\.sound-button \{[^}]*width: 54px;\s*height: 52px/);
  assert.match(css, /body\.in-game \.map-bar \{ padding-right: 64px; \}/);
  assert.match(js, /const fs2 = Math\.round\(Math\.max\(14, Math\.min\(22, d \* 0\.104\)\)\)/);
});

test('demo: la barra, Crisis y el borde rojo van juntos; comida de rescate en vez de curarse de la nada (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  const audio = fs.readFileSync(path.join(__dirname, '..', 'public', 'audio.js'), 'utf8');
  // misma frontera que la barra roja (25%)
  assert.match(js, /enter: 0\.25,[^\n]*\n\s*leave: 0\.25,/);
  assert.match(js, /if \(!lo\.on && hp <= LOW_HP\.enter\)/);
  assert.match(js, /const low = this === state\.player && state\.lowHp \? state\.lowHp\.on : ratio <= 0\.25/, 'the knight bar stays red while Crisis plays');
  assert.doesNotMatch(js, /gets back up|se levanta!/);
  assert.doesNotMatch(js, /DEMO\.rescue|rescue: \{ near/, 'v0.29: no sure-fire demo chicken anymore');
  assert.match(js, /if \(state\.food\.some\(\(f\) => f\.rescue\)\) return/, 'one rescue food at a time');
  assert.match(js, /if \(meal\) go = Math\.atan2\(meal\.y - cy, meal\.x - cx\)/, 'the demo knight goes to eat, titans or not');
  // v0.29 (Andres): no se cura solo nunca, ni en la invasión ni fuera
  assert.doesNotMatch(js, /function demoRegen/);
  // presión después de cada invasión, ratas más duras
  assert.match(js, /inv\.pressureUntil = now \+ DEMO\.pressure\.ms/);
  assert.match(js, /foeHp: 2,/);
  // BattleField4 un poco más fuerte
  assert.match(audio, /battlefield4\.mp3', vol: 0\.32 \}/);
});

test('v0.29: con la vida en rojo, chance chica de un pollo cerca, igual en la partida y en la Demo (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /const RED_FOOD = \{\n    rollMs: 2000,[^\n]*\n    chance: 0\.12,[^\n]*\n    cooldownMs: 20000,[^\n]*\n    near: \[0\.1, 0\.16\],/);
  assert.match(js, /if \(!p \|\| p\.dead \|\| state\.over \|\| !state\.lowHp\?\.on\) return/, 'only with the bar in red');
  assert.match(js, /if \(Math\.random\(\) >= RED_FOOD\.chance\) return/, 'a small chance, not sure');
  assert.match(js, /function demoFoodRules\(now\)[\s\S]*?eatFood\(now\)\n\}/, 'demo chicken heals like the normal one');
  assert.match(js, /state\.lowHp = null\n    state\.redFoodAt = 0\n/, 'reset each match');
});

test('v0.29: imán azul y rojo con puntas grises, dibujo propio (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /const MAGNET_ART = \[\n    '\.\.oooooooo\.\.',\n    '\.ohhBBkRRro\.',/);
  assert.match(js, /B: '#2f7fd6'[^\n]*\/\/ brazo azul/);
  assert.match(js, /R: '#e2343a'[^\n]*\/\/ brazo rojo/);
  assert.match(js, /G: '#b4bcc6'[^\n]*\/\/ puntas grises/);
  assert.match(js, /glow\.addColorStop\(0, `rgba\(255, 255, 255, \$\{pulse\}\)`\)/, 'white glow, not gem blue');
});

test('v0.29: el pollo cura 25% al instante y 5% de a poco en 2 s (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /heal: 0\.25,[^\n]*\n    tail: 0\.05,[^\n]*\n    tailMs: 2000,/);
  assert.match(js, /const tail = Math\.max\(0, Math\.min\(p\.maxHp - p\.hp, p\.maxHp \* FOOD\.tail\)\)/, 'never over max HP');
  assert.match(js, /if \(p\.dead \|\| state\.over\) \{ p\.healTail = null; return \}/, 'stops if you die');
  assert.match(js, /    waveRules\(now, dt\)\n    healTailRules\(now, dt\)/);
});

test('v0.29: al subir de Nivel Dios se pausa y se elige una de 3 mejoras (solo visual); en la Demo elige el bot (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /const GOD_UPS = \[\n    \{ id: 'guardian'[^\n]*\n    \{ id: 'thrust'[^\n]*\n    \{ id: 'roll'/);
  assert.match(js, /if \(g\.pickAt && now >= g\.pickAt && !state\.choice\) \{ g\.pickAt = 0; openGodPick\(\) \}/, 'opens after the God level banner');
  assert.match(js, /state\.choice = GOD_UPS\.map/, 'state.choice pauses the match, like the gear pick');
  assert.match(js, /pickMs: \[1800, 3200\]/, 'the bot takes a few seconds');
  assert.match(js, /if \(state\.choice\?\.god && !state\.options && demoAuto\(\)\) demoGodPick\(ts\)/);
  assert.match(js, /pickGod\(Math\.floor\(Math\.random\(\) \* GOD_UPS\.length\)\)/, 'random pick');
  assert.doesNotMatch(js.slice(js.indexOf('function pickGod'), js.indexOf('function demoGodPick')), /p\.gear|gearLv|maxHp/, 'visual only for now');
});

test('v0.29: los avisos de titanes en letra pixel con franjas, borde y sombra, como el cartel del mapa (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  for (const fn of ['drawInvasionWarning', 'drawBossIntro', 'drawDarkWarning']) {
    const body = js.slice(js.indexOf(`function ${fn}(`), js.indexOf('\n}\n', js.indexOf(`function ${fn}(`)));
    assert.match(body, /drawPixelTitle\(c, /, `${fn} uses the pixel title`);
    assert.doesNotMatch(body, /Oswald/, `${fn} no longer uses Oswald`);
  }
  assert.match(js, /const WARN_SIGN = \[/, 'own pixel-art warning sign instead of the emoji');
});

test('demo automática: Experto que se pone torpe, muere y vuelve a empezar sola (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /bot: \{ rank: 'expert', clumsyAt: \[110000, 200000\], rampMs: 60000, rollOften: 0.45 \}/);
  assert.match(js, /death: \{ showAfterMs: 1200, restartMs: 6000 \}/);
  assert.match(js, /function afkThink\(now, a = state\.afk, cfg = afkCfg\(\)\)/, 'the AFK keeps its own AI and settings');
  assert.match(js, /const c = clamp\(\(now - b\.clumsyAt\) \/ DEMO\.bot\.rampMs, 0, 1\)/);
  assert.match(js, /demoDeathRules\(now\)/);
  assert.match(js, /if \(dom\.revive\) dom\.revive\.hidden = true \/\/ en la demo no hay cofre/);
  assert.match(js, /if \(ts >= d\.restartAt\) startGame\(d\.manual \? 'demoplay' : 'demo'\)/, 'restarts by itself');
  assert.match(js, /if \(state\.over && state\.demo\?\.restartAt\) demoCountdown\(ts\)/);
  assert.match(js, /if \(afkOn\(\) \|\| \(state\.demo && !state\.demo\.manual\)\) return \/\/ AFK y Demo automática/, 'touching the map does not steer the demo');
});

test('demo automática: Nivel Dios de mentira cada 60 a 90 s, solo visual (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /god: \{ everyMs: \[60000, 90000\], glow: 0\.15, maxGlow: 6, pickMs: \[1800, 3200\] \}/);
  assert.match(js, /name: `\$\{L\('GOD LEVEL', 'NIVEL DIOS'\)\} \$\{roman\(g\.lv\)\}`, cfg: MAP_INTRO\.GOD/);
  assert.match(js, /const godGlow = \(\) => \(state\.demo\?\.god \?/, 'only in the demo');
  const rules = js.slice(js.indexOf('function demoGodRules('), js.indexOf('/**\n * Alma gemela iluminada'));
  assert.doesNotMatch(rules, /maxHp|levelUp\(p|Combat\.|dmg|power/, 'no stat changes');
  assert.match(js, /drawMapIntro\('godIntro'\)/);
  assert.match(js, /god: \{ lv: 0, nextAt: 0, at: -Infinity \} \} : null\n\s*state\.godIntro = null/, 'resets when the demo starts again');
  assert.match(js, /const introHold = \(\) => Boolean\(state\.mapIntro\)/, 'the God banner does not freeze the game');
});

test('titanes y ratas rodean los pozos y arbustos en vez de quedarse en el borde (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /function navField\(tag, size, tx, ty, now\)/);
  assert.match(js, /const nav = this\.flies \? null : navSteer\(this, 'foe'/, 'walking foes path around obstacles');
  assert.match(js, /now - b\.prog\.at > NAV\.bossStuckMs/, 'titans have an unstuck fallback');
  assert.match(js, /navSteer\(a, 'bot', p\.size/, 'the demo bot goes around obstacles to reach titans');
});

test('alma gemela = soldado ángel: sale con el Ultimate, en todos los modos, y pega flojo (Andres, v0.25)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /const ANGEL = \{ splitMs: 650, fadeMs: 900, everyMs: 900, power: 0\.25, guard: 0\.3, ms: 4500,/);
  const rules = js.slice(js.indexOf('function angelRules('), js.indexOf('/** El alma gemela:'));
  assert.doesNotMatch(rules, /lowHp/, 'no longer tied to low life');
  assert.match(rules, /if \(!state\.angelCall \|\| p\.dead \|\| state\.over\) return/);
  assert.doesNotMatch(rules, /state\.demo|DEMO\.|inv\.spawned/, 'not tied to the demo or to the titans left');
  assert.match(rules, /now >= \(state\.angelUntil \|\| 0\)\) \{ \/\/ se le acabó el tiempo: muere \(Andres v0.27\)\n\s*sh\.dying = \{ at: now \}/, 'leaves (dies) when its time is up');
  assert.match(rules, /sh\.el\?\.remove\(\)/, 'its sprite goes away, so it can come back the next time');
  const cast = js.slice(js.indexOf('function castUltimate('), js.indexOf('function castUltimate(') + 900);
  assert.match(cast, /state\.angelUntil = now \+ ANGEL\.ms/, 'the player\'s Ultimate calls it');
  assert.match(js, /lowHpRules\(now\)\n\s*angelRules\(now\)/);
  assert.match(js, /state\.angel = null\n\s*state\.angelCall = false\n\s*state\.angelUntil = 0/, 'resets on a new match');
});

test('rodada: la Demo la usa seguido desde el arranque y el salto de rayo termina en una explosión divina (Andres, v0.25)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  const audio = fs.readFileSync(path.join(__dirname, '..', 'public', 'audio.js'), 'utf8');
  // la Demo rueda seguido (no solo con los titanes) y apunta el salto de rayo a la fila de ratas más larga
  assert.match(js, /cfg\.rollOften = DEMO\.bot\.rollOften \* \(1 - 0\.5 \* c\)/);
  assert.match(js, /if \(cfg\.rollOften && now >= \(p\.nextRollAt \|\| 0\) && Math\.random\(\) < cfg\.rollOften\)/);
  assert.match(js, /function dashAim\(p, foes\)/);
  // explosión al llegar: pega la mitad que el rayo, alrededor del caballero
  assert.match(js, /blastR: 0\.14, blastPower: 1, blastMs: 1100/);
  assert.match(js, /boots: \{[^\n]*per: 0\.125,/, 'boots +12.5% per level, +125% at Lv 10 (v0.31)');
  assert.match(js, /if \(!p\.dead\) dashBlast\(p, d, now\)/);
  assert.match(js, /powerHit\(p, e, DASH\.blastPower \* k, now\)/);
  assert.match(js, /if \(d\.blastAt\) drawDashBlast\(d, view, x1, y1\)/);
  assert.match(audio, /holyBlast\(\) \{/);
});

test('wiki de personajes (Andres, v0.26): botón en el menú, ficha del Paladín con su habilidad de clase y lo de su máximo esplendor; Nigromante y ??? bloqueados', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(html, /<button id="wiki-button" class="btn btn-ghost btn-sm knight-switch wiki-btn" type="button" data-i18n="wiki.button">/);
  assert.match(html, /id="wiki-dialog"/);
  assert.match(css, /"nick wiki"/, 'phones: Wiki next to the nickname');
  assert.match(CLIENT, /const WIKI = \[/);
  assert.match(CLIENT, /Guardián divino: cada vez que la usás/, 'the angel comes with the class skill');
  assert.match(CLIENT, /se vuelve un salto de rayo\. Te teletransportás dejando un rastro eléctrico/, 'dash and blast');
  assert.match(CLIENT, /\{ id: 'necro', name: 'class\.necro\.name', intro: 'class\.necro\.desc', locked: true \}/, 'necro: only its card line');
  assert.match(CLIENT, /\{ id: 'mystery', name: 'class\.mystery\.name', locked: true \}/, '??? reveals nothing');
  assert.match(CLIENT, /wikiDialog\.init\(\)/);
  assert.match(CLIENT, /portrait: '\.\/assets\/icons\/wiki-clerigo\.svg'/, 'cleric portrait: face hidden in the hood');
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'icons', 'wiki-clerigo.svg')));
  assert.match(CLIENT, /L\('✨ Divine guardian!', '✨ ¡Guardián divino!'\)/, 'the in-game banner matches the wiki');
});

test('"Ultimate" ya no aparece en lo que se lee: es la habilidad de clase en los tres idiomas (Andres, v0.26)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const es = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
  const ja = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n-ja.js'), 'utf8');
  const visible = html.replace(/<!--[\s\S]*?-->/g, '').replace(/id="ultimate-button"/g, '');
  assert.doesNotMatch(visible, /[Uu]ltimate/);
  assert.doesNotMatch(es, /[Uu]ltimate/);
  assert.doesNotMatch(ja, /必殺技|[Uu]ltimate/);
  assert.doesNotMatch(CLIENT, /L\([^\n]*[Uu]ltimate[^\n]*\)/, 'no visible text with Ultimate');
  assert.match(ja, /クラススキル/);
});

test('la Demo se llama solo "Demo" en los tres idiomas (Andres, v0.27)', () => {
  const fs = require('fs')
  const path = require('path')
  const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8')
  const html = pub('index.html')
  assert.match(html, /data-i18n="mode\.demo\.name">Demo</)
  assert.doesNotMatch(pub('i18n.js'), /Demo automática|Auto demo/)
  assert.doesNotMatch(pub('i18n-ja.js'), /オートデモ|"Auto demo"/)
  assert.match(pub('i18n-ja.js'), /"mode\.demo\.name": "デモ"/)
  assert.doesNotMatch(pub('retro-arena.js'), /L\('Auto demo'/)
})

test('pueblo del lobby: los vecinos con bandera alientan a su país con un globito, de a uno (Andres, v0.27)', () => {
  const fs = require('fs')
  const path = require('path')
  const village = fs.readFileSync(path.join(__dirname, '..', 'public', 'village-art.js'), 'utf8')
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8')
  assert.match(village, /uy: \['¡Vamo arriba la celeste!'/)
  for (const code of ['uy', 'ar', 'br', 'cl', 'mx', 'co', 'py']) assert.match(village, new RegExp(`\\n        ${code}: \\['`), code)
  assert.match(village, /FLAGS, CHANTS, draw \}/)
  assert.match(js, /if \(order\[index\] === 'VILLAGE' && !switching\) drawChant\(view, now, still\)/)
  assert.match(js, /const CHANT_MS = 2800/)
})

test('partida: contador de DPS promedio desde el principio, daño total y experiencia ganada bajo el reloj (Andres, v0.27)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  assert.match(html, /<span id="run-stats" class="run-stats"/)
  assert.match(CLIENT, /state\.run = \{ dmg: 0, xp: 0 \}/)
  // todo el daño del caballero pasa por landHit: bolas, espada, poderes, explosión del rodar y guardián divino
  assert.match(CLIENT, /if \(state\.run && target !== state\.player && ownerId === state\.player\?\.id && damage > 0\) state\.run\.dmg \+= damage/)
  assert.match(CLIENT, /if \(state\.run && amount > 0\) state\.run\.xp \+= amount/)
  assert.match(CLIENT, /const dps = t >= 1000 \? r\.dmg \/ \(t \/ 1000\) : 0/)
  // fmtNum: miles con separador y, desde 100 mil, en k
  const src = CLIENT.slice(CLIENT.indexOf('function fmtNum('))
  const body = src.slice(0, src.indexOf('\n}\n') + 2)
  const fmtNum = new Function('globalThis', `${body}; return fmtNum`)({ I18n: { locale: 'en-US' } })
  assert.equal(fmtNum(1234.4), '1,234')
  assert.equal(fmtNum(98765), '98,765')
  assert.equal(fmtNum(123456), '123k')
  assert.equal(fmtNum(2500000), '2.5M')
})

test('firma de estudio: Andresoft Games en el pie y en los créditos, en los tres idiomas (Andres, v0.27)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  const i18n = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8')
  const ja = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n-ja.js'), 'utf8')
  assert.match(html, /data-i18n="footer">© 2026 Andresoft Games</)
  assert.match(i18n, /'footer': \{ es: '© 2026 Andresoft Games', en: '© 2026 Andresoft Games' \}/)
  assert.match(ja, /"footer": "© 2026 Andresoft Games"/)
  assert.doesNotMatch(html + i18n + ja, /Andresoft Games®|® ?Andresoft/) // ® solo con marca registrada
  for (const s of [html, i18n, ja]) assert.doesNotMatch(s, /andres-cabrera/)
  assert.match(i18n, /Titan Horde, a game by<\/b> Andresoft Games/)
  // la voz del Titán sigue siendo de Andrés (es un crédito de persona)
  assert.match(i18n, /Voz de los titanes y del guardián divino:<\/b> Andrés Cabrera/)
})

test('consejos que se desplazan en vez de la línea larga de controles, en los tres idiomas (Andres, v0.27)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  assert.doesNotMatch(html, /data-i18n-html="hint"/, 'the long line is gone')
  assert.doesNotMatch(html, /Flechas \/ WASD \(en el celular/)
  assert.match(html, /<p id="tips" class="hint tips"[^>]*><span class="tips-icon" aria-hidden="true">💡<\/span><span class="tips-track"><span id="tips-text" class="tips-text"><\/span><\/span><\/p>/)
  const list = CLIENT.slice(CLIENT.indexOf('const TIPS = ['), CLIENT.indexOf('\n]\n', CLIENT.indexOf('const TIPS = [')))
  const tips = [...list.matchAll(/\(\) => L\('/g)]
  assert.ok(tips.length >= 10, 'at least 10 tips')
  // cada consejo trae inglés, español y japonés
  for (const line of list.split('\n').filter((l) => l.includes('() => L('))) assert.match(line, /L\('[^']+', '[^']+', '[^']+'\),$/, line)
  // lo que decía la línea vieja sigue estando: mover, espada sola, habilidad de clase, rodada, sonido, equipo, pollo y ratas de color
  for (const words of ['WASD', 'La espada le pega sola', 'habilidad de clase', 'rodá', 'sonido', 'pieza de equipo', 'muslos de pollo', 'ratas de color']) assert.ok(list.includes(words), words)
  assert.match(CLIENT, /startTips\(\) \/\/ consejos que se desplazan/)
  assert.match(CLIENT, /prefers-reduced-motion: reduce/)
})

test('lobby: el personaje muestra el set equipado y la clase guardada (Andres, v0.27)', () => {
  assert.match(CLIENT, /const HERO_ARMOR = \(\) => equippedArmor\(\)/, 'la armadura puesta, no la máxima');
  const hero = CLIENT.slice(CLIENT.indexOf('const heroKnight = (() => {'), CLIENT.indexOf('// ================= OPCIONES: VOLUMEN'));
  assert.match(hero, /const wings = wingsOn\(\)/, 'alas solo si están puestas');
  assert.match(hero, /const lift = wings \?/, 'vuela solo con alas');
  assert.doesNotMatch(hero, /drawEnergyAura|DEMO\.lookLevel/, 'sin el aura de la build máxima');
  assert.match(CLIENT, /const CLASS_KEY = 'titanhorde\.class'/, 'clase guardada con el progreso');
  assert.match(CLIENT, /const CLASS_IDS = \['paladin'\]/, 'por ahora solo Paladín');
  assert.match(CLIENT, /const knightSkin = \(\) => playerClass\.id/);
  assert.match(CLIENT, /playerClass\.set\('paladin'\); refreshButton\(\)/, 'se guarda al elegir la clase');
  assert.match(CLIENT, /heroKnight\.repaint\(\) \/\/ las alas en el caballero del lobby/, 'se actualiza al poner o sacar las alas');
  assert.equal(I18N.TEXT['hero.aria'].es, 'Tu paladín con el equipo que tenés puesto');
});

test('Nueva partida: partida nueva o Nueva partida+ con candado, y la clase solo la primera vez o desde el lobby (Andres, v0.27)', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const lobby = html.match(/<section id="select-mode"[\s\S]*?<\/section>/)[0];
  const run = html.match(/<section id="select-run"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(lobby, /data-mode="ngplus"/, 'Nueva partida+ ya no está en el lobby');
  assert.match(lobby, /data-mode="single"/);
  assert.match(run, /data-run="single"[\s\S]*mode\.single\.name/, 'partida nueva');
  assert.match(run, /class="mode-card is-locked" data-mode="ngplus" type="button" aria-disabled="true"/, 'Nueva partida+ sigue con candado');
  assert.match(run, /data-run-back/);
  assert.ok(html.indexOf('id="select-run"') < html.indexOf('id="select-class"'));
  // el lobby: botón de la clase debajo del personaje
  assert.ok(lobby.indexOf('id="hero-knight"') < lobby.indexOf('data-class-change') && lobby.indexOf('data-class-change') < lobby.indexOf('class="modes"'));
  assert.match(CLIENT, /btn\.dataset\.mode === 'single' \? runSelect\.open\(\)/, 'Nueva partida abre la elección de partida, no la de clase');
  assert.match(CLIENT, /\[data-run="single"\]'\)\?\.addEventListener\('click', \(\) => levelSelect\.open\(\)\)/, 'partida nueva -> niveles, sin elegir clase');
  assert.match(CLIENT, /const n = ENABLE_FULL_MODE \? ngUnlocked\(\) : 0/, 'ganarle al Titán no la desbloquea');
  assert.match(CLIENT, /querySelectorAll\('\[data-class-change\]'\)\.forEach\(\(btn\) => btn\.addEventListener\('click', open\)\)/, 'el botón del lobby abre las clases');
  assert.match(CLIENT, /get chosen\(\) \{ return chosen \}/);
  assert.match(CLIENT, /else if \(NICK && !playerClass\.chosen\) classSelect\.open\(\)/, 'primera vez con nickname: elegir clase');
  assert.match(CLIENT, /if \(first && !playerClass\.chosen && screens\.mode\.classList\.contains\('is-active'\)\) classSelect\.open\(\)/, 'primera vez: después del nickname, la clase');
  assert.equal(I18N.TEXT['run.title'].es, 'Elegí la partida');
  assert.equal(I18N.TEXT['class.change'].en, 'Change class');
});

test('consejos con texto e íconos más grandes (Andres, v0.27)', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(css, /#see-map \.tips \{[^}]*font-size: 12px/, 'texto más grande que los 9px de antes');
  assert.match(css, /\.tips-icon \{[^}]*font-size: 1\.7em/);
  assert.match(css, /\.tips-emo \{[^}]*font-size: 1\.45em/);
  assert.match(css, /@media \(max-width: 640px\), \(max-height: 520px\) \{ #see-map \.tips \{ font-size: 10px/, 'en celular sigue entrando');
  assert.match(CLIENT, /\.replace\(TIP_EMO, '<span class="tips-emo">\$1<\/span>'\)/);
});

test('la Demo muestra el reloj de 15:00 con DPS y XP, y el cartel DEMO va abajo al centro (Andres, v0.27)', () => {
    assert.match(CLIENT, /matchMs: 15 \* 60 \* 1000/)
    assert.match(CLIENT, /const d = !m && state\.demo && !state\.demo\.manual \? state\.demo : null/)
    assert.match(CLIENT, /const stats = m \|\| d \?/)
    assert.match(CLIENT, /now - d\.startAt >= DEMO\.matchMs\) return demoDefeat\(true\)/)
    assert.match(CLIENT, /function placeDemoBadge\(el, cv\)/)
    const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8')
    assert.doesNotMatch(CSS, /body\.is-demo \.match-hud \{ display: none; \}/)
    assert.match(CSS, /\.afk-badge--demo\.is-bottom \{ top: auto; bottom: 10px;/)
    assert.match(CSS, /\.run-stats \{\n    font-size: 9px;/)
})

test('las tarjetas de pericia del AFK quedan centradas, mismo alto, con el requisito abajo (Andres, v0.27)', () => {
    const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8')
    assert.match(CSS, /\.levels\.afk-ranks \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); max-width: 960px; margin: 0 auto; align-items: stretch; \}/)
    assert.match(CSS, /\.afk-rank \.level-soon \{ margin-top: auto;/)
    assert.match(CSS, /\.levels\.afk-ranks \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); max-width: 460px; \}/)
})

test('el cartel del Abismo al iniciar la Demo muestra solo el nombre del mapa (Andres, v0.27)', () => {
    assert.match(CLIENT, /DARK: \{ sub: '', top:/)
    assert.match(CLIENT, /if \(!hasSub\) \{ ic\.restore\(\); return \}/)
})

test('el guardián divino muere con la voz de Andrés y explota; el panel del reloj tiene tamaño fijo (Andres, v0.27)', () => {
    assert.match(CLIENT, /dieMs: 800, blastR: 0\.13, blastPower: 1\.2, blastMs: 1200/)
    assert.match(CLIENT, /function angelBlast\(p, sh, now\)/)
    assert.match(CLIENT, /powerHit\(p, e, cfg\.blastPower \* k, now\)/)
    assert.match(CLIENT, /sound\?\.cloneDeath\?\.\(\)/)
    const AUDIO = fs.readFileSync(path.join(__dirname, '..', 'public', 'audio.js'), 'utf8')
    assert.match(AUDIO, /cloneDeath: \{ src: \['clone-death\.mp3'\]/)
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'sfx', 'clone-death.mp3')))
    assert.match(I18N.TEXT['credits.list'].es, /guardián divino:<\/b> Andrés Cabrera/)
    const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8')
    // v3 de la voz: menos ruido y un cántico divino sintetizado de fondo (sin samples)
    const BUILD = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-clone-voice.sh'), 'utf8')
    assert.match(BUILD, /afftdn sn start/)
    assert.match(BUILD, /build-choir\.py/)
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'scripts', 'build-choir.py')))
    assert.match(CSS, /width: 340px;\n    max-width: calc\(100% - 16px\);/)
    // no se mete debajo del minimapa en celular
    assert.match(CSS, /left: clamp\(178px, 50%, calc\(100% - var\(--mm, 0px\) - 182px\)\)/)
})

test('v0.28: la pantalla de entrada espera el botón "Conectar al servidor" antes de arrancar el juego (Andres)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  const audio = fs.readFileSync(path.join(__dirname, '..', 'public', 'audio.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(html, /class="boot-screen is-waiting"/, 'arranca esperando');
  assert.match(html, /<button class="boot-connect" type="button" data-boot-connect>/);
  assert.match(html, /connect: 'CONECTAR AL SERVIDOR'/);
  assert.match(html, /connect: 'CONNECT TO SERVER'/);
  assert.match(html, /connect: 'サーバーに接続'/);
  assert.match(html, /e\.key !== 'Enter' && e\.key !== ' '/, 'también con Enter o Espacio');
  assert.match(js, /if \(window\.TitanBoot\) window\.TitanBoot\.start\(init\)\nelse init\(\)\n$/, 'el juego arranca recién al conectar');
  assert.match(audio, /if \(root\.TitanBoot && !root\.TitanBoot\.connected\) return/, 'el sonido espera al botón');
  assert.match(css, /\.boot-screen\.is-waiting \.boot-bar/, 'antes del botón no se ve la barra');
  assert.match(js, /const GAME_VERSION = '0\.3[34]'/);
});

test('v0.28: volver al menú principal va directo al lobby, sin el botón de conectar', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
    assert.match(CLIENT, /function markToLobby\(\)[\s\S]{0,200}sessionStorage\.setItem\('titanhorde\.toLobby', '1'\)/)
    assert.match(CLIENT, /function goToMenu\(\) \{\n\s+markToLobby\(\)\n\s+if \(demoLink\(\)\) location\.search = ''\n\s+else location\.reload\(\)/)
    assert.match(CLIENT, /menuButton\?\.addEventListener\('click', goToMenu\)/)
    assert.match(CLIENT, /leaveButton\.addEventListener\('click', goToMenu\)/)
    // la marca se usa una sola vez: abrir o recargar a mano sigue pidiendo el botón
    assert.match(html, /sessionStorage\.getItem\('titanhorde\.toLobby'\) === '1'; sessionStorage\.removeItem\('titanhorde\.toLobby'\)/)
    assert.match(html, /if \(back\) \{\s*boot\.connected = true/)
})

test('v0.28: la pantalla de conectar muestra © 2026 Andresoft Games, la versión y una pista (Andres)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const box = html.slice(html.indexOf('<div id="boot-screen"'), html.indexOf('<script>', html.indexOf('<div id="boot-screen"')));
  assert.match(box, /<p class="boot-footer">© 2026 Andresoft Games<\/p>/);
  const ver = CLIENT.match(/const GAME_VERSION = '([\d.]+)'/)[1];
  assert.ok(box.includes(`<span class="boot-version" aria-hidden="true">v${ver} alpha</span>`), 'la versión de la pantalla es la del juego');
  assert.match(html, /hint: 'Clic o Enter', tap: 'Tocá para conectar'/);
  assert.match(html, /hint: 'クリックまたはEnter', tap: 'タップして接続'/);
});

test('v0.29: la Demo es justa, sin vida mínima ni piso en los golpes de titán (Andres)', () => {
  // antes: demoGuard dejaba al caballero en 1 de vida hasta ponerse torpe, y un golpe de titán en la invasión no lo
  // bajaba de 6% (1611 de 26.857). Ahora el daño entra entero y si llega a 0 muere y la Demo reinicia.
  assert.doesNotMatch(CLIENT, /demoGuard/);
  assert.doesNotMatch(CLIENT, /tense\.floor|tense\.from/);
  assert.match(CLIENT, /tense: \{ titan: 2\.7 \}/);
  const bite = CLIENT.slice(CLIENT.indexOf('const dmg = state.demo'), CLIENT.indexOf('const killed = p.hp === 0', CLIENT.indexOf('const dmg = state.demo')));
  assert.match(bite, /p\.hp = Math\.max\(0, p\.hp - dmg\)/);
  const hit = CLIENT.slice(CLIENT.indexOf('function titanHit('), CLIENT.indexOf('function bossRules('));
  assert.match(hit, /p\.hp = Math\.max\(0, p\.hp - dmg\)/);
});

test('v0.30: con ?demo=1 la Demo arranca recién cuando se va la pantalla de conexión (Andres)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(html, /boot\.whenShown = function \(fn\) \{ if \(boot\.shown\) fn\(\); else later\.push\(fn\) \}/);
  assert.equal((html.match(/box\.classList\.add\('is-out'\)\n\s+showGame\(\)/g) || []).length, 2, 'normal y vuelta al menú');
  assert.match(js, /if \(demoLink\(\)\) \(window\.TitanBoot\?\.whenShown \?\? \(\(fn\) => fn\(\)\)\)\(\(\) => startGame\('demo'\)\)/);
});

test('v0.30: los mapas que dan la vuelta se dibujan sin costura en el borde (Andres)', () => {
  const ArenaArt = require('../public/arena-art.js');
  const W = Terrain.MAPS.MEADOW.grid[0].length * ArenaArt.CELL;
  const H = Terrain.MAPS.MEADOW.grid.length * ArenaArt.CELL;
  for (const [id, theme] of [['MEADOW', 'MEADOW'], ['DARK', 'SHADOW']]) {
    const { data } = ArenaArt.render(Terrain.MAPS[id].grid, 0, theme, { wrap: true });
    const px = (x, y) => { const i = (y * W + x) * 4; return data[i] + data[i + 1] + data[i + 2]; };
    // la última columna y la primera quedan pegadas al dar la vuelta: no se diferencian más que dos columnas vecinas
    // cualquiera del mapa (lo mismo con la última fila y la primera)
    const colDiff = (xa, xb) => { let d = 0; for (let y = 0; y < H; y++) d += Math.abs(px(xa, y) - px(xb, y)); return d; };
    const rowDiff = (ya, yb) => { let d = 0; for (let x = 0; x < W; x++) d += Math.abs(px(x, ya) - px(x, yb)); return d; };
    let maxCol = 0, maxRow = 0;
    for (let x = 0; x < W - 1; x++) maxCol = Math.max(maxCol, colDiff(x, x + 1));
    for (let y = 0; y < H - 1; y++) maxRow = Math.max(maxRow, rowDiff(y, y + 1));
    assert.ok(colDiff(W - 1, 0) <= maxCol, `${id}: costura vertical`);
    assert.ok(rowDiff(H - 1, 0) <= maxRow, `${id}: costura horizontal`);
  }
});

test('v0.30: árboles y pozos a 3 celdas de pasto o más entre sí, para no atascarse (Andres)', () => {
  for (const id of ['MEADOW', 'DARK']) {
    const g = Terrain.MAPS[id].grid, R = g.length, C = g[0].length;
    const bad = [];
    for (let r = 0; r < R; r++)
      for (let c = 0; c < C; c++) {
        if (g[r][c] !== '#') continue;
        const t = (dc, dr) => g[(r + dr + R) % R][(c + dc + C) % C] === '.';
        if ((t(-1, 0) && t(1, 0)) || (t(0, -1) && t(0, 1))) bad.push([c, r]);
      }
    assert.deepEqual(bad, [], `${id}: pasillos de 1 celda`);
  }
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'terrain.js'), 'utf8'), /const TREE_GAP = \{ min: 3, merge: 3, nudge: 3 \}/);
});

test('v0.30: el AFK toca el cofre más rápido cuanto más pericia; el Experto como antes (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  const ms = ['novice', 'apprentice', 'veteran', 'expert'].map((id) => Number(js.match(new RegExp(`id: '${id}'[^\\n]*?tapMs: (\\d+)|id: '${id}'[^\\n]*\\n[^\\n]*?tapMs: (\\d+)`)).slice(1).find(Boolean)));
  assert.deepEqual(ms, [950, 650, 400, 220]);
  assert.match(js, /state\.afkTapAt = ts \+ afkRankOf\(state\.afk\?\.rank\)\.tapMs \* \(1 \+ \(Math\.random\(\) \* 2 - 1\) \* REVIVE\.tapJitter\)/);
});

test('v0.30: la elección al subir de nivel es un pergamino vertical con brisa de poder (Andres)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(css, /#gear-pick \.gear-pick-cards \{\n\s+grid-template-columns: 1fr;/, 'una debajo de la otra');
  assert.match(css, /animation: scroll-open 0\.6s cubic-bezier\(0\.22, 0\.9, 0\.3, 1\) both, scroll-sway/, 'se desenrolla suave y se mece');
  assert.match(css, /@keyframes rod-top \{\n\s+from \{ transform: translateY\(calc\(var\(--half\) - 6px\)\); \}/, 'las varillas se abren desde el medio');
  assert.match(css, /#gear-pick::before \{[\s\S]*?animation: pick-breeze/, 'chispas con viento');
  assert.match(css, /#gear-pick::after \{[\s\S]*?animation: pick-streaks/, 'rayos de luz');
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n\s+#gear-pick, #gear-pick::before/, 'sin movimiento si la persona lo pide');
});

test('v0.31: piezas de 10 niveles; las botas dependen solo de su nivel (+125% en la 10) (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /const BOOTS = \{ max: 1\.25 \}/);
  assert.match(js, /const bootsBonus = \(c, lv = gearLv\(c, 'boots'\)\) => \(lv \/ GEAR_MAX\) \* BOOTS\.max/);
  assert.match(js, /const gearBonus = \(c, slot\) => \(slot === 'boots' \? bootsBonus\(c\) : gearLv\(c, slot\) \* GEAR_SLOTS\[slot\]\.per\)/);
  assert.match(js, /weapon: \{[^\n]*per: 0\.075,/, 'la mitad por nivel: la espada 10 da lo mismo que la 5 de antes');
  assert.match(js, /const n = fxCount\(STAB\.rays, sp, 2\)/, 'pocas ráfagas de espalda con la espada 5, todas en la 10');
  assert.match(js, /const angelK = \(p\) => \(state\.demo \? 1 : 0\.35 \+ 0\.65 \* \(gearLv\(p, 'helmet'\) \/ GEAR_MAX\)\)/, 'el guardián divino crece con el casco');
  const fxCount = (full, k, min = 2, from = 0.15) => Math.max(min, Math.round(full * (from + (1 - from) * k)));
  assert.deepEqual([5, 6, 7, 8, 9, 10].map((lv) => fxCount(12, (lv - 5) / 5, 2)), [2, 4, 6, 8, 10, 12]);
});

test('v0.30: los números de daño recibido no quedan encima del pergamino ni de Opciones (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /function drawHurtNumbers\(\{ world, camX, camY, time \}\) \{\n[^\n]*\n(\s*\/\/[^\n]*\n)*\s*if \(state\.choice \|\| state\.options\) return/);
});

test('v0.31: con el link de la Demo no se pide el nickname encima; al volver al menú: nickname, clase y lobby (Andres)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /const demoLink = \(\) => new URLSearchParams\(location\.search\)\.has\('demo'\)/);
  assert.match(js, /if \(!NICK && !demoLink\(\)\) open\(false\)/, 'sin pedido encima de la Demo');
  assert.match(js, /if \(first && !playerClass\.chosen && screens\.mode\.classList\.contains\('is-active'\)\) classSelect\.open\(\)/, 'después del nickname, la clase');
  assert.match(js, /else if \(NICK && !playerClass\.chosen\) classSelect\.open\(\)/, 'la clase solo con el nickname puesto');
});

test('v0.31 rendimiento: arenas en segundo plano, precarga durante la barra, números y gemas como imagen, grilla de bichos, calidad automática solo táctil', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, '../public/arena-worker.js'), 'utf8');
  assert.match(worker, /importScripts\('\.\/arena-art\.js/, 'el worker usa el mismo dibujo de arenas');
  assert.match(worker, /postMessage\(\{ phase, width: art\.width, height: art\.height, data: buf \}, \[buf\]\)/, 'devuelve los píxeles sin copiarlos');
  assert.match(js, /const ready = warmUp\(\)|ready = warmUp\(\)/, 'init arranca la precarga primero');
  assert.match(js, /return ready \/\/ la barra/, 'y la devuelve a la barra de carga');
  assert.match(js, /arenaPrep\('MEADOW'\), arenaPrep\('DARK'\)/, 'Praderas y Abismo se arman antes');
  assert.match(html, /if \(r && typeof r\.then === 'function'\) r\.then\(ready, ready\); else ready\(\)/, 'la barra espera la promesa');
  assert.match(js, /b = damageBitmap\(f, style, size\)/, 'cada número se dibuja una vez');
  assert.match(js, /pixelSprite\(GEM_ART/, 'gemas pegadas como imagen');
  assert.match(js, /for \(const o of crowdNear\(crowd, cx, cy, this\.size\)\)/, 'separación solo con los vecinos');
  assert.match(js, /const touch = \(\) => Boolean\(window\.matchMedia\?\.\('\(pointer: coarse\)'\)\.matches\)/, 'la calidad automática es solo para pantallas táctiles');
  assert.match(js, /quality\.frame\(ts - state\.lastFrame, ts\)/);
});

test('v0.31: el arranque de Praderas se ablanda (mordida y ratas a la vez) hasta el minuto 6, solo en Praderas', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8')
    assert.match(js, /const EARLY = \{ untilMin: 6, bite: 0\.5, mercy: 4, alive: 0\.6 \}/)
    assert.match(js, /FOE\.mercyMs \* earlyK\(now, EARLY\.mercy\)/)
    assert.match(js, /if \(!state\.match \|\| state\.demo \|\| state\.ng \|\| state\.mapId !== LEVEL_1\.map\) return 1/)
    assert.match(js, /FOE\.touch \* earlyK\(now, EARLY\.bite\)/)
    assert.match(js, /HORDE\.maxAlive\(m\) \* earlyK\(now, EARLY\.alive\)/)
    assert.match(js, /p\.maxHp \* h\.pct \* earlyK\(now, EARLY\.bite\)/)
})

test('v0.32 (Andres, Google Play): Press Start 2P servida desde el sitio y sin compras en la app de Android', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/, 'no Google Fonts');
  assert.match(css, /font-family: 'Press Start 2P';[\s\S]*?src: url\('\.\/assets\/fonts\/press-start-2p-latin\.woff2'\)/);
  assert.match(css, /press-start-2p-latin-ext\.woff2/);
  for (const f of ['press-start-2p-latin.woff2', 'press-start-2p-latin-ext.woff2', 'OFL-PressStart2P.txt']) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'fonts', f)), f);
  }
  assert.match(html, /Press Start 2P<\/a>, de The Press Start 2P Project Authors \(SIL Open Font License 1\.1\)/, 'credited');
  assert.match(html, /q\.get\('app'\) === 'android' \|\| \/\^android-app:/, 'detects the Android app');
  assert.match(html, /sessionStorage\.setItem\('titanhorde\.android', '1'\)/, 'only this tab, not Chrome on the same phone');
  assert.match(css, /\.android-app \.mode-buy,\n\.android-app \.tc-plus \{\n    display: none !important;/);
  assert.match(js, /if \(!wrap \|\| androidApp\(\)\) return/, 'the TC dialog never opens in the app');
});

test('v0.33 (Andres, celular): ritmo parejo, calidad por escalones y menos trabajo por cuadro', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'retro-arena.js'), 'utf8');
  assert.match(js, /const GAME_VERSION = '0\.3[34]'/);
  assert.match(js, /const QUALITY = \{ sampleMs: 700, minFrames: 8, slowMs: 19\.5, verySlowK: 1\.8, strikes: 2, capMs: 1000 \/ 60, lowCapMs: 1000 \/ 30, slackMs: 3,\s+goodK: 1\.08, goodMs: 8000, probeMs: 8000, trialMs: 4000, maxWaitMs: 60000, graceMs: 2500 \}/);
  // la calidad también vuelve a subir (con espera que se duplica si la prueba falla) y no mide el arranque de la partida
  assert.match(js, /if \(level > floor && good >= wait\[level\]\) up\(now\)/);
  assert.match(js, /if \(now >= probeAt\) up\(now\)/);
  assert.match(js, /quality\.grace\(\)/);
  assert.match(js, /f\.bmp = damageCached\(f, style, size\)/, "una imagen por número repetido");
  assert.match(js, /if \(introHold\(\)\) navWarm\(\)/, "mapas de caminos durante el cartel");
  assert.match(js, /function gameLoop\(ts\) \{\n    \/\/ v0\.33[^\n]*\n    if \(quality\.skip\(ts\)\) \{/, 'tope de cuadros antes de todo');
  assert.match(js, /if \(!touch\(\)\) return 0/, 'en la compu sin tope');
  assert.match(js, /if \(state\.rafId && state\.drawCount === drawn\) return/, 'el contador cuenta los cuadros del juego');
  assert.match(js, /const lite = quality\.level >= 2/, 'escalón 2: rayos más livianos');
  assert.match(js, /if \(f && f\.pass === pass && navCache\.builtAt === now\) return f/, 'un mapa de caminos por cuadro');
  assert.match(js, /if \(!g \|\| size > g\.cell\) return crowd/, 'los titanes no agrandan la grilla');
  assert.match(js, /const pat = outsideDots\(/, 'puntitos del vacío como mosaico');
  assert.match(js, /if \(\(xs\.length - k\) & 1\) label\[py \* w \+ px\] = f/, 'alas por filas');
  // tercera ronda: sin leer el tamaño de la página en cada cuadro, estilos del DOM solo si cambian, ratas más livianas
  assert.match(js, /cssScale: cssScaleNow\(width, performance\.now\(\)\)/);
  assert.match(js, /function setCss\(el, prop, v\)/);
  assert.match(js, /el\._frame !== view\.frame/);
  assert.match(js, /r = this\.rd = \{ f: view\.frame/);
  assert.match(js, /const n = quality\.low \? 24 : 48/);
});
