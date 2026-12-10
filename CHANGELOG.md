# Changelog

## 0.6.11

- Despliegue: se deshace que 0.6.10 pusiera `/musica/` en todo build de producción, porque la app de escritorio (Tauri) también compila con `ng build` y necesita `<base href="/">`. Ahora `/musica/` solo lo pone la configuración `server`: `npm run build:server` compila para el mini PC y comprueba el `index.html` con `scripts/ci/check-base-href.mjs`. `npm run build` vuelve a salir con `<base href="/">`.

## 0.6.10

- Despliegue: el build de producción pone siempre `<base href="/musica/">` (`baseHref` en `angular.json`), así que ya no hay que acordarse de `--base-href /musica/`. Al final de `npm run build` se ejecuta `scripts/ci/check-base-href.mjs`, que falla si el `index.html` generado no apunta a `/musica/` o carga archivos desde la raíz. Antes de copiar la web al mini PC, comprobar también el `index.html` que se va a copiar con `npm run check:base-href -- <ruta>`. La pantalla en negro del 10 dic (0.6.9) salió de un build sin ese `--base-href`.

## 0.6.9

- Arreglado: carátulas que no salían en el reproductor (barra inferior y reproductor ampliado). La miniatura de la barra pedía la imagen con la dirección mal formada (`?size=512?size=128`), el servidor respondía 400 y la app daba la carátula por inexistente para esa canción, también en la vista ampliada, donde se quedaba el dibujo con las iniciales. Ahora cada imagen lleva un solo `size`. Las listas, playlists y la carátula de la pantalla de bloqueo ya funcionaban.
- Errores de reproducción: ahora se registran con el código real del navegador (`MediaError`: 2 red, 3 descodificación, 4 formato o fichero no disponible), la canción, la dirección del audio sin parámetros, la posición, el estado de red y de la pestaña. Salen en la consola (`[audio] playback error`) y se guardan las últimas 50 en el navegador (`localStorage`, clave `audio-playback-errors`). El aviso muestra el código, por ejemplo «No se pudo reproducir esta canción. (código 2)».
- Si el navegador corta la descarga (red o descodificación), la app recarga la misma canción desde donde iba, hasta 2 veces, antes de saltar a la siguiente. El aviso se quita solo cuando vuelve a sonar. Un `play()` cancelado por una carga nueva (`AbortError`) ya no se cuenta como fallo.

## 0.6.8

- Archivar canciones en revisión: «Archivar» / «Quitar del archivo» en el menú de cada canción. Siguen en la biblioteca, marcadas, pero no entran en las colas al pulsar una canción, en «Aleatorio», en las estanterías de Inicio ni con el botón de reproducir de una playlist; la que se pulsa a propósito sí suena. Requiere backend 0.5.8.
- Reproductor: el botón de detener pasa junto a los controles, y el volumen del reproductor ampliado se abre desde el altavoz. Los asas para reordenar una playlist solo salen al editarla. Las estanterías se pueden arrastrar con el ratón (directiva drag-scroll).

## 0.6.7

- Volumen en el reproductor ampliado: deslizador, porcentaje y botón de silencio, sincronizados con la barra inferior y guardados en el navegador. Silenciar recuerda el nivel anterior y lo recupera al volver a activar el sonido. En iPhone/iPad no aparece, porque iOS no deja cambiar el volumen desde la web. En escritorio, el icono del altavoz de la barra también silencia.
- «Reproduciendo desde» con colas guardadas antes de 0.6.6: no tenían origen y solo se veía «Reproduciendo». Ahora, si la cola restaurada es exactamente toda la biblioteca, se muestra «Biblioteca»; si no, se deja sin nombre en lugar de inventarlo. Cualquier cola nueva guarda su origen, también en aleatorio.
- Aviso «Hay una versión nueva de la app · Recargar»: una pestaña que se deja abierta sigue ejecutando la versión con la que se cargó. Ahora comprueba cada 10 minutos, y al volver a la pestaña, si hay una versión desplegada más nueva.
- Arreglado: con una cola larga en aleatorio, el panel de la cola aparecía vacío al abrir el reproductor (la lista virtual no se desplazaba hasta la canción actual).
- La etiqueta larga de «Reproduciendo desde» ya no se monta sobre los iconos en el móvil.

