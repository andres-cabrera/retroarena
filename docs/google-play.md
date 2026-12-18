# Titan Horde en Google Play (prueba cerrada)

Todo lo que hace falta para subir Titan Horde a una prueba cerrada de Google Play. La app de Android es una
Trusted Web Activity (TWA): un envoltorio que abre https://andres-cabrera.com/titanhorde/ a pantalla completa,
sin barra del navegador. Cada deploy del juego llega solo a la app; solo hace falta subir un paquete nuevo si
cambia el ícono, el nombre o el paquete.

## Lo que ya está decidido y lo que falta

- **Nombre del paquete:** `com.andresoftgames.titanhorde` (Andres, con el nombre del estudio). No se puede
  cambiar nunca después de la primera subida. Está en `android/twa-manifest.json`.
- **Correo de contacto:** gamesandresoft@gmail.com (Andres). Va en la ficha de Play y ya está en la política
  de privacidad (`public/privacidad/index.html`).
- **Público:** en "Público objetivo" de Play Console. Si marcás menores de 13, Google pide más cosas (política
  para familias). Para empezar conviene 13+ o 16+.

## Paso a paso

1. **Cuenta de desarrollador** en https://play.google.com/console (pago único de 25 USD). Es cuenta personal,
   así que Google pide verificar identidad y, después, una prueba cerrada con al menos 12 testers durante 14 días
   seguidos antes de dejarte pedir producción.
2. **Crear la app** en Play Console: nombre "Titan Horde", tipo Juego, gratis.
3. **Generar el paquete (.aab).** Dos caminos, elegí uno:
   - **PWABuilder (el más simple):** entrá a https://www.pwabuilder.com, poné
     `https://andres-cabrera.com/titanhorde/`, elegí Android → "Google Play", y en las opciones copiá lo de
     `android/twa-manifest.json` (paquete, nombre, colores `#14060A`, pantalla completa, y la dirección de
     inicio `https://andres-cabrera.com/titanhorde/?app=android`, así el juego sabe que está en la app y no muestra
     "Comprar juego" ni la recarga de Titan Coins). Te baja un .zip con
     el `.aab`, una clave de firma y un `assetlinks.json` de ejemplo.
   - **Bubblewrap (línea de comandos):** con Node y Java instalados, en esta carpeta `android/`:
     `npx @bubblewrap/cli init --manifest https://andres-cabrera.com/titanhorde/manifest.webmanifest`
     (o usá el `twa-manifest.json` que ya está) y después `npx @bubblewrap/cli build`.
4. **La clave de subida.** Cualquiera de los dos caminos crea un archivo de clave (`.keystore`) con contraseña.
   - Guardalo fuera del repo, con copia en un lugar seguro (por ejemplo tu gestor de contraseñas o un
     pendrive). Si la perdés, Google la puede reemplazar, pero lleva trámite.
   - Nunca lo subas a GitHub: el `.gitignore` ya bloquea `*.keystore`, `*.jks`, `*.aab` y `*.apk`.
   - En Play Console dejá activada **"Firma de apps de Google Play"**: Google firma la app final con su propia
     clave y la tuya queda solo para subir paquetes.
5. **Subir el .aab** a Pruebas → Prueba cerrada → crear versión.
6. **Verificar el sitio (assetlinks).** En Play Console → Configuración → Integridad de la app → Firma de apps,
   copiá la **huella SHA-256 del certificado de la clave de firma de apps** (la de Google, no la tuya). Esa
   huella va en `/.well-known/assetlinks.json` del sitio principal (PR aparte en `andres-cabrera.github.io`,
   donde dice `REEMPLAZAR...`). Si tu clave de subida es distinta, podés poner las dos huellas en la lista.
   Sin este archivo la app igual abre, pero con una barra de navegador arriba.
7. **Completar la ficha** con los textos y las imágenes de abajo, la política de privacidad
   (`https://andres-cabrera.com/titanhorde/privacidad/`), la clasificación de contenido y la seguridad de los
   datos.
8. **Testers:** en la prueba cerrada armá una lista de correos (cuentas de Google) con al menos 12 personas y
   pasales el enlace de inscripción. Tienen que quedar inscriptas 14 días seguidos.

## Seguridad de los datos (formulario de Play)

