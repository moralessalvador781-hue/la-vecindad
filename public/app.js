const app = document.getElementById("app");
let me = null, view = "feed", lastPosts = {}, scope = "public", chatWith = null, groupOpen = null;
let profileId = null, profileTab = "posts", searchTerm = "", lastStories = [];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Sesión guardada en el teléfono: token en localStorage + cookie de 90 días
// (fundador ~10 años). Al registrarse entra directo y no se cierra al volver.
const saveToken = t => { if (t) try { localStorage.setItem("vecindad_token", t); } catch {} };
const getToken = () => { try { return localStorage.getItem("vecindad_token") || ""; } catch { return ""; } };
async function api(path, opts = {}) {
  const token = getToken();
  const r = await fetch(path, { credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || "Algo falló."), { data });
  return data;
}
const hasActiveStory = authorId => !!authorId && lastStories.some(st => st.authorId === authorId);
const avatar = (name, photo, authorId = null, profileVideo = null) => {
  const active = hasActiveStory(authorId);
  const media = profileVideo
    ? `<video src="/media/${profileVideo}" ${photo ? `poster="/media/${photo}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata" aria-label="Foto de perfil en movimiento"></video>`
    : photo ? `<img src="/media/${photo}" alt="">` : esc((name || "?")[0].toUpperCase());
  return `<div class="avatar${active ? " has-story" : ""}"${active ? ` title="Ver historia" onclick="openStoryByAuthor(event,${authorId})"` : ""}>${media}</div>`;
};
const timeAgo = (iso) => {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000));
  if (mins < 1) return "Ahora mismo";
  if (mins < 60) return `Hace ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? "Ayer" : `Hace ${days} días`;
  return new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long" });
};
// Sin límite de foto para el usuario: la app comprime sola en el teléfono
// (máx. 1600 px lado mayor, JPEG 0.85) antes de subir. Video: máx. 100 MB.
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const rawFileToDataUrl = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
async function compressPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}
async function fileToDataUrl(file) {
  if (file.type.startsWith("video/")) {
    if (file.size > MAX_VIDEO_BYTES)
      throw new Error("El video pasa de 100 MB. Elige uno más corto o de menor calidad.");
    return rawFileToDataUrl(file);
  }
  if (file.type.startsWith("image/") && file.type !== "image/gif") {
    try {
      const compressed = await compressPhoto(file);
      // Si la original ya era más ligera, se manda la original.
      if (compressed.length * 0.75 < file.size || file.size > 1024 * 1024) return compressed;
    } catch { /* formato que el teléfono no pudo abrir: se manda tal cual */ }
  }
  return rawFileToDataUrl(file);
}
// ---------- Descargar la app (PWA instalable) ----------
let installPrompt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; });
window.addEventListener("appinstalled", () => { installPrompt = null; render(); });
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const installButton = () => isStandalone() ? "" :
  `<div class="card center"><button style="width:100%" onclick="installApp()">📲 Descargar la app</button>
   <p class="muted">Queda en tu teléfono con su icono, como cualquier app. Tu sesión queda guardada: entras directo, sin código cada vez.</p>
   <div id="installSteps"></div></div>`;
window.installApp = async () => {
  if (installPrompt) { installPrompt.prompt(); const r = await installPrompt.userChoice; if (r.outcome === "accepted") installPrompt = null; return; }
  const box = document.getElementById("installSteps");
  if (box) box.innerHTML = isIOS()
    ? `<p style="text-align:left">En iPhone es así de fácil:<br><br>
       <b>1.</b> Toca <b>Compartir</b> ⬆️ (abajo en Safari)<br>
       <b>2.</b> Toca <b>«Agregar a pantalla de inicio»</b> ➕<br>
       <b>3.</b> Toca <b>Agregar</b> y listo: La Colonia Hot queda con su icono en tu teléfono.</p>`
    : `<p style="text-align:left">Toca el menú <b>⋮</b> de tu navegador y elige <b>«Instalar app»</b> o <b>«Agregar a pantalla de inicio»</b>. Queda con su icono en tu teléfono.</p>`;
};
const TABS = [["feed","🏠","Muro"],["people","👥","Gente"],["groups","🧑‍🤝‍🧑","Grupos"],
  ["messages","💬","Mensajes"],["alerts","🔔","Avisos"],["profile","👤","Perfil"]];
function shell(inner) {
  app.innerHTML = `
    <div class="topbar">
      <div class="logo-badge" onclick="go('feed')" title="La Colonia Hot">🔥</div>
      <div class="logo-text">La <span>Vecindad</span></div>
      ${me ? `<div class="searchbox">🔍<input id="searchInput" placeholder="Buscar en La Colonia Hot"
          value="${esc(searchTerm)}" onkeydown="if(event.key==='Enter')doSearch(this.value)"></div>
        <div class="top-avatar" onclick="openProfile(${me.id})" title="${esc(me.name)}">${avatar(me.name, me.photoMediaId, me.id, me.profileVideoMediaId)}</div>`
        : `<div class="grow"></div><div class="muted">Solo 18+</div>`}
    </div>
    ${me ? `<nav class="tabs">${TABS.map(([v,ico,l]) =>
      `<button class="${view===v?"on":""}" onclick="go('${v}')"><span class="ico">${ico}</span>${l}</button>`).join("")}</nav>` : ""}
    <div class="wrap">${inner}</div>`;
}
window.go = v => { view = v; chatWith = null; groupOpen = null;
  if (v === "profile") { profileId = me.id; profileTab = "posts"; }
  render(); };
window.openProfile = id => { profileId = id; profileTab = "posts"; view = "profile"; render(); };
window.doSearch = term => { searchTerm = term.trim(); view = "search"; render(); };

async function render() {
  try { if (!me) me = (await api("/api/me")).user; } catch { me = null; }
  if (!me) return loginView();
  ({ feed: feedView, welcome: welcomeView, people: peopleView, groups: groupsView, messages: messagesView,
     alerts: alertsView, profile: profileView, search: searchView }[view] || feedView)();
}

