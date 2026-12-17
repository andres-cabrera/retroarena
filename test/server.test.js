process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createServer } = require('../server');
const { Game, sanitizeName, XP } = require('../lib/game');
const Combat = require('../public/combat.js');
const Terrain = require('../public/terrain.js');
const { game: CFG } = require('../config');

let server;
let base;
let wsUrl;

before(async () => {
  ({ server } = createServer());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  wsUrl = `ws://127.0.0.1:${server.address().port}/ws`;
});
after(() => server.close());

/** Cliente de prueba: guarda los mensajes y permite esperar uno concreto. */
function client() {
  const ws = new WebSocket(wsUrl);
  const inbox = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    inbox.push(msg);
    waiters.slice().forEach((w) => w.check());
  });
  const wait = (type, timeout = 2000) =>
    new Promise((resolve, reject) => {
      const w = {
        check() {
          const i = inbox.findIndex((m) => m.type === type);
          if (i === -1) return;
          clearTimeout(t);
          waiters.splice(waiters.indexOf(w), 1);
          resolve(inbox.splice(i, 1)[0]);
        },
      };
      const t = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeout);
      waiters.push(w);
      w.check();
    });
  const send = (msg) => ws.send(JSON.stringify(msg));
  const open = new Promise((r) => ws.once('open', r));
  return { ws, wait, send, open, inbox };
}

test('does not expose server source or config files', async () => {
  for (const file of ['/server.js', '/package.json', '/config.js', '/lib/game.js', '/.env']) {
    assert.equal((await fetch(base + file)).status, 404, file);
  }
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await (await fetch(`${base}/health`)).json()).status, 'ok');
});

test('sanitizeName strips markup and limits length', () => {
  assert.equal(sanitizeName('<img src=x>Bob'), 'img srcxBob');
  assert.equal(sanitizeName('abcdefghijklmnop').length, 12);
  assert.match(sanitizeName(''), /^Player\d+$/);
});

test('move is capped: a client cannot teleport', () => {
  let now = 1000;
  const game = new Game(() => {}, () => now);
  const { player } = game.join({ champion: 'Knight' });
  player.x = 0;
  player.y = 0;
  now += 50;
  game.move(player.id, { x: 0.8, y: 0.8 });
  const moved = Math.hypot(player.x, player.y);
  assert.ok(moved <= CFG.speed * 0.05 * 1.5 + 1e-9, `moved ${moved}`);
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
    const p = Terrain.randomSpot(CFG.championSize);
    assert.ok(Terrain.canStand(p.x, p.y, CFG.championSize));
  }
});

test('the 6 drawn arenas match their terrain: hazard colors only where you cannot walk', () => {
  const ArenaArt = require('../public/arena-art.js');
  assert.deepEqual(Object.keys(Terrain.MAPS).sort(), [...Object.keys(Combat.BEATS), 'NEUTRAL'].sort(), 'one arena per element and a neutral one');
  for (const [id, map] of Object.entries(Terrain.MAPS)) {
    for (let phase = 0; phase < 4; phase++) {
      const art = ArenaArt.render(map.grid, phase, id);
      assert.equal(art.width, Terrain.COLS * ArenaArt.CELL);
      assert.equal(art.height / art.width, Terrain.MAP_H, 'same proportions as the map');
      // los colores de lo que no se pisa (lava, agua, espinas, grietas, vacío) y del suelo no se mezclan
      const colors = { hazard: new Set(), ground: new Set() };
      for (let r = 0; r < Terrain.ROWS; r++) {
        for (let c = 0; c < Terrain.COLS; c++) {
          if (map.grid[r][c] === '=') continue; // puentes de tablones
          const kind = map.grid[r][c] === '.' ? 'hazard' : 'ground';
          for (let dy = 0; dy < ArenaArt.CELL; dy++) {
            for (let dx = 0; dx < ArenaArt.CELL; dx++) {
              const i = ((r * ArenaArt.CELL + dy) * art.width + c * ArenaArt.CELL + dx) * 4;
              colors[kind].add((art.data[i] << 16) | (art.data[i + 1] << 8) | art.data[i + 2]);
            }
          }
        }
      }
      const mixed = [...colors.hazard].filter((rgb) => colors.ground.has(rgb));
      assert.deepEqual(mixed, [], `${id} phase ${phase}`);
    }
    assert.deepEqual(ArenaArt.render(map.grid, 0, id).data, ArenaArt.render(map.grid, 0, id).data, `${id} always draws the same`);
  }
});

