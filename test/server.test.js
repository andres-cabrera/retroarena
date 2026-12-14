process.env.NODE_ENV = 'test';
process.env.BATTLE_TIMEOUT = '400';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createServer } = require('../server');
const { Game, resolveBattle, sanitizeName } = require('../lib/game');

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

test('resolveBattle follows fire > earth > water > fire', () => {
  const r = resolveBattle(['FIRE', 'EARTH', 'WATER', 'FIRE', 'FIRE'], ['EARTH', 'WATER', 'FIRE', 'FIRE', 'WATER']);
  assert.deepEqual(r.rounds, ['win', 'win', 'win', 'tie', 'lose']);
  assert.equal(r.result, 'win');
});

test('sanitizeName strips markup and limits length', () => {
  assert.equal(sanitizeName('<img src=x>Bob'), 'img srcxBob');
  assert.equal(sanitizeName('abcdefghijklmnop').length, 12);
  assert.match(sanitizeName(''), /^Player\d+$/);
});

test('game rejects invalid champion and invalid attacks', () => {
  const game = new Game(() => {});
  assert.ok(game.join({ champion: 'Dragon' }).error);
  const { player: a } = game.join({ champion: 'Mage' });
  const { player: b } = game.join({ champion: 'Rogue' });
  assert.ok(game.submitAttacks(a.id, ['FIRE']).error, 'not in battle');
  game.startBattle(a, b);
  assert.ok(game.submitAttacks(a.id, ['FIRE']).error, 'wrong length');
  assert.ok(game.submitAttacks(a.id, ['FIRE', 'FIRE', 'FIRE', 'FIRE', 'LAVA']).error, 'unknown element');
  game.cancelBattle(a.battleId, 'test');
});

test('multiplayer over WebSocket: join, see each other, collide, battle', async () => {
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);

  a.send({ type: 'join', name: 'Ana', champion: 'Warrior' });
  const welcomeA = await a.wait('welcome');
  b.send({ type: 'join', name: 'Beto', champion: 'Rogue' });
  const welcomeB = await b.wait('welcome');

  // A ve a B en el estado compartido
  let st;
  do st = await a.wait('state'); while (st.players.length < 2);
  assert.deepEqual(st.players.map((p) => p.name).sort(), ['Ana', 'Beto']);

  // A camina hasta B -> el servidor detecta la colisión (tras la inmunidad de aparición)
  a.send({ type: 'move', x: welcomeB.x, y: welcomeB.y });
  const [startA, startB] = await Promise.all([a.wait('battle-start', 4000), b.wait('battle-start', 4000)]);
  assert.equal(startA.opponent.name, 'Beto');
  assert.equal(startB.opponent.id, welcomeA.id);

  // ataques
  a.send({ type: 'attacks', attacks: ['FIRE', 'FIRE', 'FIRE', 'WATER', 'EARTH'] });
  await b.wait('opponent-ready');
  b.send({ type: 'attacks', attacks: ['EARTH', 'EARTH', 'EARTH', 'WATER', 'EARTH'] });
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
  a.send({ type: 'join', name: 'A', champion: 'Mage' });
  b.send({ type: 'join', name: 'B', champion: 'Mage' });
  await a.wait('welcome');
  const wb = await b.wait('welcome');
  a.send({ type: 'move', x: wb.x, y: wb.y });
  await a.wait('battle-start', 4000);
  a.send({ type: 'attacks', attacks: ['FIRE', 'FIRE', 'FIRE', 'FIRE', 'FIRE'] });
  const cancel = await a.wait('battle-cancel', 2000);
  assert.match(cancel.reason, /Time is up/);
  a.ws.close();
  b.ws.close();
});

test('opponent leaving mid-battle cancels it', async () => {
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);
  a.send({ type: 'join', name: 'A', champion: 'Rogue' });
  b.send({ type: 'join', name: 'B', champion: 'Warrior' });
  await a.wait('welcome');
  const wb = await b.wait('welcome');
  a.send({ type: 'move', x: wb.x, y: wb.y });
  await a.wait('battle-start', 4000);
  b.ws.close();
  const cancel = await a.wait('battle-cancel');
  assert.match(cancel.reason, /left/);
  a.ws.close();
});
