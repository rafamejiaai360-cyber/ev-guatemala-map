# Guía de estilo: videos e imágenes de EV Guatemala

Estilo oficial acordado con Rafa (26 oct 2026), tomado de sus videos
"modo ruta" y "¿dónde cargo?". **Todo video o imagen de la marca sigue esta
guía.** La plantilla `marketing/video-kit/` ya la aplica; esta página es la
referencia para revisar que un resultado sale "igual que los demás".

## Formato

- Vertical **1080 × 1920**, 30 cuadros por segundo, MP4 (H.264 + AAC 48 kHz).
- Duración: **30–45 s**. Cada escena de 3,5 a 4,5 s; el cierre unos 5,5 s.
- Pensado para WhatsApp (estados), Instagram/TikTok (reels) y Facebook.

## Colores

| Uso | Color |
|---|---|
| Fondo | `#050906` (casi negro, apenas verde) |
| Acento (palabras clave, contornos, anillos) | `#22c55e` |
| Logo (cuadro del rayo) | `#16a34a` |
| Texto principal | `#ffffff` |
| Texto secundario | blanco al 72 % |
| Brillo de fondo | verde `#22c55e` difuminado al 20 %, detrás del teléfono |

Nada de otros colores de fondo (sin azules, naranjas ni degradados de
colores). El naranja/azul solo aparecen porque están dentro de la app
(pines, chips).

## Letra y títulos

- **Inter**, extra negrita (800), 86 px, interlineado 1,18, centrado.
- **Máximo 2 líneas** por título (el gancho puede tener 3).
- La **palabra clave en verde**: "enciende el *modo ruta*", "Solo quedan
  las que *sí te sirven*".
- Aparecen **palabra por palabra**, de borroso y transparente a nítido
  (≈ 0,09 s entre palabras). Salen con un leve desenfoque.
- Subtítulo opcional (50 px, blanco al 72 %) para una aclaración corta.

## Tono del texto

- Segunda persona, frases cortas, verbos simples: "Tú solo maneja.",
  "Eliges *WhatsApp*".
- Contar una historia: **problema → pasos → confianza → cierre**.
- Nunca prometer algo que la app no hace (revisar en `CLAUDE.md`).

## Estructura de cada video

1. **Gancho** (sin teléfono): una situación real del conductor, con el
   carro dibujado en línea blanca y su batería (verde = cargado, roja =
   le falta carga). Dos frases: la primera se apaga a gris cuando entra la
   segunda. Ej.: "Vas por carretera. / ¿Dónde cargas *en el camino?*"
2. **Pasos** (con teléfono): una idea por escena, con la pantalla real de
   la app.
