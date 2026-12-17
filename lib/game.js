// lib/game.js - Lógica del modo multijugador, independiente del transporte (WebSocket)
const crypto = require('crypto');
const { game: CFG } = require('../config');
const Terrain = require('../public/terrain.js');
const Combat = require('../public/combat.js');

// Experiencia: eliminar a un rival da 2 puntos; un nivel cada 2 puntos (se empieza en 1).
const XP = { kill: 2 };
const levelOf = (player) => Combat.clampLevel(1 + Math.floor((player.xp || 0) / XP.kill));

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

class Game {
  /**
   * @param {(playerId: string, msg: object) => void} send  envía un mensaje a un jugador
   */
  constructor(send, now = () => Date.now(), rand = Math.random) {
    this.send = send;
    this.now = now;
    this.rand = rand;
    this.players = new Map();
    this.projectiles = [];
    this.nextProjectileId = 1;
    this.lastUpdate = null;
    // Arena activa: arranca neutra (sin bonificación) y después es la del elemento del campeón que
    // quedó solo arriba en nivel (la decide el servidor)
    this.mapId = Terrain.setMap('NEUTRAL');
  }

  /** Revisa qué arena corresponde; si cambia, nadie queda parado en lava/agua/vacío. Devuelve true si cambió. */
  updateMap() {
    const next = Combat.pickMap([...this.players.values()], this.mapId);
    if (next === this.mapId) return false;
    this.mapId = Terrain.setMap(next);
    for (const p of this.players.values()) {
      if (Terrain.canStand(p.x, p.y, CFG.championSize)) continue;
      const spot = Terrain.nearestSpot(p.x, p.y, CFG.championSize);
      p.x = spot.x;
      p.y = spot.y;
      this.send(p.id, { type: 'relocate', x: p.x, y: p.y });
    }
    return true;
  }

  // ---------- jugadores ----------
  join({ name, champion }) {
    if (!CFG.champions.includes(champion)) return { error: 'Invalid champion' };
    if (this.players.size >= CFG.maxPlayers) return { error: 'Arena is full' };

    const player = {
      id: crypto.randomUUID(),
      name: sanitizeName(name),
      champion,
      element: Combat.CHAMPION_ELEMENT[champion],
      size: CFG.championSize,
      x: 0,
      y: 0,
      wins: 0,
      xp: 0,
      level: 1,
      hp: Combat.maxHp(1),
      maxHp: Combat.maxHp(1),
      dead: false,
      respawnAt: 0,
      shieldUntil: 0,
      nextShotAt: 0,
      nextUltimateAt: 0,
    };
    this.spawn(player);
    this.players.set(player.id, player);
    return { player };
  }

  leave(playerId) {
    this.players.delete(playerId);
    this.projectiles = this.projectiles.filter((p) => p.owner !== playerId);
    // si la arena queda vacía, la próxima partida vuelve a arrancar en la neutra
    if (!this.players.size) this.mapId = Terrain.setMap('NEUTRAL');
  }

  /** Coloca al jugador en un punto pisable (no lava), lejos del resto, con vida llena y escudo. */
  spawn(player) {
    let best = null;
    let bestDist = -1;
    for (let i = 0; i < 20; i++) {
      const candidate = Terrain.randomSpot(CFG.championSize, this.rand);
      let nearest = Infinity;
      for (const other of this.players.values()) {
        if (other.id === player.id || other.dead) continue;
        nearest = Math.min(nearest, Math.hypot(other.x - candidate.x, other.y - candidate.y));
      }
      if (nearest > bestDist) {
        best = candidate;
        bestDist = nearest;
      }
    }
    const now = this.now();
    player.x = best.x;
    player.y = best.y;
    player.dead = false;
    player.maxHp = Combat.maxHp(player.level);
    player.hp = player.maxHp;
    player.shieldUntil = now + Combat.SHIELD_MS;
    player.nextShotAt = now + Combat.shotEveryMs(player.level);
    player.nextUltimateAt = now + Combat.ULTIMATE_COOLDOWN_MS; // al aparecer la barrita arranca en cero
    player.lastMoveAt = now;
  }