- ¿La app recopila o comparte datos de usuario? **No.** El apodo, el progreso y las opciones se guardan solo en
  el aparato y nunca se envían.
- Ojo: la letra del título se baja de Google Fonts (Google recibe la IP al pedirla). Lo más limpio es servirla
  desde el propio sitio, como ya se hace con las otras letras; queda propuesto para la v0.32.

## Clasificación de contenido (cuestionario IARC)

Respuestas esperables: violencia de fantasía contra criaturas (ratas, murciélagos, slimes, mímicos y titanes),
sin sangre realista, sin lenguaje fuerte, sin contenido sexual, sin apuestas, sin compras, sin chat ni
contenido de otros usuarios. Lo esperable es una clasificación para todo público o 7+.

## Textos de la ficha

**Nombre:** Titan Horde (máx. 30)

### Español (es-419)

**Descripción breve** (máx. 80):
Sobreviví 15 minutos a la horda de ratas y vencé al Paladín Titán.

**Descripción completa:**
Titan Horde es un juego de acción retro en pixel art. Sos un paladín en medio de las Praderas y la horda no
para de llegar: ratas, murciélagos, slimes y mímicos te rodean cada vez más rápido. Aguantá 15 minutos y
enfrentá al Paladín Titán.

Cómo se juega
• Te movés y la espada ataca sola a la rata más cercana.
• Juntá gemas de experiencia para subir de nivel.
• En cada nivel elegís una mejora en un pergamino: espada, rayo de luz, escudo, casco, armadura, guantes,
pantalón o botas. Cada pieza sube hasta el nivel 10 y desde el 5 muestra efectos nuevos.
• Cuando la barra está llena, la habilidad de clase llama al guardián divino.
• Rodá para salir de un montón de ratas. Con el pantalón al máximo, la rodada se vuelve un rayo.
• Las ratas de colores congelan, queman o envenenan. Los pollos curan.
• Al minuto 15 llega el jefe.

Más
• Modo AFK: tu caballero juega solo y suma experiencia de Master Level. Hay cuatro niveles de pericia, de
Novato a Experto.
• Demo: mirá al paladín con todo al máximo en el Abismo, entre invasiones de titanes.
• Master Level del 1 al 1000 e inventario con armaduras y alas.
• En español, inglés y japonés.
• Sin anuncios y sin compras.

Es una versión alfa: el juego cambia seguido y tus comentarios ayudan.

### English (en-US)

**Short description** (max. 80):
Survive 15 minutes of the rat horde and defeat the Titan Paladin.

**Full description:**
Titan Horde is a retro pixel-art action game. You are a paladin in the middle of the Meadows and the horde
never stops: rats, bats, slimes and mimics close in faster and faster. Hold out for 15 minutes and face the
Titan Paladin.

How to play
• You move and your sword strikes the nearest rat on its own.
• Collect experience gems to level up.
• Each level you pick an upgrade on a scroll: sword, light bolt, shield, helmet, armor, gloves, pants or boots.
Every piece goes up to level 10 and shows new effects from level 5.
• When the bar is full, the class skill calls the divine guardian.
• Roll to get out of a pile of rats. With maxed pants, the roll becomes a lightning dash.
• Colored rats freeze, burn or poison you. Chicken legs heal.
• At minute 15, the boss arrives.

More
• AFK mode: your knight plays on its own and earns Master Level XP. Four skill ranks, from Novice to Expert.
• Demo: watch the paladin fully maxed out in the Abyss, through titan invasions.
• Master Level from 1 to 1000 and an inventory with armors and wings.
• In English, Spanish and Japanese.
• No ads and no purchases.

This is an alpha version: the game changes often and your feedback helps.

## Imágenes

En `store/`:

| Archivo | Para qué | Tamaño |
| --- | --- | --- |
| `icon-512.png` | Ícono de la app | 512 × 512 |
| `feature-1024x500.png` | Gráfico de la ficha | 1024 × 500 |
| `phone-1-lobby.png`, `phone-2-praderas.png`, `phone-3-mejora.png`, `phone-4-demo.png` | Capturas de teléfono (Play pide de 2 a 8) | 1000 × 1778 (9:16) |

Todo sale del arte propio del juego. Las capturas están en inglés y con el apodo de prueba "Tester"; si querés
unas en español para la ficha en español, se sacan igual.
