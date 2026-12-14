process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

let server;
let base;

before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const join = async () => (await fetch(`${base}/join`)).text();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('does not expose server source or config files', async () => {
  for (const file of ['/server.js', '/package.json', '/config.js', '/.env']) {
    assert.equal((await fetch(base + file)).status, 404, file);
  }
  assert.equal((await fetch(`${base}/`)).status, 200);
});

test('rejects invalid champion', async () => {
  const id = await join();
  assert.equal((await post(`/champion/${id}`, { champion: '../../etc' })).status, 400);
  assert.equal((await post(`/champion/${id}`, {})).status, 400);
  assert.equal((await post(`/champion/${id}`, { champion: 'Mage' })).status, 200);
  await post(`/leave/${id}`, {});
});

test('full pvp flow: pairing, positions and attacks', async () => {
  const a = await join();
  const b = await join();
  await post(`/champion/${a}`, { champion: 'Warrior' });
  await post(`/champion/${b}`, { champion: 'Rogue' });
  await sleep(600); // MIN_WAIT_TIME

  const resA = await (await fetch(`${base}/opponents?playerId=${a}`)).json();
  assert.equal(resA.opponents[0].id, b);
  const resB = await (await fetch(`${base}/opponents?playerId=${b}`)).json();
  assert.equal(resB.opponents[0].id, a, 'second player must learn who paired with them');

  await post(`/champion/${b}/position`, { x: 0.2, y: 0.3 });
  const pos = await (await post(`/champion/${a}/position`, { x: 0.5, y: 0.5 })).json();
  assert.deepEqual(pos.enemies[0], { id: b, x: 0.2, y: 0.3, inBattle: false, champion: { name: 'Rogue' } });
  assert.equal((await post(`/champion/${a}/position`, { x: 'a', y: 1 })).status, 400);

  assert.equal((await post(`/champion/${a}/attacks`, { attacks: ['FIRE'] })).status, 400);
  const attacks = ['FIRE', 'WATER', 'EARTH', 'FIRE', 'FIRE'];
  assert.equal((await post(`/champion/${a}/attacks`, { attacks })).status, 200);
  const got = await (await fetch(`${base}/champion/${a}/attacks?playerId=${b}`)).json();
  assert.deepEqual(got.attacks, attacks);

  // un tercero no puede leer los ataques
  const c = await join();
  assert.equal((await fetch(`${base}/champion/${a}/attacks?playerId=${c}`)).status, 409);

  // si A se va, B se entera
  await post(`/leave/${a}`, {});
  const after = await (await post(`/champion/${b}/position`, { x: 0, y: 0 })).json();
  assert.equal(after.opponentLeft, true);
  assert.equal(after.enemies.length, 0);
});

test('invalid JSON returns 400', async () => {
  const id = await join();
  const res = await fetch(`${base}/champion/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
});