## 0.6.6

- «Reproduciendo desde»: la cola recuerda de dónde salió (playlist, artista, búsqueda, filtro, estantería de Inicio, ranking de Estadísticas o biblioteca). En el reproductor ampliado, en lugar de «Reproduciendo» se ve «REPRODUCIENDO DESDE PLAYLIST» y el nombre en negrita; al pulsarlo se cierra el reproductor y se abre esa vista.
- La cola muestra «Siguiente desde: …» (también se puede pulsar) y, en escritorio ancho (≥ 1200 px), la barra inferior lleva una pastilla «Desde …».
- El origen se guarda con la cola, así que sigue ahí al recargar. «Añadir a la cola» y «Reproducir a continuación» lo mantienen; empezar una sola canción, «Vaciar cola» o quedarse sin cola lo quitan.
- Arreglado: el botón «Vaciar cola» se estiraba y perdía su forma de pastilla.
- Presupuesto de tamaño inicial: aviso a 560 kB (antes 500 kB).

## 0.6.5

- «Escuchado hace poco» y «Lo que más escuchas» en Inicio usan las estadísticas del servidor (escuchas de todos los dispositivos): `GET /stats/recent` y el ranking de canciones. Lo que suena en este dispositivo desde que se abrió la app sale primero aunque aún no cuente. Si el servidor no responde o aún no tiene datos (menos de 3 canciones con 2+ escuchas), se usa el historial local como antes. Se refresca al volver a Inicio, como mucho una vez por minuto.
- Estadísticas: pulsar una canción del ranking la reproduce con el resto del ranking en cola (antes solo filtraba la biblioteca). Si la canción ya no está en el catálogo, se mantiene el filtro.
- El ranking indica «N escuchas» en vez de solo el número.
- Requiere backend 0.5.7.

## 0.6.4 — 2026-12-01

- Con «Reproduciendo» abierto, pulsar cualquier entrada de la barra lateral (o de la barra inferior en el móvil), por ejemplo una playlist, cierra «Reproduciendo» y muestra lo pulsado, igual que la flecha.
- «Igualar volumen» (activado por defecto): con el volumen medido por el backend 0.5.6, las canciones que suenan más fuerte se bajan al nivel de referencia. Solo baja, nunca sube, así que no satura; las que aún no están medidas suenan tal cual. No modifica los archivos.
- Ajustes de sonido en «Más» (y «Ajustes» en la barra lateral del escritorio): interruptor, nivel de referencia (−20 a −10 LUFS, por defecto −16), ganancia extra (−6 a +6 dB), «Restablecer», cuántas canciones están medidas y el ajuste de la canción actual. Se guarda en cada dispositivo y se aplica al momento.

## 0.6.3 — 2026-12-01

- Estadísticas: con la pantalla bloqueada o la pestaña en segundo plano el navegador manda la posición cada varios segundos, y esos saltos se tomaban por «adelantar» y no sumaban. Ahora cuenta el avance que el tiempo real explica; un salto más rápido que el reloj sigue sin contar.
- La escucha en curso se envía también al ocultar la página (cambiar de app o bloquear), no solo al cerrarla; con backend 0.5.5 el envío definitivo amplía ese parcial.

## 0.6.2 — 2026-12-01

- «Inicio» en lo alto de Biblioteca: accesos rápidos a «Me gusta» y tus listas más grandes, «Escuchado hace poco», «Lo que más escuchas» (según lo reproducido en este dispositivo) y «Añadido recientemente». Se puede ocultar y se recuerda.
- Escuchar sin conexión: en el menú de una playlist, «Descargar sin conexión» guarda sus canciones en el dispositivo (Cache Storage) y el service worker las reproduce sin red, con avance/retroceso. «Quitar descargas» y, en «Más», el espacio usado y «Borrar descargas de este dispositivo» (solo borra la copia local). La app guarda también la última copia de la biblioteca para abrirse sin red.
- El navegador solo permite esto con HTTPS o localhost: por http:// en la LAN queda desactivado y la app explica por qué.

