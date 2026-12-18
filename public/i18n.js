/**
 * Idiomas de Titan Horde: español, inglés y japonés (v0.24). Abre en el idioma del navegador y se cambia con el
 * desplegable 🌐 del menú y de Opciones. El japonés está en i18n-ja.js (traducción automática, falta que la revise
 * alguien nativo); lo que no tenga traducción sale en inglés.
 * La elección queda guardada entre visitas (localStorage 'titanhorde.lang').
 * - En el HTML: data-i18n (texto), data-i18n-html (texto con etiquetas), data-i18n-aria y data-i18n-title.
 * - En el juego: I18n.L('English', 'Español', '日本語') elige la frase según el idioma activo. Sin el tercero, el
 *   japonés sale de I18N_JA.phrases buscando por la frase en inglés.
 */
;(function (root) {
    'use strict'
    // El juego se llamaba RetroArena (Andres lo renombró a Titan Horde en la v0.22). Lo guardado en el navegador
    // usaba claves 'retroarena.*': la primera vez se copian a 'titanhorde.*' (sin pisar nada ni borrar las viejas),
    // así el nick, el Master level, el Inventario, el idioma y el volumen siguen como estaban. Corre antes que el
    // resto porque este es el primer script de la página.
    const OLD_PREFIX = 'retroarena.'
    const PREFIX = 'titanhorde.'
    try {
        const ls = root.localStorage
        if (ls && !ls.getItem(PREFIX + 'migrated')) {
            for (let i = 0; i < ls.length; i++) {
                const k = ls.key(i)
                if (k && k.startsWith(OLD_PREFIX) && ls.getItem(PREFIX + k.slice(OLD_PREFIX.length)) === null) ls.setItem(PREFIX + k.slice(OLD_PREFIX.length), ls.getItem(k))
            }
            ls.setItem(PREFIX + 'migrated', '1')
        }
    } catch (e) { /* sin localStorage: nada que pasar */ }
    const KEY = 'titanhorde.lang'
    const LANGS = ['es', 'en', 'ja']
    /** Nombre de cada idioma en su propio idioma, para el desplegable. */
    const NAMES = { es: 'Español', en: 'English', ja: '日本語' }
    /** Cómo se escriben los números en cada idioma (1.234 / 1,234). */
    const LOCALES = { es: 'es-UY', en: 'en-US', ja: 'ja-JP' }
    const JA = root.I18N_JA || { text: {}, phrases: {} }
    /** Idioma del navegador (Andres): el primero que tiene puesto la persona, por ejemplo en Chrome. Cualquier
     *  español (es, es-UY, es-AR…) abre en español, cualquier japonés (ja, ja-JP) en japonés y cualquier otro
     *  idioma, en inglés. */
    function browserLang() {
        try {
            const nav = root.navigator || {}
            const first = (nav.languages && nav.languages[0]) || nav.language || ''
            if (/^es\b/i.test(String(first))) return 'es'
            if (/^ja\b/i.test(String(first))) return 'ja'
            return 'en'
        } catch (e) { return 'en' }
    }
    let lang = browserLang() // primera visita: el idioma del navegador; si eligió uno en el desplegable, manda su elección
    try {
        const saved = root.localStorage && root.localStorage.getItem(KEY)
        if (LANGS.includes(saved)) lang = saved
    } catch (e) { /* sin localStorage: queda el del navegador */ }

    const TEXT = {
        'meta.description': { es: 'Titan Horde: juego de combate en tiempo real contra la horda', en: 'Titan Horde: real-time battle game against the horde' },
        'sound.aria': { es: 'Sonido sí o no (M)', en: 'Sound on or off (M)' },
        'hero.aria': { es: 'Tu paladín con el equipo que tenés puesto', en: 'Your paladin with the gear you have equipped' },
        'mode.single.name': { es: 'Nueva partida', en: 'New Game' },
        'mode.single.desc': { es: 'Sobreviví 15 minutos a la horda y vencé al jefe', en: 'Survive the horde 15 minutes and beat the boss' },
        'mode.ng.name': { es: 'Nueva partida+', en: 'New Game+' },
        'mode.ng.locked': { es: 'Se desbloquea al terminar una Nueva partida', en: 'Unlocks after finishing a New Game' },
        'mode.ng.open': { es: 'Hordas más duras', en: 'Tougher hordes' },
        'class.title': { es: 'Elegí tu clase', en: 'Choose your class' },
        'class.change': { es: 'Cambiar clase', en: 'Change class' },
        'run.title': { es: 'Elegí la partida', en: 'Choose your game' },
        'class.knight.name': { es: '🛡️ Paladín', en: '🛡️ Paladin' },
        'class.knight.desc': { es: 'Espada, escudo y rayo de luz. Aguanta los golpes de cerca.', en: 'Sword, shield and light bolt. Takes hits up close.' },
        'class.necro.name': { es: '💀 Nigromante', en: '💀 Necromancer' },
        'class.necro.desc': { es: 'Levanta a los muertos para que peleen por él.', en: 'Raises the dead to fight for him.' },
        'class.mystery.name': { es: '???', en: '???' },
        'level.title': { es: 'Elegí el nivel', en: 'Choose a level' },
        'level.1.num': { es: 'Nivel 1', en: 'Level 1' },
        'level.1.name': { es: '🌳 Praderas', en: '🌳 Meadows' },
        'level.1.desc': { es: 'Ratas comunes y alguna especial. Sobreviví 15 minutos y vencé al Paladín Titán.', en: 'Common rats and a few special ones. Survive 15 minutes and beat the Titan Paladin.' },
        'level.2.num': { es: 'Nivel 2', en: 'Level 2' },
        'level.forest.name': { es: '🌲 Bosque', en: '🌲 Forest' },
        'level.forest.desc': { es: 'Árboles que tapan la vista y arañas.', en: 'Trees that block your view, and spiders.' },
        'level.3.num': { es: 'Nivel 3', en: 'Level 3' },
        'level.ruins.name': { es: '🏜️ Ruinas del desierto', en: '🏜️ Desert ruins' },
        'level.ruins.desc': { es: 'Escorpiones y trampas en el piso.', en: 'Scorpions and floor traps.' },
        'level.4.num': { es: 'Nivel 4', en: 'Level 4' },
        'level.volcano.name': { es: '🌋 Volcán', en: '🌋 Volcano' },
        'level.volcano.desc': { es: 'Lava que quema y enemigos de fuego.', en: 'Burning lava and fire enemies.' },
        'level.final.num': { es: 'Nivel final', en: 'Final level' },
        'level.final.name': { es: '🌑 Abismo', en: '🌑 Abyss' },
        'level.final.desc': { es: 'El final: donde juega la demo, con todo al máximo.', en: 'The finale: where the demo plays, with everything maxed out.' },
        'level.soon': { es: '🔒 Próximamente', en: '🔒 Coming soon' },
        'level.back': { es: '← Volver', en: '← Back' },
        'afk.title': { es: 'Pericia del caballero', en: 'Knight skill' },
        'afk.sub': { es: 'Qué tan bien juega solo. Con cualquiera gana el 33% de la XP de Master Lv.', en: 'How well it plays on its own. Any of them earns 33% of Master Lv. XP.' },
        'mode.demo.name': { es: 'Demo', en: 'Demo' },
        'mode.demo.desc': { es: 'Mirá al paladín jugar solo con su build máxima', en: 'Watch the paladin play solo with a maxed-out build' },
        'mode.afk.name': { es: 'Modo AFK', en: 'AFK mode' },
        'mode.afk.desc': { es: 'Tu personaje juega por vos · gana el 33% de la XP de Master Lv.', en: 'Your character plays for you · earns 33% of Master Lv. XP' },
        'mode.demoplay.name': { es: 'Demo jugable', en: 'Playable demo' },
        'mode.demoplay.desc': { es: 'Bloqueada', en: 'Locked' },
        'mode.demoplay.buy': { es: 'Para jugar con el paladín al máximo, primero tenés que comprarle el juego a Andrés.', en: 'To play the fully powered paladin, you have to buy the game from Andrés first.' },
        'mode.demoplay.open': { es: '¡Demo jugable desbloqueada!', en: 'Playable demo unlocked!' },
        'mode.buy.name': { es: 'Comprar juego', en: 'Buy game' },
        'mode.buy.desc': { es: 'El juego completo', en: 'The full game' },
        'tc.button': { es: 'Recargar TC', en: 'Top up TC' },
        'tc.pill.aria': { es: 'Titan Coins: tenés 0 TC. Tocá para recargar', en: 'Titan Coins: you have 0 TC. Tap to top up' },
        'tc.title.topup': { es: 'Recarga de Titan Coins', en: 'Titan Coins top-up' },
        'tc.title.buy': { es: '🛒 Comprar juego', en: '🛒 Buy game' },
        'tc.off': { es: '🔒 Recarga de Titan Coins deshabilitada momentáneamente', en: '🔒 Titan Coins top-up temporarily disabled' },
        'tc.poor': { es: 'Saldo insuficiente', en: 'Insufficient balance' },
        'tc.balance': { es: 'Tu saldo', en: 'Your balance' },
        'tc.buy.item': { es: 'Juego completo', en: 'Full game' },
        'tc.note': { es: 'Titan Coins (TC) es la moneda del juego.', en: "Titan Coins (TC) is the game's currency." },
        'tc.back': { es: '← Volver', en: '← Back' },
        // Borrar progreso (Opciones; Andres): todo lo guardado en este navegador, con nickname y botón mantenido
        'wipe.button': { es: '🗑️ Borrar progreso', en: '🗑️ Delete progress' },
        'wipe.title': { es: '🗑️ Borrar progreso', en: '🗑️ Delete progress' },
        'wipe.desc': { es: 'Borra tu nickname, Master Level, inventario y opciones guardadas en este navegador. No se puede deshacer.', en: 'Deletes your nickname, Master Level, inventory and saved options in this browser. This cannot be undone.' },
        'wipe.ask': { es: 'Escribí tu nickname para confirmar', en: 'Type your nickname to confirm' },
        'wipe.askWord': { es: 'Escribí BORRAR para confirmar', en: 'Type DELETE to confirm' },
        'wipe.word': { es: 'BORRAR', en: 'DELETE' },
        'wipe.hold': { es: 'Mantené apretado 3 s para borrar', en: 'Hold for 3 s to delete' },
        'wipe.cancel': { es: '← Volver', en: '← Back' },
        // modo completo: apagado por ahora (ENABLE_FULL_MODE en retro-arena.js); no se muestra en el juego
        'mode.full.name': { es: 'Modo completo (VIP)', en: 'Full game (VIP)' },
        'mode.full.desc': { es: 'Solo para jugadores que compraron el juego', en: 'Only for players who bought the game' },
        'mode.full.buy': { es: 'Solo para jugadores que compraron el juego. Comprale el juego a Andrés.', en: 'Only for players who bought the game. Buy it from Andrés.' },
        'mode.full.open': { es: '¡Juego completo desbloqueado!', en: 'Full game unlocked!' },
        'volume.music': { es: '🎵 Música', en: '🎵 Music' },
        'volume.sfx': { es: '💥 Efectos', en: '💥 Effects' },
        'volume.music.aria': { es: 'Volumen de la música', en: 'Music volume' },
        'volume.sfx.aria': { es: 'Volumen de los efectos', en: 'Sound effects volume' },
        'lang.aria': { es: 'Idioma', en: 'Language' },
        'lang.label': { es: '🌐 Idioma', en: '🌐 Language' },
        'fps.label': { es: '📈 Mostrar FPS', en: '📈 Show FPS' },
        'fullscreen.enter': { es: '⛶ Pantalla completa', en: '⛶ Full screen' },
        'fullscreen.exit': { es: '⛶ Salir de pantalla completa', en: '⛶ Exit full screen' },
        'howto.title': { es: '📜 Cómo jugar', en: '📜 How to play' },
        'howto.list': {
            es: [
                '<li><b>Moverte:</b> flechas o WASD. En el celular, apoyá el dedo en cualquier parte del mapa y arrastrá.</li>',
                '<li><b>Atacar:</b> la espada pega sola a la rata más cercana.</li>',
                '<li><b>Habilidad de clase:</b> <kbd>Espacio</kbd> o ⚡ cuando su barra está llena.</li>',
                '<li><b>Rodada:</b> <kbd>Shift</kbd> o 🌀. Mientras rodás no te pueden lastimar. Con el 👖 Pantalón en Lv 5 se vuelve un ⚡ salto de rayo: te teletransportás hacia adelante y lastimás a todas las ratas del camino.</li>',
                '<li><b>Equipo:</b> cada vez que subís de nivel elegís 1 de 3 piezas (<kbd>1</kbd>-<kbd>3</kbd>). Cada una sube hasta Lv 10. El Rayo de luz dispara solo.</li>',
                '<li><b>Excelente ✦:</b> algunos espadazos son excelentes: número verde y mucho más daño. Muy de vez en cuando una rata suelta una pieza del set Excelente (Casco, Armadura, Guantes, Pantalón, Botas) con su nombre en el piso: acercate para levantarla. Cada pieza sube la chance de golpe excelente.</li>',
                '<li><b>Vida 🍗:</b> no se cura sola. Solo los muslos de pollo te curan (+30% de vida: 25% al instante y el resto en 2 s): son raros, aparecen en el campo cada tanto o los suelta una rata, un poco más seguido cuando tenés poca vida.</li>',
                '<li><b>Mapa:</b> Praderas, un campo grande con árboles y sin bordes: si salís por un lado, volvés a entrar por el otro, como en Pac-Man. El minimapa (arriba a la derecha) muestra dónde estás.</li>',
                '<li><b>Ratas especiales:</b> casi todas son comunes. Cada tanto aparece una del color de un elemento, y su mordida deja un efecto: 💧 el hielo te congela, 🔥 el fuego te quema unos segundos, 🟢 el veneno te saca vida un rato, ⚡ el rayo hace más lenta tu espada, 🌑 la oscuridad te ciega.</li><li><b>Ratas grandes y élite:</b> las grandes tienen el doble de vida y de daño. Las élite, con un aro rojo debajo, el triple.</li><li><b>Otros bichos:</b> 🦇 desde el minuto 1, murciélagos rápidos y frágiles que vuelan por encima de árboles y rocas; desde el 2, slimes que avanzan a saltos y aguantan más; desde el 3, mímicos: cofres con dientes, lentos, muy duros y que muerden fuerte.</li>',
                '<li><b>Objetivo:</b> sobreviví 15 minutos. Después llega el Paladín Titán ⚔️: vencelo para ganar. Si morís, la partida termina.</li>',
                '<li><b>Poderes del final:</b> desde la mitad de la partida (minuto 7 y medio), al subir de nivel te pueden ofrecer 🌩️ Rayo celestial (rayos que caen sobre los grupos más grandes) y 🗡️ Espadas radiantes (espadas de luz que giran a tu alrededor).</li>',
                '<li><b>Nueva partida+:</b> se desbloquea cuando ganás. Hordas más duras.</li>',
                '<li><b>Inventario 🎒:</b> con el master level (sube con la XP de cada partida, hasta el 1000) desbloqueás armaduras y las Wings of Paladin (master level 400, para volar). Dan un bono chico: lo que más pesa es lo que mejorás en el mapa.</li>',
                '<li><b>Opciones:</b> ⚙️ o <kbd>Esc</kbd> durante la partida la pausa y te deja ajustar el volumen de la música, el de los efectos y el idioma. En el menú, ⚙️ Opciones tiene el volumen, la pantalla completa y los FPS, y el idioma está a la vista.</li>',
                '<li><b>Créditos:</b> los autores de la música, los sonidos y los dibujos están en 🎖️ Créditos, en el menú.</li>',
            ].join(''),
            en: [
                '<li><b>Move:</b> arrows or WASD. On a phone, put your finger anywhere on the map and drag.</li>',
                '<li><b>Attack:</b> your sword swings by itself at the nearest enemy.</li>',
                '<li><b>Class skill:</b> <kbd>Space</kbd> or ⚡ when its bar is full.</li>',
                '<li><b>Roll:</b> <kbd>Shift</kbd> or 🌀. You can\'t be hurt while rolling. With 👖 Pants at Lv 5 it becomes a ⚡ lightning dash: you teleport ahead and hurt every rat in your path.</li>',
                '<li><b>Gear:</b> each level up, pick 1 of 3 pieces (<kbd>1</kbd>-<kbd>3</kbd>). Each one goes up to Lv 10. The Light bolt shoots by itself.</li>',
                '<li><b>Excellent ✦:</b> some sword hits are excellent: green number, much more damage. Very rarely a rat drops a piece of the Excellent set (Helm, Armor, Gloves, Pants, Boots) with its name on the ground: walk near it to pick it up. Each piece raises the excellent chance.</li>',
                '<li><b>Life 🍗:</b> it does not heal by itself. Only chicken legs heal you (+30% HP: 25% at once and the rest over 2 s): they are rare, show up in the field now and then or drop from a rat, a bit more often when your life is low.</li>',
                '<li><b>Map:</b> Meadows, a big field with trees and no edges: walk out one side and you come back on the other, like Pac-Man. The minimap (top right) shows where you are.</li>',
                '<li><b>Special rats:</b> most rats are plain. Now and then one shows up in an element\'s color, and its bite leaves an effect: 💧 ice freezes you, 🔥 fire burns for a few seconds, 🟢 poison drains your health for a while, ⚡ lightning slows your sword, 🌑 darkness blinds you.</li>',
                '<li><b>Big and elite rats:</b> big rats have double health and damage. Elite rats, with a red ring under them, have triple.</li>',
                '<li><b>Other creatures:</b> 🦇 from minute 1, fast, fragile bats that fly over trees and rocks; from minute 2, slimes that hop forward and take more hits; from minute 3, mimics: toothed chests, slow, very tough, with a hard bite.</li>',
                '<li><b>Goal:</b> survive 15 minutes. Then the Titan Paladin ⚔️ comes: beat it to win. If you die, the run ends.</li>',
                '<li><b>Late game powers:</b> from halfway through the run (minute 7.5), level ups can offer 🌩️ Heaven\'s Lightning (bolts strike the thickest packs) and 🗡️ Radiant Blades (swords of light circle you).</li>',
                '<li><b>New Game+:</b> unlocks when you win. Tougher hordes.</li>',
                '<li><b>Inventory 🎒:</b> Master level (it grows with the XP of every match, up to 1000) unlocks armor sets and the Wings of Paladin (Master level 400, to fly). They give a small bonus: what matters most is what you upgrade on the map.</li>',
                '<li><b>Options:</b> ⚙️ or <kbd>Esc</kbd> during a match pauses it and lets you set the music and effects volume and the language, In the menu, ⚙️ Options has the volume, fullscreen and FPS, and the language is in sight.</li>',
                '<li><b>Credits:</b> the authors of the music, sounds and art are in 🎖️ Credits, on the menu.</li>',
            ].join(''),
        },
        'howto.close': { es: '✕ Cerrar', en: '✕ Close' },
        'credits.title': { es: '🎖️ Créditos', en: '🎖️ Credits' },
        'credits.list': {
            es: [
                '<li><b>Titan Horde, un juego de</b> Andresoft Games.</li>',
                '<li><b>Paladín y Titán:</b> sprites del pack "2D HD Character Knight" de Small Scale Interactive (licencia comercial), modificados y recoloreados para el juego.</li>',
                '<li><b>Bichos:</b> ratas, murciélagos, slimes y mímicos del pack "Monsters Creatures Fantasy 2" de <a href="https://luizmelo.itch.io/" target="_blank" rel="noopener">luizmelo</a> (CC0).</li>',
                '<li><b>Música:</b> "<a href="https://peritune.com/blog/2018/01/26/prairie3/" target="_blank" rel="noopener">Prairie3</a>" de PeriTune, con licencia <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> (pasada a 128 kbps). "Epic", "Epic Battle", "BattleField4", "Crisis" y "Gothic Dark" de <a href="https://peritune.com/" target="_blank" rel="noopener">PeriTune</a>, del pack "<a href="https://peritune.itch.io/battle-tracks-jrpg-battle-music-collection" target="_blank" rel="noopener">Battle Tracks - JRPG Battle Music Collection</a>".</li>',
                '<li><b>Sonidos:</b> espada, armas, golpes, materiales y gemas de experiencia del "<a href="https://ci.itch.io/400-sounds-pack" target="_blank" rel="noopener">400 Sounds Pack</a>" de ci (CC0). "Level Up 08" de Universfield, en <a href="https://pixabay.com/" target="_blank" rel="noopener">Pixabay</a> (licencia de contenido de Pixabay).</li>',
                '<li><b>Voz de los titanes y del guardián divino:</b> Andrés Cabrera.</li>',
                '<li><b>Letra del juego:</b> fuente <a href="https://fonts.google.com/specimen/Press+Start+2P" target="_blank" rel="noopener">Press Start 2P</a>, de The Press Start 2P Project Authors (SIL Open Font License 1.1).</li>',
                '<li><b>Números de daño:</b> fuente <a href="https://fonts.google.com/specimen/Oswald" target="_blank" rel="noopener">Oswald</a>, de The Oswald Project Authors (SIL Open Font License 1.1).</li>',
                '<li><b>Letra en japonés:</b> <a href="https://fonts.google.com/specimen/DotGothic16" target="_blank" rel="noopener">DotGothic16</a>, de The DotGothic16 Project Authors (SIL Open Font License 1.1), recortada a los caracteres del juego.</li>',
                '<li>¡Gracias a todos por compartir su trabajo!</li>',
            ].join(''),
            en: [
                '<li><b>Titan Horde, a game by</b> Andresoft Games.</li>',
                '<li><b>Paladin and Titan:</b> sprites from the "2D HD Character Knight" pack by Small Scale Interactive (commercial license), modified and recolored for the game.</li>',
                '<li><b>Creatures:</b> rats, bats, slimes and mimics from the "Monsters Creatures Fantasy 2" pack by <a href="https://luizmelo.itch.io/" target="_blank" rel="noopener">luizmelo</a> (CC0).</li>',
                '<li><b>Music:</b> "<a href="https://peritune.com/blog/2018/01/26/prairie3/" target="_blank" rel="noopener">Prairie3</a>" by PeriTune, licensed under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> (converted to 128 kbps). "Epic", "Epic Battle", "BattleField4", "Crisis" and "Gothic Dark" by <a href="https://peritune.com/" target="_blank" rel="noopener">PeriTune</a>, from the "<a href="https://peritune.itch.io/battle-tracks-jrpg-battle-music-collection" target="_blank" rel="noopener">Battle Tracks - JRPG Battle Music Collection</a>" pack.</li>',
                '<li><b>Sounds:</b> sword, weapon, hit, material and XP gem sounds from the "<a href="https://ci.itch.io/400-sounds-pack" target="_blank" rel="noopener">400 Sounds Pack</a>" by ci (CC0). "Level Up 08" by Universfield, on <a href="https://pixabay.com/" target="_blank" rel="noopener">Pixabay</a> (Pixabay Content License).</li>',
                '<li><b>Voice of the titans and the divine guardian:</b> Andrés Cabrera.</li>',
                '<li><b>Game font:</b> <a href="https://fonts.google.com/specimen/Press+Start+2P" target="_blank" rel="noopener">Press Start 2P</a> font by The Press Start 2P Project Authors (SIL Open Font License 1.1).</li>',
                '<li><b>Damage numbers:</b> <a href="https://fonts.google.com/specimen/Oswald" target="_blank" rel="noopener">Oswald</a> font by The Oswald Project Authors (SIL Open Font License 1.1).</li>',
                '<li><b>Japanese text:</b> <a href="https://fonts.google.com/specimen/DotGothic16" target="_blank" rel="noopener">DotGothic16</a> font by The DotGothic16 Project Authors (SIL Open Font License 1.1), subset to the game\'s characters.</li>',
                '<li>Thanks to everyone for sharing their work!</li>',
            ].join(''),
        },
        'map.levelTest.aria': { es: 'Probar niveles de armadura', en: 'Try armor levels' },
        'map.levelDown.aria': { es: 'Armadura anterior', en: 'Previous armor' },
        'map.levelUp.aria': { es: 'Armadura siguiente', en: 'Next armor' },
        'map.armor': { es: 'Armadura', en: 'Armor' },
        'map.skip.aria': { es: 'Saltar al jefe', en: 'Skip to the boss' },
        'options.button': { es: '⚙️ Opciones', en: '⚙️ Options' },
        'options.button.aria': { es: 'Opciones (Esc)', en: 'Options (Esc)' },
        'menu.main': { es: 'Menú principal', en: 'Main menu' },
        'map.canvas.aria': { es: 'Mapa del juego', en: 'Game map' },
        'hud.time.aria': { es: 'Tiempo de partida', en: 'Match time' },
        'hud.kills.aria': { es: 'Ratas eliminadas', en: 'Rats defeated' },
        'hud.run.aria': { es: 'DPS, daño total y experiencia de la partida', en: 'Match DPS, total damage and experience' },
        'pick.title': { es: '¡Subiste de nivel! Elegí una', en: 'Level up! Pick one' },
        'pick.legend': { es: 'Cada pieza sube hasta Lv 10 · la espada pega sola', en: 'Each piece goes up to Lv 10 · the sword swings by itself' },
        'options.title': { es: 'Opciones', en: 'Options' },
        'nick.title': { es: '¿Cómo te llamás?', en: "What's your name?" },
        'nick.hint': { es: 'Elegí tu nickname: de 3 a 16 letras o números (también espacio, _, - y punto).', en: 'Pick a nickname: 3 to 16 letters or numbers (space, _, - and dot also work).' },
        'nick.aria': { es: 'Nickname', en: 'Nickname' },
        'nick.local': { es: '💾 Jugar local', en: '💾 Play locally' },
        'nick.online': { es: '☁️ Jugar online', en: '☁️ Play online' },
        'nick.online.desc': { es: 'Tu progreso guardado en la nube, con acceso a pueblos donde podés comunicarte con personas reales e intercambiar objetos. Proyecto pensado a futuro.', en: 'Your progress saved in the cloud, with access to towns where you can talk to real people and trade items. A project planned for the future.' },
        'nick.soon': { es: '🔒 Próximamente', en: '🔒 Coming soon' },
        'rank.title': { es: 'Ranking por país', en: 'Country ranking' },
        'rank.col': { es: 'DPS', en: 'DPS' },
        'rank.off': { es: 'Online deshabilitado por el momento', en: 'Online disabled for now' },
        'rank.aria': { es: 'Ranking de países por DPS', en: 'Country ranking by DPS' },
        'nick.save': { es: 'Listo', en: 'Done' },
        'nick.cancel': { es: 'Cancelar', en: 'Cancel' },
        'nick.note': { es: 'Se guarda solo en este navegador.', en: 'It is only saved in this browser.' },
        'inv.button': { es: '🎒 Inventario', en: '🎒 Inventory' },
        'skills.button': { es: '🌳 Habilidades', en: '🌳 Skills' },
        'skills.title': { es: '🌳 Árbol de habilidades', en: '🌳 Skill tree' },
        'skills.soon': { es: 'Próximamente', en: 'Coming soon' },
        'skills.note': { es: 'Todavía no está habilitado: nada de esto cambia el juego por ahora.', en: 'Not enabled yet: none of this changes the game for now.' },
        'skills.close': { es: '✕ Cerrar', en: '✕ Close' },
        'wiki.button': { es: '📖 Wiki', en: '📖 Wiki' },
        'wiki.title': { es: '📖 Wiki de personajes', en: '📖 Character wiki' },
        'inv.title': { es: '🎒 Inventario', en: '🎒 Inventory' },
        'inv.note': { es: 'Se desbloquea con el master level. El bono es chico: lo que más pesa es lo que mejorás en el mapa.', en: 'Unlocked with Master level. The bonus is small: what matters most is what you upgrade on the map.' },
        'inv.close': { es: '✕ Cerrar', en: '✕ Close' },
        'options.resume': { es: 'Seguir', en: 'Resume' },
        'options.legend': { es: 'El juego está en pausa · Esc para seguir', en: 'The game is paused · Esc to resume' },
        'end.victory': { es: '¡Victoria!', en: 'Victory!' },
        'end.again': { es: 'Reintentar', en: 'Try again' },
        'dpad.aria': { es: 'Controles de movimiento', en: 'Movement controls' },
        'dpad.up': { es: 'Arriba', en: 'Move up' },
        'dpad.left': { es: 'Izquierda', en: 'Move left' },
        'dpad.down': { es: 'Abajo', en: 'Move down' },
        'dpad.right': { es: 'Derecha', en: 'Move right' },
        'dpad.ult': { es: 'Habilidad de clase (Espacio)', en: 'Class skill (Space)' },
        'dpad.roll': { es: 'Rodada (Shift)', en: 'Roll (Shift)' },
        'xp.aria': { es: 'Experiencia', en: 'Experience' },
        'tips.aria': { es: 'Consejos', en: 'Tips' },
        'footer': { es: '© 2026 Andresoft Games', en: '© 2026 Andresoft Games' }, // Andres v0.27: firma de estudio con © (no ®: la marca no está registrada)
    }

    // el japonés de cada texto del HTML se suma a TEXT, así todo lo que recorre TEXT (por ejemplo el alto fijo de
    // los botones del menú) ve los tres idiomas
    for (const key of Object.keys(JA.text || {})) if (TEXT[key]) TEXT[key].ja = JA.text[key]

    const listeners = []
    const t = (key) => {
        const entry = TEXT[key]
        if (!entry) return key
        if (entry[lang] != null) return entry[lang]
        return lang === 'ja' ? entry.en ?? entry.es : entry.es
    }
    const L = (en, es, ja) => {
        if (lang === 'en') return en
        if (lang === 'ja') return ja ?? (JA.phrases && JA.phrases[en]) ?? en
        return es
    }

    /** Pone el idioma activo en todo lo que tiene data-i18n y marca el idioma elegido en los desplegables 🌐. */
    function apply(doc = root.document) {
        if (!doc || !doc.querySelectorAll) return
        if (doc.documentElement) doc.documentElement.lang = lang
        doc.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n) })
        doc.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml) })
        doc.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria)))
        doc.querySelectorAll('[data-i18n-content]').forEach((el) => el.setAttribute('content', t(el.dataset.i18nContent)))
        doc.querySelectorAll('[data-lang]').forEach((btn) => {
            const on = btn.dataset.lang === lang
            btn.classList.toggle('is-active', on)
            btn.setAttribute('aria-checked', String(on))
        })
        doc.querySelectorAll('[data-lang-current]').forEach((el) => { el.textContent = NAMES[lang] })
    }

    function set(next) {
        if (!LANGS.includes(next) || next === lang) return
        lang = next
        try { root.localStorage && root.localStorage.setItem(KEY, lang) } catch (e) { /* nada */ }
        apply()
        listeners.forEach((fn) => fn(lang))
    }

    root.I18n = {
        get lang() { return lang },
        LANGS,
        NAMES,
        get locale() { return LOCALES[lang] },
        TEXT,
        t,
        L,
        apply,
        set,
        browserLang,
        onChange: (fn) => listeners.push(fn),
    }
})(typeof globalThis !== 'undefined' ? globalThis : this)