// ---------- Entrada / registro 18+ ----------
function loginView(msg = "") {
  shell(`<h1>La Colonia Hot</h1><p>Tu red social de siempre, más social: publica, sube historias, haz amigos,
    únete a grupos, chatea y encuentra gente cercana.</p>
    <p><b>🎁 100% gratis, para siempre.</b> Sin Premium, sin pagos, sin tarjeta.</p>
    <p class="muted">Solo mayores de 18 años · <a href="#" onclick="rulesView();return false">Reglas</a></p>
    ${msg ? `<div class="error">${esc(msg)}</div>` : ""}
    <div class="card"><h2>Entrar o registrarte</h2>
    <input id="email" type="email" placeholder="Tu correo" autocomplete="email">
    <button style="width:100%" onclick="requestCode()">Enviarme mi código</button>
    <div id="codeBox" style="display:none">
      <input id="code" inputmode="numeric" placeholder="Código de 6 dígitos">
      <p class="muted">¿Primera vez? Completa tu registro:</p>
      <input id="name" placeholder="Tu nombre"><input id="city" placeholder="Tu ciudad">
      <label class="muted">Fecha de nacimiento (solo mayores de 18)</label>
      <input id="birth" type="date">
      <label class="check"><input type="checkbox" id="rules"><span>Soy mayor de 18 años y acepto las reglas:
      prohibido contenido de menores, sin consentimiento o ilegal. Quien lo suba pierde su cuenta y se reporta.</span></label>
      <button style="width:100%" onclick="verify()">Entrar gratis</button>
    </div></div>
    ${installButton()}
    <p class="center muted"><a href="#" onclick="founderView();return false">Soy el fundador</a></p>`);
}
window.rulesView = async () => {
  shell(`<h2>Reglas</h2><div class="card"><div id="rulesList" class="muted">Cargando…</div></div>
    <p class="center"><a href="#" onclick="render();return false">Volver</a></p>`);
  const d = await api("/api/rules").catch(() => ({ rules: [] }));
  document.getElementById("rulesList").innerHTML = d.rules.map(r => `<p>• ${esc(r)}</p>`).join("");
};
window.requestCode = async () => {
  try { const d = await api("/api/auth/request-code", { method: "POST", body: { email: document.getElementById("email").value } });
    document.getElementById("codeBox").style.display = "block";
    if (d.devCode) document.getElementById("code").value = d.devCode;
  } catch (e) { loginView(e.message); }
};
window.verify = async () => {
  try { const d = await api("/api/auth/verify", { method: "POST", body: {
      email: document.getElementById("email").value, code: document.getElementById("code").value,
      name: document.getElementById("name").value, city: document.getElementById("city").value,
      birthDate: document.getElementById("birth").value, acceptRules: document.getElementById("rules").checked } });
    saveToken(d.token); me = d.user; view = d.isNew ? "welcome" : "feed"; render();
  } catch (e) { alert(e.message); }
};
window.founderView = () => shell(`<h2>Fundador</h2><div class="card">
  <input id="pin" type="password" inputmode="numeric" placeholder="Tu PIN">
  <button style="width:100%" onclick="founderLogin()">Entrar</button>
  <p class="muted">¿Primera vez? Reclama tu acceso:</p>
  <input id="fcode" placeholder="Código de fundador"><input id="femail" placeholder="Tu correo">
  <input id="fpin" type="password" inputmode="numeric" placeholder="Crea tu PIN">
  <button class="ghost" style="width:100%" onclick="founderClaim()">Reclamar acceso total</button></div>
  <p class="center"><a href="#" onclick="render();return false">Volver</a></p>`);
window.founderLogin = async () => { try { const d = await api("/api/founder/login", { method: "POST", body: { pin: document.getElementById("pin").value } }); saveToken(d.token); me = d.user; render(); } catch (e) { alert(e.message); } };
window.founderClaim = async () => { try { const d = await api("/api/founder/claim", { method: "POST", body: {
  code: document.getElementById("fcode").value, email: document.getElementById("femail").value, pin: document.getElementById("fpin").value } }); saveToken(d.token); me = d.user; render(); } catch (e) { alert(e.message); } };


// ---------- Bienvenida: agrega a todos los ya registrados ----------
async function welcomeView() {
  const d = await api("/api/people").catch(() => ({ people: [] }));
  const pending = d.people.filter(u => !u.isFriend && !u.sent && !u.received);
  shell(`<h1>¡Bienvenido a La Colonia Hot, ${esc(me.name.split(" ")[0])}! 🎉</h1>
    <p>Ya hay <b>${d.people.length}</b> vecino${d.people.length === 1 ? "" : "s"} registrado${d.people.length === 1 ? "" : "s"}.
    Agrégalos a todos, sin importar de dónde sean, y empieza a socializar.</p>
    ${pending.length ? `<button style="width:100%" onclick="addAllFriends()">➕ Agregar a todos (${pending.length})</button>` : ""}
    <div style="margin-top:12px">` +
    (d.people.map(u => `<div class="card person">
      <div onclick="openProfile(${u.id})" style="cursor:pointer">${avatar(u.name, u.photoMediaId, u.id, u.profileVideoMediaId)}</div>
      <div class="grow"><b onclick="openProfile(${u.id})" style="cursor:pointer">${esc(u.name)}</b>
      ${u.founder ? '<span class="badge">FUNDADOR</span>' : ""}
      <div class="muted">${esc(u.city)} ${esc(u.bio)}</div></div>
      ${u.isFriend ? `<span class="muted">✓ Amigos</span>`
        : u.received ? `<button class="small" onclick="acceptFriendWelcome(${u.id})">Aceptar</button>`
        : u.sent ? `<span class="muted">Solicitud enviada ✓</span>`
        : `<button class="small" onclick="addFriendWelcome(${u.id})">➕ Agregar</button>`}
    </div>`).join("")
    || '<div class="card muted">Eres el primero en La Colonia Hot. Invita a tus amigos.</div>') +
    `</div>
    <button class="ghost" style="width:100%" onclick="go('feed')">Ir a mi muro →</button>`);
}
window.addFriendWelcome = async id => { await api(`/api/friends/${id}/request`, { method: "POST", body: {} }); render(); };
window.acceptFriendWelcome = async id => { await api(`/api/friends/${id}/accept`, { method: "POST", body: {} }); render(); };
window.addAllFriends = async () => {
  const d = await api("/api/friends/add-all", { method: "POST", body: {} });
  alert(d.sent ? `✅ Solicitud enviada a ${d.sent} vecino${d.sent === 1 ? "" : "s"}.` : "Ya los agregaste a todos.");
  render();
};