  /** El jugador apretó Espacio: ráfaga de bolas si su ultimate está cargado (lo valida el servidor). */
  ultimate(playerId) {
    const player = this.players.get(playerId);
    if (!player) return null;
    const balls = Combat.ultimate(player, this.now(), this.nextProjectileId, this.mapId);
    if (!balls) return null;
    this.nextProjectileId += balls.length;
    this.projectiles.push(...balls);
    return balls;
  }

  move(playerId, { x, y }) {
    const player = this.players.get(playerId);
    if (!player || player.dead || !isNum(x) || !isNum(y)) return;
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
      level: p.level,
      hp: Math.round(p.hp * 10) / 10,
      maxHp: p.maxHp,
      dead: p.dead,
      shielded: this.now() < p.shieldUntil,
      ultimateIn: Math.max(0, Math.round((p.nextUltimateAt || 0) - this.now())),
    }));
  }

  /** Golpes de este tick para los números de daño: dónde, cuánto y si hubo ventaja (1.5) o desventaja (0.5). */
  hitsSnapshot(hits) {
    const r = (n) => Math.round(n * 10000) / 10000;
    return hits.map((h) => ({
      target: h.target.id,
      x: r(h.projectile.x),
      y: r(h.projectile.y),
      damage: h.damage,
      mult: Combat.multiplier(h.projectile.element, h.target.element),
    }));
  }

  projectilesSnapshot() {
    const r = (n) => Math.round(n * 10000) / 10000;
    return this.projectiles.map((p) => ({
      id: p.id, owner: p.owner, x: r(p.x), y: r(p.y), vx: r(p.vx), vy: r(p.vy), element: p.element, ...(p.big ? { big: true } : {}),
    }));
  }

  // ---------- combate en tiempo real (lo decide el servidor) ----------
  /** Avanza el combate: reapariciones, disparos automáticos, bolas y daño. Llamar en cada tick. */
  update() {
    const now = this.now();
    const dt = this.lastUpdate === null ? CFG.tickMs / 1000 : Math.min((now - this.lastUpdate) / 1000, 0.25);
    this.lastUpdate = now;
    const alive = [...this.players.values()].filter((p) => !p.dead);

    for (const p of this.players.values()) {
      if (p.dead) {
        if (now >= p.respawnAt) {
          this.spawn(p);
          this.send(p.id, { type: 'respawn', x: p.x, y: p.y });
        }
        continue;
      }
      Combat.regen(p, dt, now);
      Combat.chargeUltimate(p, dt, now, this.mapId); // en la arena de su elemento carga más rápido
      // cada campeón dispara solo al rival más cercano que esté a tiro; si no hay nadie, no dispara.
      // La bola sale hacia donde está el rival en ese momento y sigue recta: no lo persigue.
      if (now >= p.nextShotAt) {
        const angle = Combat.aim(p, alive, now);
        if (angle !== null) {
          this.projectiles.push(Combat.fire(p, angle, this.nextProjectileId++, false, this.mapId));
          p.nextShotAt = now + Combat.shotEveryMs(p.level);
        }
      }
    }

    const res = Combat.step(this.projectiles, [...this.players.values()], dt, now, Terrain.MAP_H);
    this.projectiles = res.projectiles;
    for (const hit of res.hits) {
      if (!hit.killed) continue;
      const victim = hit.target;
      const killer = this.players.get(hit.projectile.owner);
      victim.respawnAt = now + Combat.RESPAWN_MS;
      this.projectiles = this.projectiles.filter((pr) => pr.owner !== victim.id);
      if (killer) {
        killer.wins++;
        killer.xp += XP.kill;
        const level = levelOf(killer);
        if (level !== killer.level) Combat.levelUp(killer, level);
        this.send(killer.id, { type: 'kill', victim: victim.name, level: killer.level });
      }
      this.send(victim.id, { type: 'eliminated', by: killer ? killer.name : null, respawnMs: Combat.RESPAWN_MS });
    }
    this.updateMap();
    return res.hits;
  }
}

module.exports = { Game, overlaps, sanitizeName, levelOf, XP };
