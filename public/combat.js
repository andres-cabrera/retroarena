// combat.js - Combate en tiempo real, compartido por el servidor (Node) y el navegador.
// Cada campeón dispara solo una bola de su elemento al rival más cercano, si hay uno a tiro.
// El daño usa el ciclo de elementos: ventaja = más daño, desventaja = menos.
;(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory()
    else root.Combat = factory()
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict'

    // Ciclo de 5 elementos: cada uno vence a 2 y pierde contra 2
    const BEATS = {
        FIRE: ['NATURE', 'SHADOW'],
        WATER: ['FIRE', 'SHADOW'],
        NATURE: ['WATER', 'LIGHTNING'],
        LIGHTNING: ['WATER', 'FIRE'],
        SHADOW: ['NATURE', 'LIGHTNING'],
    }

    const CHAMPION_ELEMENT = {
        Sorceress: 'FIRE',
        Shaman: 'WATER',
        Behemoth: 'NATURE',
        Knight: 'LIGHTNING',
        Reaper: 'SHADOW',
    }

    const BASE_HP = 100 // vida en nivel 1
    const HP_PER_LEVEL = 15 // vida extra por cada nivel
    const SHOT_EVERY_MS = 1000 // un disparo por segundo
    const BASE_DAMAGE = 12
    const ADVANTAGE = 1.5 // tu elemento vence al del rival
    const DISADVANTAGE = 0.5 // el elemento del rival vence al tuyo
    const LEVEL_BONUS = 0.1 // +10% de daño por cada nivel por encima del 1
    const PROJECTILE_SPEED = 0.32 // fracción del mapa por segundo
    const ATTACK_RANGE = 0.3 // solo dispara si hay un rival a esta distancia (media pantalla, aprox.)
    const PROJECTILE_RANGE = 0.4 // distancia que recorre la bola antes de apagarse
    const PROJECTILE_RADIUS = 0.009
    const RESPAWN_MS = 3000
    const SHIELD_MS = 1500 // invulnerable al reaparecer
    const REGEN_DELAY_MS = 3500 // tiempo sin recibir daño antes de empezar a curarse
    const REGEN_PER_SECOND = 0.03 // se recupera el 3% de la vida máxima por segundo

    /** Vida máxima según el nivel: 100 en nivel 1, +15 por nivel (nivel 5 = 160). */
    function maxHp(level) {
        return BASE_HP + HP_PER_LEVEL * (Math.max(1, level || 1) - 1)
    }

    /** Al subir de nivel crece la vida máxima y se suma esa diferencia a la vida actual. */
    function levelUp(c, newLevel) {
        const gain = maxHp(newLevel) - maxHp(c.level)
        c.level = newLevel
        c.maxHp = maxHp(newLevel)
        if (!c.dead) c.hp = Math.min(c.maxHp, c.hp + Math.max(0, gain))
    }

    /** Multiplicador por elementos: 1.5 con ventaja, 0.5 con desventaja, 1 si es neutro o igual. */
    function multiplier(attacker, defender) {
        if (BEATS[attacker] && BEATS[attacker].includes(defender)) return ADVANTAGE
        if (BEATS[defender] && BEATS[defender].includes(attacker)) return DISADVANTAGE
        return 1
    }

    function damage(attacker, defender, attackerLevel) {
        const level = Math.max(1, attackerLevel || 1)
        return Math.round(BASE_DAMAGE * multiplier(attacker, defender) * (1 + LEVEL_BONUS * (level - 1)))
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
            if (c.id === shooter.id || !canBeHit(c, now)) continue
            const to = bodyCenter(c)
            const d = Math.hypot(to.x - from.x, to.y - from.y)
            if (d <= bestDist) {
                best = to
                bestDist = d
            }
        }
        return best ? Math.atan2(best.y - from.y, best.x - from.x) : null
    }

    /** Crea una bola desde el campeón hacia el ángulo dado (radianes). */
    function fire(shooter, angle, id) {
        const from = bodyCenter(shooter)
        return {
            id,
            owner: shooter.id,
            element: shooter.element,
            level: shooter.level || 1,
            x: from.x,
            y: from.y,
            vx: Math.cos(angle) * PROJECTILE_SPEED,
            vy: Math.sin(angle) * PROJECTILE_SPEED,
            traveled: 0,
        }
    }

    // El sprite se dibuja más alto que la caja de los pies, así que el cuerpo que recibe golpes sube un poco
    function hits(p, c) {
        const r = PROJECTILE_RADIUS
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
    function step(projectiles, champions, dt, now, mapH) {
        const keep = []
        const events = []
        for (const p of projectiles) {
            p.x += p.vx * dt
            p.y += p.vy * dt
            p.traveled += PROJECTILE_SPEED * dt
            if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > mapH || p.traveled > PROJECTILE_RANGE) continue
            const target = champions.find((c) => c.id !== p.owner && canBeHit(c, now) && hits(p, c))
            if (!target) {
                keep.push(p)
                continue
            }
            const dmg = damage(p.element, target.element, p.level)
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
        BASE_HP,
        HP_PER_LEVEL,
        SHOT_EVERY_MS,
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
        maxHp,
        levelUp,
        multiplier,
        damage,
        aim,
        fire,
        hits,
        step,
        regen,
    }
})
