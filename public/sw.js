// Service worker de Titan Horde (antes RetroArena): hace que el juego se pueda instalar como app ("Agregar a pantalla
// principal" en Chrome) y que abra aunque no haya red. Siempre va primero a la red, así cada deploy
// se ve enseguida y nunca queda una versión vieja; la copia guardada solo se usa sin conexión.
// Solo atiende pedidos de su carpeta (/titanhorde/): no toca el sitio principal.
const CACHE = 'titanhorde-v1'

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('titanhorde-') || k.startsWith('retroarena-')) && k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim()),
    )
})

self.addEventListener('fetch', (event) => {
    const req = event.request
    if (req.method !== 'GET' || req.headers.has('range')) return // la música en <audio> pide por partes: que vaya directo
    const url = new URL(req.url)
    const scope = new URL(self.registration.scope)
    if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
    const key = url.origin + url.pathname // una copia por archivo, sin el ?v= de cada versión
    event.respondWith(
        fetch(req)
            .then((res) => {
                if (res.ok && res.type === 'basic') {
                    const copy = res.clone()
                    caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {})
                }
                return res
            })
            .catch(() =>
                caches.match(key).then((hit) => hit || (req.mode === 'navigate' ? caches.match(scope.href) : undefined)).then((hit) => hit || Response.error()),
            ),
    )
})
