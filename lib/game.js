// lib/game.js - Lógica del modo multijugador, independiente del transporte (WebSocket)
const crypto = require('crypto');
const { game: CFG } = require('../config');
const Terrain = require('../public/terrain.js');

const BEATS = CFG.beats;

function roundResult(a, b) {
  if (a === b) return 'tie';
  return BEATS[a].includes(b) ? 'win' : 'lose';
}

/** Resuelve un combate: devuelve el resultado desde el punto de vista de A. */
function resolveBattle(attacksA, attacksB) {
  const rounds = attacksA.map((a, i) => roundResult(a, attacksB[i]));
  const winsA = rounds.filter((r) => r === 'win').length;
  const winsB = rounds.filter((r) => r === 'lose').length;
  const result = winsA > winsB ? 'win' : winsA < winsB ? 'lose' : 'tie';
  return { rounds, winsA, winsB, result };
}

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

function overlaps(a, b, size = CFG.championSize) {
  const pad = size * 0.2;
  return !(
    a.x + size - pad < b.x + pad ||
    a.x + pad > b.x + size - pad ||
    a.y + size - pad < b.y + pad ||
    a.y + pad > b.y + size - pad
  );
}

function sanitizeName(name) {
  const clean = String(name ?? '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .slice(0, 12);
  return clean || `Player${Math.floor(Math.random() * 900 + 100)}`;
}

// Experiencia: ganar da 2 puntos y empatar da 1 (dos empates = una victoria).
// Nivel: se empieza en 1 y se sube uno cada 2 puntos.
const XP = { win: 2, tie: 1, lose: 0 };
const levelOf = (player) => 1 + Math.floor((player.xp || 0) / 2);

// Los 5 ataques tienen que ser exactamente los del campeón (en cualquier orden)
const isValidAttacks = (attacks, champion) => {
  const own = CFG.championAttacks[champion];
  if (!own || !Array.isArray(attacks) || attacks.length !== own.length) return false;
  const a = [...attacks].sort();
  const b = [...own].sort();
  return a.every((x, i) => x === b[i]);
};

class Game {
  /**
   * @param {(playerId: string, msg: object) => void} send  envía un mensaje a un jugador
   */
  constructor(send, now = () => Date.now()) {
    this.send = send;
    this.now = now;
    this.players = new Map();
    this.battles = new Map();
  }

  // ---------- jugadores ----------
  join({ name, champion }) {
    if (!CFG.champions.includes(champion)) return { error: 'Invalid champion' };
    if (this.players.size >= CFG.maxPlayers) return { error: 'Arena is full' };

    const player = {
      id: crypto.randomUUID(),
      name: sanitizeName(name),
      champion,
      x: 0,
      y: 0,
      wins: 0,
      xp: 0,
      battleId: null,
      safeUntil: 0,
    };
    this.spawn(player);
    this.players.set(player.id, player);
    return { player };
  }

  leave(playerId) {
    const player = this.players.get(playerId);
    if (!player) return;
    if (player.battleId) this.cancelBattle(player.battleId, 'Your opponent left the arena.');
    this.players.delete(playerId);
  }

  /** Coloca al jugador en un punto pisable (no lava), lejos del resto. */
  spawn(player) {
    let best = null;
    let bestDist = -1;
    for (let i = 0; i < 20; i++) {
      const candidate = Terrain.randomSpot(CFG.championSize);
      let nearest = Infinity;
      for (const other of this.players.values()) {
        if (other.id === player.id) continue;
        nearest = Math.min(nearest, Math.hypot(other.x - candidate.x, other.y - candidate.y));
      }
      if (nearest > bestDist) {
        best = candidate;
        bestDist = nearest;
      }
    }
    player.x = best.x;
    player.y = best.y;
    player.safeUntil = this.now() + CFG.spawnGraceMs;
    player.lastMoveAt = this.now();
  }

  move(playerId, { x, y }) {
    const player = this.players.get(playerId);
    if (!player || player.battleId || !isNum(x) || !isNum(y)) return;
    const tx = clamp(x, 0, 1 - CFG.championSize);
    const ty = clamp(y, 0, Terrain.MAP_H - CFG.championSize);
    // Tope de velocidad: no se puede avanzar más de lo que permite el tiempo transcurrido
    const now = this.now();
    const elapsed = Math.min((now - (player.lastMoveAt ?? now)) / 1000, 0.5);
    const maxStep = CFG.speed * Math.max(elapsed, CFG.tickMs / 1000) * 1.5; // margen por lag
    const dist = Math.hypot(tx - player.x, ty - player.y);
    const k = dist > maxStep ? maxStep / dist : 1;
    // La lava no se puede pisar: si el paso cae en lava, se desliza por el borde o se queda
    const next = Terrain.slide(
      player.x,
      player.y,
      player.x + (tx - player.x) * k,
      player.y + (ty - player.y) * k,
      CFG.championSize
    );
    player.x = next.x;
    player.y = next.y;
    player.lastMoveAt = now;
  }

  snapshot() {
    return [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      champion: p.champion,
      x: p.x,
      y: p.y,
      wins: p.wins,
      level: levelOf(p),
      inBattle: Boolean(p.battleId),
    }));
  }

  // ---------- combate ----------
  /** Busca choques entre jugadores libres y arranca combates. Llamar en cada tick. */
  detectCollisions() {
    const now = this.now();
    const free = [...this.players.values()].filter((p) => !p.battleId && now > p.safeUntil);
    for (let i = 0; i < free.length; i++) {
      for (let j = i + 1; j < free.length; j++) {
        const a = free[i];
        const b = free[j];
        if (!a.battleId && !b.battleId && overlaps(a, b)) this.startBattle(a, b);
      }
    }
  }

  startBattle(a, b) {
    const battle = {
      id: crypto.randomUUID(),
      players: [a.id, b.id],
      attacks: {},
      timer: setTimeout(() => this.cancelBattle(battle.id, 'Time is up: the battle was cancelled.'), CFG.battleTimeoutMs),
    };
    battle.timer.unref?.();
    this.battles.set(battle.id, battle);
    a.battleId = b.battleId = battle.id;

    const info = (p) => ({ id: p.id, name: p.name, champion: p.champion, level: levelOf(p) });
    this.send(a.id, { type: 'battle-start', battleId: battle.id, opponent: info(b) });
    this.send(b.id, { type: 'battle-start', battleId: battle.id, opponent: info(a) });
  }

  submitAttacks(playerId, attacks) {
    const player = this.players.get(playerId);
    const battle = player && this.battles.get(player.battleId);
    if (!battle) return { error: 'Not in a battle' };
    if (!isValidAttacks(attacks, player.champion)) return { error: 'Invalid attacks' };
    if (battle.attacks[playerId]) return { error: 'Attacks already sent' };

    battle.attacks[playerId] = attacks;
    const [idA, idB] = battle.players;
    const other = playerId === idA ? idB : idA;
    if (!battle.attacks[other]) {
      this.send(other, { type: 'opponent-ready' });
      return { ok: true };
    }
    this.finishBattle(battle);
    return { ok: true };
  }

  finishBattle(battle) {
    clearTimeout(battle.timer);
    this.battles.delete(battle.id);
    const [idA, idB] = battle.players;
    const a = this.players.get(idA);
    const b = this.players.get(idB);
    const res = resolveBattle(battle.attacks[idA], battle.attacks[idB]);
    if (res.result === 'win') a.wins++;
    if (res.result === 'lose') b.wins++;
    const flipped = { win: 'lose', lose: 'win', tie: 'tie' }[res.result];
    a.xp += XP[res.result];
    b.xp += XP[flipped];

    const flip = { win: 'lose', lose: 'win', tie: 'tie' };
    this.send(idA, {
      type: 'battle-result',
      result: res.result,
      yourAttacks: battle.attacks[idA],
      enemyAttacks: battle.attacks[idB],
      yourWins: res.winsA,
      enemyWins: res.winsB,
      yourLevel: levelOf(a),
      enemyLevel: levelOf(b),
    });
    this.send(idB, {
      type: 'battle-result',
      result: flip[res.result],
      yourAttacks: battle.attacks[idB],
      enemyAttacks: battle.attacks[idA],
      yourWins: res.winsB,
      enemyWins: res.winsA,
      yourLevel: levelOf(b),
      enemyLevel: levelOf(a),
    });
    this.releaseFromBattle(a);
    this.releaseFromBattle(b);
  }

  cancelBattle(battleId, reason) {
    const battle = this.battles.get(battleId);
    if (!battle) return;
    clearTimeout(battle.timer);
    this.battles.delete(battleId);
    for (const id of battle.players) {
      const p = this.players.get(id);
      if (!p) continue;
      this.send(id, { type: 'battle-cancel', reason });
      this.releaseFromBattle(p);
    }
  }

  /** Tras un combate el jugador reaparece en otro punto con inmunidad temporal. */
  releaseFromBattle(player) {
    player.battleId = null;
    this.spawn(player);
    this.send(player.id, { type: 'respawn', x: player.x, y: player.y });
  }
}

module.exports = { Game, resolveBattle, overlaps, sanitizeName, isValidAttacks, levelOf, XP };
