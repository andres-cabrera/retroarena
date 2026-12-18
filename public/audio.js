// audio.js - Música y efectos de sonido. Los efectos y los temas propios se generan con Web Audio; los temas
// del menú, del nivel 1 y de la oscuridad son pistas de PeriTune en public/assets/music (ver README).
// El navegador no deja sonar nada hasta que la persona toca o aprieta algo: arranca con la primera interacción.
// El botón 🔊/🔇 (o la tecla M) silencia todo y se recuerda entre visitas (localStorage).
;(function (root) {
    'use strict'

    const KEY = 'titanhorde.sound' // 'on' | 'off'
    const VOL = { master: 0.6, music: 0.14, sfx: 0.75 } // efectos bien arriba: se tienen que oír encima de la música
    const AC = root.AudioContext || root.webkitAudioContext

    let ac = null
    let master = null
    let musicBus = null
    let guitarBus = null
    let sfxBus = null
    // volumen que elige la persona, por separado: música y efectos (0 a 1), guardados entre visitas
    const LEVELS_KEY = 'titanhorde.volume'
    const levels = { music: 0.7, sfx: 1 } // de entrada la música un poco más baja, para que se oigan los golpes
    try {
        const saved = JSON.parse(root.localStorage?.getItem(LEVELS_KEY) || '{}')
        for (const k of ['music', 'sfx']) if (Number.isFinite(saved[k])) levels[k] = Math.min(1, Math.max(0, saved[k]))
    } catch (e) { /* sin localStorage: al máximo */ }
    let musicOut = null // toda la música (temas propios y de archivo) pasa por acá
    let sfxOut = null // todos los efectos pasan por acá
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
            // un compresor al final: los efectos fuertes encima de la música no saturan
            const glue = ac.createDynamicsCompressor?.()
            if (glue) {
                glue.threshold.value = -14
                glue.knee.value = 10
                glue.ratio.value = 4
                glue.attack.value = 0.003
                glue.release.value = 0.2
                master.connect(glue)
                glue.connect(ac.destination)
            } else master.connect(ac.destination)
            musicOut = ac.createGain()
            musicOut.gain.value = levels.music
            musicOut.connect(master)
            sfxOut = ac.createGain()
            sfxOut.gain.value = levels.sfx
            sfxOut.connect(master)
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
            musicBus.connect(musicOut)
            musicBus.connect(delay)
            delay.connect(tone)
            tone.connect(feedback)
            feedback.connect(delay)
            tone.connect(musicOut)
            // guitarra eléctrica del tema del menú: osciladores que pasan por una distorsión suave
            guitarBus = ac.createGain()
            const drive = ac.createWaveShaper?.()
            const cab = ac.createBiquadFilter()
            cab.type = 'lowpass'
            cab.frequency.value = 3200
            const guitarOut = ac.createGain()
            guitarOut.gain.value = 0.5
            if (drive) {
                const curve = new Float32Array(1024)
                for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 4)
                drive.curve = curve
                guitarBus.connect(drive)
                drive.connect(cab)
            } else {
                guitarBus.connect(cab)
            }
            cab.connect(guitarOut)
            guitarOut.connect(musicBus)
            sfxBus = ac.createGain()
            sfxBus.gain.value = VOL.sfx
            sfxBus.connect(sfxOut)
            // ruido blanco de 1 s, reutilizado por pasos, rodada y golpes
            noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate)
            const data = noise.getChannelData(0)
            for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
            loadSamples()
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

    /** Volumen de la música o de los efectos ('music' | 'sfx', de 0 a 1); se aplica al instante y se recuerda. */
    function setLevel(kind, value) {
        if (!(kind in levels)) return
        levels[kind] = Math.min(1, Math.max(0, Number(value) || 0))
        try { root.localStorage?.setItem(LEVELS_KEY, JSON.stringify(levels)) } catch (e) { /* nada */ }
        const out = kind === 'music' ? musicOut : sfxOut
        if (ac && out) {
            out.gain.cancelScheduledValues(ac.currentTime)
            out.gain.setTargetAtTime(levels[kind], ac.currentTime, 0.03)
        }
        listeners.forEach((fn) => fn(muted))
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

    /** Vibración metálica: varias parciales sinusoidales que se apagan rápido (acero, campanas, cristal). */
    function ring(at, freqs, dur, vol) {
        freqs.forEach((f, i) => tone(sfxBus, { type: 'sine', freq: f, at, dur: dur * (1 - i * 0.18), vol: vol / (1 + i * 0.5), attack: 0.002 }))
    }

    // ---------- música ----------
    /** Acorde de guitarra eléctrica (quinta y octava, "power chord"): abierto suena largo, apagado ("palm mute") corto y opaco. */
    function chug(root, at, dur, { vol = 0.1, open = false } = {}) {
        const g = ac.createGain()
        g.gain.setValueAtTime(0.0001, at)
        g.gain.exponentialRampToValueAtTime(vol, at + 0.006)
        g.gain.exponentialRampToValueAtTime(vol * (open ? 0.6 : 0.25), at + Math.min(dur, open ? 0.25 : 0.05))
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
        const f = ac.createBiquadFilter()
        f.type = 'lowpass'
        f.frequency.value = open ? 2600 : 900
        g.connect(f)
        f.connect(guitarBus)
        for (const [n, d] of [[0, 0], [7, 4], [12, -5]]) {
            const o = ac.createOscillator()
            o.type = 'sawtooth'
            o.frequency.setValueAtTime(midi(root + n), at)
            o.detune.value = d
            o.connect(g)
            o.start(at)
            o.stop(at + dur + 0.02)
        }
    }

    /** Pasa una melodía de frases ([nota MIDI o null, duración]) a un mapa paso → { nota, pasos }. */
    function melodyMap(phrases, stepsPerUnit, unitsPerPhrase) {
        const map = new Map()
        phrases.forEach((phrase, c) => {
            let at = c * unitsPerPhrase * stepsPerUnit
            for (const [note, units] of phrase) {
                if (note != null) map.set(at, { note, steps: units * stepsPerUnit })
                at += units * stepsPerUnit
            }
        })
        return map
    }

    // Tema de la partida (compuesto para el juego): Re menor a 132 pulsos por minuto, 16 compases que se repiten.
    // Acordes de 2 compases: Re m, Si♭, Fa, Do, Re m, Si♭, Sol m y La (la dominante, para que vuelva con fuerza).
    // Percusión de marcha (bombo, redoblante, platillos y redoble de timbales cada 4 compases), bajo de metales que
    // empuja en corcheas, colchón de metales y una melodía heroica que sube en la segunda mitad.
    const MATCH_TRACK = (() => {
        const BPM = 132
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
        const MELODY = melodyMap(PHRASES, 2, 16)
        const BASS = [0, 0, 0, 12, 0, 0, 7, 12] // una nota por corchea: raíz, octava y quinta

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

        return {
            bpm: BPM,
            loop: CHORDS.length * 32, // 16 compases de 16 semicorcheas
            rootAt: (s) => CHORDS[Math.floor(s / 32)].root,
            play(s, t, SIXTEENTH) {
                const chord = CHORDS[Math.floor(s / 32)]
                drums(s, t)
                // bajo de metales: corcheas que empujan
                if (s % 2 === 0) tone(musicBus, { type: 'sawtooth', freq: midi(chord.root + BASS[(s / 2) % 8]), at: t, dur: SIXTEENTH * 1.7, vol: 0.2, attack: 0.008, filter: 520 })
                // colchón de metales: el acorde, al empezar cada compás
                if (s % 16 === 0) for (const n of chord.notes) tone(musicBus, { type: 'sawtooth', freq: midi(n - 12), at: t, dur: SIXTEENTH * 15, vol: 0.045, attack: 0.18, filter: 950 })
                // melodía: dos osciladores apenas desafinados, como una trompeta de 8 bits
                const m = MELODY.get(s)
                if (m) {
                    const dur = SIXTEENTH * m.steps * 0.92
                    tone(musicBus, { type: 'sawtooth', freq: midi(m.note), at: t, dur, vol: 0.13, attack: 0.03, filter: 2300 })
                    tone(musicBus, { type: 'square', freq: midi(m.note) * 1.004, at: t, dur, vol: 0.07, attack: 0.03, filter: 2300 })
                }
            },
        }
    })()

    // Tema del menú (compuesto para el juego): rock épico y con ganas, Mi menor a 152 pulsos por minuto, 16 compases.
    // Parte A (compases 1-8): guitarras apagadas en corcheas con acentos abiertos, Mi m, Do, Sol, Re, Mi m, Do, Re y Si
    // (la dominante, para volver). Parte B (9-16): guitarras abiertas, golpes de metales y la melodía arriba, como un
    // estribillo: Do, Re, Mi m, Mi m, Do, Re, Sol y Si. Batería de rock, bajo en corcheas y una melodía heroica propia.
    const MENU_TRACK = (() => {
        const BPM = 152
        // un acorde por compás: raíz para guitarra y bajo, y la tríada para los metales
        const C = { root: 36, triad: [60, 64, 67] }
        const D = { root: 38, triad: [62, 66, 69] }
        const Em = { root: 40, triad: [64, 67, 71] }
        const G = { root: 43, triad: [62, 67, 71] }
        const B = { root: 35, triad: [63, 66, 71] }
        const BARS = [Em, C, G, D, Em, C, D, B, C, D, Em, Em, C, D, G, B]
        // melodía: [nota MIDI o null, duración en corcheas]; 8 corcheas por compás
        const PHRASES = [
            [[null, 4], [64, 1], [67, 1], [71, 2]],
            [[76, 3], [74, 1], [72, 2], [71, 2]],
            [[74, 2], [71, 2], [67, 2], [71, 1], [74, 1]],
            [[78, 4], [76, 2], [74, 2]],
            [[76, 1], [79, 1], [83, 2], [81, 1], [79, 1], [78, 2]],
            [[79, 3], [76, 1], [72, 4]],
            [[74, 2], [78, 2], [81, 2], [78, 2]],
            [[75, 4], [78, 2], [71, 2]],
            [[79, 2], [79, 1], [81, 1], [79, 2], [76, 2]],
            [[78, 2], [78, 1], [79, 1], [81, 4]],
            [[83, 3], [81, 1], [79, 2], [76, 2]],
            [[79, 2], [78, 2], [76, 4]],
            [[76, 1], [79, 1], [84, 2], [83, 2], [79, 2]],
            [[81, 2], [78, 2], [74, 2], [78, 2]],
            [[79, 2], [83, 2], [86, 4]],
            [[83, 2], [78, 2], [75, 2], [71, 2]],
        ]
        const MELODY = melodyMap(PHRASES, 2, 8)

        function drums(s, t, chorus) {
            const inBar = s % 16
            const bar = Math.floor(s / 16)
            // bombo: 1, el "y" del 2 y el 3 (en el estribillo, también el "y" del 4)
            if (inBar === 0 || inBar === 6 || inBar === 8 || (chorus && inBar === 14)) tone(musicBus, { type: 'sine', freq: 150, slideTo: 45, at: t, dur: 0.2, vol: 0.8, attack: 0.003 })
            // redoblante en 2 y 4, con cuerpo
            if (inBar === 4 || inBar === 12) {
                hiss(musicBus, { at: t, dur: 0.18, vol: 0.4, freq: 2200, q: 0.7 })
                tone(musicBus, { type: 'triangle', freq: 220, slideTo: 160, at: t, dur: 0.08, vol: 0.2 })
            }
            // hi-hat en corcheas (en el estribillo, platillo ride más abierto)
            if (inBar % 2 === 0) hiss(musicBus, { at: t, dur: chorus ? 0.09 : 0.035, vol: inBar % 4 === 2 ? 0.08 : 0.05, type: 'highpass', freq: chorus ? 6000 : 8000 })
            // redoble de tambores al final de cada 4 compases
            if (bar % 4 === 3 && inBar >= 12) {
                hiss(musicBus, { at: t, dur: 0.1, vol: 0.3, freq: 1800, q: 0.7 })
                tone(musicBus, { type: 'sine', freq: [220, 196, 165, 147][inBar - 12], slideTo: 90, at: t, dur: 0.15, vol: 0.45, attack: 0.003 })
            }
            // platillo al empezar cada parte y a mitad de cada una
            if (inBar === 0 && bar % 4 === 0) hiss(musicBus, { at: t, dur: 1.6, vol: 0.14, type: 'highpass', freq: 4800 })
        }

        return {
            bpm: BPM,
            loop: BARS.length * 16,
            play(s, t, SIXTEENTH) {
                const bar = Math.floor(s / 16)
                const inBar = s % 16
                const chord = BARS[bar]
                const chorus = bar >= 8
                drums(s, t, chorus)
                // bajo: corcheas en la raíz, con octava al final del compás
                if (s % 2 === 0) tone(musicBus, { type: 'sawtooth', freq: midi(chord.root + (inBar === 14 ? 12 : 0)), at: t, dur: SIXTEENTH * 1.6, vol: 0.22, attack: 0.006, filter: 600 })
                // guitarras: en la parte A, corcheas apagadas con acentos abiertos; en el estribillo, acordes abiertos
                const groot = chord.root + 12
                if (guitarBus && s % 2 === 0) {
                    if (!chorus) {
                        const accent = inBar === 0 || inBar === 6 || inBar === 12
                        chug(groot, t, accent ? SIXTEENTH * 3 : SIXTEENTH * 1.4, { vol: accent ? 0.16 : 0.11, open: accent })
                    } else if (inBar === 0 || inBar === 6 || inBar === 10) {
                        chug(groot, t, SIXTEENTH * (inBar === 10 ? 6 : 5.5), { vol: 0.16, open: true })
                    } else if (inBar === 14) {
                        chug(groot, t, SIXTEENTH * 1.4, { vol: 0.1 })
                    }
                }
                // golpes de metales en el estribillo: en el 1 y en el "y" del 2
                if (chorus && (inBar === 0 || inBar === 6)) {
                    for (const n of chord.triad) tone(musicBus, { type: 'sawtooth', freq: midi(n - 12), at: t, dur: SIXTEENTH * (inBar === 0 ? 3 : 2), vol: 0.05, attack: 0.01, filter: 1800 })
                }
                // melodía: dos osciladores, como un sintetizador de rock con algo de metal
                const m = MELODY.get(s)
                if (m) {
                    const dur = SIXTEENTH * m.steps * 0.9
                    tone(musicBus, { type: 'sawtooth', freq: midi(m.note), at: t, dur, vol: 0.12, attack: 0.02, filter: 2800 })
                    tone(musicBus, { type: 'square', freq: midi(m.note) * 1.005, at: t, dur, vol: 0.06, attack: 0.02, filter: 2800 })
                }
            },
        }
    })()




    // Tema del nivel 1, la pradera (compuesto para el juego): rock épico en La menor a 144 pulsos por minuto, 32 compases.
    // Estrofa (1-8): riff de guitarras apagadas con acentos, La m, La m, Fa, Sol, La m, La m, Fa, Mi.
    // Estribillo (9-16): guitarras abiertas y la melodía principal, Fa, Sol, La m, La m, Fa, Sol, Mi, Mi.
    // Estrofa con contramelodía (17-24) y un puente a medio tiempo (25-32): Re m, Re m, La m, La m, Fa, Sol, Mi, Mi.
    // Con mood.intensity (0 al principio de la partida, 1 al final) se suman capas: más bombo, hi-hat en semicorcheas
    // y la melodía doblada una octava abajo.
    const LEVEL1_TRACK = (() => {
        const BPM = 144
        const Am = { root: 33, triad: [57, 60, 64] }
        const F = { root: 41, triad: [57, 60, 65] }
        const G = { root: 43, triad: [59, 62, 67] }
        const E = { root: 40, triad: [56, 59, 64] }
        const Dm = { root: 38, triad: [57, 62, 65] }
        const VERSE = [Am, Am, F, G, Am, Am, F, E]
        const BARS = [...VERSE, F, G, Am, Am, F, G, E, E, ...VERSE, Dm, Dm, Am, Am, F, G, E, E]
        const part = (bar) => (bar < 8 ? 'verse' : bar < 16 ? 'chorus' : bar < 24 ? 'verse2' : 'bridge')
        // melodías: [nota MIDI o null, duración en corcheas]; 8 corcheas por compás, desde el compás 9
        const PHRASES = [
            // estribillo
            [[72, 2], [77, 2], [76, 2], [77, 2]],
            [[79, 3], [77, 1], [74, 4]],
            [[76, 2], [72, 2], [69, 2], [72, 2]],
            [[76, 6], [null, 2]],
            [[77, 2], [81, 2], [79, 2], [77, 2]],
            [[79, 2], [83, 2], [86, 4]],
            [[83, 3], [80, 1], [76, 4]],
            [[80, 4], [76, 2], [71, 2]],
            // contramelodía de la segunda estrofa
            [[69, 1], [72, 1], [76, 2], [null, 4]],
            [[74, 1], [72, 1], [71, 2], [69, 4]],
            [[72, 1], [77, 1], [81, 2], [null, 4]],
            [[79, 1], [77, 1], [74, 2], [71, 4]],
            [[76, 1], [81, 1], [84, 2], [null, 4]],
            [[83, 1], [81, 1], [79, 2], [76, 4]],
            [[77, 2], [76, 2], [74, 2], [72, 2]],
            [[71, 4], [68, 4]],
            // puente: notas largas que suben
            [[74, 4], [77, 4]],
            [[81, 6], [79, 2]],
            [[76, 8]],
            [[72, 4], [76, 4]],
            [[77, 4], [81, 4]],
            [[83, 4], [86, 4]],
            [[80, 4], [83, 4]],
            [[88, 4], [null, 4]],
        ]
        const MELODY = new Map([...melodyMap(PHRASES, 2, 8)].map(([at, m]) => [at + 8 * 16, m]))
        const BASS = [0, 0, 0, 12, 0, 0, 7, 10] // una nota por corchea

        function drums(s, t, p, k) {
            const inBar = s % 16
            const bar = Math.floor(s / 16)
            const kick = (vol = 0.8) => tone(musicBus, { type: 'sine', freq: 150, slideTo: 45, at: t, dur: 0.2, vol, attack: 0.003 })
            const snare = (vol = 0.4) => {
                hiss(musicBus, { at: t, dur: 0.18, vol, freq: 2200, q: 0.7 })
                tone(musicBus, { type: 'triangle', freq: 220, slideTo: 160, at: t, dur: 0.08, vol: vol / 2 })
            }
            if (p === 'bridge') { // medio tiempo: bombo en el 1, redoblante en el 3
                if (inBar === 0 || (k > 0.5 && inBar === 10)) kick()
                if (inBar === 8) snare(0.45)
                if (inBar % 4 === 0) hiss(musicBus, { at: t, dur: 0.12, vol: 0.06, type: 'highpass', freq: 6000 })
            } else {
                const chorus = p === 'chorus'
                if (inBar === 0 || inBar === 8 || (chorus && (inBar === 6 || inBar === 14)) || (k > 0.35 && inBar === 10) || (k > 0.75 && inBar === 3)) kick()
                if (inBar === 4 || inBar === 12) snare()
                const sixteenths = k > 0.55 && !chorus
                if (inBar % 2 === 0 || sixteenths) hiss(musicBus, { at: t, dur: chorus ? 0.09 : 0.03, vol: inBar % 4 === 2 ? 0.08 : inBar % 2 ? 0.03 : 0.05, type: 'highpass', freq: chorus ? 6000 : 8000 })
            }
            // redoble al final de cada 8 compases, más largo en el último
            if (bar % 8 === 7 && inBar >= (bar === 31 ? 8 : 12)) {
                hiss(musicBus, { at: t, dur: 0.1, vol: 0.3, freq: 1800, q: 0.7 })
                tone(musicBus, { type: 'sine', freq: 240 - (inBar - 8) * 18, slideTo: 90, at: t, dur: 0.14, vol: 0.45, attack: 0.003 })
            }
            if (inBar === 0 && bar % 8 === 0) hiss(musicBus, { at: t, dur: 1.6, vol: 0.14, type: 'highpass', freq: 4800 })
        }

        return {
            bpm: BPM,
            loop: BARS.length * 16,
            play(s, t, SIXTEENTH, mood) {
                const bar = Math.floor(s / 16)
                const inBar = s % 16
                const chord = BARS[bar]
                const p = part(bar)
                const k = mood.intensity
                drums(s, t, p, k)
                // bajo: en el puente, notas largas; en el resto, corcheas con un pequeño riff
                if (p === 'bridge') {
                    if (inBar === 0 || inBar === 8) tone(musicBus, { type: 'sawtooth', freq: midi(chord.root), at: t, dur: SIXTEENTH * 7.5, vol: 0.2, attack: 0.01, filter: 500 })
                } else if (s % 2 === 0) {
                    tone(musicBus, { type: 'sawtooth', freq: midi(chord.root + BASS[(s / 2) % 8]), at: t, dur: SIXTEENTH * 1.6, vol: 0.22, attack: 0.006, filter: 600 })
                }
                // guitarras
                const groot = chord.root + 12
                if (guitarBus && s % 2 === 0) {
                    if (p === 'verse' || p === 'verse2') {
                        // riff: acentos abiertos en el 1, en el "y" del 2 y en el 4; el resto apagado
                        const accent = inBar === 0 || inBar === 6 || inBar === 12
                        chug(groot, t, accent ? SIXTEENTH * 3 : SIXTEENTH * 1.3, { vol: accent ? 0.15 : 0.1, open: accent })
                    } else if (p === 'chorus') {
                        if (inBar === 0 || inBar === 6 || inBar === 10) chug(groot, t, SIXTEENTH * (inBar === 10 ? 6 : 5.5), { vol: 0.16, open: true })
                        else if (inBar === 14) chug(groot, t, SIXTEENTH * 1.3, { vol: 0.1 })
                    } else if (inBar === 0) {
                        chug(groot, t, SIXTEENTH * 15, { vol: 0.13, open: true }) // puente: un acorde largo por compás
                    }
                }
                // metales en el estribillo: en el 1 y en el "y" del 2
                if (p === 'chorus' && (inBar === 0 || inBar === 6)) {
                    for (const n of chord.triad) tone(musicBus, { type: 'sawtooth', freq: midi(n), at: t, dur: SIXTEENTH * (inBar === 0 ? 3 : 2), vol: 0.045, attack: 0.01, filter: 1800 })
                }
                // colchón en el puente
                if (p === 'bridge' && inBar === 0) for (const n of chord.triad) tone(musicBus, { type: 'sawtooth', freq: midi(n), at: t, dur: SIXTEENTH * 15, vol: 0.035, attack: 0.25, filter: 1100 })
                const m = MELODY.get(s)
                if (m) {
                    const dur = SIXTEENTH * m.steps * 0.9
                    const vol = p === 'verse2' ? 0.09 : 0.12
                    tone(musicBus, { type: 'sawtooth', freq: midi(m.note), at: t, dur, vol, attack: 0.02, filter: 2800 })
                    tone(musicBus, { type: 'square', freq: midi(m.note) * 1.005, at: t, dur, vol: vol / 2, attack: 0.02, filter: 2800 })
                    // más intensidad: la melodía doblada una octava abajo
                    if (k > 0.7) tone(musicBus, { type: 'square', freq: midi(m.note - 12), at: t, dur, vol: 0.05, attack: 0.02, filter: 1600 })
                }
            },
        }
    })()

    // Tema del jefe: el épico de marcha (Re menor, 132) con una capa pesada encima: guitarras apagadas en
    // semicorcheas sobre la raíz y doble bombo en corcheas.
    const BOSS_TRACK = {
        bpm: MATCH_TRACK.bpm,
        loop: MATCH_TRACK.loop,
        play(s, t, SIXTEENTH, mood) {
            MATCH_TRACK.play(s, t, SIXTEENTH, mood)
            const root = MATCH_TRACK.rootAt(s)
            if (guitarBus) chug(root + 12, t, SIXTEENTH * (s % 4 === 0 ? 2 : 0.9), { vol: s % 4 === 0 ? 0.13 : 0.08, open: s % 16 === 0 })
            if (s % 2 === 1) tone(musicBus, { type: 'sine', freq: 130, slideTo: 50, at: t, dur: 0.12, vol: 0.4, attack: 0.003 })
        },
    }

    const TRACKS = { menu: MENU_TRACK, level1: LEVEL1_TRACK, dark: LEVEL1_TRACK, boss: BOSS_TRACK, epic: MATCH_TRACK }

    // Secuenciador: arma las notas un poquito antes de que suenen (cada 100 ms, 0,4 s hacia adelante).
    // Arranca con el tema del menú; la partida pasa al del nivel ('level1') y, cuando llega el jefe, al del jefe.
    // music.intensity(k) (0 a 1) le dice al tema cuánto va de partida, para sumar capas.
    // Temas en archivo, de PeriTune (ver README): "Epic" en el menú, "Prairie3" en el nivel 1 (la pradera; CC BY 4.0;
    // su versión loop .ogg, con el mp3 por si el navegador no abre .ogg),
    // "Epic Battle" cuando llega el Paladín Titán y "BattleField4" en el mapa de la oscuridad (la demo). "Crisis" suena
    // encima de cualquiera de ellos cuando al caballero le queda poca vida (music.crisis). Si un archivo no carga,
    // suena el tema propio hecho con Web Audio.
    // vol: un 35% más bajo que al principio (el del nivel, un poco menos, para que se escuchen los efectos).
    const SONGS = {
        menu: { src: './assets/music/epic.mp3', vol: 0.34 }, // Epic viene ~0,5 dB más baja que las otras
        level1: { loop: './assets/music/prairie3-loop.ogg', src: './assets/music/prairie3.mp3', vol: 0.31 }, // la versión loop oficial (sin intro); ~1 dB más baja que Epic Battle
        // el Paladín Titán del mapa 1: "Epic Battle", la versión loop oficial de PeriTune (se repite sin cortes, con
        // Web Audio). Si el navegador no abre .ogg (Safari viejo), suena el mp3 en loop. Viene ~0,7 dB más baja que Gothic Dark.
        boss: { loop: './assets/music/epic-battle-loop.ogg', src: './assets/music/epic-battle.mp3', vol: 0.3 },
        // "Gothic Dark" (intro y loop) queda guardada para el mapa 2: todavía no suena en ningún lado.
        // gothic: { intro: './assets/music/gothic-dark-intro.ogg', loop: './assets/music/gothic-dark-loop.ogg', src: './assets/music/gothic-dark.mp3', vol: 0.28 },
        // Andres: "BattleField4" en lugar de Crisis en el mapa de la oscuridad. Viene ~2,7 dB más fuerte que Prairie3.
        dark: { src: './assets/music/battlefield4.mp3', vol: 0.32 },
        // Andres: Crisis cuando al caballero le queda poca vida (ver music.crisis). Viene ~1 dB más baja que Prairie3.
        crisis: { src: './assets/music/crisis.mp3', vol: 0.34 },
    }
    const SONG_FADE_S = 1.2

    const music = (() => {
        let name = 'menu'
        let track = TRACKS.menu
        let step = 0
        let next = 0
        let timer = null
        const mood = { intensity: 0 }
        let crisisOn = false // poca vida: suena Crisis y el tema de siempre queda en pausa donde iba
        const songs = {} // nombre -> { el, gain, failed, pauseAt }
        const songOf = (n) => (SONGS[n] && songs[n] && !songs[n].failed ? songs[n] : null)
        const onSong = () => Boolean(songOf(name)) || (crisisOn && Boolean(songOf('crisis')))

        /** Tema en loop sin cortes (con o sin intro): baja los .ogg, los decodifica y los encadena. Si falla, usa el mp3. */
        function loopSongReady(n) {
            const gain = ac.createGain()
            gain.gain.value = 0
            gain.connect(musicOut)
            const song = { gain, failed: false, pauseAt: null, bufs: null, srcs: [] }
            songs[n] = song
            const load = (url) => root.fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(url))))
                .then((data) => new Promise((ok, bad) => { const p = ac.decodeAudioData(data, ok, bad); p?.catch?.(bad) }))
            Promise.all([SONGS[n].intro ? load(SONGS[n].intro) : null, load(SONGS[n].loop)]).then((bufs) => {
                song.bufs = bufs
                if (n === name && timer) startLoopSong(song)
            }).catch(() => {
                gain.disconnect()
                songs[n] = null
                elementSongReady(n) // no se pudo (.ogg no soportado o sin archivo): el mp3 en loop
                if (n === name && timer) songIn()
            })
            return song
        }

        /** Arranca la intro y, justo cuando termina, el loop (que se repite solo, sin cortes). */
        function startLoopSong(song) {
            if (!song.bufs || song.srcs.length) return
            const [intro, loop] = song.bufs
            const t = ac.currentTime + 0.05
            const pos = Math.max(0, song.resumeAt || 0) // reanuda donde quedó (crisis), o desde el principio
            song.resumeAt = 0
            song.t0 = t - pos
            song.srcs = []
            const introLeft = intro ? intro.duration - pos : 0
            if (introLeft > 0) {
                const a = ac.createBufferSource()
                a.buffer = intro
                a.connect(song.gain)
                a.start(t, pos)
                song.srcs.push(a)
            }
            const b = ac.createBufferSource()
            b.buffer = loop
            b.loop = true
            b.connect(song.gain)
            if (introLeft > 0) b.start(t + introLeft)
            else b.start(t, (pos - (intro ? intro.duration : 0)) % loop.duration)
            song.srcs.push(b)
        }

        /** Por dónde va un tema en loop (segundos desde su principio), para reanudarlo después. */
        const loopPos = (song) => (song.srcs.length && song.t0 != null ? Math.max(0, ac.currentTime - song.t0) : 0)

        function stopLoopSong(song) {
            for (const src of song.srcs) { try { src.stop() } catch (e) { /* ya paró */ } }
            song.srcs = []
        }

        /** Prepara el archivo de un tema (una sola vez) y lo conecta al audio general, así respeta el silencio. */
        function songReady(n) {
            if (!SONGS[n]) return null
            if (songs[n]) return songOf(n)
            if (SONGS[n].loop && ac && ac.decodeAudioData && root.fetch) return loopSongReady(n)
            return elementSongReady(n)
        }

        function elementSongReady(n) {
            songs[n] = { failed: true }
            if (!ac || !root.Audio || !ac.createMediaElementSource) return null
            try {
                const el = new root.Audio()
                el.src = SONGS[n].src
                el.loop = true
                el.preload = 'auto'
                const gain = ac.createGain()
                gain.gain.value = 0
                ac.createMediaElementSource(el).connect(gain)
                gain.connect(musicOut)
                const song = { el, gain, failed: false, pauseAt: null }
                songs[n] = song
                el.addEventListener?.('error', () => { song.failed = true }) // sin archivo: vuelve el tema propio
            } catch (e) { songs[n] = { failed: true } }
            return songOf(n)
        }

        /** Sube el tema en archivo que toca (fundido corto). */
        function songIn(n = crisisOn ? 'crisis' : name) {
            const song = songReady(n)
            if (!song) return
            clearTimeout(song.pauseAt)
            const t = ac.currentTime
            song.gain.gain.cancelScheduledValues(t)
            song.gain.gain.setTargetAtTime(SONGS[n].vol, t, 0.2)
            if (song.bufs !== undefined) return startLoopSong(song) // intro + loop (si todavía baja, arranca al llegar)
            try { song.el.play()?.catch?.(() => {}) } catch (e) { /* nada */ }
        }

        /** Baja un tema en archivo con un fundido y después lo pausa (fade: false lo corta enseguida, para el silencio).
         *  keep: queda en pausa donde iba, para reanudarlo (el tema de siempre mientras suena Crisis). */
        function songOut(n, fade = true, keep = false) {
            const song = songOf(n)
            if (!song) return
            clearTimeout(song.pauseAt)
            const t = ac.currentTime
            song.gain.gain.cancelScheduledValues(t)
            song.gain.gain.setTargetAtTime(0, t, fade ? SONG_FADE_S / 3 : 0.02)
            song.pauseAt = setTimeout(() => {
                if (n === (crisisOn ? 'crisis' : name) && timer) return // volvió a sonar mientras bajaba
                if (song.bufs !== undefined) {
                    song.resumeAt = keep ? loopPos(song) : 0
                    return stopLoopSong(song) // sin keep, la próxima vez arranca de nuevo con la intro
                }
                song.el.pause()
                if (!keep) song.el.currentTime = 0 // la próxima vez arranca del principio
            }, fade ? SONG_FADE_S * 1000 + 200 : 80)
        }

        /** Crisis (poca vida): entra desde su principio y el tema de siempre queda en pausa; al salir, se reanuda. */
        function setCrisis(on) {
            on = Boolean(on) && Boolean(SONGS.crisis)
            if (on === crisisOn) return
            crisisOn = on
            if (!ac || !timer) return // en silencio solo se recuerda; al volver el sonido entra el que toca
            if (on) {
                songOut(name, true, true)
                const c = songReady('crisis')
                if (c?.el) { clearTimeout(c.pauseAt); try { c.el.currentTime = 0 } catch (e) { /* nada */ } }
                songIn('crisis')
            } else {
                songOut('crisis')
                songIn(name)
            }
        }

        function schedule() {
            if (!ac || onSong()) return // con un tema en archivo sonando, el secuenciador espera
            if (next < ac.currentTime) next = ac.currentTime + 0.05
            const SIXTEENTH = 60 / track.bpm / 4
            while (next < ac.currentTime + 0.4) {
                track.play(step % track.loop, next, SIXTEENTH, mood)
                next += SIXTEENTH
                step++
            }
        }

        return {
            start() {
                if (!ac || timer) return
                next = ac.currentTime + 0.1
                songIn()
                schedule()
                timer = setInterval(schedule, 100)
            },
            stop() {
                clearInterval(timer)
                timer = null
                songOut(crisisOn ? 'crisis' : name, false)
            },
            /** Cambia de tema ('menu', 'level1', 'dark', 'boss' o 'epic'); el nuevo arranca desde el principio. */
            play(to) {
                const want = TRACKS[to]
                if (!want || to === name) return
                if (crisisOn) { // cambia el tema (llega el jefe, vuelve el menú): Crisis se va y el anterior no se reanuda
                    crisisOn = false
                    if (ac) songOut('crisis')
                    const old = songOf(name)
                    if (old) old.resumeAt = 0
                    if (old?.el) try { old.el.currentTime = 0 } catch (e) { /* nada */ }
                }
                const was = name
                const leaving = onSong()
                name = to
                track = want
                step = 0
                if (ac) next = Math.max(next, ac.currentTime + (leaving ? 0.6 : 0.05)) // se cruza con el fundido del anterior
                if (leaving) songOut(was)
                if (timer) songIn()
            },
            intensity(k) { mood.intensity = Math.max(0, Math.min(1, k || 0)) },
            /** Poca vida: music.crisis(true) pone Crisis (desde el principio) y music.crisis(false) vuelve al tema de antes. */
            crisis: setCrisis,
            get inCrisis() { return crisisOn },
            get track() { return name },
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

    // ---------- efectos en archivo ----------
    // Subir de nivel: "Level Up 08" de Universfield (Pixabay, licencia de contenido de Pixabay; crédito en el README).
    // Recortado (sin el silencio del principio) y nivelado.
    // Espada, choques, golpe recibido, mejora de equipo y desenvainar: "400 Sounds Pack" de ci (itch.io, CC0).
    // Muertes de los bichos, golpes que pegan, rodada, mordida y el Titán: armados en capas (golpe, cuerpo y cola) con
    // scripts/build-sfx.py, que junta diseño propio (gritos, graves, rugido) con crujidos, splats, madera, metal, tela y
    // piedra del mismo pack. La definitiva y el salto de rayo son de diseño propio puro.
    // Todo va por el bus de efectos, así que respeta su volumen y el silencio. Cuando hay varias versiones de un
    // sonido, elige una al azar y le cambia un poco el tono para que no canse. Mientras no bajó (o si el navegador no
    // lo puede abrir) suena la versión sintetizada de siempre.
    const SFX = './assets/sfx/'
    const SAMPLES = {
        levelUp: { src: './assets/sfx/level-up.mp3', vol: 0.5 },
        deathRat: { src: ['death-rat-1.mp3', 'death-rat-2.mp3', 'death-rat-3.mp3'], vol: 0.42 },
        deathRatBig: { src: ['death-rat-big-1.mp3', 'death-rat-big-2.mp3'], vol: 0.5 },
        deathBat: { src: ['death-bat.mp3'], vol: 0.4 },
        deathSlime: { src: ['death-slime.mp3'], vol: 0.45 },
        deathMimic: { src: ['death-mimic.mp3'], vol: 0.5 },
        deathBoss: { src: ['death-boss.mp3'], vol: 0.75 },
        swing: { src: ['sword-light.mp3', 'sword-slice.mp3'], vol: 0.36 },
        hit: { src: ['hit-1.mp3', 'hit-2.mp3', 'hit-3.mp3'], vol: 0.45 },
        clash: { src: ['sword-clash-1.mp3', 'sword-clash-2.mp3'], vol: 0.34 },
        hurt: { src: ['harsh-thud.mp3'], vol: 0.5 },
        ultimate: { src: ['ultimate.mp3'], vol: 0.6 },
        ultSpin: { src: ['ult-spin.mp3'], vol: 0.45 }, // ultimate al máximo: las bolas empiezan a girar (400 Sounds Pack)
        curse: { src: ['curse.mp3'], vol: 0.5 }, // maldición de la ultimate al máximo: coro épico propio (scripts/build-sfx.py)
        roll: { src: ['roll.mp3'], vol: 0.42 },
        dash: { src: ['dash.mp3'], vol: 0.5 },
        bite: { src: ['bite.mp3'], vol: 0.38 },
        titanSlash: { src: ['titan-slash.mp3'], vol: 0.55 },
        titanCharge: { src: ['titan-charge.mp3'], vol: 0.6 },
        titanWave: { src: ['titan-wave.mp3'], vol: 0.65 },
        titanCry: { src: ['titan-cry.mp3'], vol: 0.62 },
        titanWarning: { src: ['titan-warning.mp3'], vol: 0.8 }, // aviso de invasión de titanes (demo)
        cloneDeath: { src: ['clone-death.mp3'], vol: 0.9 }, // Andres v0.27: el guardián divino al morir, con la voz de Andrés Cabrera procesada (scripts/build-clone-voice.sh)
        titanVoice: { src: ['titan-voice.mp3'], vol: 0.95 }, // la voz del Titán en el aviso: grabada por Andrés Cabrera, procesada (más grave, saturada, eco)
        upgrade: { src: ['weapon-upgrade.mp3'], vol: 0.42 },
        equip: { src: ['weapon-equip.mp3'], vol: 0.4 },
        unsheath: { src: ['sword-unsheath.mp3'], vol: 0.38 },
        gem: { src: ['gem-soft.mp3'], vol: 0.1 }, // gema de experiencia: "menu_blip" de la carpeta Retro del 400 Sounds Pack (CC0), fijo y bajito
        gemMagnet: { src: ['gem.mp3'], vol: 0.3 }, // gemas que trae el imán: "coin_2" del mismo pack, en cadena que sube de tono
    }
    const samples = {}

    /** Baja y decodifica los efectos en archivo una sola vez. */
    function loadSamples() {
        if (!ac || !ac.decodeAudioData || !root.fetch) return
        for (const [n, def] of Object.entries(SAMPLES)) {
            if (samples[n]) continue
            samples[n] = { bufs: [] }
            for (const file of [].concat(def.src)) {
                root.fetch(file.startsWith('./') ? file : SFX + file)
                    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(file))))
                    .then((data) => new Promise((ok, bad) => { const p = ac.decodeAudioData(data, ok, bad); p?.catch?.(bad) }))
                    .then((buf) => { samples[n].bufs.push(buf) })
                    .catch(() => { /* sin archivo: queda el sintetizado */ })
            }
        }
    }

    /**
     * Hace sonar un efecto en archivo (una de sus versiones al azar). rate cambia el tono, vol lo multiplica.
     * Devuelve cuánto dura, o false si todavía no está listo.
     */
    function playSample(n, at, { rate = 1, vol = 1 } = {}) {
        const bufs = samples[n]?.bufs
        if (!bufs?.length) return false
        const src = ac.createBufferSource()
        src.buffer = bufs[Math.floor(Math.random() * bufs.length)]
        if (src.playbackRate && rate !== 1) src.playbackRate.value = rate
        const g = ac.createGain()
        g.gain.value = SAMPLES[n].vol * vol
        src.connect(g)
        g.connect(sfxBus)
        src.start(at)
        return (src.buffer.duration || 0.3) / rate
    }

    /** Un efecto en archivo con un poco de variación de tono; si no está, fallback(t). */
    function sample(n, t, fallback, spread = 0.06) {
        if (!playSample(n, t, { rate: 1 - spread + Math.random() * spread * 2 })) fallback(t)
    }

    // ---------- muerte de los bichos ----------
    // Cada enemigo tiene su sonido al morir (diseño propio, nada sacado de otros juegos): el archivo armado en capas
    // y, mientras no bajó, una versión sintetizada acá. Con un poco de variación de tono para que no canse. En las hordas: como mucho DEATH.voices sonando a la vez, uno cada
    // DEATH.gapMs, y cada uno más bajito cuantos más ya suenan, así no satura ni pesa en el celular. El del jefe
    // suena siempre. Va por el bus de efectos (respeta su volumen y el silencio).
    const DEATH = { voices: 4, gapMs: 45, vol: 0.7 } // vol: todas las muertes un poco más bajitas que el resto de los efectos
    let deathEnds = []
    let lastDeath = -1
    /** La rata de color deja algo de su elemento al morir (una capa cortita encima de su grito). */
    function elementTrace(t, k, v, element) {
        if (element === 'FIRE') hiss(sfxBus, { at: t + 0.03, dur: 0.18, vol: 0.07 * v, type: 'highpass', freq: 3000 }) // chisporroteo
        else if (element === 'WATER') tone(sfxBus, { type: 'sine', freq: 600 * k, slideTo: 1400 * k, at: t + 0.08, dur: 0.07, vol: 0.07 * v, attack: 0.004 }) // burbuja
        else if (element === 'NATURE') hiss(sfxBus, { at: t + 0.03, dur: 0.12, vol: 0.06 * v, type: 'bandpass', freq: 1800, q: 3 }) // hojas
        else if (element === 'LIGHTNING') {
            tone(sfxBus, { type: 'square', freq: 2600, slideTo: 1200, at: t + 0.02, dur: 0.05, vol: 0.035 * v, attack: 0.002, filter: 6000 })
            tone(sfxBus, { type: 'square', freq: 2900, slideTo: 1400, at: t + 0.08, dur: 0.05, vol: 0.03 * v, attack: 0.002, filter: 6000 })
        } else if (element === 'SHADOW') {
            tone(sfxBus, { type: 'sine', freq: 220, slideTo: 90, at: t + 0.02, dur: 0.3, vol: 0.08 * v, attack: 0.02 })
            hiss(sfxBus, { at: t + 0.02, dur: 0.25, vol: 0.06 * v, type: 'lowpass', freq: 600 })
        }
    }

    // fn(t, k, v, opts) arma el sonido: k es la variación de tono, v el volumen; devuelve cuánto dura
    const DEATH_SOUNDS = {
        /** Rata: un chillido que cae y un golpe contra el piso. Las grandes y élite, más graves y con un gruñido. */
        rat(t, k, v, { big, element } = {}) {
            const p = big ? 0.7 : 1
            const len = big ? 1.4 : 1
            tone(sfxBus, { type: 'sawtooth', freq: 1700 * k * p, slideTo: 520 * k * p, at: t, dur: 0.22 * len, vol: 0.11 * v, attack: 0.005, filter: 3200 })
            tone(sfxBus, { type: 'triangle', freq: 2300 * k * p, slideTo: 900 * k * p, at: t + 0.03, dur: 0.14 * len, vol: 0.06 * v, attack: 0.005, filter: 5000 })
            hiss(sfxBus, { at: t + 0.04, dur: 0.09, vol: 0.2 * v, type: 'lowpass', freq: 900, freqTo: 200 })
            if (big) tone(sfxBus, { type: 'sine', freq: 180 * k, slideTo: 70, at: t, dur: 0.25, vol: 0.18 * v, attack: 0.01 })
            elementTrace(t, k, v, element)
            return big ? 0.35 : 0.25
        },
        /** Murciélago: dos chillidos muy agudos y un aleteo que se corta. */
        bat(t, k, v) {
            tone(sfxBus, { type: 'triangle', freq: 3400 * k, slideTo: 2400 * k, at: t, dur: 0.05, vol: 0.08 * v, attack: 0.003, filter: 7000 })
            tone(sfxBus, { type: 'triangle', freq: 3000 * k, slideTo: 1500 * k, at: t + 0.06, dur: 0.09, vol: 0.07 * v, attack: 0.003, filter: 7000 })
            hiss(sfxBus, { at: t + 0.02, dur: 0.12, vol: 0.08 * v, type: 'bandpass', freq: 1200, q: 1.5 })
            return 0.18
        },
        /** Slime: un "splash" mojado, un glup que cae y dos burbujitas. */
        slime(t, k, v) {
            hiss(sfxBus, { at: t, dur: 0.16, vol: 0.22 * v, type: 'lowpass', freq: 1400, freqTo: 150 })
            tone(sfxBus, { type: 'sine', freq: 420 * k, slideTo: 90, at: t, dur: 0.22, vol: 0.16 * v, attack: 0.01 })
            tone(sfxBus, { type: 'sine', freq: 500 * k, slideTo: 1000 * k, at: t + 0.1, dur: 0.05, vol: 0.06 * v, attack: 0.004 })
            tone(sfxBus, { type: 'sine', freq: 650 * k, slideTo: 1300 * k, at: t + 0.17, dur: 0.05, vol: 0.05 * v, attack: 0.004 })
            return 0.26
        },
        /** Mímico: la madera del cofre que cruje, la tapa que se cierra de golpe, un quejido y unas monedas. */
        mimic(t, k, v) {
            hiss(sfxBus, { at: t, dur: 0.06, vol: 0.3 * v, type: 'bandpass', freq: 900, freqTo: 500, q: 4 })
            hiss(sfxBus, { at: t + 0.07, dur: 0.08, vol: 0.25 * v, type: 'bandpass', freq: 700, q: 4 })
            tone(sfxBus, { type: 'sine', freq: 140, slideTo: 50, at: t + 0.05, dur: 0.22, vol: 0.22 * v, attack: 0.004 })
            tone(sfxBus, { type: 'sawtooth', freq: 160 * k, slideTo: 70 * k, at: t, dur: 0.35, vol: 0.07 * v, attack: 0.02, filter: 700 })
            ring(t + 0.12, [2200 * k, 3300 * k], 0.25, 0.035 * v)
            return 0.4
        },
        /** Paladín Titán: un rugido grave y largo, un golpe que retumba, la armadura que se raja y, al final, cae. */
        boss(t, k, v) {
            tone(sfxBus, { type: 'sawtooth', freq: 140, slideTo: 38, at: t, dur: 1.5, vol: 0.16 * v, attack: 0.06, filter: 650 })
            tone(sfxBus, { type: 'sawtooth', freq: 147, slideTo: 40, at: t, dur: 1.5, vol: 0.1 * v, attack: 0.06, filter: 500 })
            tone(sfxBus, { type: 'sine', freq: 80, slideTo: 28, at: t, dur: 1.2, vol: 0.35 * v, attack: 0.005 })
            hiss(sfxBus, { at: t, dur: 1, vol: 0.3 * v, type: 'lowpass', freq: 3000, freqTo: 120 })
            ring(t + 0.05, [620, 980, 1450, 2100], 0.9, 0.07 * v)
            hiss(sfxBus, { at: t + 0.8, dur: 0.5, vol: 0.25 * v, type: 'lowpass', freq: 800, freqTo: 100 })
            tone(sfxBus, { type: 'sine', freq: 90, slideTo: 35, at: t + 0.8, dur: 0.5, vol: 0.25 * v, attack: 0.005 })
            return 1.6
        },
    }

    /** Un bicho murió: su sonido (kind: rat, bat, slime, mimic o boss), respetando el límite de voces de la horda. */
    function death(kind = 'rat', opts = {}) {
        if (!ac || muted || ac.state !== 'running') return false
        const t = ac.currentTime
        const boss = kind === 'boss'
        deathEnds = deathEnds.filter((end) => end > t)
        if (!boss && (deathEnds.length >= DEATH.voices || (t - lastDeath) * 1000 < DEATH.gapMs)) return false
        lastDeath = t
        const v = DEATH.vol * (boss ? 1 : 1 / Math.sqrt(1 + deathEnds.length)) // con varias sonando, cada una más bajito
        const k = boss ? 1 : 0.9 + Math.random() * 0.22 // variación de tono
        // primero el sonido en archivo (con más cuerpo); si no bajó todavía, el sintetizado
        const big = kind === 'rat' && opts.big
        const file = { rat: big ? 'deathRatBig' : 'deathRat', bat: 'deathBat', slime: 'deathSlime', mimic: 'deathMimic', boss: 'deathBoss' }[kind] || 'deathRat'
        let dur = playSample(file, t, { rate: k, vol: v })
        if (dur) {
            if (kind === 'rat') elementTrace(t, k, v, opts.element)
            dur = Math.min(dur, big ? 0.45 : 0.35) // la cola de la reverb no cuenta como voz
        } else {
            dur = (DEATH_SOUNDS[kind] || DEATH_SOUNDS.rat)(t, k, v, opts)
        }
        deathEnds.push(t + dur)
        return true
    }

    // tono de cada elemento para el disparo: así se nota cuál tenés
    const SHOT_PITCH = { FIRE: 880, WATER: 660, NATURE: 740, LIGHTNING: 990, HOLY: 784 }

    const sfx = {
        death,
        /** Paso: golpecito de ruido grave, alternando pie izquierdo y derecho. */
        step() {
            return play('step', 120, (t) => {
                sfx._foot = !sfx._foot
                hiss(sfxBus, { at: t, dur: 0.06, vol: 0.22, type: 'lowpass', freq: sfx._foot ? 520 : 440, q: 0.7 })
            })
        },
        /** Disparo de una bola: un "fush" de aire con un tono del elemento que cae (así se nota cuál tenés). */
        shot(element) {
            return play('shot', 60, (t) => {
                const f = SHOT_PITCH[element] || 784
                hiss(sfxBus, { at: t, dur: 0.14, vol: 0.2, freq: 900, freqTo: 2600, q: 1.4 })
                tone(sfxBus, { type: 'triangle', freq: f, slideTo: f * 0.5, at: t, dur: 0.12, vol: 0.13, filter: 2800 })
            })
        },
        /** Ultimate: golpe grave que retumba, un barrido que sube y un brillo metálico arriba. */
        ultimate() {
            return play('ultimate', 300, (t) => sample('ultimate', t, (t) => {
                tone(sfxBus, { type: 'sine', freq: 120, slideTo: 38, at: t, dur: 0.6, vol: 0.42, attack: 0.005 })
                hiss(sfxBus, { at: t, dur: 0.16, vol: 0.4, type: 'lowpass', freq: 1800, freqTo: 200 })
                tone(sfxBus, { type: 'sawtooth', freq: 110, slideTo: 660, at: t + 0.04, dur: 0.5, vol: 0.13, filter: 2200 })
                hiss(sfxBus, { at: t + 0.05, dur: 0.6, vol: 0.22, freq: 700, freqTo: 6000, q: 0.9 })
                ring(t + 0.12, [1318, 1975, 2637], 0.7, 0.07)
            }, 0.03))
        },
        /** Ultimate al máximo: las bolas empiezan a girar. Fush que suben de tono y un brillo (sin amontonarse). */
        ultSpin() {
            return play('ultSpin', 900, (t) => sample('ultSpin', t, (t) => {
                for (let i = 0; i < 4; i++) hiss(sfxBus, { at: t + i * 0.1, dur: 0.14, vol: 0.18 + 0.04 * i, freq: 900 + 400 * i, freqTo: 3000 + 600 * i, q: 1.2 })
                ring(t + 0.06, [1568, 2349], 0.8, 0.05)
            }))
        },
        /** Maldición (ultimate al máximo): coro épico propio; si el archivo no cargó, un zumbido grave que sube. */
        curse() {
            return play('curse', 1500, (t) => sample('curse', t, (t) => {
                tone(sfxBus, { type: 'sawtooth', freq: 73, slideTo: 78, at: t, dur: 1.6, vol: 0.12, attack: 0.3, filter: 900 })
                hiss(sfxBus, { at: t + 0.05, dur: 1.0, vol: 0.16, freq: 250, freqTo: 3200, q: 1.6 })
            }))
        },
        /** Rayo del cielo: dos chasquidos secos (la descarga), un golpe grave y un trueno que retumba y se apaga. */
        thunder() {
            return play('thunder', 250, (t) => {
                hiss(sfxBus, { at: t, dur: 0.05, vol: 0.55, type: 'highpass', freq: 3000 })
                hiss(sfxBus, { at: t + 0.045, dur: 0.04, vol: 0.4, type: 'highpass', freq: 2200 })
                tone(sfxBus, { type: 'sine', freq: 80, slideTo: 30, at: t + 0.03, dur: 0.5, vol: 0.4, attack: 0.004 })
                hiss(sfxBus, { at: t + 0.03, dur: 0.12, vol: 0.45, type: 'lowpass', freq: 2400, freqTo: 400 })
                hiss(sfxBus, { at: t + 0.08, dur: 1.1, vol: 0.32, type: 'lowpass', freq: 700, freqTo: 70 })
            })
        },
        /** Salto de rayo: chasquidos eléctricos que crepitan, un zumbido que cae y un golpe grave al llegar. */
        zap() {
            return play('zap', 200, (t) => sample('dash', t, (t) => {
                ;[0, 0.025, 0.06, 0.1].forEach((d, i) => hiss(sfxBus, { at: t + d, dur: 0.035, vol: 0.42 - i * 0.07, type: 'highpass', freq: 2600 + i * 500 }))
                tone(sfxBus, { type: 'sawtooth', freq: 1600, slideTo: 140, at: t, dur: 0.22, vol: 0.14, attack: 0.003, filter: 4000 })
                tone(sfxBus, { type: 'square', freq: 60, slideTo: 90, at: t, dur: 0.2, vol: 0.06, filter: 900 }) // zumbido eléctrico
                tone(sfxBus, { type: 'sine', freq: 110, slideTo: 40, at: t + 0.05, dur: 0.35, vol: 0.36, attack: 0.004 })
                hiss(sfxBus, { at: t + 0.05, dur: 0.4, vol: 0.2, type: 'lowpass', freq: 1400, freqTo: 120 })
            }))
        },
        /** Explosión divina al llegar del salto de rayo (diseño propio): un golpe grave, un acorde brillante que sube y un siseo de luz. */
        holyBlast() {
            return play('holyBlast', 200, (t) => {
                tone(sfxBus, { type: 'sine', freq: 95, slideTo: 36, at: t, dur: 0.45, vol: 0.34, attack: 0.004 })
                hiss(sfxBus, { at: t, dur: 0.14, vol: 0.32, type: 'lowpass', freq: 2600, freqTo: 500 })
                ;[523, 659, 784, 1047].forEach((f, i) => tone(sfxBus, { type: 'triangle', freq: f, slideTo: f * 1.01, at: t + 0.02 + i * 0.018, dur: 0.75, vol: 0.055, attack: 0.012 }))
                hiss(sfxBus, { at: t + 0.03, dur: 0.6, vol: 0.12, type: 'highpass', freq: 5200 })
            })
        },
        /** El guardián divino muere al terminar su tiempo: la voz de Andrés, celestial (sin el archivo, nada). */
        cloneDeath() {
            return play('clone-death', 1500, (t) => sample('cloneDeath', t, () => {}, 0))
        },
        /** Rodada: roce de tela y armadura (soplido grave que sube) y el golpe del pie al caer. */
        roll() {
            return play('roll', 200, (t) => sample('roll', t, (t) => {
                hiss(sfxBus, { at: t, dur: 0.28, vol: 0.3, freq: 300, freqTo: 1400, q: 0.9 })
                hiss(sfxBus, { at: t + 0.04, dur: 0.18, vol: 0.08, type: 'highpass', freq: 5000 }) // tintineo de la cota
                tone(sfxBus, { type: 'sine', freq: 140, slideTo: 60, at: t + 0.26, dur: 0.12, vol: 0.28, attack: 0.004 })
                hiss(sfxBus, { at: t + 0.26, dur: 0.07, vol: 0.22, type: 'lowpass', freq: 700 })
            }))
        },
        /**
         * Espadazo: el "fuuush" del filo cortando el aire (ruido que barre de grave a agudo y vuelve) y el
         * "shiing" del acero (parciales metálicos que no son armónicos, como una hoja que vibra).
         */
        swing() {
            return play('swing', 90, (t) => sample('swing', t, (t) => {
                const k = 0.9 + Math.random() * 0.2 // cada espadazo suena un poco distinto
                hiss(sfxBus, { at: t, dur: 0.09, vol: 0.34, freq: 500 * k, freqTo: 3800 * k, q: 2.2 })
                hiss(sfxBus, { at: t + 0.07, dur: 0.13, vol: 0.22, freq: 3800 * k, freqTo: 700 * k, q: 1.6 })
                ring(t + 0.01, [2350 * k, 3720 * k, 5180 * k], 0.32, 0.05)
            }, 0.08))
        },
        /**
         * El espadazo pega: golpe sordo y carnoso (un "tud" grave con un crujido corto). Contra la armadura del
         * Titán (metal=true) suena un choque de acero.
         */
        slash(metal = false) {
            return play('slash', 70, (t) => sample(metal ? 'clash' : 'hit', t, (t) => {
                tone(sfxBus, { type: 'sine', freq: 190, slideTo: 55, at: t, dur: 0.13, vol: 0.4, attack: 0.003 })
                hiss(sfxBus, { at: t, dur: 0.08, vol: 0.38, type: 'lowpass', freq: 2200, freqTo: 350 })
                hiss(sfxBus, { at: t + 0.01, dur: 0.05, vol: 0.18, freq: 1300, q: 3 })
            }, 0.07))
        },
        /** Espadas de luz que cortan: un "tsing" cristalino corto (bajito, porque suenan seguido). */
        blade() {
            return play('blade', 120, (t) => {
                const k = 0.95 + Math.random() * 0.1
                ring(t, [2960 * k, 4440 * k], 0.22, 0.05)
                hiss(sfxBus, { at: t, dur: 0.05, vol: 0.12, type: 'highpass', freq: 4000 })
            })
        },
        /** Parry que salió bien: choque metálico brillante. */
        parry() {
            return play('parry', 60, (t) => sample('clash', t, (t) => {
                tone(sfxBus, { type: 'square', freq: 1568, at: t, dur: 0.18, vol: 0.16, filter: 5000 })
                tone(sfxBus, { type: 'triangle', freq: 2349, at: t, dur: 0.3, vol: 0.22 })
                tone(sfxBus, { type: 'triangle', freq: 3136, at: t + 0.03, dur: 0.25, vol: 0.12 })
                hiss(sfxBus, { at: t, dur: 0.08, vol: 0.35, type: 'highpass', freq: 3000 })
            }))
        },
        /** Golpe recibido: impacto seco contra la armadura (golpe grave, ruido y un "clank" corto). */
        hurt() {
            return play('hurt', 140, (t) => sample('hurt', t, (t) => {
                tone(sfxBus, { type: 'sine', freq: 130, slideTo: 50, at: t, dur: 0.16, vol: 0.4, attack: 0.003 })
                hiss(sfxBus, { at: t, dur: 0.12, vol: 0.4, type: 'lowpass', freq: 1200, freqTo: 200 })
                ring(t, [890, 1370], 0.14, 0.05)
            }))
        },
        /**
         * Gema de experiencia juntada: un "tin" cristalino cortito. n es la cadena: si juntás varias seguidas, cada
         * una suena un semitono más aguda (sube dos octavas y vuelve a empezar). Una por cuadro como mucho.
         */
        gem() {
            // gema normal (Andres): un toque cortito del pack, siempre igual, bajito y una cada 120 ms como mucho
            return play('gem', 120, (t) => {
                if (playSample('gem', t)) return
                tone(sfxBus, { type: 'triangle', freq: 988, at: t, dur: 0.05, vol: 0.04, attack: 0.002, filter: 6000 })
            })
        },
        /**
         * Gemas que trae el imán: la moneda del pack en cadena. n es la cadena: cada una un semitono más aguda (una octava
         * y vuelve), una cada 60 ms como mucho. Es el momento grande, así que se nota.
         */
        gemMagnet(n = 0) {
            return play('gemMagnet', 60, (t) => {
                if (playSample('gemMagnet', t, { rate: Math.pow(2, (n % 12) / 12) })) return
                const f = 988 * Math.pow(2, (n % 24) / 12)
                tone(sfxBus, { type: 'triangle', freq: f, at: t, dur: 0.07, vol: 0.075, attack: 0.002, filter: 9000 })
                tone(sfxBus, { type: 'sine', freq: f * 2, at: t + 0.012, dur: 0.06, vol: 0.035, attack: 0.002 })
            })
        },
        /** Imán agarrado: un barrido que sube y un brillo, como si todo se aspirara hacia vos. */
        magnet() {
            return play('magnet', 400, (t) => {
                tone(sfxBus, { type: 'sawtooth', freq: 160, slideTo: 1400, at: t, dur: 0.65, vol: 0.12, attack: 0.02, filter: 2400 })
                tone(sfxBus, { type: 'sine', freq: 320, slideTo: 2200, at: t + 0.05, dur: 0.6, vol: 0.14, attack: 0.02 })
                hiss(sfxBus, { at: t, dur: 0.7, vol: 0.22, type: 'bandpass', freq: 500, freqTo: 6000, q: 1.5 })
                for (const [k, d] of [[2093, 0.55], [2637, 0.62], [3136, 0.69]]) tone(sfxBus, { type: 'triangle', freq: k, at: t + d, dur: 0.12, vol: 0.07 })
            })
        },
        /** Rata eliminada: un chillido cortito que cae y un golpecito. */
        pop() {
            return play('pop', 80, (t) => {
                const k = 0.9 + Math.random() * 0.25
                tone(sfxBus, { type: 'triangle', freq: 1500 * k, slideTo: 700 * k, at: t, dur: 0.08, vol: 0.09, filter: 4000 })
                hiss(sfxBus, { at: t + 0.02, dur: 0.06, vol: 0.16, type: 'lowpass', freq: 1500, freqTo: 300 })
            })
        },
        // ---------- ratas ----------
        /** Rata golpeada que sigue viva: un chillido agudo y cortito (cada una con su tono). */
        squeak() {
            return play('squeak', 110, (t) => {
                const f = 2000 + Math.random() * 900
                tone(sfxBus, { type: 'triangle', freq: f, slideTo: f * 1.35, at: t, dur: 0.05, vol: 0.09, attack: 0.004, filter: 6000 })
                tone(sfxBus, { type: 'triangle', freq: f * 1.2, slideTo: f * 0.9, at: t + 0.045, dur: 0.06, vol: 0.07, attack: 0.004, filter: 6000 })
            })
        },
        /** Mordida de una rata: dos crujidos de dientes y un chillido. */
        bite() {
            return play('bite', 160, (t) => sample('bite', t, (t) => {
                hiss(sfxBus, { at: t, dur: 0.045, vol: 0.32, type: 'bandpass', freq: 2600, freqTo: 900, q: 2 })
                hiss(sfxBus, { at: t + 0.06, dur: 0.05, vol: 0.28, type: 'bandpass', freq: 2200, freqTo: 700, q: 2 })
                tone(sfxBus, { type: 'triangle', freq: 1900, slideTo: 1300, at: t + 0.02, dur: 0.09, vol: 0.07, filter: 5000 })
            }, 0.1))
        },
        /**
         * Ataques del Titán, más pesados que los del jugador: slash (espadazo grave), charge (embestida con
         * pisadas), wave (golpe al piso que tiembla), cry (grito al llegar o al enfurecerse) y warning (cuerno,
         * tambores y rugido lejano: se acerca una invasión de titanes) y voice (la voz del Titán, que entra sobre los tambores).
         * Sin el archivo, usa los del jugador.
         */
        titan(kind) {
            if (kind === 'voice') return play('titan-voice', 1000, (t) => sample('titanVoice', t, () => {}, 0)) // sin el archivo, nada: no hay voz sintetizada
            const FILE = { slash: 'titanSlash', charge: 'titanCharge', wave: 'titanWave', cry: 'titanCry', warning: 'titanWarning' }
            const SYNTH = { slash: 'swing', charge: 'roll', wave: 'ultimate', cry: 'ultimate', warning: 'ultimate' }
            if (!FILE[kind]) return false
            return play('titan-' + kind, 250, (t) => sample(FILE[kind], t, () => { last[SYNTH[kind]] = undefined; sfx[SYNTH[kind]]() }, 0.03))
        },
        /** Mejorás una pieza del equipo: el arma que se templa. */
        upgrade() {
            return play('upgrade', 200, (t) => sample('upgrade', t, () => { last.pickup = undefined; sfx.pickup() }, 0.02))
        },
        /** Juntás una pieza Excellent: el arma que se equipa. */
        equip() {
            return play('equip', 200, (t) => sample('equip', t, () => { last.pickup = undefined; sfx.pickup() }, 0.03))
        },
        /** Arranca la partida: desenvainás la espada. */
        unsheath() {
            return play('unsheath', 500, (t) => sample('unsheath', t, () => {}, 0.02))
        },
        /**
         * La horda alrededor: chillidos sueltos y rasguños, más seguidos y fuertes cuantas más ratas hay cerca
         * (k de 0 a 1). Suena cada tanto, no en cada cuadro, así cien ratas no saturan.
         */
        chitter(k = 0.5) {
            k = Number.isFinite(k) ? Math.min(1, Math.max(0, k)) : 0.5
            return play('chitter', 500, (t) => {
                const n = 2 + Math.round(k * 3)
                for (let i = 0; i < n; i++) {
                    const at = t + Math.random() * 0.35
                    const f = 2600 + Math.random() * 1600
                    tone(sfxBus, { type: 'triangle', freq: f, slideTo: f * (0.8 + Math.random() * 0.5), at, dur: 0.03 + Math.random() * 0.03, vol: 0.025 + 0.04 * k, attack: 0.003, filter: 7000 })
                }
                hiss(sfxBus, { at: t, dur: 0.25, vol: 0.04 + 0.06 * k, type: 'highpass', freq: 3500 }) // patitas sobre el piso
            })
        },
        /** Aparece una rata especial: un siseo con un gruñido grave, para avisar que su mordida deja un efecto. */
        ratHiss() {
            return play('ratHiss', 800, (t) => {
                hiss(sfxBus, { at: t, dur: 0.5, vol: 0.2, type: 'bandpass', freq: 3200, freqTo: 4200, q: 0.8 })
                tone(sfxBus, { type: 'sawtooth', freq: 95, slideTo: 80, at: t, dur: 0.45, vol: 0.1, attack: 0.05, filter: 450 })
            })
        },
        /** Orbe juntado o pieza elegida: arpegio corto hacia arriba. */
        pickup() {
            return play('pickup', 150, (t) => {
                ;[0, 4, 7, 12].forEach((n, i) => {
                    tone(sfxBus, { type: 'sine', freq: midi(76 + n), at: t + i * 0.05, dur: 0.22, vol: 0.24, attack: 0.004 })
                    tone(sfxBus, { type: 'sine', freq: midi(76 + n) * 2.76, at: t + i * 0.05, dur: 0.1, vol: 0.04, attack: 0.002 }) // brillo de campanita
                })
            })
        },
        /** Subida de nivel: el sonido "Level Up" en archivo (si no está, la fanfarria). Si subís varios
         *  niveles seguidos suena una sola vez, no encimado. */
        /** Cascabeles de Navidad (diseño propio, sintetizado): tres sacudidas de campanitas que suben, con brillo. */
        jingle() {
            return play('jingle', 1200, (t) => {
                const shakes = [[0, 79], [0.12, 83], [0.24, 86], [0.42, 91]]
                for (const [dt, n] of shakes) {
                    const f = midi(n)
                    ring(t + dt, [f, f * 2.76, f * 5.4], 0.5, 0.07)
                    hiss(sfxBus, { at: t + dt, dur: 0.09, vol: 0.05, type: 'highpass', freq: 6000, q: 0.7 }) // el sonajero
                }
            })
        },
        levelUp() {
            return play('levelUp', 1500, (t) => {
                if (!playSample('levelUp', t)) sfx.fanfare(true)
            })
        },
        /** Fanfarria de cinco notas (alas, fin de la prueba, partida ganada, secretos). */
        fanfare(force = false) {
            const notes = (t) => [0, 4, 7, 12, 16].forEach((n, i) => tone(sfxBus, { type: 'square', freq: midi(72 + n), at: t + i * 0.08, dur: 0.22, vol: 0.13, filter: 2600 }))
            if (force) return notes(ac.currentTime)
            if (ac && last.levelUp !== undefined && ac.currentTime - last.levelUp < 1.5) return false // ya suena el de subir de nivel
            return play('fanfare', 400, notes)
        },
    }

    // En iPhone el audio web respeta el botón de silencio del teléfono; "playback" lo trata como un reproductor.
    try { if (root.navigator?.audioSession) root.navigator.audioSession.type = 'playback' } catch (e) { /* nada */ }

    // primera interacción: arranca el audio. En pantallas táctiles el navegador solo deja arrancar
    // al soltar el dedo (pointerup/touchend/click), no al apoyarlo, así que se reintenta en cada
    // gesto hasta que el audio esté corriendo de verdad.
    const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']
    const first = () => {
        // con la pantalla de entrada, el sonido espera al botón "Conectar al servidor" (v0.28): ese toque lo arranca
        if (root.TitanBoot && !root.TitanBoot.connected) return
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
        setLevel,
        get levels() { return { ...levels } },
        toggle: () => setMuted(!muted),
        onChange: (fn) => listeners.add(fn),
        get ready() { return Boolean(ac) && ac.state === 'running' },
        music,
        VOL,
    }
})(typeof self !== 'undefined' ? self : this)