3. **Confianza**: privacidad o revisión ("Tu ubicación *no sale* de tu
   teléfono", "Un administrador *lo verifica* primero"), con un círculo
   oscuro con ícono y una etiqueta tipo píldora sobre la pantalla.
4. **Cierre** (siempre igual): logo verde, "EV Guatemala", frase de 2 líneas
   en gris claro, invitación en verde y **www.movilidadelectricagt.com** en
   una píldora con borde fino. Puntos verdes muy tenues flotando.

## Teléfono y pantallas

- Pantallas **reales** de la app (capturas a 390 × 844 con densidad 3 →
  1170 × 2532), nunca inventadas.
- Teléfono grande (≈ 66 % del ancho), borde fino gris oscuro, **cortado
  por abajo** del cuadro. Debajo del título, nunca encima.
- La cámara se **acerca suavemente** a la parte que importa; si el
  teléfono sube, un degradado oscuro arriba mantiene el título legible.
- Lo que se toca se marca con un **contorno verde que brilla** y una onda
  verde al tocar. Sin dedo dibujado.
- Etiqueta opcional arriba del teléfono (píldora oscura con ícono verde),
  p. ej. "Viaje acelerado · CA-1 Oriente".
- Ventanas que no son de la app (menú de compartir, chat): imitación
  sobria, sin logos de otras marcas (WhatsApp solo con su color y nombre).

## Movimiento

- Suave, sin rebotes ni confeti, sin destellos. Entradas con desaceleración.
- Transición entre escenas: la cámara se desliza a la nueva posición
  (0,6 s) y la pantalla cambia con un fundido.

## Audio

- Música **electrónica, oscura y pareja** (tipo tecnológico minimalista),
  sin voz. Bombo suave constante en las escenas con teléfono; en el gancho
  y el cierre solo colchón y pulso.
- Efectos discretos: barrido en cada cambio de escena, clic corto en cada
  toque, "swish" cuando entra una ventana, campanita suave al confirmar y
  en el cierre.
- Volumen final **−15 LUFS** (nivel estándar de redes).
- Toda la música y los efectos se sintetizan en `audio.py`: sin pistas de
  terceros, sin problemas de derechos.

## Imágenes fijas (portadas, publicaciones)

Mismos colores, letra y cierre. Para una portada: título del video en 2
líneas con la palabra verde, una pantalla de la app en el teléfono y el
dominio abajo. Se puede sacar un cuadro del mismo video
(`render.cjs --preview` o `ffmpeg -ss <segundo>`).

## Dominio

Siempre **www.movilidadelectricagt.com** (nunca la dirección `workers.dev`).

## Versión 2 con Remotion (6 dic 2026, pedido de Rafa: "mejora la calidad al máximo")

Se mantienen colores, letra, estructura y cierre; cambia la ejecución:

- **60 cuadros por segundo**, cuadros sin pérdida y H.264 CRF 16.
- Teléfono **realista**: marco metálico con degradado, botones laterales,
  reflejo de vidrio que barre al entrar, entra con giro 3D y queda flotando
  muy leve. Sombra debajo.
- Fondo: dos luces verdes que se mueven lento + viñeta en los bordes.
- Títulos con **resorte** (suben y se enfocan); la palabra verde con brillo.
- Contornos de lo que se toca **se dibujan** alrededor; toque con doble onda.
- Gancho: **notificación del teléfono** ("Nueva estación en el mapa").
- Cierre: logo con anillos, **código QR** opcional y brillo que cruza la
  dirección web.
- Herramienta: `marketing/remotion/` (ver su README). El video-kit viejo
  queda como respaldo.

### Versión 3 (6 dic 2026, pedido de Rafa: "agrega voces", "sube el nivel")

- **Con voz**: narración en español latino (ElevenLabs), una frase por
  escena; las animaciones siguen a la voz. Reemplaza la regla "sin voz".
- **Música y efectos de ElevenLabs** (la música baja sola bajo la voz).
- El gancho ya no usa el carro (parecía ir en reversa): mapa nocturno con
  estaciones encendiéndose y un pin "NUEVA" que cae, más una notificación.
- Teléfono sin giro 3D (provocaba fallas de dibujo); flota suave en plano.

### Gancho de viaje (18 dic 2026, video del planificador)

- Nuevo gancho `"trip"` en la escena `hook`: mapa nocturno, la ruta se
  dibuja de origen a destino, el carro (punto azul) sale, se detiene a
  cargar (pin verde + "⚡ Carga 20 min", la batería sube) y llega al
  destino (la batería baja, "Llegas con 17%"). Los números salen del plan
  real que calculó la app, no inventados.
- Las capturas usan las estaciones reales de la base (consulta a D1 vía
  MCP, solo públicas) en lugar de la semilla, para que el plan sea el real.

### Versión 4 (18 dic 2026, pedido de Rafa: "subir de nivel en general")

- **Subtítulos siempre** (la mayoría ve sin sonido): frase corta abajo, la
  palabra que suena en verde, sincronizados con la voz real.
- **Apertura cinematográfica**: 2–3 s de una toma real-istica generada
  (carretera de montaña, volcán, atardecer; carro sin marcas ni logos) que
  pasa a la animación de la marca. Debe ser ambiente, nunca una "prueba" de
  algo que la app hace.
- **Sonidos a la medida** del tema (p. ej. conectar el cargador) en lugar
  de solo los genéricos.
- **Costos ElevenLabs (plan Starter ≈ 62.800 créditos/mes)**: voz ≈ 20–40
  créditos por frase; música 51 s ≈ 380; efecto ≈ 8; video de 5 s Seedance
  2.5 en 720p ≈ 7.000 (la estimación dice 14.000; 1080p ≈ 31.000). Por eso:
  un solo clip corto por video, en 720p.

## Volantes (30 dic 2026, corrección de Rafa)

Rechazó el título gigante, el fondo verde saturado y juntar varios autos,
teléfono, pasos y lupa ("genérico y básico, un poco saturado"). Para volantes:
un solo protagonista, fondo de estudio gris oscuro neutro, título Inter Medium
de unos 62 px, verde solo en el logo, mucho aire y como máximo un detalle real
de la app. Autos solo en colores reales de fábrica. Referencia:
`marketing/volantes/avatares-3d/volante-v3.html`.
