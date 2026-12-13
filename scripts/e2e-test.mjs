// E2E local con PG_MEM=1 (base en memoria).
// Uso: PG_MEM=1 FOUNDER_CLAIM_CODE=test-founder PORT=3100 node server/index.js &
//      node scripts/e2e-test.mjs
const BASE = process.env.BASE || "http://localhost:3100";
let pass = 0, fail = 0;
const check = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`); };
async function client() {
  let cookie = "";
  return async (path, opts = {}) => {
    const r = await fetch(BASE + path, { method: opts.method || "GET",
      headers: { "Content-Type": "application/json", cookie },
      body: opts.body ? JSON.stringify(opts.body) : undefined });
    const set = r.headers.get("set-cookie"); if (set) cookie = set.split(";")[0];
    const text = await r.text();
    let data = {}; try { data = JSON.parse(text); } catch { data = { text }; }
    return { status: r.status, data, text, headers: r.headers };
  };
}
async function register(email, name, birthDate = "1995-05-05") {
  const c = await client();
  const r1 = await c("/api/auth/request-code", { method: "POST", body: { email } });
  const r2 = await c("/api/auth/verify", { method: "POST",
    body: { email, code: r1.data.devCode, name, city: "Cancún", birthDate, acceptRules: true } });
  return { c, r2 };
}
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const mp4 = "data:video/mp4;base64," + Buffer.from("fake-mp4-for-tests").toString("base64");

const health = await fetch(BASE + "/health").then(r => r.json());
check("health la-vecindad", health.ok && health.app === "la-vecindad");

const founder = await client();
const claim = await founder("/api/founder/claim", { method: "POST",
  body: { code: process.env.FOUNDER_CLAIM_CODE || "test-founder", email: "fundador@test.mx", pin: "1234" } });
check("fundador reclama acceso total", claim.status === 200 && claim.data.user.founder === true);
const badClaim = await (await client())("/api/founder/claim", { method: "POST",
  body: { code: "malo", email: "x@test.mx", pin: "1234" } });
check("código de fundador malo rechazado", badClaim.status === 403);

const minor = await register("menor@test.mx", "Menor", "2015-01-01");
check("registro rechaza menor de 18", minor.r2.status === 403);

const ana = await register("ana@test.mx", "Ana");
check("registro adulto ok y entra directo (sesión)", ana.r2.status === 200 && !!ana.r2.data.token);
check("sin Premium en el usuario", ana.r2.data.user.premium === undefined);
const meAna = await ana.c("/api/me");
check("sesión guardada: /api/me sin volver a entrar", meAna.status === 200 && meAna.data.free === true);
const luis = await register("luis@test.mx", "Luis");
check("segundo usuario ok", luis.r2.status === 200);
check("usuario nuevo marcado isNew (pantalla Agrega a todos)", luis.r2.data.isNew === true);
// Bienvenida: un nuevo ve a TODOS los registrados y los agrega con un botón
const nuevo = await register("nuevo@test.mx", "Nuevo");
const todos = await nuevo.c("/api/people");
check("nuevo ve a todos los registrados", todos.data.people.length >= 3);
const addAll = await nuevo.c("/api/friends/add-all", { method: "POST", body: {} });
check("agregar a todos con un botón", addAll.status === 200 && addAll.data.sent >= 3);
const addAll2 = await nuevo.c("/api/friends/add-all", { method: "POST", body: {} });
check("agregar a todos no duplica", addAll2.data.sent === 0);

// Muro: publicar foto/video, me gusta, comentar, compartir
const post = await ana.c("/api/posts", { method: "POST", body: { body: "Hola Vecindad", dataUrl: png } });
check("publicar con foto", post.status === 200);
const vpost = await ana.c("/api/posts", { method: "POST", body: { body: "video", dataUrl: mp4 } });
check("publicar con video", vpost.status === 200);
let feed = await luis.c("/api/feed");
const seen = feed.data.posts.find(p => p.id === post.data.id);
check("muro público visible gratis, sin tapados", !!seen && seen.body === "Hola Vecindad" && seen.mediaId && seen.covered === undefined);
const like = await luis.c(`/api/posts/${post.data.id}/like`, { method: "POST", body: {} });
check("me gusta", like.status === 200 && like.data.likes === 1 && like.data.liked === true);
const comment = await luis.c(`/api/posts/${post.data.id}/comments`, { method: "POST", body: { body: "¡Hola!" } });
check("comentar", comment.status === 200);
const comments = await ana.c(`/api/posts/${post.data.id}/comments`);
check("ver comentarios", comments.data.comments.length === 1);
const share = await luis.c(`/api/posts/${post.data.id}/share`, { method: "POST", body: {} });
check("compartir", share.status === 200);
feed = await ana.c("/api/feed?scope=friends");
check("muro de amigos responde", feed.status === 200 && Array.isArray(feed.data.posts));

// Historias 24 h
const story = await ana.c("/api/stories", { method: "POST", body: { body: "mi historia", dataUrl: png } });
check("publicar historia", story.status === 200);
const stories = await luis.c("/api/stories");
check("historia visible 24 h", stories.data.stories.some(s => s.id === story.data.id && s.mediaId));

// Amigos, mensajes, avisos
const anaId = ana.r2.data.user.id, luisId = luis.r2.data.user.id;
check("solicitud de amistad", (await ana.c(`/api/friends/${luisId}/request`, { method: "POST", body: {} })).status === 200);
check("aceptar amistad", (await luis.c(`/api/friends/${anaId}/accept`, { method: "POST", body: {} })).status === 200);
check("mensaje entre amigos", (await ana.c(`/api/messages/${luisId}`, { method: "POST", body: { body: "hola vecino" } })).status === 200);
const chat = await luis.c(`/api/messages/${anaId}`);
check("leer mensajes", chat.data.messages.some(m => m.body === "hola vecino"));
const notifs = await luis.c("/api/notifications");
check("avisos", notifs.data.notifications.length > 0);

// Grupos
const group = await ana.c("/api/groups", { method: "POST", body: { name: "Vecinos de Cancún", description: "del barrio" } });
check("crear grupo", group.status === 200);
check("unirse a grupo", (await luis.c(`/api/groups/${group.data.id}/join`, { method: "POST", body: {} })).status === 200);
check("publicar en grupo", (await luis.c("/api/posts", { method: "POST", body: { body: "en el grupo", groupId: group.data.id } })).status === 200);
const gfeed = await ana.c(`/api/feed?groupId=${group.data.id}`);
check("muro del grupo", gfeed.data.posts.some(p => p.body === "en el grupo"));

// Buscador
const search = await ana.c("/api/search?q=Luis");
check("buscador gente", search.data.people.some(u => u.id === luisId));
const searchG = await ana.c("/api/search?q=Vecinos");
check("buscador grupos", searchG.data.groups.length > 0);

// Gente cercana con GPS redondeado
check("guardar ubicación", (await ana.c("/api/me/location", { method: "POST", body: { lat: 21.1619, lng: -86.8515 } })).status === 200);
check("guardar ubicación Luis", (await luis.c("/api/me/location", { method: "POST", body: { lat: 21.1719, lng: -86.8615 } })).status === 200);
const people = await ana.c("/api/people?nearby=1");
const luisNear = people.data.people.find(u => u.id === luisId);
check("gente cercana con distancia", people.data.hasLocation === true && typeof luisNear.distanceKm === "number" && luisNear.distanceKm < 5);
check("sin coordenadas exactas expuestas", luisNear.lat === undefined && luisNear.lng === undefined);

// Perfil completo: foto, portada foto, portada video, videos de perfil y portada de 1 s a 1:39
check("foto de perfil", (await ana.c("/api/me/photo", { method: "POST", body: { dataUrl: png } })).status === 200);
check("foto de portada", (await ana.c("/api/me/cover", { method: "POST", body: { dataUrl: png } })).status === 200);
const coverVideo = await ana.c("/api/me/cover-video", { method: "POST", body: { dataUrl: mp4, durationSeconds: 120 } });
check("video de portada de 1 segundo a 1:39", coverVideo.status === 200 && !!coverVideo.data.coverVideoMediaId && coverVideo.data.coverVideoDurationSeconds === 99);
const shortProfile = await ana.c("/api/me/profile-video", { method: "POST", body: { dataUrl: mp4, durationSeconds: 10 } });
check("video de perfil corto aceptado, sin mínimo", shortProfile.status === 200 && shortProfile.data.profileVideoDurationSeconds === 10);
const profileVideo = await ana.c("/api/me/profile-video", { method: "POST", body: { dataUrl: mp4, durationSeconds: 120 } });
check("video de perfil de 1 segundo a 1:39", profileVideo.status === 200 && !!profileVideo.data.profileVideoMediaId && profileVideo.data.profileVideoDurationSeconds === 99);
const edit = await ana.c("/api/me", { method: "POST", body: { name: "Ana V.", city: "Cancún", bio: "vecina",
  work: "Café", studies: "Universidad", relationship: "Soltero/a", birthdayDay: 5, birthdayMonth: 5 } });
check("editar perfil completo", edit.status === 200 && edit.data.user.work === "Café");
const profile = await luis.c(`/api/profile/${anaId}`);
check("perfil con portada en video y video de perfil",
  profile.data.user.coverVideoMediaId === coverVideo.data.coverVideoMediaId &&
  profile.data.user.profileVideoMediaId === profileVideo.data.profileVideoMediaId &&
  profile.data.user.coverMediaId && profile.data.friendCount === 1);
const framed = await ana.c("/api/me/cover-position", { method: "POST", body: { coverPosX: 20, coverPosY: 80, coverZoom: 2 } });
check("encuadre de portada guardado", framed.status === 200 && framed.data.coverPosX === 20 && framed.data.coverZoom === 2);
const framedProfile = await luis.c(`/api/profile/${anaId}`);
check("perfil trae encuadre de portada", framedProfile.data.user.coverPosY === 80 && framedProfile.data.user.coverZoom === 2);
const clamped = await ana.c("/api/me/cover-position", { method: "POST", body: { coverPosX: 999, coverPosY: -5, coverZoom: 99 } });
check("encuadre con límites seguros", clamped.data.coverPosX === 100 && clamped.data.coverPosY === 0 && clamped.data.coverZoom === 3);
check("quitar video de portada", (await ana.c("/api/me/cover-video", { method: "DELETE", body: {} })).status === 200);
const profile2 = await luis.c(`/api/profile/${anaId}`);
check("portada sin video tras quitarlo", !profile2.data.user.coverVideoMediaId);

// Reportar / bloquear / panel fundador
const badPost = await luis.c("/api/posts", { method: "POST", body: { body: "contenido reportado" } });
const report = await ana.c("/api/reports", { method: "POST", body: { targetType: "post", targetId: badPost.data.id, reason: "ilegal" } });
check("reportar", report.status === 200);
feed = await ana.c("/api/feed");
check("lo reportado se oculta en revisión", !feed.data.posts.some(p => p.id === badPost.data.id));
const adminAna = await ana.c("/api/admin/overview");
check("panel fundador negado a no fundador", adminAna.status === 403);
const admin = await founder("/api/admin/overview");
check("panel fundador: usuarios y reportes", admin.status === 200 && admin.data.users >= 3 && admin.data.reports.length >= 1);
const resolve = await founder(`/api/admin/reports/${report.data.id}/resolve`, { method: "POST", body: { action: "hide" } });
check("fundador resuelve reporte ocultando", resolve.status === 200);
const block = await ana.c(`/api/blocks/${luisId}`, { method: "POST", body: {} });
check("bloquear", block.status === 200);
const peopleAfterBlock = await ana.c("/api/people");
check("bloqueado ya no aparece en Gente", !peopleAfterBlock.data.people.some(u => u.id === luisId));

// Sin pagos / sin citas / sin creadoras / sin swingers
for (const path of ["/api/premium", "/api/creators", "/api/dating/discover", "/api/swing/discover"]) {
  const r = await ana.c(path);
  check(`no existe ${path}`, r.status === 404);
}
const rules = await ana.c("/api/rules");
check("reglas: 100% gratis y solo 18+",
  rules.data.rules.join(" ").includes("100% gratis") && rules.data.rules.join(" ").includes("18 años"));

// PWA + interfaz
const manifest = await fetch(BASE + "/manifest.webmanifest").then(r => r.json());
check("manifest La Colonia Hot standalone con iconos",
  manifest.name === "La Colonia Hot" && manifest.display === "standalone" &&
  manifest.icons.some(i => i.sizes === "192x192") && manifest.icons.some(i => i.sizes === "512x512"));
const icon = await fetch(BASE + "/icon-192.png");
check("icono 192 png", icon.status === 200 && (icon.headers.get("content-type") || "").includes("png"));
const html = await fetch(BASE + "/").then(r => r.text());
check("index La Colonia Hot", html.includes("La Colonia Hot") && !html.includes("La Plaza"));
const appJs = await fetch(BASE + "/app.js").then(r => r.text());
check("front: muro, historias, aro, video perfil y portada",
  appJs.includes("¿Qué estás pensando") && appJs.includes("Crear historia") &&
  appJs.includes("has-story") && appJs.includes("Video de perfil") &&
  appJs.includes("Video de portada") && appJs.includes("cover-video") &&
  appJs.includes("Gente cercana") && appJs.includes("Descargar la app") &&
  appJs.includes("100% gratis") && appJs.includes("Agregar a todos") && appJs.includes("welcomeView") &&
  appJs.includes("Ajustar portada") && appJs.includes("openCoverEditor") && appJs.includes("coverZoom"));
check("front sin citas/creadoras/swingers/pagos",
  !/Creadoras|Swingers|CLABE|payCard|postAdult/.test(appJs) &&
  !appJs.includes('"dating"') && !appJs.includes('"creators"') && !appJs.includes('"swing"'));
const css = await fetch(BASE + "/styles.css").then(r => r.text());
check("barra separadora superior con safe-area",
  css.includes("safe-area-inset-top") && css.includes("--top-separator") && css.includes(".cover video.cover-video") &&
  css.includes("clamp(280px,46vw,400px)") && css.includes(".cover-frame"));
const sw = await fetch(BASE + "/sw.js").then(r => r.text());
check("service worker la-colonia-hot", sw.includes("la-colonia-hot"));

console.log(`\n${pass} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
