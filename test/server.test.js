process.env.NODE_ENV = 'test';
process.env.BATTLE_TIMEOUT = '400';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createServer } = require('../server');
const { Game, resolveBattle, sanitizeName } = require('../lib/game');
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

/** Camina en pasos cortos (como el cliente real) hasta llegar o hasta que empiece un combate. */
async function walkTo(c, from, to) {
  let { x, y } = from;
  const step = 0.015; // 0.3 del mapa por segundo con un paso cada 50 ms
  while (!c.inbox.some((m) => m.type === 'battle-start')) {
    const dist = Math.hypot(to.x - x, to.y - y);
    if (dist < 1e-6) break;
    const k = Math.min(1, step / dist);
    x += (to.x - x) * k;
    y += (to.y - y) * k;
    c.send({ type: 'move', x, y });
    await new Promise((r) => setTimeout(r, 50));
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
  assert.ok(moved > 0 && moved <= CFG.speed * 0.05 * 1.5 + 1e-9, `moved ${moved}`);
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
});
