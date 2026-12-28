---
name: videos-marca
description: Hacer videos o imágenes de EV Guatemala (novedades, tutoriales, promos, portadas, reels) con el método y estilo oficial de la marca (Remotion + voz, música y efectos de ElevenLabs). Usar cuando Rafa pida un video, motion graphics, reel, animación, portada o imagen para redes sobre la app.
---

# Videos e imágenes de EV Guatemala

Método vigente desde el 6 dic 2026, cuando Rafa aprobó guardarlo para todos
los videos nuevos. Rafa pidió **subir la calidad al máximo** y permite cambiar
el estilo si con eso mejora. Cada mejora que funcione se guarda aquí y en el
motor, no solo en un video.

## Base

1. Leer `marketing/estilo-videos.md` (colores, letra, estructura, audio y
   dominio) y `marketing/remotion/README.md` (cómo funciona el motor).
2. Motor: `marketing/remotion/` (Remotion, 60 cps, 1080×1920). El
   `marketing/video-kit/` viejo queda solo de respaldo.
3. Cada video nuevo va en `marketing/videos/<nombre>/`, con estas piezas:
   - `video.json`, con las escenas;
   - `img/`, con capturas **reales** de la app;
   - `voz/`, con las frases de la voz en off.

   El ejemplo de referencia es `marketing/videos/comunidad-whatsapp/` (la
   versión 3, que es la mejor hasta hoy).

## Historia

- El orden es **gancho → pasos → confianza → cierre**, en unos 35–45 s.
- **Gancho**: una animación propia, como el mapa con un pin nuevo
  (`MapHook`) más una notificación (`notify`). No usar dibujos que se puedan
  leer mal: el carro de una versión anterior "parecía ir hacia atrás".
- **Pasos**: pantallas reales dentro del teléfono, con un toque visible y
  el elemento resaltado.
- **Confianza**: privacidad o algo que tranquilice al usuario.
- **Cierre**: el logo, un QR (`qrUrl`) que lleve a
  `www.movilidadelectricagt.com/...` y la dirección escrita.
- Solo afirmar lo que la app hace de verdad; revisarlo en `CLAUDE.md`.

## Audio (ElevenLabs)

- **Voz en off**:
  - Usar la voz Rodrigo Zabú (`1p905cdbJ1e1JQxhFTGJ`, modelo `eleven_v4`),
    con una frase corta por escena.
  - Escribir el dominio como se pronuncia: "movilidad eléctrica G T punto com".
  - Bajar cada archivo a `voz/vN.mp3` y fijarlo en la escena con
    `voice`/`voiceAt`.
  - Medir cuánto dura cada frase y darle a la escena **esa duración más
    0,6–1 s** de aire.
- **Música**: modelo `eleven_music_v2_5` con **instrumental: true** (la
  primera vez salió con letra) y la duración exacta del video. Se baja sola
  mientras habla la voz (ducking) y se guarda en `public/sfx/music.mp3`, o en
  el archivo que diga `video.json` → `music`.
- **Efectos**: ya están en `public/sfx/` (`whoosh`, `tap`, `notify`, `chime`,
  `swish`, `pop`). Reutilizarlos y solo crear nuevos si hace falta.
- **Descargas**: el host `elevenlabsusercontent.com` ya está permitido en el
  ambiente.
- El volumen final lo normaliza `render.mjs` (−15 LUFS).

## Render y revisión (obligatorio antes de mandarlo)

1. `cd marketing/remotion && npm install` (solo la primera vez).
2. Correr `node render.mjs <nombre> --stills` y revisar las imágenes:
   - títulos de máximo 2 líneas;
   - nada tapado;
   - la burbuja o el elemento que se menciona tiene que estar dentro del
     encuadre.
3. Correr `node render.mjs <nombre>` para el render final; el resultado sale
   en `marketing/videos/<nombre>/<nombre>.mp4`.
4. Revisar el MP4 con hojas de cuadros (1–2 por segundo, y 6 por segundo
   alrededor de cada cambio de escena) en busca de parpadeos, bloques grises,
   saltos del brillo de fondo y textos cortados.

