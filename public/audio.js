// audio.js - Música y efectos de sonido, todo generado con Web Audio (sin archivos de audio de terceros).
// La música es un loop tranquilo en estilo chiptune; los efectos son pitidos y ruidos cortos.
// El navegador no deja sonar nada hasta que la persona toca o aprieta algo: arranca con la primera interacción.
// El botón 🔊/🔇 (o la tecla M) silencia todo y se recuerda entre visitas (localStorage).
;(function (root) {
    'use strict'

    const KEY = 'retroarena.sound' // 'on' | 'off'
    const VOL = { master: 0.6, music: 0.14, sfx: 0.32 }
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
    // Tema épico propio (compuesto para el juego): Re menor a 132 pulsos por minuto, 16 compases que se repiten.
    // Acordes de 2 compases: Re m, Si♭, Fa, Do, Re m, Si♭, Sol m y La (la dominante, para que vuelva con fuerza).
    // Percusión de marcha (bombo, redoblante, platillos y redoble de timbales cada 4 compases), bajo de metales que
    // empuja en corcheas, colchón de metales y una melodía heroica que sube en la segunda mitad.
    const music = (() => {
        const BPM = 132
        const SIXTEENTH = 60 / BPM / 4
        const CHORDS = [
            { root: 38, notes: [62, 65, 69] }, // Re menor
            { root: 34, notes: [62, 65, 70] }, // Si bemol
            { root: 41, notes: [60, 65, 69] }, // Fa
            { root: 36, notes: [60, 64, 67] }, // Do
            { root: 38, notes: [62, 65, 69] }, // Re menor
            { root: 34, notes: [62, 65, 70] }, // Si bemol
            { root: 43, notes: [62, 67, 70] }, // Sol menor
            { root: 33, notes: [61, 64, 69] }, // La mayor
        ]
        // melodía: [nota MIDI o null, duración en corcheas]; 16 corcheas por acorde
        const PHRASES = [
            [[69, 2], [74, 2], [76, 2], [77, 2], [76, 6], [74, 2]],
            [[74, 2], [72, 2], [70, 2], [74, 2], [77, 6], [null, 2]],
            [[72, 3], [77, 1], [81, 4], [79, 2], [77, 2], [76, 4]],
            [[76, 2], [79, 2], [77, 2], [76, 2], [72, 6], [null, 2]],
            [[74, 2], [77, 2], [81, 4], [79, 2], [77, 2], [81, 4]],
            [[82, 4], [81, 2], [79, 2], [77, 6], [74, 2]],
            [[79, 3], [77, 1], [74, 4], [70, 2], [74, 2], [79, 4]],
            [[76, 4], [73, 4], [76, 4], [81, 4]],
        ]
        // la melodía, pasada a semicorcheas: en qué paso arranca cada nota y cuánto dura
        const MELODY = new Map()
        PHRASES.forEach((phrase, c) => {
            let at = c * 32
            for (const [note, eighths] of phrase) {
                if (note != null) MELODY.set(at, { note, steps: eighths * 2 })
                at += eighths * 2
            }
        })
        const LOOP = CHORDS.length * 32 // 16 compases de 16 semicorcheas
        const BASS = [0, 0, 0, 12, 0, 0, 7, 12] // una nota por corchea: raíz, octava y quinta
        let step = 0
        let next = 0
        let timer = null

        function drums(s, t) {
            const inBar = s % 16
            const bar = Math.floor(s / 16) % 16
            if (inBar === 0 || inBar === 7 || inBar === 8) tone(musicBus, { type: 'sine', freq: 140, slideTo: 42, at: t, dur: 0.24, vol: 0.75, attack: 0.004 })
            if (inBar === 4 || inBar === 12) {
                hiss(musicBus, { at: t, dur: 0.16, vol: 0.32, freq: 1900, q: 0.8 })
                tone(musicBus, { type: 'triangle', freq: 200, slideTo: 150, at: t, dur: 0.09, vol: 0.18 })
            }
            if (inBar % 2 === 0) hiss(musicBus, { at: t, dur: 0.035, vol: inBar % 4 === 2 ? 0.07 : 0.04, type: 'highpass', freq: 7500 })
            // redoble de timbales al final de cada 4 compases
            if (bar % 4 === 3 && inBar >= 12) tone(musicBus, { type: 'sine', freq: [196, 175, 147, 131][inBar - 12], slideTo: [98, 88, 74, 65][inBar - 12], at: t, dur: 0.22, vol: 0.55, attack: 0.004 })
            // platillo al empezar el tema y cada mitad
            if (inBar === 0 && bar % 8 === 0) hiss(musicBus, { at: t, dur: 1.4, vol: 0.12, type: 'highpass', freq: 5200 })
        }

        function schedule() {
            if (!ac) return
            if (next < ac.currentTime) next = ac.currentTime + 0.05
            while (next < ac.currentTime + 0.4) {
                const s = step % LOOP
                const chord = CHORDS[Math.floor(s / 32)]
                drums(s, next)
                // bajo de metales: corcheas que empujan
                if (s % 2 === 0) tone(musicBus, { type: 'sawtooth', freq: midi(chord.root + BASS[(s / 2) % 8]), at: next, dur: SIXTEENTH * 1.7, vol: 0.2, attack: 0.008, filter: 520 })
                // colchón de metales: el acorde, al empezar cada compás
                if (s % 16 === 0) for (const n of chord.notes) tone(musicBus, { type: 'sawtooth', freq: midi(n - 12), at: next, dur: SIXTEENTH * 15, vol: 0.045, attack: 0.18, filter: 950 })
                // melodía: dos osciladores apenas desafinados, como una trompeta de 8 bits
                const m = MELODY.get(s)
                if (m) {
                    const dur = SIXTEENTH * m.steps * 0.92
                    tone(musicBus, { type: 'sawtooth', freq: midi(m.note), at: next, dur, vol: 0.13, attack: 0.03, filter: 2300 })
                    tone(musicBus, { type: 'square', freq: midi(m.note) * 1.004, at: next, dur, vol: 0.07, attack: 0.03, filter: 2300 })
                }
                next += SIXTEENTH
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
