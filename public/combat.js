// combat.js - Combate en tiempo real, compartido por el servidor (Node) y el navegador.
// Cada campeón dispara solo una bola de su elemento al rival más cercano, si hay uno a tiro.
// El daño usa el ciclo de elementos: ventaja = más daño, desventaja = menos.
;(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory()
    else root.Combat = factory()
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict'

    // Ciclo de 4 elementos: fuego > naturaleza > rayo > agua > fuego. Cada uno le gana a 1, pierde contra 1
    // y es neutro con el de enfrente (fuego-rayo, agua-naturaleza). Sombra queda afuera por ahora (para jefes).
    const BEATS = {
        FIRE: ['NATURE'],
        NATURE: ['LIGHTNING'],
        LIGHTNING: ['WATER'],
        WATER: ['FIRE'],
    }

    const CHAMPION_ELEMENT = {
        Sorceress: 'FIRE',
        Shaman: 'WATER',
        Behemoth: 'NATURE',
        Knight: 'LIGHTNING',
        Reaper: 'SHADOW',
    }

    const MAX_LEVEL = 40
    const BASE_HP = 100 // vida en nivel 1
    const HP_PER_LEVEL = 7 // vida extra por cada nivel (nivel 40 = 373)
    const SHOT_EVERY_MS = 2000 // en nivel 1 dispara cada 2 s...
    const SHOT_EVERY_MS_MAX_LEVEL = 800 // ...y en nivel 40 cada 0,8 s
    const BASE_DAMAGE = 12
    const ADVANTAGE = 1.5 // tu elemento vence al del rival: +50%
    const DISADVANTAGE = 0.75 // el elemento del rival vence al tuyo: -25%
    const LEVEL_BONUS = 0.05 // +5% de daño por cada nivel por encima del 1 (nivel 40 = x2,95)
    const PROJECTILE_SPEED = 0.32 // fracción del mapa por segundo
    const ATTACK_RANGE = 0.3 // solo dispara si hay un rival a esta distancia (media pantalla, aprox.)
    const PROJECTILE_RANGE = 0.4 // distancia que recorre la bola antes de apagarse
    const PROJECTILE_RADIUS = 0.009
    const RESPAWN_MS = 3000
    const SHIELD_MS = 1500 // invulnerable al reaparecer
    const REGEN_DELAY_MS = 3500 // tiempo sin recibir daño antes de empezar a curarse
    const REGEN_PER_SECOND = 0.03 // se recupera el 3% de la vida máxima por segundo
    // Ultimate (tecla Espacio): una ráfaga de bolas en todas direcciones
    const ULTIMATE_COOLDOWN_MS = 15000 // se recarga en 15 s
    const ULTIMATE_BALLS = 12 // una bola cada 30 grados
    const ULTIMATE_POWER = 1.5 // cada bola hace 1,5 veces el daño de una normal
    const ULTIMATE_RANGE = 0.45 // llegan un poco más lejos que las normales
    const ULTIMATE_RADIUS = 0.013 // y son más grandes
    const ULTIMATE_CPU_RANGE = 0.18 // la CPU la usa cuando tiene un rival así de cerca
    // Arena del elemento: quien comparte el elemento de la arena (jugador o enemigo) pega +20% y carga el ultimate 10% más rápido
    const MAP_DAMAGE_BONUS = 1.2
    const MAP_ULTIMATE_BONUS = 1.1 // 15 s pasan a ser unos 13,6 s

    const clampLevel = (level) => Math.min(MAX_LEVEL, Math.max(1, Math.floor(level || 1)))

    /** Vida máxima según el nivel: 100 en nivel 1, +7 por nivel (nivel 10 = 163, nivel 40 = 373). */
    function maxHp(level) {
        return BASE_HP + HP_PER_LEVEL * (clampLevel(level) - 1)
    }

    /** Cada cuánto dispara el ataque principal: 2 s en nivel 1, baja parejo hasta 0,8 s en nivel 40. */
    function shotEveryMs(level) {
        const t = (clampLevel(level) - 1) / (MAX_LEVEL - 1)
        return Math.round(SHOT_EVERY_MS - (SHOT_EVERY_MS - SHOT_EVERY_MS_MAX_LEVEL) * t)
    }

    /** Al subir de nivel crece la vida máxima y se suma esa diferencia a la vida actual. */
    function levelUp(c, newLevel) {
        newLevel = clampLevel(newLevel)
        const gain = maxHp(newLevel) - maxHp(c.level)
        c.level = newLevel
        c.maxHp = maxHp(newLevel)
        if (!c.dead) c.hp = Math.min(c.maxHp, c.hp + Math.max(0, gain))
    }

    /** Multiplicador por elementos: 1.5 con ventaja, 0.75 con desventaja, 1 si es neutro o igual. */
    function multiplier(attacker, defender) {
        if (BEATS[attacker] && BEATS[attacker].includes(defender)) return ADVANTAGE
        if (BEATS[defender] && BEATS[defender].includes(attacker)) return DISADVANTAGE
        return 1
    }

    function damage(attacker, defender, attackerLevel, power = 1) {
        const level = clampLevel(attackerLevel)
        return Math.round(BASE_DAMAGE * multiplier(attacker, defender) * (1 + LEVEL_BONUS * (level - 1)) * power)
    }

    /** Centro del cuerpo del campeón (desde ahí sale la bola). */
    function bodyCenter(c) {
        return { x: c.x + c.size / 2, y: c.y + c.size * 0.2 }
    }

    /**
     * Ángulo hacia el rival vivo más cercano dentro de ATTACK_RANGE, o null si no hay nadie a tiro.
     * Los que tienen el escudo de reaparición no cuentan como blanco.
     */
    function aim(shooter, champions, now) {
        const from = bodyCenter(shooter)
        let best = null
        let bestDist = ATTACK_RANGE
        for (const c of champions) {
            if (c.id === shooter.id || sameTeam(shooter, c) || !canBeHit(c, now)) continue
            const to = bodyCenter(c)
            const d = Math.hypot(to.x - from.x, to.y - from.y)
            if (d <= bestDist) {
                best = to
                bestDist = d
            }
        }
        return best ? Math.atan2(best.y - from.y, best.x - from.x) : null
    }

    /** Los del mismo equipo (por ejemplo, los enemigos de una oleada) no se apuntan ni se pegan entre ellos. */
    const sameTeam = (a, b) => Boolean(a.team) && a.team === b.team

    /** ¿El campeón juega en la arena de su elemento? */
    const hasMapBonus = (c, mapId) => Boolean(mapId) && c.element === mapId

    /**
     * Qué arena corresponde: la del elemento del campeón que quedó solo arriba en nivel.
     * Toda partida arranca en la arena neutra (sin bonificación): mientras nadie pase del nivel 1,
     * o si los de nivel más alto son de elementos distintos (empate), queda la arena actual.
     */
    function pickMap(champions, current) {
        let top = 0
        for (const c of champions) top = Math.max(top, c.level || 1)
        if (top <= 1) return current // nadie se ganó todavía la arena
        const elements = new Set(champions.filter((c) => (c.level || 1) === top).map((c) => c.element))
        return elements.size === 1 ? [...elements][0] : current
    }

    /** Con la bonificación de la arena el ultimate carga más rápido: adelanta su hora de listo. */
    function chargeUltimate(c, dt, now, mapId) {
        if (c.dead || !hasMapBonus(c, mapId) || !(c.nextUltimateAt > now)) return
        c.nextUltimateAt = Math.max(now, c.nextUltimateAt - dt * 1000 * (MAP_ULTIMATE_BONUS - 1))
    }

    /** Crea una bola desde el campeón hacia el ángulo dado (radianes). mapId: arena activa (bonificación). */
    function fire(shooter, angle, id, ultimate = false, mapId = null) {
        const from = bodyCenter(shooter)
        const p = {
            id,
            owner: shooter.id,
            team: shooter.team || null,
            element: shooter.element,
            level: shooter.level || 1,
            x: from.x,
            y: from.y,
            vx: Math.cos(angle) * PROJECTILE_SPEED,
            vy: Math.sin(angle) * PROJECTILE_SPEED,
            traveled: 0,
        }
        if (ultimate) {
            p.big = true
            p.power = ULTIMATE_POWER
            p.range = ULTIMATE_RANGE
            p.radius = ULTIMATE_RADIUS
        }
        if (hasMapBonus(shooter, mapId)) p.power = (p.power || 1) * MAP_DAMAGE_BONUS
        return p
    }

    const canUltimate = (c, now) => !c.dead && now >= (c.nextUltimateAt || 0)

    /**
     * Ultimate: si está cargado, lanza ULTIMATE_BALLS bolas en círculo y reinicia la recarga.
     * @returns {object[]|null} las bolas nuevas (ids desde firstId), o null si todavía no está listo
     */
    function ultimate(shooter, now, firstId, mapId = null) {
        if (!canUltimate(shooter, now)) return null
        shooter.nextUltimateAt = now + ULTIMATE_COOLDOWN_MS
        const turn = (Math.PI * 2) / ULTIMATE_BALLS
        const offset = Math.random() * turn // cada ráfaga sale un poco girada
        const balls = []
        for (let i = 0; i < ULTIMATE_BALLS; i++) balls.push(fire(shooter, offset + i * turn, firstId + i, true, mapId))
        return balls
    }

    /** La CPU tira su ultimate cuando está cargado y tiene un rival cerca. */
    function cpuWantsUltimate(c, champions, now) {
        if (!canUltimate(c, now)) return false
        const from = bodyCenter(c)
        return champions.some((o) => {
            if (o.id === c.id || !canBeHit(o, now)) return false
            const to = bodyCenter(o)
            return Math.hypot(to.x - from.x, to.y - from.y) <= ULTIMATE_CPU_RANGE
        })
    }

    // El sprite se dibuja más alto que la caja de los pies, así que el cuerpo que recibe golpes sube un poco
    function hits(p, c) {
        const r = p.radius || PROJECTILE_RADIUS
        return (
            p.x + r > c.x + c.size * 0.1 &&
            p.x - r < c.x + c.size * 0.9 &&
            p.y + r > c.y - c.size * 0.5 &&
            p.y - r < c.y + c.size
        )
    }

    /** Regeneración lenta: tras 3,5 s sin recibir daño recupera un 3% de la vida máxima por segundo. */
    function regen(c, dt, now) {
        if (c.dead || c.hp >= c.maxHp) return
        if (now - (c.lastHitAt ?? -Infinity) < REGEN_DELAY_MS) return
        c.hp = Math.min(c.maxHp, c.hp + c.maxHp * REGEN_PER_SECOND * dt)
    }

    const canBeHit = (c, now) => !c.dead && now >= (c.shieldUntil || 0)

    /**
     * Avanza las bolas dt segundos. Vuelan sobre la lava y se apagan al salir del mapa
     * o al llegar a su alcance. Aplica el daño a quien golpean (descuenta hp).
     * @returns {{ projectiles: object[], hits: { projectile, target, damage, killed }[] }}
     */
    function step(projectiles, champions, dt, now, mapH, mapW = 1) {
        const keep = []
        const events = []
        for (const p of projectiles) {
            if (p.spiral) {
                // bola en espiral (ultimate al máximo): se aleja del punto de salida mientras gira alrededor de él
                const sp = p.spiral
                sp.r += PROJECTILE_SPEED * sp.out * dt
                sp.a += sp.w * dt
                const x = sp.ox + Math.cos(sp.a) * sp.r
                const y = sp.oy + Math.sin(sp.a) * sp.r
                p.vx = (x - p.x) / (dt || 1) // para la estela
                p.vy = (y - p.y) / (dt || 1)
                p.x = x
                p.y = y
            } else {
                p.x += p.vx * dt
                p.y += p.vy * dt
            }
            p.traveled += PROJECTILE_SPEED * dt
            // con un mapa que da la vuelta (mapW infinito) solo cuenta el alcance
            const out = Number.isFinite(mapW) && (p.x < 0 || p.x > mapW || p.y < 0 || p.y > mapH)
            if (out || p.traveled > (p.range || PROJECTILE_RANGE)) continue
            if (p.pierce) {
                // atraviesa (rayo de luz del caballero): sigue de largo hasta su alcance y le pega una vez a cada uno a su paso
                p.hitIds = p.hitIds || new Set()
                for (const c of champions) {
                    if (c.id === p.owner || sameTeam(p, c) || p.hitIds.has(c.id) || !canBeHit(c, now) || !hits(p, c)) continue
                    p.hitIds.add(c.id)
                    const dmg = damage(p.element, c.element, p.level, p.power || 1)
                    c.hp = Math.max(0, c.hp - dmg)
                    c.lastHitAt = now
                    const killed = c.hp === 0
                    if (killed) c.dead = true
                    events.push({ projectile: p, target: c, damage: dmg, killed })
                }
                keep.push(p)
                continue
            }
            const target = champions.find((c) => c.id !== p.owner && !sameTeam(p, c) && canBeHit(c, now) && hits(p, c))
            if (!target) {
                keep.push(p)
                continue
            }
            const dmg = damage(p.element, target.element, p.level, p.power || 1)
            target.hp = Math.max(0, target.hp - dmg)
            target.lastHitAt = now
            const killed = target.hp === 0
            if (killed) target.dead = true
            events.push({ projectile: p, target, damage: dmg, killed })
        }
        return { projectiles: keep, hits: events }
    }

    return {
        BEATS,
        CHAMPION_ELEMENT,
        MAX_LEVEL,
        BASE_HP,
        HP_PER_LEVEL,
        SHOT_EVERY_MS,
        SHOT_EVERY_MS_MAX_LEVEL,
        BASE_DAMAGE,
        ADVANTAGE,
        DISADVANTAGE,
        LEVEL_BONUS,
        PROJECTILE_SPEED,
        ATTACK_RANGE,
        PROJECTILE_RANGE,
        PROJECTILE_RADIUS,
        RESPAWN_MS,
        SHIELD_MS,
        REGEN_DELAY_MS,
        REGEN_PER_SECOND,
        ULTIMATE_COOLDOWN_MS,
        ULTIMATE_BALLS,
        ULTIMATE_POWER,
        ULTIMATE_RANGE,
        ULTIMATE_RADIUS,
        ULTIMATE_CPU_RANGE,
        MAP_DAMAGE_BONUS,
        MAP_ULTIMATE_BONUS,
        hasMapBonus,
        pickMap,
        chargeUltimate,
        clampLevel,
        maxHp,
        shotEveryMs,
        levelUp,
        multiplier,
        damage,
        aim,
        fire,
        ultimate,
        canUltimate,
        canBeHit,
        cpuWantsUltimate,
        hits,
        step,
        regen,
    }
})