test('every arena is fair: mostly walkable, all of it connected, and spawns work', () => {
  for (const [id, map] of Object.entries(Terrain.MAPS)) {
    const cells = [];
    for (let r = 0; r < Terrain.ROWS; r++) for (let c = 0; c < Terrain.COLS; c++) if (map.grid[r][c] !== '.') cells.push([c, r]);
    assert.ok(cells.length / (Terrain.ROWS * Terrain.COLS) > 0.6, `${id} has enough room`);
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
      const spot = Terrain.nearestSpot(Math.random() * 0.95, Math.random() * (Terrain.MAP_H - 0.05), CFG.championSize, id);
      assert.ok(Terrain.canStand(spot.x, spot.y, CFG.championSize, id), `${id} nearest spot is walkable`);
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

test('arena bonus: +10% damage (shots and ultimate) and the ultimate charges 10% faster', () => {
  const water = { id: 'w', element: 'WATER', level: 1, x: 0.4, y: 0.3, size: 0.05 };
  assert.equal(Combat.fire(water, 0, 1, false, 'FIRE').power || 1, 1, 'no bonus in another arena');
  const shot = Combat.fire(water, 0, 1, false, 'WATER');
  assert.ok(Math.abs(shot.power - 1.1) < 1e-9);
  assert.equal(Combat.damage('WATER', 'WATER', 1, shot.power), 13, '12 → 13 (neutral)');
  const balls = Combat.ultimate({ ...water, nextUltimateAt: 0 }, 1000, 1, 'WATER');
  assert.ok(balls.every((b) => Math.abs(b.power - Combat.ULTIMATE_POWER * 1.1) < 1e-9));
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

test('server: the arena changes with the top level and nobody is left standing on a hazard', () => {
  let now = 1000;
  const sent = [];
  const game = new Game((id, msg) => sent.push({ id, msg }), () => now);
  assert.equal(game.mapId, 'NEUTRAL', 'every match starts on the neutral arena');
  const a = game.join({ champion: 'Shaman' }).player; // agua
  const b = game.join({ champion: 'Reaper' }).player; // sombra
  game.update();
  assert.equal(game.mapId, 'NEUTRAL', 'everyone at level 1: stays neutral');
  b.xp = 2 * XP.kill;
  b.level = 3;
  // lo paramos en un lugar que en la arena de sombra es vacío
  const grid = Terrain.MAPS.SHADOW.grid;
  let hole = null;
  for (let r = 0; r < Terrain.ROWS && !hole; r++) for (let c = 0; c < Terrain.COLS; c++) if (grid[r][c] === '.' && r > 5 && c > 5) { hole = { c, r }; break; }
  a.x = hole.c / Terrain.COLS - CFG.championSize / 2;
  a.y = (hole.r + 0.5) / Terrain.COLS - CFG.championSize * 0.92;
  now += 50;
  game.update();
  assert.equal(game.mapId, 'SHADOW');
  assert.equal(Terrain.currentMap(), 'SHADOW');
  for (const p of [a, b]) assert.ok(Terrain.canStand(p.x, p.y, CFG.championSize), `${p.champion} can stand`);
  assert.ok(sent.some((s) => s.id === a.id && s.msg.type === 'relocate'), 'moved player is told');
  game.leave(a.id);
  game.leave(b.id);
  assert.equal(game.mapId, 'NEUTRAL', 'an empty arena goes back to neutral');
});

test('server never lets a player step into lava', () => {
  let now = 1000;
  const game = new Game(() => {}, () => now);
  const { player } = game.join({ champion: 'Knight' });
  assert.ok(Terrain.canStand(player.x, player.y, CFG.championSize), 'spawn on rocks');
  // camina 2000 pasos en direcciones al azar: nunca termina parado en lava
  for (let i = 0; i < 2000; i++) {
    now += 50;
    const a = Math.random() * Math.PI * 2;
    game.move(player.id, { x: player.x + Math.cos(a) * 0.015, y: player.y + Math.sin(a) * 0.015 });
    assert.ok(Terrain.canStand(player.x, player.y, CFG.championSize), `in lava at ${player.x},${player.y}`);
  }
});


test('element cycle is balanced: each element beats exactly 2 and loses to 2', () => {
  const beats = Combat.BEATS;
  const elements = Object.keys(beats);
  assert.equal(elements.length, 5);
  for (const e of elements) {
    assert.equal(beats[e].length, 2, `${e} beats 2`);
    assert.equal(elements.filter((o) => beats[o].includes(e)).length, 2, `${e} loses to 2`);
    assert.ok(!beats[e].includes(e));
  }
  // nunca hay dos elementos que se venzan mutuamente
  for (const a of elements) for (const b of beats[a]) assert.ok(!beats[b].includes(a), `${a}<->${b}`);
});

test('damage follows the elements: more with advantage, less with disadvantage', () => {
  assert.equal(Combat.damage('FIRE', 'NATURE', 1), 18, 'fire beats nature: x1.5');
  assert.equal(Combat.damage('FIRE', 'WATER', 1), 6, 'water beats fire: x0.5');
  assert.equal(Combat.damage('FIRE', 'LIGHTNING', 1), 6, 'lightning beats fire: x0.5');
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

  // la CPU lo usa solo con un rival cerca
  const cpu = champ('cpu', 'WATER', 0.5, 0.3, { nextUltimateAt: 0 });
  assert.equal(Combat.cpuWantsUltimate(cpu, [cpu, champ('far', 'FIRE', 0.9, 0.3)], 0), false);
  assert.equal(Combat.cpuWantsUltimate(cpu, [cpu, champ('near', 'FIRE', 0.6, 0.3)], 0), true);
});

test('server: the ultimate is decided by the server and respects the recharge', () => {
  let now = 1000;
  const game = new Game(() => {}, () => now);
  const { player: a } = game.join({ champion: 'Knight' });
  assert.equal(game.ultimate(a.id), null, 'not charged at the start');
  assert.equal(game.snapshot()[0].ultimateIn, Combat.ULTIMATE_COOLDOWN_MS, 'bar starts at zero on spawn');
  now += Combat.ULTIMATE_COOLDOWN_MS;
  assert.equal(game.ultimate(a.id).length, 12);
  assert.equal(game.projectiles.length, 12);
  assert.ok(game.projectilesSnapshot().every((p) => p.big && p.element === 'LIGHTNING'));
  assert.equal(game.ultimate(a.id), null, 'spamming Space does nothing');
  assert.equal(game.snapshot()[0].ultimateIn, Combat.ULTIMATE_COOLDOWN_MS);
  a.dead = true;
  now += Combat.ULTIMATE_COOLDOWN_MS;
  assert.equal(game.ultimate(a.id), null, 'not while dead');
  game.spawn(a);
  assert.equal(game.snapshot()[0].ultimateIn, Combat.ULTIMATE_COOLDOWN_MS, 'bar back to zero on respawn');
});

const champ = (id, element, x, y, extra = {}) => ({
  id, element, x, y, size: CFG.championSize, level: 1, hp: 100, maxHp: 100, dead: false, shieldUntil: 0, ...extra,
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

test('server: champions fire on their own only at a rival in range, every 2 s at level 1', () => {
  let now = 1000;
  const game = new Game(() => {}, () => now);
  const { player: a } = game.join({ champion: 'Knight' });
  const { player: b } = game.join({ champion: 'Shaman' });
  Object.assign(a, { x: 0.1, y: 0.3 });
  Object.assign(b, { x: 0.8, y: 0.3 });
  now += Combat.SHIELD_MS + Combat.SHOT_EVERY_MS;
  game.update();
  assert.equal(game.projectiles.length, 0, 'too far apart: nobody fires');
  b.x = 0.3;
  now += 50;
  game.update();
  assert.equal(game.projectiles.length, 2, 'in range: one ball each');
  const colors = game.projectilesSnapshot().map((p) => p.element).sort();
  assert.deepEqual(colors, ['LIGHTNING', 'WATER'], 'each ball has its element');
  const ball = game.projectiles.find((p) => p.owner === a.id);
  assert.ok(ball.vx > 0 && Math.abs(ball.vy) < 1e-9, 'aimed at the rival');
  now += 100;
  game.update();
  assert.equal(game.projectiles.filter((p) => p.owner === a.id).length, 1, 'not before the next shot');
});

test('server: a kill gives the killer one level, the victim respawns with full life', () => {
  let now = 10000;
  const sent = [];
  const game = new Game((id, msg) => sent.push({ id, msg }), () => now);
  const { player: a } = game.join({ name: 'Ana', champion: 'Sorceress' });
  const { player: b } = game.join({ name: 'Beto', champion: 'Behemoth' });
  Object.assign(a, { x: 0.3, y: 0.3, shieldUntil: 0, nextShotAt: Infinity });
  Object.assign(b, { x: 0.4, y: 0.3, shieldUntil: 0, nextShotAt: Infinity, hp: 10 });
  game.lastUpdate = now;
  game.projectiles.push(Combat.fire(a, 0, 99));
  for (let i = 0; i < 40 && !b.dead; i++) {
    now += 50;
    game.update();
  }
  assert.ok(b.dead, 'Beto is eliminated');
  assert.equal(a.level, 2, 'Ana goes up one level');
  assert.equal(a.maxHp, 107);
  assert.equal(a.wins, 1);
  assert.equal(sent.find((s) => s.id === a.id && s.msg.type === 'kill').msg.level, 2);
  assert.equal(sent.find((s) => s.id === b.id && s.msg.type === 'eliminated').msg.by, 'Ana');
  assert.deepEqual(Object.fromEntries(game.snapshot().map((p) => [p.name, p.level])), { Ana: 2, Beto: 1 });

  // muerto no se mueve
  const { x, y } = b;
  game.move(b.id, { x: x + 0.01, y });
  assert.deepEqual([b.x, b.y], [x, y]);

  // reaparece a los 3 s con la vida llena y escudo
  now += Combat.RESPAWN_MS;
  game.update();
  assert.equal(b.dead, false);
  assert.equal(b.hp, Combat.maxHp(1));
  assert.ok(sent.some((s) => s.id === b.id && s.msg.type === 'respawn'));
  assert.ok(Terrain.canStand(b.x, b.y, CFG.championSize), 'respawns on rocks');
  assert.equal(XP.kill, 2, 'one level per kill');
});

test('server: every hit is reported for the damage numbers, with the element multiplier', () => {
  let now = 5000;
  const game = new Game(() => {}, () => now);
  const { player: a } = game.join({ champion: 'Sorceress' }); // fuego
  const { player: b } = game.join({ champion: 'Behemoth' }); // naturaleza: el fuego le gana
  const { player: c } = game.join({ champion: 'Shaman' }); // agua: le gana al fuego
  Object.assign(a, { x: 0.3, y: 0.3, shieldUntil: 0, nextShotAt: Infinity });
  Object.assign(b, { x: 0.4, y: 0.3, shieldUntil: 0, nextShotAt: Infinity });
  Object.assign(c, { x: 0.2, y: 0.3, shieldUntil: 0, nextShotAt: Infinity });
  game.lastUpdate = now;
  game.projectiles.push(Combat.fire(a, 0, 90), Combat.fire(a, Math.PI, 91));
  const all = [];
  for (let i = 0; i < 40 && all.length < 2; i++) {
    now += 50;
    all.push(...game.hitsSnapshot(game.update()));
  }
  const byTarget = Object.fromEntries(all.map((h) => [h.target, h]));
  assert.deepEqual([byTarget[b.id].damage, byTarget[b.id].mult], [18, 1.5], 'advantage');
  assert.deepEqual([byTarget[c.id].damage, byTarget[c.id].mult], [6, 0.5], 'disadvantage');
  assert.ok(typeof byTarget[b.id].x === 'number' && typeof byTarget[b.id].y === 'number', 'where it hit');
});

test('multiplayer over WebSocket: join, see each other, life and fireballs in the state', async () => {
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);

  a.send({ type: 'join', name: 'Ana', champion: 'Sorceress' });
  await a.wait('welcome');
  b.send({ type: 'join', name: 'Beto', champion: 'Behemoth' });
  await b.wait('welcome');

  // A ve a B con su vida, y a los pocos segundos aparecen las bolas de fuego en el estado
  let st;
  do st = await a.wait('state'); while (st.players.length < 2);
  assert.deepEqual(st.players.map((p) => p.name).sort(), ['Ana', 'Beto']);
  for (const p of st.players) assert.equal(p.maxHp, 100);
  assert.ok(Array.isArray(st.projectiles), 'fireballs travel in the state');
  assert.ok(Array.isArray(st.hits), 'hits travel in the state for the damage numbers');

  // si B se desconecta, A deja de verlo
  b.ws.close();
  do st = await a.wait('state'); while (st.players.length !== 1);
  a.ws.close();
});

test('client rules match the server rules (public/retro-arena.js vs config.js and combat.js)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/retro-arena.js'), 'utf8');
  for (const [name, element] of Object.entries(Combat.CHAMPION_ELEMENT)) {
    const m = src.match(new RegExp(`${name}: \\{[^\\n]*element: '([A-Z]+)'`));
    assert.ok(m, `${name} not found in client`);
    assert.equal(m[1], element, `${name} element`);
  }
  assert.deepEqual(Object.keys(Combat.CHAMPION_ELEMENT).sort(), [...CFG.champions].sort());
  assert.equal(Number(src.match(/const SPEED = ([\d.]+)/)[1]), CFG.speed);
  assert.equal(Number(src.match(/const SIZE = ([\d.]+)/)[1]), CFG.championSize);
  const clientXp = src.match(/const XP = \{ kill: (\d+) \}/);
  assert.ok(clientXp, 'XP not found in client');
  assert.equal(+clientXp[1], XP.kill);
});

test('champion sprites: one recolored knight sheet and card per element, no old GIFs', () => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '../public/assets/champions');
  const files = fs.readdirSync(dir);
  assert.equal(files.filter((f) => f.endsWith('.gif')).length, 0, 'old GIFs must be gone');
  const src = fs.readFileSync(path.join(__dirname, '../public/retro-arena.js'), 'utf8');
  const frameW = +src.match(/frameW: (\d+)/)[1];
  const frameH = +src.match(/frameH: (\d+)/)[1];
  const frames = +src.match(/frames: (\d+)/)[1];
  const anims = (src.match(/anims: \{([^}]*\}){6}/) || [''])[0].match(/row: \d+/g).length;
  const pngSize = (file) => {
    const b = fs.readFileSync(path.join(dir, file));
    assert.equal(b.toString('ascii', 1, 4), 'PNG', `${file} is a PNG`);
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  for (const el of ['fire', 'water', 'nature', 'lightning', 'shadow']) {
    assert.deepEqual(pngSize(`${el}.png`), [frameW * frames, frameH * anims * 8], `${el} sheet size`);
    assert.ok(files.includes(`${el}-card.png`), `${el} card`);
  }
});

test('projectile snapshot says who fired it', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../lib/game.js'), 'utf8');
  assert.match(src, /owner: p\.owner/);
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
  const worldScale = eval(src.match(/const worldScale = (\(w, h\) => [^\n]+)/)[1]);
  for (const [w, h] of [[360, 600], [360, 800], [390, 700], [800, 1200], [1280, 640], [1500, 760], [1900, 900]]) {
    const world = worldScale(w, h);
    assert.ok(world > w, `${w}x${h}: map wider than the view (${world})`);
    assert.ok(world * Terrain.MAP_H > h, `${w}x${h}: map taller than the view (${world})`);
    assert.ok(world >= WORLD_MIN && world <= WORLD_MAX);
  }
  // el campeón queda en el centro: la cámara no se recorta contra los bordes
  assert.match(src, /const camX = \(p\.x \+ p\.size \/ 2\) \* world - width \/ 2\n/);
  assert.match(src, /const camY = \(p\.y \+ p\.size \/ 2\) \* world - height \/ 2\n/);
});
