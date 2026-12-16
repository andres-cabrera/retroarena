process.env.NODE_ENV = 'test';
process.env.BATTLE_TIMEOUT = '400';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createServer } = require('../server');
const { Game, resolveBattle, sanitizeName } = require('../lib/game');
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

/** Camino por las rocas y puentes (búsqueda en anchura sobre la grilla del terreno). */
function pathOnTerrain(from, to) {
  const size = CFG.championSize;
  const { ROWS, COLS, MAP_H } = Terrain;
  const cellOf = (p) => [Math.floor(((p.y + size * 0.92) / MAP_H) * ROWS), Math.floor((p.x + size / 2) * COLS)];
  const cornerOf = ([r, c]) => ({ x: (c + 0.5) / COLS - size / 2, y: ((r + 0.5) / ROWS) * MAP_H - size * 0.92 });
  const ok = (cell) => {
    const p = cornerOf(cell);
    return Terrain.canStand(p.x, p.y, size);
  };
  const start = cellOf(from);
  const goal = cellOf(to);
  const key = ([r, c]) => r * COLS + c;
  const prev = new Map([[key(start), null]]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    if (cur[0] === goal[0] && cur[1] === goal[1]) break;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = [cur[0] + dr, cur[1] + dc];
      if (next[0] < 0 || next[1] < 0 || next[0] >= ROWS || next[1] >= COLS) continue;
      if (prev.has(key(next)) || !ok(next)) continue;
      prev.set(key(next), cur);
      queue.push(next);
    }
  }
  const path = [to];
  for (let cur = prev.get(key(goal)); cur; cur = prev.get(key(cur))) path.unshift(cornerOf(cur));
  return path;
}

/** Camina en pasos cortos (como el cliente real) hasta llegar o hasta que empiece un combate. */
async function walkTo(c, from, to) {
  let { x, y } = from;
  const step = 0.015; // 0.3 del mapa por segundo con un paso cada 50 ms
  for (const target of pathOnTerrain(from, to)) {
    while (!c.inbox.some((m) => m.type === 'battle-start')) {
      const dist = Math.hypot(target.x - x, target.y - y);
      if (dist < 1e-6) break;
      const k = Math.min(1, step / dist);
      x += (target.x - x) * k;
      y += (target.y - y) * k;
      c.send({ type: 'move', x, y });
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}

test('does not expose server source or config files', async () => {
  for (const file of ['/server.js', '/package.json', '/config.js', '/lib/game.js', '/.env']) {
    assert.equal((await fetch(base + file)).status, 404, file);
  }
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await (await fetch(`${base}/health`)).json()).status, 'ok');
});