## 0.6.1 — 2026-12-01

- «Buscar» separado de «Biblioteca»: caja de búsqueda propia (no comparte texto ni filtros con la biblioteca), búsquedas recientes (hasta 8, con «Borrar») y resultados agrupados en Playlists, Artistas y Canciones. Búsqueda local sin acentos y por varias palabras; primero los títulos que empiezan por lo escrito.
- Los filtros (etiquetas, género, año…) viven solo en «Biblioteca»; tocar una etiqueta abre la biblioteca filtrada.
- Móvil: en el mini reproductor, deslizar a izquierda/derecha pasa a la siguiente/anterior canción; asa visual para cerrar «Reproduciendo» deslizando hacia abajo; márgenes seguros laterales en horizontal.

## 0.6.0

Revisión de la organización de la interfaz en escritorio y móvil.

- Navegación: «Biblioteca», «Buscar», «Playlists» y «Artistas» como secciones principales. En escritorio la barra lateral lleva iconos, un bloque secundario (Estadísticas, Etiquetas) y el encabezado «Tus playlists»; el formulario «Nueva lista» es compacto. En móvil la pestaña «Etiquetas» pasa a «Más» (Estadísticas, Etiquetas, Subir música) y se quita la tarjeta de Estadísticas de la Biblioteca.
- Filtros plegados también en escritorio: la lista empieza arriba y los filtros se abren con «Filtros».
- «Reproduciendo»: la carátula grande vuelve a ser cuadrada (antes se aplastaba en una franja). En escritorio, carátula y controles a la izquierda y la cola como panel lateral; en móvil, deslizar hacia arriba el mini reproductor lo abre y deslizar hacia abajo lo cierra.
- Barra de escritorio: corazón «Me gusta», botón de cola con contador y control de volumen (se recuerda).
- Artistas: filas más compactas con «Etiquetas» a la derecha y orden A–Z que salta emojis y símbolos iniciales (los nombres sin letras van al final).

## 0.5.7

- Biblioteca: las canciones con la etiqueta «Sesión DJ» o «Recopilación» (archivos largos) no salen en la lista normal ni en «Aleatorio» de la Biblioteca. Un botón «Ver N sesiones y recopilaciones» las muestra (se recuerda en el navegador). Si filtras o buscas (por ejemplo por esa etiqueta) salen siempre.

## 0.5.6

- Biblioteca: selector «Ordenar» (añadidas primero —por defecto, como antes—, añadidas recientemente, título A–Z, artista A–Z). Ignora mayúsculas, tildes y signos; los números van en orden natural; títulos sin letras al final. Se recuerda en el navegador.
- Cola: botón «Vaciar cola» (deja solo la canción actual).
- Atajos de teclado en escritorio (no actúan mientras escribes): Espacio reproduce/pausa, Mayús+→ / Mayús+← siguiente/anterior, Esc cierra «Reproduciendo».

## 0.5.5

- «Me gusta» como en Spotify: corazón en la vista «Reproduciendo» y opción «Añadir a Me gusta» / «Quitar de Me gusta» en el menú de cada canción. Usa la playlist llamada «Me gusta» (la crea con el primer me gusta si no existe) y refresca los contadores de playlists. Funciona con el backend 0.5.x tal cual.

## 0.5.4

- Las playlists muestran como portada la carátula de su primera canción (`coverAudioId`, backend 0.5.4), en la lista y en la cabecera. Si no tiene, se queda la generada.
- Filas más compactas en el móvil: no se repite como chip ni como álbum lo que ya dice la fila (el álbum de un single que se llama igual que la canción, o el nombre del artista). Los datos no cambian.

## 0.5.3