## Mejoras del motor (18 dic 2026)

- Gancho `"trip"` (ruta + parada de carga + batería que sube y baja) para
  videos de viajes; `"sfx"` por escena; `"qrLabel"` en el cierre. Detalle en
  `marketing/remotion/README.md`.
- Para que las capturas muestren datos reales, servir `/api/stations` con
  las estaciones públicas de D1 (consulta MCP) en vez de la semilla.

## Versión 4 (18 dic 2026)

- **Subtítulos**: guardar los tiempos por palabra que devuelve ElevenLabs en
  `voz/vN.words.json`; el motor los muestra solo. `"captions": false` en el
  cierre.
- **Apertura con toma real** (`"bg"` en la escena hook): un clip de 5 s con
  `creative_generate_video` (bytedance-seedance-v2.5, 9:16, 720p,
  generate_audio false, prompt con "no logos, no text, no people"). Revisar
  el clip (hoja de cuadros) antes de usarlo. Pedir permiso a Rafa antes de
  generar más de uno: cada clip gasta ≈ 11 % de los créditos del mes.
- **Efectos propios** con `eleven_text_to_sound_v3` → `public/sfx/<nombre>.mp3`
  (normalizar con `loudnorm=I=-18:TP=-2`).
- Revisar siempre saldo con `account_get_usage` y costo con `estimate_only`.

## Movimiento (18 dic 2026, Rafa: "un poco más dinámico y animado")

- Cada pantalla lleva su **tarjeta flotante** (`callouts`) con el dato clave,
  y al menos un acercamiento de cámara (punch-in) en las escenas largas.
- Las capturas cambian **deslizándose** (por defecto en el motor).
- Si una captura es difícil de leer (gráficas, tablas), mejor **recrearla
  como animación propia** (escena `chart`) con los mismos datos reales.
- Lo que dice la voz tiene que coincidir con lo que se ve en ese momento
  (Rafa notó que "subidas y bajadas" no se veía en la gráfica): ordenar la
  frase en el mismo orden que la animación.
- Cerrar invitando a **crear cuenta gratis** (beneficio real: el auto y las
  estaciones guardadas viajan con la cuenta).

## Lecciones aprendidas (no repetir)

- **No usar perspectiva 3D** en el teléfono: deja bloques grises en
  Chromium. Usar flotación suave y escala.
- **Parpadeo entre escenas**: lo que sigue en pantalla de una escena a la
  otra se dibuja **sin animar de nuevo**. Hay dos formas: que persista de la
  escena anterior o ponerle `anim: "none"`. El brillo del fondo se mueve de
  forma continua, sin saltos.
- **Encuadre**: si la cámara hizo zoom, devolverla arriba con keyframes antes
  de que aparezca algo en la parte de arriba de la pantalla.
- **Render**: Chrome siempre con `--gl=angle`; sin eso, el título se repite
  en mosaico.
- **Nada de confeti ni efectos llamativos**: Rafa dijo que "restan
  elegancia".

- **Revisar que las tomas generadas sean creíbles** (28 dic 2026, Rafa: el
  carro salía atravesado en el garaje): el carro se ve como entró, de frente
  al garaje y de espaldas a la cámara, con el cable llegando a su puerto. Si
  la toma es casi fija, sale mucho más barato generar una imagen (≈ 95
  créditos contra ≈ 7,000 del clip) y darle el acercamiento con `zoompan` de
  ffmpeg sobre la imagen ampliada ×6.

## Entrega

- Mandarle el MP4 a Rafa con SendUserFile y preguntarle qué cambiaría (la
  voz, la música o los textos). **No publicarlo en ningún lado**: él lo
  sube.
- El MP4 no va al repo. Sí se suben `video.json`, `img/` y `voz/`.
- Si el QR o la dirección dependen de algo que todavía no está publicado,
  avisarle.
- El dominio siempre es **www.movilidadelectricagt.com**.

Si una mejora nueva funciona (en el motor, el audio o el estilo), agregarla
al motor, a `marketing/estilo-videos.md` y a esta habilidad, con la fecha.