test('element cycle is balanced: each element beats exactly 2 and loses to 2', () => {
  const { beats } = require('../config').game;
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

test('resolveBattle uses the 5-element rules', () => {
  const r = resolveBattle(
    ['FIRE', 'WATER', 'NATURE', 'LIGHTNING', 'SHADOW'],
    ['NATURE', 'NATURE', 'NATURE', 'WATER', 'FIRE'],
  );
  assert.deepEqual(r.rounds, ['win', 'lose', 'tie', 'win', 'lose']);
  assert.equal(r.result, 'tie');
});

test('sanitizeName strips markup and limits length', () => {
  assert.equal(sanitizeName('<img src=x>Bob'), 'img srcxBob');
  assert.equal(sanitizeName('abcdefghijklmnop').length, 12);
  assert.match(sanitizeName(''), /^Player\d+$/);
});

test('game rejects invalid champion and invalid attacks', () => {
  const game = new Game(() => {});
  assert.ok(game.join({ champion: 'Warrior' }).error);
  const { player: a } = game.join({ champion: 'Shaman' });
  const { player: b } = game.join({ champion: 'Reaper' });
  assert.ok(game.submitAttacks(a.id, ['FIRE']).error, 'not in battle');
  game.startBattle(a, b);
  assert.ok(game.submitAttacks(a.id, ['FIRE']).error, 'wrong length');
  assert.ok(game.submitAttacks(a.id, ['FIRE', 'FIRE', 'FIRE', 'FIRE', 'EARTH']).error, 'unknown element');
  assert.ok(game.submitAttacks(a.id, ['NATURE', 'NATURE', 'NATURE', 'NATURE', 'NATURE']).error, 'not the champion attacks');
  assert.ok(!game.submitAttacks(a.id, ['FIRE', 'WATER', 'SHADOW', 'WATER', 'WATER']).error, 'own attacks in any order');
  game.cancelBattle(a.battleId, 'test');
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
  const at = (px, py) => Terrain.isWalkable(px / 795, py / 795);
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

test('the drawn arena matches the terrain: lava where you cannot walk, stone where you can', () => {
  const ArenaArt = require('../public/arena-art.js');
  const art = ArenaArt.render(Terrain, 0);
  assert.equal(art.width, Terrain.COLS * ArenaArt.CELL);
  assert.equal(art.height / art.width, Terrain.MAP_H, 'same proportions as the map');
  for (let r = 0; r < Terrain.ROWS; r++) {
    for (let c = 0; c < Terrain.COLS; c++) {
      const x = c * ArenaArt.CELL + 2;
      const y = r * ArenaArt.CELL + 2;
      const i = (y * art.width + x) * 4;
      const looksLikeLava = art.data[i + 2] < art.data[i + 1] * 0.75; // la lava es naranja, la piedra es gris
      assert.equal(looksLikeLava, Terrain.GRID[r][c] === '.', `cell ${c},${r}`);
    }
  }
  const again = ArenaArt.render(Terrain, 0);
  assert.deepEqual(again.data, art.data, 'always draws the same arena');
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

test('levels: everyone starts at 1 and the winner goes up one level', () => {
  const sent = [];
  const game = new Game((id, msg) => sent.push({ id, msg }));
  const { player: a } = game.join({ champion: 'Sorceress' });
  const { player: b } = game.join({ champion: 'Behemoth' });
  assert.deepEqual(game.snapshot().map((p) => p.level), [1, 1]);
  game.startBattle(a, b);
  assert.equal(sent.find((s) => s.msg.type === 'battle-start').msg.opponent.level, 1);
  game.submitAttacks(a.id, ['FIRE', 'FIRE', 'FIRE', 'NATURE', 'SHADOW']);
  game.submitAttacks(b.id, ['NATURE', 'NATURE', 'NATURE', 'WATER', 'LIGHTNING']);
  const resA = sent.find((s) => s.id === a.id && s.msg.type === 'battle-result').msg;
  assert.equal(resA.result, 'win');
  assert.equal(resA.yourLevel, 2);
  assert.equal(resA.enemyLevel, 1);
  const levels = Object.fromEntries(game.snapshot().map((p) => [p.champion, p.level]));
  assert.deepEqual(levels, { Sorceress: 2, Behemoth: 1 });
});

test('levels: two ties are worth one level', () => {
  const game = new Game(() => {});
  const { player: a } = game.join({ champion: 'Knight' });
  const { player: b } = game.join({ champion: 'Knight' });
  const same = ['LIGHTNING', 'LIGHTNING', 'LIGHTNING', 'FIRE', 'WATER'];
  const tie = () => {
    game.startBattle(a, b);
    game.submitAttacks(a.id, same);
    game.submitAttacks(b.id, same);
  };
  tie();
  assert.deepEqual(game.snapshot().map((p) => p.level), [1, 1], 'one tie: still level 1');
  tie();
  assert.deepEqual(game.snapshot().map((p) => p.level), [2, 2], 'two ties: level 2');
  assert.deepEqual(game.snapshot().map((p) => p.wins), [0, 0], 'ties are not wins');
});

test('multiplayer over WebSocket: join, see each other, collide, battle', async () => {
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);

  a.send({ type: 'join', name: 'Ana', champion: 'Sorceress' });
  const welcomeA = await a.wait('welcome');
  b.send({ type: 'join', name: 'Beto', champion: 'Behemoth' });
  const welcomeB = await b.wait('welcome');

  // A ve a B en el estado compartido
  let st;
  do st = await a.wait('state'); while (st.players.length < 2);
  assert.deepEqual(st.players.map((p) => p.name).sort(), ['Ana', 'Beto']);

  // A camina hasta B -> el servidor detecta la colisión (tras la inmunidad de aparición)
  await walkTo(a, welcomeA, welcomeB);
  const [startA, startB] = await Promise.all([a.wait('battle-start', 4000), b.wait('battle-start', 4000)]);
  assert.equal(startA.opponent.name, 'Beto');
  assert.equal(startB.opponent.id, welcomeA.id);

  // ataques
  a.send({ type: 'attacks', attacks: ['FIRE', 'FIRE', 'FIRE', 'NATURE', 'SHADOW'] });
  await b.wait('opponent-ready');
  b.send({ type: 'attacks', attacks: ['NATURE', 'NATURE', 'NATURE', 'WATER', 'LIGHTNING'] });
  const [resA, resB] = await Promise.all([a.wait('battle-result'), b.wait('battle-result')]);
  assert.equal(resA.result, 'win');
  assert.equal(resB.result, 'lose');
  assert.deepEqual(resB.enemyAttacks, resA.yourAttacks);
  assert.equal(resA.yourLevel, 2);
  assert.equal(resB.yourLevel, 1);

  // ambos reaparecen y el marcador se actualiza
  await Promise.all([a.wait('respawn'), b.wait('respawn')]);
  do st = await a.wait('state'); while (st.players.find((p) => p.name === 'Ana').wins !== 1);

  // si B se desconecta, A deja de verlo
  b.ws.close();
  do st = await a.wait('state'); while (st.players.length !== 1);
  a.ws.close();
});

test('battle is cancelled if the opponent does not answer', async () => {
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);
  a.send({ type: 'join', name: 'A', champion: 'Knight' });
  b.send({ type: 'join', name: 'B', champion: 'Knight' });
  const wa = await a.wait('welcome');
  const wb = await b.wait('welcome');
  await walkTo(a, wa, wb);
  await a.wait('battle-start', 4000);
  a.send({ type: 'attacks', attacks: ['LIGHTNING', 'LIGHTNING', 'LIGHTNING', 'FIRE', 'WATER'] });
  const cancel = await a.wait('battle-cancel', 2000);
  assert.match(cancel.reason, /Time is up/);
  a.ws.close();
  b.ws.close();
});

test('opponent leaving mid-battle cancels it', async () => {
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);
  a.send({ type: 'join', name: 'A', champion: 'Reaper' });
  b.send({ type: 'join', name: 'B', champion: 'Shaman' });
  const wa = await a.wait('welcome');
  const wb = await b.wait('welcome');
  await walkTo(a, wa, wb);
  await a.wait('battle-start', 4000);
  b.ws.close();
  const cancel = await a.wait('battle-cancel');
  assert.match(cancel.reason, /left/);
  a.ws.close();
});

test('client rules match the server rules (public/retro-arena.js vs config.js)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/retro-arena.js'), 'utf8');
  const list = (s) => s.match(/'([A-Z]+)'/g).map((x) => x.slice(1, -1));
  for (const [name, attacks] of Object.entries(CFG.championAttacks)) {
    const m = src.match(new RegExp(`${name}: \\{[^\\n]*attacks: \\[([^\\]]*)\\]`));
    assert.ok(m, `${name} not found in client`);
    assert.deepEqual(list(m[1]), attacks, `${name} attacks`);
  }
  for (const [el, beats] of Object.entries(CFG.beats)) {
    const m = src.match(new RegExp(`${el}: \\{[^\\n]*beats: \\[([^\\]]*)\\]`));
    assert.ok(m, `${el} not found in client`);
    assert.deepEqual(list(m[1]), beats, `${el} beats`);
  }
  assert.equal(Number(src.match(/const SPEED = ([\d.]+)/)[1]), CFG.speed);
  assert.equal(Number(src.match(/const SIZE = ([\d.]+)/)[1]), CFG.championSize);
  const { XP } = require('../lib/game');
  const clientXp = src.match(/const XP = \{ win: (\d+), tie: (\d+), lose: (\d+) \}/);
  assert.ok(clientXp, 'XP not found in client');
  assert.deepEqual({ win: +clientXp[1], tie: +clientXp[2], lose: +clientXp[3] }, XP);
});
