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
- Audio: hoy lo sintetiza `../video-kit/audio.py` (sin derechos de terceros).
  Si hay pistas de ElevenLabs (música/efectos), se ponen en
  `public/sfx/` y se mezclan en `BrandVideo.tsx`.
- Licencia de Remotion: gratis para personas y empresas de hasta 3
  empleados (https://www.remotion.dev/docs/license).
