// arena-worker.js (v0.31, rendimiento): arma los cuadros de una arena (Praderas, Abismo) en segundo plano, con
// el mismo arena-art.js, así el juego no se congela al dibujarlos. En la compu tarda cerca de 1 s por mapa y en
// el celular varios: antes eso pasaba en el hilo del juego al abrir "Elegí el nivel" o al empezar la partida.
'use strict'
importScripts('./arena-art.js?v=031')
self.onmessage = (e) => {
    const { grid, theme, lights, wrap, frames } = e.data
    for (let phase = 0; phase < frames; phase++) {
        const art = self.ArenaArt.render(grid, phase, theme, { lights, wrap })
        const buf = art.data.buffer
        self.postMessage({ phase, width: art.width, height: art.height, data: buf }, [buf])
    }
}
