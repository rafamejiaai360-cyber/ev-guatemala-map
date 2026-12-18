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
