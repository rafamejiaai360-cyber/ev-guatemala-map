# Videos con Remotion (motor actual, dic 2026)

Reemplaza a `marketing/video-kit/` para videos nuevos (el kit viejo sigue
funcionando). Usa el **mismo `video.json`** de `marketing/videos/<nombre>/`,
con más calidad: 60 cuadros por segundo, cuadros sin pérdida (PNG) y H.264
CRF 16, teléfono realista con giro 3D leve y reflejo, luz de fondo en
movimiento, títulos con resorte y brillo en la palabra verde, contornos que
se dibujan solos, notificación en el gancho y código QR en el cierre.

## Uso

```bash
cd marketing/remotion
npm install                                  # una vez
node render.mjs comunidad-whatsapp --stills  # un cuadro por escena → out/<nombre>-stills/
node render.mjs comunidad-whatsapp           # MP4 → marketing/videos/<nombre>/<nombre>.mp4 (~5 min)
node render.mjs sync && npx remotion studio  # vista previa interactiva
```

El MP4 no se sube al repositorio (se le manda a Rafa).

## Campos nuevos de video.json

- Escena `hook`: `"notify": { "t0": 2.1, "title": "Nueva estación en el mapa", "text": "…" }`
  → notificación del teléfono que baja entre el título y el carro.
- Escena `outro`: `"qrUrl": "https://www.movilidadelectricagt.com/comunidad/video"`
  → código QR en el cierre (el origen `video` cuenta los clics en el panel).

## Notas técnicas

- Render con `--gl=angle` (ya en `render.mjs`): con el modo gráfico por
  defecto, Chrome a veces repetía el título en mosaico en escenas con el
  teléfono en 3D.
- Audio (ElevenLabs, dic 2026): voz por escena (`"voice": "voz/v1.mp3",
  "voiceAt": 0.4`, archivos en `marketing/videos/<nombre>/voz/`), música en
  `public/sfx/<music>` (campo `"music"` del video.json) que baja sola cuando
  habla la voz, y efectos en `public/sfx/` (whoosh, tap, swish, pop, notify,
  chime). `render.mjs` los mezcla con ffmpeg. Sin voz ni música, usa
  `../video-kit/audio.py`. Voz usada: "Rodrigo Zabú" (latinoamericana).
  Los tiempos de las escenas se ajustan a lo que dura cada frase.
- Gancho: `"type": "hook"` dibuja un mapa nocturno con estaciones y un pin
  "NUEVA" que cae en `"pinAt"` (s). El carro del kit viejo ya no se usa.
- Capas con `"anim": "none"` o repetidas de la escena anterior se muestran
  sin fundido (así el chat no parpadea entre escenas).
- Sin giros 3D en el teléfono: Chrome dibujaba bloques grises y perdía capas.
- Licencia de Remotion: gratis para personas y empresas de hasta 3
  empleados (https://www.remotion.dev/docs/license).

## Más opciones (18 dic 2026)

- Gancho de viaje: en la escena `hook`, `"trip": { "from": "Ciudad de Guatemala", "to": "Xela", "startPct": 45, "chargeTo": 80, "endPct": 17, "chargeLabel": "Carga 20 min", "arriveLabel": "Llegas con 17%", "routeAt": 0.45, "chargeAt": 1.9, "departAt": 3.3, "arriveAt": 5.3 }` reemplaza el mapa con pin "NUEVA" (`TripHook` en `BrandVideo.tsx`).
- Efectos sueltos en cualquier escena: `"sfx": [{ "t": 1.9, "type": "pop" }]` (tipos: whoosh, tap, swish, pop, notify, success, chime).
- Texto bajo el QR del cierre: `"qrLabel"` (por defecto "Escanea para unirte").
- Música propia por video: `"music": "music-<video>.mp3"` en `public/sfx/`.

## Subir de nivel (18 dic 2026, segunda pasada)

- **Subtítulos palabra por palabra**, automáticos: si junto a `voz/vN.mp3` existe `voz/vN.words.json` (`[{"w","s","e"}]`, tiempos que ElevenLabs entrega al generar la voz), `render.mjs` los carga y el motor los muestra abajo, con la palabra que suena en verde. Las líneas nunca terminan en "de", "y", "con"… Se apagan por escena con `"captions": false` (el cierre ya muestra la dirección) o en todo el video con `"captions": false` arriba.
- **Video de fondo (B-roll)** en cualquier escena: `"bg": { "src": "broll/carretera.mp4", "until": 2.5, "dim": 0.12 }` (fuerte hasta `until`, luego queda tenue). Va en `marketing/videos/<video>/broll/`. Se genera con ElevenLabs (Seedance 2.5, 9:16, sin audio) y se escala a 1080×1920 a 60 cps con ffmpeg.
- **Efectos propios**: cualquier `public/sfx/<nombre>.mp3` se usa con `"sfx": [{ "t": 4.3, "type": "<nombre>" }]` (p. ej. `charge`, sonido de conectar el cargador hecho con ElevenLabs).

## Más movimiento (18 dic 2026, versión 3 del video del planificador)

- **Escena `"type": "chart"`**: gráfica de batería animada (contador de % y km, línea que se dibuja, salto de carga con rayo, reserva, relieve del camino de fondo). Datos en `"chart"`: `totalKm`, `pts` ([km, %]; la carga es un salto en el mismo km), `elev` (alturas a lo largo del camino), `reserve`, etiquetas y tiempos `drawAt`/`chargeAt`/`chargeEnd`/`arriveAt` (ajustarlos a las palabras de la voz).
- **Tarjetas flotantes** fuera del teléfono: `"callouts": [{ "t0", "t1"?, "x", "y", "align": "left|right|center", "icon": "check|bolt|pin|car|star|phone|user", "text" }]` en coordenadas del video (1080×1920). Sirven para resaltar el dato clave de cada pantalla ("Llegas con 17%").
- **Cambio de pantalla deslizándose**: entre dos escenas de teléfono la captura nueva entra desde la derecha como en la app (`"swipe": false` en la escena para volver al fundido).
