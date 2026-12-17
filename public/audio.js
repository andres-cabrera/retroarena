// audio.js - Música y efectos de sonido, todo generado con Web Audio (sin archivos de audio de terceros).
// La música es un loop tranquilo en estilo chiptune; los efectos son pitidos y ruidos cortos.
// El navegador no deja sonar nada hasta que la persona toca o aprieta algo: arranca con la primera interacción.
// El botón 🔊/🔇 (o la tecla M) silencia todo y se recuerda entre visitas (localStorage).
;(function (root) {
    'use strict'

    const KEY = 'retroarena.sound' // 'on' | 'off'
    const VOL = { master: 0.6, music: 0.16, sfx: 0.32 }
    const AC = root.AudioContext || root.webkitAudioContext

    let ac = null
    let master = null
    let musicBus = null
    let sfxBus = null
    let noise = null
    let muted = false
    try { muted = root.localStorage?.getItem(KEY) === 'off' } catch (e) { /* sin localStorage: con sonido */ }
    const listeners = new Set()
    const last = {} // cuándo sonó cada efecto (para no saturar)

    // ---------- arranque ----------
    function ensure() {
        if (!AC) return false
        if (!ac) {
            try { ac = new AC() } catch (e) { return false }
            master = ac.createGain()
            master.gain.value = muted ? 0 : VOL.master
            master.connect(ac.destination)
            // un eco suave para la música: le da aire sin hacerla más fuerte
            musicBus = ac.createGain()
            musicBus.gain.value = VOL.music
            const delay = ac.createDelay(1)
            delay.delayTime.value = 0.375
            const feedback = ac.createGain()
            feedback.gain.value = 0.28
            const tone = ac.createBiquadFilter()
            tone.type = 'lowpass'
            tone.frequency.value = 1800
            musicBus.connect(master)
            musicBus.connect(delay)
            delay.connect(tone)
            tone.connect(feedback)
            feedback.connect(delay)
            tone.connect(master)
            sfxBus = ac.createGain()
            sfxBus.gain.value = VOL.sfx
            sfxBus.connect(master)
            // ruido blanco de 1 s, reutilizado por pasos, rodada y golpes
            noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate)
            const data = noise.getChannelData(0)
            for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
        }
        if (ac.state !== 'running' && !muted) wake()
        return true
    }

    /** Reanuda el audio; si el navegador no lo deja todavía, se reintenta en el próximo gesto. */
    function wake() {
        try { ac.resume()?.catch?.(() => {}) } catch (e) { /* nada */ }
    }

    /** Primera interacción: crea el audio y arranca la música. */
    function unlock() {
        if (!ensure()) return
        music.start()
    }

    function setMuted(value) {
        muted = Boolean(value)
        try { root.localStorage?.setItem(KEY, muted ? 'off' : 'on') } catch (e) { /* nada */ }
        if (ac) {
            const t = ac.currentTime
            master.gain.cancelScheduledValues(t)
            master.gain.setTargetAtTime(muted ? 0 : VOL.master, t, 0.05)
            if (muted) {
                music.stop() // en silencio no se sigue armando la música
            } else {
                wake()
                music.start()
            }
        } else if (!muted) {
            unlock()
        }
        listeners.forEach((fn) => fn(muted))
    }

    // ---------- piezas ----------
    const midi = (n) => 440 * Math.pow(2, (n - 69) / 12)

    /** Nota con envolvente suave. */
    function tone(bus, { type = 'triangle', freq, at, dur, vol = 0.5, attack = 0.01, slideTo = null, filter = null }) {
        const o = ac.createOscillator()
        const g = ac.createGain()
        o.type = type
        o.frequency.setValueAtTime(freq, at)
        if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur)
        g.gain.setValueAtTime(0.0001, at)
        g.gain.exponentialRampToValueAtTime(vol, at + attack)
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
        let out = g
        if (filter) {
            const f = ac.createBiquadFilter()
            f.type = 'lowpass'
            f.frequency.value = filter
            g.connect(f)
            out = f
        }
        o.connect(g)
        out.connect(bus)
        o.start(at)
        o.stop(at + dur + 0.02)
    }

    /** Ráfaga de ruido filtrado (pasos, rodada, golpes). */
    function hiss(bus, { at, dur, vol = 0.5, type = 'bandpass', freq = 1000, freqTo = null, q = 1 }) {
        const src = ac.createBufferSource()
        src.buffer = noise
        const f = ac.createBiquadFilter()
        f.type = type
        f.Q.value = q
        f.frequency.setValueAtTime(freq, at)
        if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, at + dur)
        const g = ac.createGain()
        g.gain.setValueAtTime(0.0001, at)
        g.gain.exponentialRampToValueAtTime(vol, at + Math.min(0.01, dur / 4))
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
        src.connect(f)
        f.connect(g)
        g.connect(bus)
        src.start(at, Math.random() * 0.5)
        src.stop(at + dur + 0.02)
    }

    // ---------- música ----------
    // 4 acordes de 2 compases (La m, Fa, Do, Sol) a 76 pulsos por minuto: bajo, arpegio suave y una melodía
    // escasa de la escala pentatónica que se repite cada 8 compases para que suene a canción y no a ruido al azar.
    const music = (() => {
        const BPM = 76
        const EIGHTH = 60 / BPM / 2
        const CHORDS = [
            { root: 45, notes: [57, 60, 64] }, // La menor
            { root: 41, notes: [57, 60, 65] }, // Fa
            { root: 48, notes: [55, 60, 64] }, // Do
            { root: 43, notes: [55, 59, 62] }, // Sol
        ]
        const ARP = [0, 1, 2, 1, 0, 1, 2, 1]
        const SCALE = [69, 72, 74, 76, 79, 81] // La pentatónica menor, una octava arriba
        // melodía fija: un número por corchea de los 8 compases (−1 = silencio)
        let seed = 7
        const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
        const MELODY = Array.from({ length: 64 }, (_, i) => (i % 4 === 0 || (i % 4 === 2 && rnd() < 0.35) ? (rnd() < 0.7 ? Math.floor(rnd() * SCALE.length) : -1) : -1))
        let step = 0
        let next = 0
        let timer = null

        function schedule() {
            if (!ac) return
            if (next < ac.currentTime) next = ac.currentTime + 0.05
            while (next < ac.currentTime + 0.4) {
                const bar = Math.floor(step / 8) % 8
                const chord = CHORDS[Math.floor(bar / 2)]
                const i = step % 8
                if (i === 0 || i === 4) tone(musicBus, { type: 'triangle', freq: midi(chord.root), at: next, dur: EIGHTH * 3.6, vol: 0.55, attack: 0.02 })
                tone(musicBus, { type: 'square', freq: midi(chord.notes[ARP[i]]), at: next, dur: EIGHTH * 0.9, vol: 0.09, filter: 1400 })
                const m = MELODY[step % 64]
                if (m >= 0) tone(musicBus, { type: 'triangle', freq: midi(SCALE[m]), at: next, dur: EIGHTH * 3, vol: 0.3, attack: 0.03 })
                next += EIGHTH
                step++
            }
        }

        return {
            start() {
                if (!ac || timer) return
                next = ac.currentTime + 0.1
                schedule()
                timer = setInterval(schedule, 100)
            },
            stop() {
                clearInterval(timer)
                timer = null
            },
            get playing() { return Boolean(timer) },
        }
    })()

    // ---------- efectos ----------
    /** Llama a fn(t) solo si el audio está listo, con sonido y no sonó hace menos de gapMs. */
    function play(name, gapMs, fn) {
        if (!ac || muted || ac.state !== 'running') return false
        const now = ac.currentTime
        if (last[name] !== undefined && (now - last[name]) * 1000 < gapMs) return false
        last[name] = now
        fn(now)
        return true
    }

    // tono de cada elemento para el disparo: así se nota cuál tenés
    const SHOT_PITCH = { FIRE: 880, WATER: 660, NATURE: 740, LIGHTNING: 990, HOLY: 784 }

    const sfx = {
        /** Paso: golpecito de ruido grave, alternando pie izquierdo y derecho. */
        step() {
            return play('step', 120, (t) => {
                sfx._foot = !sfx._foot
                hiss(sfxBus, { at: t, dur: 0.06, vol: 0.22, type: 'lowpass', freq: sfx._foot ? 520 : 440, q: 0.7 })
            })
        },
        /** Disparo de una bola: pitido corto que cae. */
        shot(element) {
            return play('shot', 60, (t) => {
                const f = SHOT_PITCH[element] || 784
                tone(sfxBus, { type: 'square', freq: f, slideTo: f * 0.45, at: t, dur: 0.11, vol: 0.18, filter: 3000 })
            })
        },
        /** Ultimate: barrido grave hacia arriba con brillo. */
        ultimate() {
            return play('ultimate', 300, (t) => {
                tone(sfxBus, { type: 'sawtooth', freq: 110, slideTo: 440, at: t, dur: 0.45, vol: 0.2, filter: 1600 })
                hiss(sfxBus, { at: t, dur: 0.5, vol: 0.25, freq: 600, freqTo: 4000, q: 0.8 })
            })
        },
        /** Rodada: soplido que sube y baja. */
        roll() {
            return play('roll', 200, (t) => {
                hiss(sfxBus, { at: t, dur: 0.32, vol: 0.32, freq: 400, freqTo: 1800, q: 1.2 })
            })
        },
        /** Parry: el movimiento del escudo (un silbido corto). */
        swing() {
            return play('swing', 100, (t) => {
                hiss(sfxBus, { at: t, dur: 0.12, vol: 0.18, freq: 2400, freqTo: 900, q: 1.5 })
            })
        },
        /** Parry que salió bien: choque metálico brillante. */
        parry() {
            return play('parry', 60, (t) => {
                tone(sfxBus, { type: 'square', freq: 1568, at: t, dur: 0.18, vol: 0.16, filter: 5000 })
                tone(sfxBus, { type: 'triangle', freq: 2349, at: t, dur: 0.3, vol: 0.22 })
                tone(sfxBus, { type: 'triangle', freq: 3136, at: t + 0.03, dur: 0.25, vol: 0.12 })
                hiss(sfxBus, { at: t, dur: 0.08, vol: 0.35, type: 'highpass', freq: 3000 })
            })
        },
        /** Golpe recibido: ruido seco y una nota grave. */
        hurt() {
            return play('hurt', 140, (t) => {
                hiss(sfxBus, { at: t, dur: 0.12, vol: 0.4, type: 'lowpass', freq: 900, freqTo: 200 })
                tone(sfxBus, { type: 'square', freq: 150, slideTo: 80, at: t, dur: 0.14, vol: 0.16, filter: 900 })
            })
        },
        /** Enemigo eliminado: dos notas cortas hacia abajo. */
        pop() {
            return play('pop', 80, (t) => {
                tone(sfxBus, { type: 'square', freq: 523, at: t, dur: 0.07, vol: 0.12, filter: 2500 })
                tone(sfxBus, { type: 'square', freq: 392, at: t + 0.06, dur: 0.09, vol: 0.12, filter: 2500 })
            })
        },
        /** Orbe juntado o pieza elegida: arpegio corto hacia arriba. */
        pickup() {
            return play('pickup', 150, (t) => {
                ;[0, 4, 7, 12].forEach((n, i) => tone(sfxBus, { type: 'triangle', freq: midi(76 + n), at: t + i * 0.05, dur: 0.16, vol: 0.28 }))
            })
        },
        /** Subida de nivel: fanfarria de cuatro notas. */
        levelUp() {
            return play('levelUp', 400, (t) => {
                ;[0, 4, 7, 12, 16].forEach((n, i) => tone(sfxBus, { type: 'square', freq: midi(72 + n), at: t + i * 0.08, dur: 0.22, vol: 0.13, filter: 2600 }))
            })
        },
    }

    // En iPhone el audio web respeta el botón de silencio del teléfono; "playback" lo trata como un reproductor.
    try { if (root.navigator?.audioSession) root.navigator.audioSession.type = 'playback' } catch (e) { /* nada */ }

    // primera interacción: arranca el audio. En pantallas táctiles el navegador solo deja arrancar
    // al soltar el dedo (pointerup/touchend/click), no al apoyarlo, así que se reintenta en cada
    // gesto hasta que el audio esté corriendo de verdad.
    const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']
    const first = () => {
        if (!muted) unlock()
        else ensure()
        if (ac && ac.state === 'running') {
            GESTURES.forEach((type) => root.removeEventListener?.(type, first, true))
        }
    }
    GESTURES.forEach((type) => root.addEventListener?.(type, first, true))
    // con la pestaña oculta se pausa todo
    root.document?.addEventListener?.('visibilitychange', () => {
        if (!ac) return
        if (root.document.hidden) ac.suspend()
        else if (!muted) wake()
    })

    root.Sound = {
        ...sfx,
        unlock,
        get muted() { return muted },
        setMuted,
        toggle: () => setMuted(!muted),
        onChange: (fn) => listeners.add(fn),
        get ready() { return Boolean(ac) && ac.state === 'running' },
        music,
        VOL,
    }
})(typeof self !== 'undefined' ? self : this)