- Al recargar la página (el móvil suele descartar pestañas en segundo plano) vuelve la última cola, la canción, el punto donde ibas y el aleatorio/repetición. Queda en pausa: no empieza a sonar sola. Se guarda en `localStorage` (`audio-streaming.player-session.v1`) cada pocos segundos y al cerrar la página; las canciones que ya no estén en la biblioteca se quitan.
- Temporizador para dormir en la vista «Reproduciendo» (icono de luna): 15, 30 o 60 minutos, o al acabar la canción. Muestra los minutos que quedan.
- La cola permite quitar canciones con la ✕ de cada fila (salvo la que suena).

## 0.5.2

- Menú de cada canción: «Reproducir a continuación» y «Añadir a la cola», también con el aleatorio activado. Si no suena nada, empieza a sonar. Aviso breve al hacerlo.
- Las listas muestran la carátula real en miniatura (`GET /audios/{id}/cover?size=96`, backend 0.5.2); la barra pequeña usa `size=128` y la pantalla de bloqueo `size=512`.
- Si el álbum guardado es solo un enlace (p. ej. `youtube.com/watch?v=…` de las descargas), no se muestra como álbum ni como chip. El dato no se modifica.

## 0.5.1

- Carátulas: el reproductor (barra, vista completa y controles de la pantalla de bloqueo) muestra la portada incrustada en el fichero desde `GET /audios/{id}/cover`. Si la canción no tiene, se queda la portada generada.
- Si una canción no se puede cargar (fichero ausente o ilegible), salta sola a la siguiente. Tras 3 fallos seguidos se para y muestra el error, para no recorrer la cola entera si el servidor está caído.
- `config.json` acepta `apiPort`: con `apiUrl` vacío usa el host de la página en ese puerto. Ya no hace falta recompilar con otro puerto por defecto.

## 0.5.0

- El reproductor cuenta el tiempo realmente escuchado (una pausa o un salto hacia delante no suman) y envía la escucha al terminar, al cambiar de canción o al cerrar la página.
- Si el API no responde, el evento queda en una cola local y se reintenta. El `clientEventId` evita contarlo dos veces. Una escucha de 0 s no se envía.
- Pantalla de estadísticas: periodo, resumen, línea temporal y rankings de canciones, artistas, etiquetas y playlists. Se abre desde Inicio y desde el menú lateral, sin una sexta pestaña.

## 0.4.2

- Pulido visual: chips del buscador con el valor en texto legible y el tipo como etiqueta, input en su propia línea, autocompletado con la misma tipografía y etiquetas derivadas completas en el editor.
- La pestaña inferior dice Etiquetas. La clave de un tipo propio se genera desde el nombre y queda en opciones avanzadas.
- `GET /tags` puede traer `type` como objeto `{ id, key, name, system }`. La vista agrupa por `type.key` y no pinta de golpe los miles de etiquetas de género, álbum o año.
- Los títulos, artistas y etiquetas largos se recortan a una o dos líneas. El texto completo queda en el tooltip y los botones no se salen de la pantalla.

## 0.4.1

- Buscador unificado con prefijos (`artista:`, `género:`, `álbum:`, `año:`, `idioma:`, `playlist:`, la clave de un tipo propio y `#etiqueta`), autocompletado agrupado por tipo y chips de color.
- Esos filtros viajan en la query (`f`) y se combinan con la búsqueda, el aleatorio y los filtros de 0.4.0.
- Editor de etiquetas agrupado por tipo. Género, álbum y año se ven y no se pueden cambiar.
- Vista de etiquetas por tipos, con candado en los de sistema y alta, renombre y borrado (con confirmación) de los propios.

## 0.4.0

- Filtros combinados de título, artista y etiquetas, chips, query string y reproducción aleatoria.
- Vistas de artistas y de etiquetas.

## 0.3.0

- Título secundario, catálogo de artistas y etiquetas en canciones, artistas y listas.

## 0.2.0

- Biblioteca, listas, subida y reproductor en el móvil.
