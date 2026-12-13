# La Colonia Hot

Red social **100% gratuita** para mayores de 18 años, familiar como la de
siempre pero sin nombre ni logo ajenos, y más social.

- Muro público y de amigos, publicaciones con foto/video, Me gusta,
  Comentar y Compartir.
- Historias de 24 horas arriba en el muro, con aro de color en la foto
  de perfil; al tocar la foto se ve la historia en grande.
- Foto de perfil en movimiento: video de **de 1 segundo a 1:39**, en bucle
  sin sonido (máximo 60 s al reproducirse).
- **Portada en movimiento**: video en la portada del perfil, en bucle sin
  sonido, además de la foto de portada.
- Perfil completo con portada, trabajo, estudios, ciudad, estado civil y
  cumpleaños (día/mes), amigos y fotos.
- Amigos, grupos, mensajes entre amigos, avisos, buscador de gente y grupos.
- Bienvenida «Agrega a todos»: al registrarse, el usuario nuevo ve a TODOS
  los ya registrados, sin importar de dónde sean, con botón para cada uno
  y «Agregar a todos» (también en la pestaña Gente).
- Gente cercana con GPS opcional, guardado redondeado a ~1 km.
- Descargable (PWA con icono y botón «📲 Descargar la app»), sesión
  guardada que no se cierra al registrarse, barra separadora superior
  con área segura para que el reloj del teléfono no se pegue al menú.
- **Sin Premium ni pagos de ningún tipo.** Solo social: sin citas, sin
  creadoras, sin swingers.
- Solo 18+: prohibido lo ilegal (menores, sin consentimiento, delitos);
  botón 🚩 para reportar y bloquear siempre presentes; lo reportado se
  oculta mientras el fundador lo revisa en su panel (solo para él, con
  acceso total y gratis de por vida).

## Correr local

```bash
npm install
PG_MEM=1 FOUNDER_CLAIM_CODE=prueba npm start   # base en memoria, solo pruebas
```

Producción: `DATABASE_URL` (Neon) + variables de `.env.example`.
Despliegue: Render Blueprint con `render.yaml` (servicio `la-vecindad`).

## Pruebas

```bash
PG_MEM=1 FOUNDER_CLAIM_CODE=test-founder PORT=3100 npm start &
npm run test:e2e
```