// ---------- Muro ----------
function postCard(p) { lastPosts[p.id] = p;
  const media = p.mediaId ? (String(p.mediaMime).startsWith("video")
        ? `<video class="post-media" src="/media/${p.mediaId}" controls playsinline></video>`
        : `<img class="post-media" src="/media/${p.mediaId}" alt="">`) : "";
  return `<article class="card post">
    <div class="post-head">
      <div onclick="openProfile(${p.authorId})" style="cursor:pointer">${avatar(p.authorName, p.authorPhoto, p.authorId, p.authorProfileVideo)}</div>
      <div class="who">
        <div class="name" onclick="openProfile(${p.authorId})">${esc(p.authorName)} ${p.authorFounder ? '<span class="badge">FUNDADOR</span>' : ""}</div>
        <div class="when">${timeAgo(p.createdAt)}${p.groupName ? " · " + esc(p.groupName) : ""} · 🌎</div>
      </div>
      ${p.authorId === me.id || me.founder ? `<button class="ghost small" onclick="deletePost(${p.id})">Borrar</button>` : ""}
    </div>
    <div id="post-media-${p.id}">${p.body ? `<div class="post-body">${esc(p.body)}</div>` : ""}${media}</div>
    <div class="post-counts"><span>${p.likes ? `❤️ ${p.likes}` : ""}</span>
      <span>${p.comments ? `${p.comments} comentario${p.comments === 1 ? "" : "s"}` : ""}</span></div>
    <div class="post-actions">
      <button class="${p.likedByMe ? "liked" : ""}" onclick="likePost(${p.id})">${p.likedByMe ? "❤️" : "🤍"} Me gusta</button>
      <button onclick="toggleComments(${p.id})">💬 Comentar</button>
      <button onclick="sharePost(${p.id})">↗ Compartir</button>
      <button class="report" title="Reportar" onclick="reportTarget('post',${p.id})">🚩</button>
    </div><div id="comments-${p.id}"></div></article>`;
}
async function feedView() {
  shell(`<p class="muted">Cargando tu muro…</p>`);
  const [feed, stories] = await Promise.all([
    api(`/api/feed?scope=${scope}${groupOpen ? "&groupId=" + groupOpen : ""}`),
    api("/api/stories").catch(() => ({ stories: [] }))]);
  lastStories = stories.stories || [];
  shell(`
    <input id="storyFile" type="file" accept="image/*,video/*" style="display:none" onchange="publishStoryFile(this)">
    <div class="stories">
      <div class="story create" onclick="document.getElementById('storyFile').click()">
        <div class="photo">${me.profileVideoMediaId ? `<video src="/media/${me.profileVideoMediaId}" ${me.photoMediaId ? `poster="/media/${me.photoMediaId}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>` : me.photoMediaId ? `<img src="/media/${me.photoMediaId}" alt="">` : "👤"}</div>
        <div class="plus">+</div><div class="label">Crear historia</div>
      </div>
      ${lastStories.map(st => `<div class="story" onclick="openStory(${st.id})" title="Ver historia de ${esc(st.authorName)}">
        ${st.mediaId && String(st.mediaMime).startsWith("image") ? `<img src="/media/${st.mediaId}" alt="">`
          : st.mediaId && String(st.mediaMime).startsWith("video") ? `<video src="/media/${st.mediaId}" muted playsinline preload="metadata"></video>`
          : `<div style="height:100%;display:flex;align-items:center;justify-content:center;padding:14px;text-align:center">${esc(st.body)}</div>`}
        <div class="savatar">${st.authorProfileVideo ? `<video src="/media/${st.authorProfileVideo}" ${st.authorPhoto ? `poster="/media/${st.authorPhoto}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>` : st.authorPhoto ? `<img src="/media/${st.authorPhoto}" alt="">` : esc((st.authorName || "?")[0].toUpperCase())}</div>
        <div class="sname">${esc(st.authorName)}</div></div>`).join("")}
    </div>
    <div class="composer">
      <div class="row"><div onclick="openProfile(${me.id})" style="cursor:pointer">${avatar(me.name, me.photoMediaId, me.id, me.profileVideoMediaId)}</div>
      <textarea id="postBody" rows="1" class="grow" placeholder="¿Qué estás pensando, ${esc(me.name.split(" ")[0])}?"></textarea></div>
      <input id="postFile" type="file" accept="image/*,video/*" style="display:none"
        onchange="document.getElementById('fileName').textContent=this.files[0]?'📎 '+this.files[0].name:''">
      <div id="fileName" class="muted"></div>
      <div class="opts">
        <button class="ghost small" onclick="document.getElementById('postFile').click()">🖼️ Foto/video</button>
        <button class="ghost small" onclick="publishStory()">⏱️ Historia 24 h</button>
        <div class="grow"></div>
        <button onclick="publish()">Publicar</button>
      </div>
    </div>
    <div class="chips"><button class="${scope === "public" ? "" : "ghost"} small" onclick="scope='public';render()">🌎 Muro público</button>
    <button class="${scope === "friends" ? "" : "ghost"} small" onclick="scope='friends';render()">👥 Mis amigos</button></div>
    ${feed.posts.map(postCard).join("") || '<div class="card center muted">Todavía no hay publicaciones. Sé el primero.</div>'}`);
}
window.publish = async () => {
  try { const file = document.getElementById("postFile").files[0];
    await api("/api/posts", { method: "POST", body: { body: document.getElementById("postBody").value,
      groupId: groupOpen,
      dataUrl: file ? await fileToDataUrl(file) : null } }); render();
  } catch (e) { alert(e.message); }
};
window.publishStory = async () => {
  try { const file = document.getElementById("postFile").files[0];
    await api("/api/stories", { method: "POST", body: { body: document.getElementById("postBody").value,
      dataUrl: file ? await fileToDataUrl(file) : null } });
    view = "feed"; await render(); window.scrollTo({ top: 0, behavior: "smooth" });
    alert("✅ Historia publicada. Se ve arriba en el muro por 24 horas.");
  } catch (e) { alert(e.message); }
};
window.publishStoryFile = async input => {
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    await api("/api/stories", { method: "POST", body: {
      body: document.getElementById("postBody")?.value || "",
      dataUrl: await fileToDataUrl(file) } });
    view = "feed"; await render(); window.scrollTo({ top: 0, behavior: "smooth" });
    alert("✅ Historia publicada. Se ve arriba en el muro por 24 horas.");
  } catch (e) { alert("No se pudo publicar la historia: " + e.message); }
  finally { input.value = ""; }
};
window.openStoryByAuthor = async (event, authorId) => {
  if (event) { event.preventDefault(); event.stopPropagation(); }
  if (!lastStories.some(st => st.authorId === authorId))
    lastStories = (await api("/api/stories").catch(() => ({ stories: [] }))).stories || [];
  const story = lastStories.find(st => st.authorId === authorId);
  if (story) openStory(story.id);
};
window.openStory = id => {
  const index = lastStories.findIndex(st => st.id === id);
  if (index < 0) return;
  const st = lastStories[index];
  let viewer = document.getElementById("storyViewer");
  if (!viewer) { viewer = document.createElement("div"); viewer.id = "storyViewer"; document.body.appendChild(viewer); }
  const media = st.mediaId && String(st.mediaMime).startsWith("video")
      ? `<video class="story-view-media" src="/media/${st.mediaId}" controls autoplay playsinline></video>`
      : st.mediaId
        ? `<img class="story-view-media" src="/media/${st.mediaId}" alt="">`
        : `<div class="story-view-text">${esc(st.body)}</div>`;
  viewer.innerHTML = `<div class="story-viewer" onclick="if(event.target===this)closeStory()">
    <div class="story-view-card">
      <div class="story-view-head">
        <div class="avatar has-story">${st.authorProfileVideo ? `<video src="/media/${st.authorProfileVideo}" ${st.authorPhoto ? `poster="/media/${st.authorPhoto}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>` : st.authorPhoto ? `<img src="/media/${st.authorPhoto}" alt="">` : esc((st.authorName || "?")[0].toUpperCase())}</div>
        <div class="grow"><b>${esc(st.authorName)}</b><div class="muted">${timeAgo(st.createdAt)} · Historia 24 h</div></div>
        <button class="ghost small" onclick="closeStory()" aria-label="Cerrar">✕</button>
      </div>
      ${media}
      ${st.body && st.mediaId ? `<p class="story-view-caption">${esc(st.body)}</p>` : ""}
      <div class="story-view-nav">
        <button class="ghost small" ${index === 0 ? "disabled" : ""} onclick="openStory(${lastStories[index - 1]?.id || 0})">‹ Anterior</button>
        <span class="muted">${index + 1} de ${lastStories.length}</span>
        <button class="ghost small" ${index === lastStories.length - 1 ? "disabled" : ""} onclick="openStory(${lastStories[index + 1]?.id || 0})">Siguiente ›</button>
      </div>
    </div>
  </div>`;
  document.body.style.overflow = "hidden";
};
window.closeStory = () => {
  const viewer = document.getElementById("storyViewer");
  if (viewer) viewer.innerHTML = "";
  document.body.style.overflow = "";
};
window.likePost = async id => { await api(`/api/posts/${id}/like`, { method: "POST", body: {} }); render(); };
window.sharePost = async id => { await api(`/api/posts/${id}/share`, { method: "POST", body: {} }); alert("Compartido en tu muro."); render(); };
window.deletePost = async id => { if (confirm("¿Borrar esta publicación?")) { await api(`/api/posts/${id}`, { method: "DELETE" }); render(); } };
window.toggleComments = async id => {
  const box = document.getElementById("comments-" + id);
  const d = await api(`/api/posts/${id}/comments`);
  box.innerHTML = d.comments.map(c => `<div class="comment">
      <div onclick="openProfile(${c.authorId})" style="cursor:pointer">${avatar(c.authorName, c.authorPhoto, c.authorId, c.authorProfileVideo)}</div>
      <div class="bubble"><b onclick="openProfile(${c.authorId})" style="cursor:pointer">${esc(c.authorName)}</b>${esc(c.body)}
      <div class="muted">${timeAgo(c.createdAt)}</div></div></div>`).join("") +
    `<div class="comment-form">${avatar(me.name, me.photoMediaId)}
     <input id="comment-${id}" placeholder="Escribe un comentario…"
       onkeydown="if(event.key==='Enter')sendComment(${id})">
     <button class="small" onclick="sendComment(${id})">Enviar</button></div>`;
};
window.sendComment = async id => { await api(`/api/posts/${id}/comments`, { method: "POST",
  body: { body: document.getElementById("comment-" + id).value } }); toggleComments(id); };
window.reportTarget = async (type, id) => {
  const reason = prompt("¿Por qué lo reportas? (menores, sin consentimiento, ilegal, spam…)");
  if (!reason) return;
  const d = await api("/api/reports", { method: "POST", body: { targetType: type, targetId: id, reason } });
  alert(d.message); render();
};

// ---------- Gente / amigos ----------
let nearbyOnly = false;
async function peopleView() {
  const d = await api("/api/people" + (nearbyOnly ? "?nearby=1" : ""));
  shell(`<h2>Gente en La Colonia Hot</h2>
    <div class="chips">
      <button class="${nearbyOnly ? "ghost" : ""} small" onclick="nearbyOnly=false;render()">👥 Todos</button>
      <button class="${nearbyOnly ? "" : "ghost"} small" onclick="nearbyOnly=true;render()">📍 Gente cercana</button>
      <button class="ghost small" onclick="shareLocation()">📍 Compartir mi ubicación</button>
      <button class="ghost small" onclick="addAllFriends()">➕ Agregar a todos</button>
    </div>
    ${nearbyOnly && !d.hasLocation ? '<div class="card muted">Toca «Compartir mi ubicación» para ver quién está cerca. Se guarda redondeada a ~1 km, nunca exacta.</div>' : ""}` + (d.people.map(u => `<div class="card person">
    <div onclick="openProfile(${u.id})" style="cursor:pointer">${avatar(u.name, u.photoMediaId, u.id, u.profileVideoMediaId)}</div>
    <div class="grow"><b onclick="openProfile(${u.id})" style="cursor:pointer">${esc(u.name)}</b> ${u.founder ? '<span class="badge">FUNDADOR</span>' : ""}
    <div class="muted">${esc(u.city)}${u.distanceKm != null ? ` · 📍 a ${u.distanceKm} km` : ""} ${esc(u.bio)}</div></div>
    ${u.isFriend ? `<button class="small" onclick="openChat(${u.id},'${esc(u.name)}')">Mensaje</button>`
      : u.received ? `<button class="small" onclick="acceptFriend(${u.id})">Aceptar</button>`
      : u.sent ? `<span class="muted">Solicitud enviada</span>`
      : `<button class="small" onclick="addFriend(${u.id})">Agregar</button>`}
    <button class="ghost small" onclick="blockUser(${u.id})">Bloquear</button>
    <button class="ghost small" onclick="reportTarget('user',${u.id})">🚩</button></div>`).join("")
    || '<div class="card muted">Todavía no hay más gente. Invita a tus amigos.</div>'));
}
window.shareLocation = () => {
  if (!navigator.geolocation) return alert("Tu teléfono no comparte ubicación aquí.");
  navigator.geolocation.getCurrentPosition(async pos => {
    try { await api("/api/me/location", { method: "POST",
      body: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
      nearbyOnly = true; alert("✅ Ubicación guardada (redondeada a ~1 km)."); render();
    } catch (e) { alert(e.message); }
  }, () => alert("No diste permiso de ubicación. Puedes seguir usando La Colonia Hot sin compartirla."));
};
window.addFriend = async id => { await api(`/api/friends/${id}/request`, { method: "POST", body: {} }); render(); };
window.acceptFriend = async id => { await api(`/api/friends/${id}/accept`, { method: "POST", body: {} }); render(); };
window.blockUser = async id => { if (confirm("¿Bloquear a esta persona? No la verás ni te podrá escribir."))
  { await api(`/api/blocks/${id}`, { method: "POST", body: {} }); render(); } };

// ---------- Grupos ----------
async function groupsView() {
  if (groupOpen) { view = "feed"; return feedView(); }
  const d = await api("/api/groups");
  shell(`<h2>Grupos</h2><div class="card"><input id="gName" placeholder="Nombre del grupo">
    <input id="gDesc" placeholder="¿De qué es?"><button onclick="createGroup()">Crear grupo</button></div>` +
    d.groups.map(g => `<div class="card"><b>${esc(g.name)}</b><div class="muted">${esc(g.description)} · ${g.members} miembros</div>
      <div class="actions">${g.joined
        ? `<button class="small" onclick="groupOpen=${g.id};view='feed';render()">Ver publicaciones</button>`
        : `<button class="small" onclick="joinGroup(${g.id})">Unirme</button>`}</div></div>`).join(""));
}
window.createGroup = async () => { await api("/api/groups", { method: "POST",
  body: { name: document.getElementById("gName").value, description: document.getElementById("gDesc").value } }); render(); };
window.joinGroup = async id => { await api(`/api/groups/${id}/join`, { method: "POST", body: {} }); render(); };

// ---------- Mensajes ----------
async function messagesView() {
  if (chatWith) return chatView();
  const d = await api("/api/messages");
  shell(`<h2>Mensajes</h2>` + (d.chats.map(c => `<div class="card" onclick="openChat(${c.userId},'${esc(c.name)}')">
    <b>${esc(c.name)}</b><div class="muted">${esc(c.last)}</div></div>`).join("")
    || '<div class="card muted">Sin mensajes. Agrega amigos en Gente y escríbeles.</div>'));
}
window.openChat = (id, name) => { chatWith = { id, name }; view = "messages"; render(); };
async function chatView() {
  const d = await api(`/api/messages/${chatWith.id}`);
  shell(`<h2>${esc(chatWith.name)}</h2>` + d.messages.map(m =>
    `<div class="msg ${m.mine ? "mine" : ""}">${esc(m.body)}
     </div>`).join("") +
    `<div class="row"><input id="msgBody" placeholder="Escribe un mensaje">
     <button onclick="sendMsg()">Enviar</button></div>`);
}
window.sendMsg = async () => { try { await api(`/api/messages/${chatWith.id}`, { method: "POST",
  body: { body: document.getElementById("msgBody").value } }); render(); } catch (e) { alert(e.message); } };

// ---------- Avisos ----------
async function alertsView() {
  const d = await api("/api/notifications");
  shell(`<h2>Avisos</h2><button class="ghost small" onclick="enablePush()">Activar avisos en este teléfono</button>` +
    (d.notifications.map(n => `<div class="card">${esc(n.body)}<div class="muted">${new Date(n.createdAt).toLocaleString("es-MX")}</div></div>`).join("")
    || '<div class="card muted">Sin avisos.</div>'));
  api("/api/notifications/read", { method: "POST", body: {} }).catch(() => {});
}
window.enablePush = async () => {
  try { const { vapidPublicKey } = await api("/api/push/key");
    if (!vapidPublicKey) return alert("Avisos push no configurados todavía.");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true,
      applicationServerKey: Uint8Array.from(atob(vapidPublicKey.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)) });
    await api("/api/push/subscribe", { method: "POST", body: { subscription: sub.toJSON() } });
    alert("Avisos activados.");
  } catch (e) { alert("No se pudieron activar: " + e.message); }
};

// ---------- Perfil / fundador ----------
const MONTHS = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const RELATIONSHIPS = ["Soltero/a","En una relación","Casado/a","Comprometido/a","Es complicado","Prefiero no decirlo"];
async function profileView() {
  const id = profileId || me.id;
  let d;
  try {
    const [profile, stories] = await Promise.all([
      api(`/api/profile/${id}`),
      api("/api/stories").catch(() => ({ stories: [] }))]);
    d = profile; lastStories = stories.stories || [];
  }
  catch (e) { shell(`<div class="card center">${esc(e.message)}</div>`); return; }
  const u = d.user, isMe = d.isMe, profileHasStory = hasActiveStory(u.id);
  if (isMe) me = { ...me, ...u };
  const info = [
    u.work && ["💼", `Trabaja en <b>${esc(u.work)}</b>`],
    u.studies && ["🎓", `Estudió en <b>${esc(u.studies)}</b>`],
    u.city && ["📍", `Vive en <b>${esc(u.city)}</b>`],
    u.relationship && ["❤️", `<b>${esc(u.relationship)}</b>`],
    u.birthdayDay && u.birthdayMonth && ["🎂", `Cumpleaños: <b>${u.birthdayDay} de ${MONTHS[u.birthdayMonth - 1]}</b>`],
  ].filter(Boolean);
  const tabContent = {
    posts: `
      ${info.length || isMe ? `<div class="card"><h3>Información</h3>
        <div class="info-list">${info.map(([ico, txt]) => `<div><span class="ico">${ico}</span><span>${txt}</span></div>`).join("")
          || '<p class="muted">Agrega tu trabajo, estudios, ciudad y cumpleaños con «Editar perfil».</p>'}</div></div>` : ""}
      ${d.friends.length ? `<div class="card"><h3>Amigos · ${d.friendCount}</h3>
        <div class="grid3">${d.friends.slice(0, 6).map(f => `<div class="cell" onclick="openProfile(${f.id})">
          ${f.profileVideoMediaId ? `<video class="grid-video" src="/media/${f.profileVideoMediaId}" ${f.photoMediaId ? `poster="/media/${f.photoMediaId}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>` : f.photoMediaId ? `<img src="/media/${f.photoMediaId}" alt="">` : `<div class="initial">${esc((f.name || "?")[0].toUpperCase())}</div>`}
          <div class="cap">${esc(f.name)}</div></div>`).join("")}</div></div>` : ""}
      <h2>Publicaciones</h2>
      ${d.posts.map(postCard).join("") || '<div class="card center muted">Todavía no hay publicaciones.</div>'}`,
    photos: `<div class="card"><h3>Fotos</h3>
      ${d.photos.length ? `<div class="grid3">${d.photos.map(ph =>
        `<div class="cell"><img src="/media/${ph.mediaId}" alt=""></div>`).join("")}</div>`
        : '<p class="muted">Todavía no hay fotos. Sube tu foto de perfil, tu portada o publica una foto.</p>'}</div>`,
    friends: `<div class="card"><h3>Amigos · ${d.friendCount}</h3>
      ${d.friends.length ? `<div class="grid3">${d.friends.map(f => `<div class="cell" onclick="openProfile(${f.id})">
        ${f.profileVideoMediaId ? `<video class="grid-video" src="/media/${f.profileVideoMediaId}" ${f.photoMediaId ? `poster="/media/${f.photoMediaId}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>` : f.photoMediaId ? `<img src="/media/${f.photoMediaId}" alt="">` : `<div class="initial">${esc((f.name || "?")[0].toUpperCase())}</div>`}
        <div class="cap">${esc(f.name)}</div></div>`).join("")}</div>`
        : '<p class="muted">Todavía no hay amigos aquí. Busca gente en la pestaña Gente.</p>'}</div>`,
    info: `<div class="card"><h3>Información</h3>
      <div class="info-list">
        <div><span class="ico">👤</span><span>${esc(u.name)} ${u.founder ? '<span class="badge">FUNDADOR</span>' : ""}</span></div>
        ${u.bio ? `<div><span class="ico">💬</span><span>${esc(u.bio)}</span></div>` : ""}
        ${info.map(([ico, txt]) => `<div><span class="ico">${ico}</span><span>${txt}</span></div>`).join("")}
      </div>
      ${isMe ? '<button style="width:100%;margin-top:10px" onclick="editProfileView()">✏️ Editar perfil</button>' : ""}
      </div>`,
  }[profileTab] || "";
  shell(`
    <div class="profile-head">
      <div class="cover">${u.coverVideoMediaId
          ? `<video class="cover-video" style="${coverStyle(u)}" src="/media/${u.coverVideoMediaId}" ${u.coverMediaId ? `poster="/media/${u.coverMediaId}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata" aria-label="Portada en movimiento"></video>`
          : u.coverMediaId ? `<img style="${coverStyle(u)}" src="/media/${u.coverMediaId}" alt="">` : ""}
        ${isMe ? `<button class="edit-cover" onclick="document.getElementById('coverFile').click()">📷 Foto de portada</button>
        <button class="edit-cover edit-cover-video" onclick="document.getElementById('coverVideoFile').click()">🎬 Video de portada</button>
        ${(me.coverVideoMediaId || me.coverMediaId) ? `<button class="edit-cover edit-cover-adjust" onclick="openCoverEditor()">🎯 Ajustar portada</button>` : ""}
        <input id="coverFile" type="file" accept="image/*" style="display:none" onchange="saveCover(this)">
        <input id="coverVideoFile" type="file" accept="video/*" style="display:none" onchange="saveCoverVideoOnly(this)">` : ""}
      </div>
      <div class="profile-main">
        <div class="profile-photo${profileHasStory ? " has-story" : ""}"${profileHasStory ? ` title="Ver historia" onclick="openStoryByAuthor(event,${u.id})"` : ""}>${u.profileVideoMediaId ? `<video src="/media/${u.profileVideoMediaId}" ${u.photoMediaId ? `poster="/media/${u.photoMediaId}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>` : u.photoMediaId ? `<img src="/media/${u.photoMediaId}" alt="">` : esc((u.name || "?")[0].toUpperCase())}</div>
        ${profileHasStory ? `<p class="muted center" style="margin:6px 0 0">Toca la foto para ver su historia</p>` : ""}
        <div class="profile-name">${esc(u.name)} ${u.founder ? '<span class="badge">FUNDADOR</span>' : ""}</div>
        ${u.bio ? `<div class="profile-bio">${esc(u.bio)}</div>` : ""}
        <div class="muted" style="margin-top:4px">${d.friendCount} amigo${d.friendCount === 1 ? "" : "s"}${u.city ? " · 📍 " + esc(u.city) : ""}</div>
        <div class="profile-btns">
          ${isMe ? `<button onclick="editProfileView()">✏️ Editar perfil</button>
                    <button class="ghost" onclick="document.getElementById('photoFile').click()">📷 Foto de perfil</button>
                    <button class="ghost" onclick="document.getElementById('profileVideoFile').click()">🎬 Video de perfil</button>
                    <input id="photoFile" type="file" accept="image/*" style="display:none" onchange="savePhotoOnly(this)">
                    <input id="profileVideoFile" type="file" accept="video/*" style="display:none" onchange="saveProfileVideoOnly(this)">`
            : d.isFriend ? `<button onclick="openChat(${u.id},'${esc(u.name)}')">💬 Mensaje</button>
                    <button class="ghost" onclick="blockUser(${u.id})">Bloquear</button>`
            : d.received ? `<button onclick="acceptFriend(${u.id})">✓ Aceptar solicitud</button>
                    <button class="ghost" onclick="blockUser(${u.id})">Bloquear</button>`
            : d.sent ? `<button class="ghost" disabled>Solicitud enviada</button>
                    <button class="ghost" onclick="blockUser(${u.id})">Bloquear</button>`
            : `<button onclick="addFriend(${u.id})">➕ Agregar amigo</button>
               <button class="ghost" onclick="reportTarget('user',${u.id})">🚩 Reportar</button>`}
        </div>
        <div class="profile-tabs">
          ${[["posts","Publicaciones"],["photos","Fotos"],["friends","Amigos"],["info","Información"]]
            .map(([t, l]) => `<button class="${profileTab === t ? "on" : ""}" onclick="profileTab='${t}';render()">${l}</button>`).join("")}
        </div>
      </div>
    </div>
    ${tabContent}
    ${isMe ? `
    ${installButton()}
    <div class="card center"><b>🎁 La Colonia Hot es 100% gratis, para siempre.</b>
    <p class="muted">Sin Premium ni pagos: todo incluido para todos.</p></div>
    ${me.founder ? `<div class="card"><h2>Panel del fundador</h2><div id="admin">Cargando…</div></div>` : ""}
    <p class="center muted">Solo mayores de 18 años · <a href="#" onclick="rulesView();return false">Reglas</a></p>
    <button class="ghost" onclick="logout()">Cerrar sesión</button>` : ""}`);
  if (isMe && me.founder) loadAdmin();
}

// ---------- Encuadre de portada según la toma: arrastrar + zoom ----------
const coverStyle = u => `object-position:${u.coverPosX ?? 50}% ${u.coverPosY ?? 50}%;transform:scale(${u.coverZoom ?? 1});transform-origin:${u.coverPosX ?? 50}% ${u.coverPosY ?? 50}%`;
let coverEdit = null;
window.openCoverEditor = (file = null, kind = null, returnToEdit = false) => {
  const isVideo = kind ? kind === "video" : !!me.coverVideoMediaId;
  const src = file ? URL.createObjectURL(file)
    : isVideo ? `/media/${me.coverVideoMediaId}` : `/media/${me.coverMediaId}`;
  coverEdit = { file, isVideo, returnToEdit,
    x: file ? 50 : (me.coverPosX ?? 50), y: file ? 50 : (me.coverPosY ?? 50),
    zoom: file ? 1 : (me.coverZoom ?? 1) };
  const el = document.createElement("div");
  el.id = "coverEditor"; el.className = "cover-editor";
  el.innerHTML = `<div class="cover-editor-card">
    <h3 style="margin-top:0">🎯 Ajusta tu portada</h3>
    <p class="muted">Arrastra ${isVideo ? "el video" : "la foto"} para encuadrarla según la toma y usa el zoom si quieres acercar.</p>
    <div class="cover-frame" id="coverFrame">${isVideo
      ? `<video id="coverFrameMedia" src="${src}" autoplay muted loop playsinline ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}"></video>`
      : `<img id="coverFrameMedia" src="${src}" alt="">`}</div>
    <label class="muted">Zoom</label>
    <input id="coverZoom" type="range" min="1" max="3" step="0.01" value="${coverEdit.zoom}" oninput="coverZoomInput(this.value)">
    <div class="row"><button class="ghost grow" onclick="closeCoverEditor()">Cancelar</button>
    <button class="grow" id="coverSaveBtn" onclick="saveCoverEditor()">Guardar portada</button></div></div>`;
  document.body.appendChild(el);
  applyCoverFrame();
  const frame = document.getElementById("coverFrame");
  const pointers = new Map(); let lastDist = 0;
  frame.addEventListener("pointerdown", e => { pointers.set(e.pointerId, e); frame.setPointerCapture(e.pointerId); });
  frame.addEventListener("pointermove", e => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId); pointers.set(e.pointerId, e);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (lastDist) { coverEdit.zoom = Math.min(3, Math.max(1, coverEdit.zoom * dist / lastDist));
        document.getElementById("coverZoom").value = coverEdit.zoom; applyCoverFrame(); }
      lastDist = dist; return;
    }
    const r = frame.getBoundingClientRect();
    coverEdit.x = Math.min(100, Math.max(0, coverEdit.x - (e.clientX - prev.clientX) / r.width * 100 / coverEdit.zoom));
    coverEdit.y = Math.min(100, Math.max(0, coverEdit.y - (e.clientY - prev.clientY) / r.height * 100 / coverEdit.zoom));
    applyCoverFrame();
  });
  const end = e => { pointers.delete(e.pointerId); lastDist = 0; };
  frame.addEventListener("pointerup", end); frame.addEventListener("pointercancel", end);
};
function applyCoverFrame() {
  const m = document.getElementById("coverFrameMedia"); if (!m || !coverEdit) return;
  m.style.objectPosition = `${coverEdit.x}% ${coverEdit.y}%`;
  m.style.transform = `scale(${coverEdit.zoom})`;
  m.style.transformOrigin = `${coverEdit.x}% ${coverEdit.y}%`;
}
window.coverZoomInput = v => { if (coverEdit) { coverEdit.zoom = Number(v); applyCoverFrame(); } };
window.closeCoverEditor = () => { document.getElementById("coverEditor")?.remove(); coverEdit = null; };
window.saveCoverEditor = async () => {
  if (!coverEdit) return;
  const btn = document.getElementById("coverSaveBtn");
  const frame = { coverPosX: coverEdit.x, coverPosY: coverEdit.y, coverZoom: coverEdit.zoom };
  try {
    if (btn) { btn.disabled = true; btn.textContent = "Guardando…"; }
    if (coverEdit.file && coverEdit.isVideo) await uploadCoverVideo(coverEdit.file, frame);
    else if (coverEdit.file) await api("/api/me/cover", { method: "POST",
      body: { dataUrl: await fileToDataUrl(coverEdit.file), ...frame } });
    else await api("/api/me/cover-position", { method: "POST", body: frame });
    me = (await api("/api/me")).user;
    const back = coverEdit.returnToEdit; closeCoverEditor();
    alert("✅ Portada guardada con tu encuadre");
    if (back) editProfileView(); else { profileId = me.id; render(); }
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Guardar portada"; }
    alert("No se pudo guardar la portada: " + e.message);
  }
};
window.saveCover = input => {
  const file = input.files[0]; input.value = ""; if (!file) return;
  openCoverEditor(file, "image");
};
async function uploadCoverVideo(file, frame = {}) {
  if (!file.type.startsWith("video/")) throw new Error("Elige un video para tu portada.");
  if (file.size > 50 * 1024 * 1024) throw new Error("El video de portada pasa de 50 MB. Elige uno de menor calidad.");
  const duration = await videoDuration(file);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("No se pudo leer ese video.");
  return api("/api/me/cover-video", { method: "POST",
    body: { dataUrl: await rawFileToDataUrl(file), durationSeconds: duration, ...frame } });
}
window.saveCoverVideoOnly = input => {
  const file = input.files[0]; input.value = ""; if (!file) return;
  openCoverEditor(file, "video");
};
window.removeCoverVideo = async () => {
  if (!confirm("¿Quitar tu video de portada?")) return;
  try {
    await api("/api/me/cover-video", { method: "DELETE", body: {} });
    me = (await api("/api/me")).user; alert("Video de portada quitado."); render();
  } catch (e) { alert("No se pudo quitar: " + e.message); }
};
window.coverFromEdit = (input, kind) => {
  const file = input.files[0]; input.value = ""; if (!file) return;
  openCoverEditor(file, kind, true);
};
window.previewCoverVideo = async input => {
  const file = input.files[0], box = document.getElementById("pCoverVideoPreview");
  if (!file || !box) return;
  try {
    const duration = await videoDuration(file);
    box.innerHTML = `<video class="cover-video-preview" src="${URL.createObjectURL(file)}" autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline></video>
      <p class="muted">Dura ${Math.round(duration)} segundos. Se verá en bucle sin sonido en tu portada${duration > 99 ? ", recortado a 1:39" : ""}. Toca «Guardar cambios».</p>`;
  } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; input.value = ""; }
};
window.savePhotoOnly = async input => {
  const file = input.files[0]; if (!file) return;
  try { await api("/api/me/photo", { method: "POST", body: { dataUrl: await fileToDataUrl(file) } });
    me = (await api("/api/me")).user; alert("✅ Foto de perfil guardada"); render();
  } catch (e) { alert("No se pudo guardar la foto: " + e.message); }
};
const videoDuration = file => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file), video = document.createElement("video");
  video.preload = "metadata";
  video.onloadedmetadata = () => { const d = video.duration; URL.revokeObjectURL(url); resolve(d); };
  video.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo leer ese video.")); };
  video.src = url;
});
async function uploadProfileVideo(file) {
  if (!file.type.startsWith("video/")) throw new Error("Elige un video para tu perfil.");
  if (file.size > 50 * 1024 * 1024) throw new Error("El video de perfil pasa de 50 MB. Elige uno de menor calidad.");
  const duration = await videoDuration(file);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("No se pudo leer ese video.");
  return api("/api/me/profile-video", { method: "POST",
    body: { dataUrl: await rawFileToDataUrl(file), durationSeconds: duration } });
}
window.saveProfileVideoOnly = async input => {
  const file = input.files[0]; if (!file) return;
  try {
    await uploadProfileVideo(file);
    me = (await api("/api/me")).user;
    alert("✅ Video de perfil guardado. Se reproduce en bucle sin sonido (máximo 1:39).");
    render();
  } catch (e) { alert("No se pudo guardar el video: " + e.message); }
  finally { input.value = ""; }
};
window.removeProfileVideo = async () => {
  if (!confirm("¿Quitar tu video de perfil?")) return;
  try {
    await api("/api/me/profile-video", { method: "DELETE", body: {} });
    me = (await api("/api/me")).user; alert("Video de perfil quitado."); render();
  } catch (e) { alert("No se pudo quitar: " + e.message); }
};
window.editProfileView = () => {
  shell(`<h2>✏️ Editar perfil</h2>
    <div class="card">
    <label class="muted">Foto de portada</label>
    ${me.coverMediaId ? `<img class="post-media" style="width:100%;margin:6px 0;border-radius:10px" src="/media/${me.coverMediaId}" alt="">` : ""}
    <input id="pCover" type="file" accept="image/*" onchange="coverFromEdit(this,'image')">
    <div id="pCoverPreview" class="center"></div>
    <label class="muted">🎬 Video de portada en movimiento (de 1 segundo a 1:39; bucle sin sonido)</label>
    ${me.coverVideoMediaId ? `<video class="cover-video-preview" src="/media/${me.coverVideoMediaId}" ${me.coverMediaId ? `poster="/media/${me.coverMediaId}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>
    <button class="ghost small" onclick="removeCoverVideo()">Quitar video de portada</button>` : ""}
    <input id="pCoverVideo" type="file" accept="video/*" onchange="coverFromEdit(this,'video')">
    <div id="pCoverVideoPreview" class="center"></div>
    <label class="muted">Foto de perfil</label>
    <input id="pPhoto" type="file" accept="image/*" onchange="previewProfilePhoto(this)">
    <div id="pPhotoPreview" class="center"></div>
    <label class="muted">🎬 Video de perfil en movimiento (de 1 segundo a 1:39; se reproduce en bucle sin sonido)</label>
    ${me.profileVideoMediaId ? `<video class="profile-video-preview" src="/media/${me.profileVideoMediaId}" ${me.photoMediaId ? `poster="/media/${me.photoMediaId}"` : ""} autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline preload="metadata"></video>
    <button class="ghost small" onclick="removeProfileVideo()">Quitar video de perfil</button>` : ""}
    <input id="pProfileVideo" type="file" accept="video/*" onchange="previewProfileVideo(this)">
    <div id="pProfileVideoPreview" class="center"></div>
    <label class="muted">Nombre visible</label>
    <input id="pName" value="${esc(me.name)}" placeholder="Tu nombre visible">
    <label class="muted">Bio</label>
    <textarea id="pBio" placeholder="Cuéntanos de ti">${esc(me.bio)}</textarea>
    <label class="muted">Ciudad</label>
    <input id="pCity" value="${esc(me.city)}" placeholder="Tu ciudad">
    <label class="muted">Trabajo</label>
    <input id="pWork" value="${esc(me.work || "")}" placeholder="¿Dónde trabajas?">
    <label class="muted">Estudios</label>
    <input id="pStudies" value="${esc(me.studies || "")}" placeholder="¿Dónde estudiaste?">
    <label class="muted">Estado civil</label>
    <select id="pRelationship"><option value="">Sin decir</option>
      ${RELATIONSHIPS.map(r => `<option ${me.relationship === r ? "selected" : ""}>${r}</option>`).join("")}</select>
    <label class="muted">Cumpleaños (solo día y mes, sin año)</label>
    <div class="row">
      <input id="pBirthDay" type="number" min="1" max="31" placeholder="Día" value="${me.birthdayDay || ""}">
      <select id="pBirthMonth"><option value="">Mes</option>
        ${MONTHS.map((m, i) => `<option value="${i + 1}" ${me.birthdayMonth === i + 1 ? "selected" : ""}>${m}</option>`).join("")}</select>
    </div>
    <button id="saveProfileBtn" style="width:100%" onclick="saveProfile()">Guardar cambios</button>
    <p class="muted center">Tu nombre, fotos y videos se actualizan al instante en toda La Colonia Hot.</p>
    <button class="ghost" style="width:100%" onclick="render()">Cancelar</button>
    </div>`);
};
window.previewEditPhoto = (input, boxId) => {
  const file = input.files[0], box = document.getElementById(boxId);
  if (file && box) box.innerHTML = `<img class="post-media" style="width:100%;margin:6px 0;border-radius:10px" src="${URL.createObjectURL(file)}" alt="Vista previa">
    <p class="muted">Así se verá. Toca «Guardar cambios».</p>`;
};
window.previewProfilePhoto = input => {
  const file = input.files[0], box = document.getElementById("pPhotoPreview");
  if (file && box) box.innerHTML = `<img class="post-media" style="width:100%;margin:6px 0;border-radius:10px" src="${URL.createObjectURL(file)}" alt="Tu nueva foto">
    <p class="muted">Así se verá tu foto. Toca «Guardar cambios».</p>`;
};
window.previewProfileVideo = async input => {
  const file = input.files[0], box = document.getElementById("pProfileVideoPreview");
  if (!file || !box) return;
  try {
    const duration = await videoDuration(file);
    if (!Number.isFinite(duration) || duration <= 0) {
      box.innerHTML = `<p class="error">No se pudo leer ese video.</p>`;
      input.value = ""; return;
    }
    box.innerHTML = `<video class="profile-video-preview" src="${URL.createObjectURL(file)}" autoplay muted loop ontimeupdate="if(this.currentTime>=99){this.currentTime=0;this.play().catch(()=>{})}" playsinline></video>
      <p class="muted">Dura ${Math.round(duration)} segundos. Se verá en bucle sin sonido${duration > 99 ? ", recortado a 1:39" : ""}. Toca «Guardar cambios».</p>`;
  } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; input.value = ""; }
};
window.saveProfile = async () => {
  const btn = document.getElementById("saveProfileBtn");
  const name = document.getElementById("pName").value.trim();
  if (!name) return alert("Escribe tu nombre visible.");
  try {
    if (btn) { btn.disabled = true; btn.textContent = "Guardando…"; }
    const file = document.getElementById("pPhoto").files[0];
    if (file) await api("/api/me/photo", { method: "POST", body: { dataUrl: await fileToDataUrl(file) } });
    const profileVideo = document.getElementById("pProfileVideo")?.files[0];
    if (profileVideo) await uploadProfileVideo(profileVideo);
    await api("/api/me", { method: "POST", body: { name,
      city: document.getElementById("pCity").value, bio: document.getElementById("pBio").value,
      work: document.getElementById("pWork").value, studies: document.getElementById("pStudies").value,
      relationship: document.getElementById("pRelationship").value,
      birthdayDay: document.getElementById("pBirthDay").value || null,
      birthdayMonth: document.getElementById("pBirthMonth").value || null } });
    me = (await api("/api/me")).user;
    alert("✅ Perfil guardado: " + me.name);
    profileId = me.id; profileTab = "posts"; render();
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Guardar cambios"; }
    alert("No se pudo guardar: " + e.message);
  }
};
// ---------- Buscador ----------
async function searchView() {
  shell(`<h2>🔍 Buscar</h2><p class="muted">Buscando «${esc(searchTerm)}»…</p>`);
  const d = await api(`/api/search?q=${encodeURIComponent(searchTerm)}`).catch(() => ({ people: [], groups: [] }));
  shell(`<h2>🔍 Resultados para «${esc(searchTerm)}»</h2>
    <h3>Personas</h3>
    ${d.people.map(u => `<div class="card person">
      <div onclick="openProfile(${u.id})" style="cursor:pointer">${avatar(u.name, u.photoMediaId, u.id, u.profileVideoMediaId)}</div>
      <div class="grow"><b onclick="openProfile(${u.id})" style="cursor:pointer">${esc(u.name)}</b>
      ${u.founder ? '<span class="badge">FUNDADOR</span>' : ""}
      <div class="muted">${esc(u.city)} ${esc(u.bio)}</div></div></div>`).join("")
      || '<div class="card muted">Nadie con ese nombre o ciudad.</div>'}
    <h3>Grupos</h3>
    ${d.groups.map(g => `<div class="card"><b>${esc(g.name)}</b>
      <div class="muted">${esc(g.description)} · ${g.members} miembros</div>
      <div class="actions">${g.joined
        ? `<button class="small" onclick="groupOpen=${g.id};view='feed';render()">Ver publicaciones</button>`
        : `<button class="small" onclick="joinGroup(${g.id})">Unirme</button>`}</div></div>`).join("")
      || '<div class="card muted">Sin grupos con ese nombre.</div>'}`);
}
window.logout = async () => { await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {}); try { localStorage.removeItem("vecindad_token"); } catch {} me = null; render(); };
async function loadAdmin() {
  const d = await api("/api/admin/overview");
  document.getElementById("admin").innerHTML =
    `<p>Usuarios: <b>${d.users}</b> · Publicaciones: <b>${d.posts}</b> · Grupos: <b>${d.groups}</b></p>
     <h3>Reportes abiertos (${d.reports.length})</h3>` +
    (d.reports.map(r => `<div class="card">${esc(r.target_type)} #${r.target_id} — ${esc(r.reason)}
      <div class="muted">Reportó ${esc(r.reporter_name)}</div>
      <div class="actions">
      <button class="ghost small" onclick="resolveReport(${r.id},'dismiss')">Descartar</button>
      <button class="ghost small" onclick="resolveReport(${r.id},'hide')">Ocultar contenido</button>
      <button class="small" onclick="resolveReport(${r.id},'suspend')">Suspender cuenta</button></div></div>`).join("")
      || '<p class="muted">Sin reportes.</p>');
}
window.resolveReport = async (id, action) => { await api(`/api/admin/reports/${id}/resolve`, { method: "POST", body: { action } }); render(); };

render();
