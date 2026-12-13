// La Colonia Hot — red social 100% gratuita, solo para mayores de 18 años.
// Solo social: muro, historias, amigos, grupos, mensajes y gente cercana.
// Sin pagos ni Premium. Lo ilegal (menores, sin consentimiento, delitos)
// se reporta, se revisa en el panel del fundador y se elimina con la cuenta.
import express from "express";
import pg from "pg";
import webpush from "web-push";
import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const BASE = process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`;
const FOUNDER_CODE = process.env.FOUNDER_CLAIM_CODE || "";
const CRON_SECRET = process.env.CRON_SECRET || "";
const isProd = process.env.NODE_ENV === "production";

// ---------- Base de datos ----------
let pool;
if (process.env.DATABASE_URL) {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
} else if (process.env.PG_MEM === "1") {
  const { newDb } = await import("pg-mem");
  const db = newDb();
  const adapter = db.adapters.createPg();
  pool = new adapter.Pool();
  console.warn("[db] PG_MEM=1: base en memoria (solo pruebas locales).");
} else {
  console.error("[db] Falta DATABASE_URL"); process.exit(1);
}
const q = (sql, params = []) => pool.query(sql, params);
const schema = readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8");
await q(schema);

// ---------- Utilidades ----------
const hashSecret = (s) => { const salt = randomBytes(16).toString("hex"); return `scrypt:${salt}:${scryptSync(s, salt, 64).toString("hex")}`; };
const verifySecret = (s, stored) => {
  if (!stored) return false; const p = stored.split(":"); if (p.length !== 3) return false;
  const h = scryptSync(s, p[1], 64), e = Buffer.from(p[2], "hex");
  return h.length === e.length && timingSafeEqual(h, e);
};
const hashToken = (t) => createHash("sha256").update(t).digest("hex");
const ageOf = (birth) => {
  const b = new Date(birth), now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  if (now < new Date(now.getFullYear(), b.getMonth(), b.getDate())) a--;
  return a;
};
const clean = (s, max = 2000) => String(s ?? "").trim().slice(0, max);
const RELATIONSHIPS = ["", "Soltero/a", "En una relación", "Casado/a", "Comprometido/a", "Es complicado", "Prefiero no decirlo"];
const pubUser = (u) => {
  if (!u) return u;
  const birth = u.birth_date ? new Date(u.birth_date) : null;
  return { id: u.id, name: u.name, city: u.city, bio: u.bio, photoMediaId: u.photo_media_id,
    profileVideoMediaId: u.profile_video_media_id || null,
    profileVideoDurationSeconds: u.profile_video_duration_seconds || null,
    coverMediaId: u.cover_media_id || null, coverVideoMediaId: u.cover_video_media_id || null,
    coverVideoDurationSeconds: u.cover_video_duration_seconds || null,
    coverPosX: u.cover_pos_x ?? 50, coverPosY: u.cover_pos_y ?? 50, coverZoom: u.cover_zoom ?? 1,
    work: u.work || "", studies: u.studies || "",
    relationship: u.relationship || "",
    birthdayDay: u.birthday_day ?? (birth ? birth.getUTCDate() : null),
    birthdayMonth: u.birthday_month ?? (birth ? birth.getUTCMonth() + 1 : null),
    founder: !!u.is_founder };
};

// ---------- Correo (Brevo) ----------
async function sendEmail(to, subject, text) {
  const key = process.env.BREVO_API_KEY, sender = process.env.BREVO_SENDER_EMAIL;
  if (!key || !sender) { console.warn("[mail] Sin Brevo: correo no enviado a", to); return false; }
  try {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST",
      headers: { "Content-Type": "application/json", "api-key": key },
      body: JSON.stringify({ sender: { email: sender, name: "La Colonia Hot" }, to: [{ email: to }],
        subject, textContent: text, htmlContent: `<p>${text.replace(/\n/g, "<br>")}</p>` }) });
    return r.ok;
  } catch { return false; }
}

// ---------- Push web ----------
const VAPID_PUB = process.env.VAPID_PUBLIC_KEY || "", VAPID_PRIV = process.env.VAPID_PRIVATE_KEY || "";
if (VAPID_PUB && VAPID_PRIV) webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:noreply@lavecindad.mx", VAPID_PUB, VAPID_PRIV);
async function notify(userId, kind, body, link = "") {
  await q("INSERT INTO notifications (user_id,kind,body,link) VALUES ($1,$2,$3,$4)", [userId, kind, body, link]);
  if (!VAPID_PUB) return;
  const subs = (await q("SELECT * FROM push_subscriptions WHERE user_id=$1", [userId])).rows;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify({ title: "La Colonia Hot", body, link })); }
    catch { await q("DELETE FROM push_subscriptions WHERE id=$1", [s.id]); }
  }
}

// ---------- App ----------
const app = express();
app.use(express.json({ limit: "150mb" })); // video de 100 MB en base64 + margen
app.get("/health", (_req, res) => res.json({ ok: true, app: "la-vecindad" }));

async function currentUser(req) {
  const cookie = req.headers.cookie || "";
  const m = cookie.match(/vecindad_session=([a-f0-9]+)/) ||
    String(req.headers.authorization || "").match(/^Bearer ([a-f0-9]+)$/);
  if (!m) return null;
  const r = await q(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=$1 AND s.expires_at>now()`, [hashToken(m[1])]);
  const u = r.rows[0];
  if (!u || u.suspended) return null;
  return u;
}
const requireUser = async (req, res, next) => {
  req.user = await currentUser(req);
  if (!req.user) return res.status(401).json({ error: "Entra con tu correo para continuar." });
  next();
};
const requireFounder = (req, res, next) =>
  req.user?.is_founder ? next() : res.status(403).json({ error: "Solo el fundador." });
async function startSession(res, userId, days = 90) {
  const token = randomBytes(32).toString("hex");
  await q("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+($3||' days')::interval)",
    [hashToken(token), userId, String(days)]);
  res.setHeader("Set-Cookie", `vecindad_session=${token}; HttpOnly; Path=/; Max-Age=${days * 86400}; SameSite=Lax${isProd ? "; Secure" : ""}`);
  return token;
}
const notIn = (ids) => `(${[...ids.map(Number).filter(Boolean), 0].join(",")})`;
const blockedIds = async (uid) =>
  (await q("SELECT blocked_id FROM blocks WHERE blocker_id=$1 UNION SELECT blocker_id FROM blocks WHERE blocked_id=$1", [uid])).rows.map(r => r.blocked_id);
async function areFriends(a, b) {
  const r = await q(`SELECT 1 FROM friendships WHERE status='accepted' AND
    ((requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1))`, [a, b]);
  return r.rows.length > 0;
}

// ---------- Registro 18+ (correo + código) ----------
app.post("/api/auth/request-code", async (req, res) => {
  const email = clean(req.body.email, 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: "Correo no válido." });
  const code = String(randomInt(100000, 1000000));
  await q("INSERT INTO login_codes (email,code_hash,expires_at) VALUES ($1,$2,now()+interval '30 minutes')",
    [email, hashSecret(code)]);
  await sendEmail(email, `Tu código de acceso — La Colonia Hot (${code})`,
    `Hola,\n\nTu código para entrar a La Colonia Hot es: ${code}\n\nVence en 30 minutos. La Colonia Hot es solo para mayores de 18 años.`);
  res.json({ ok: true, ...(isProd ? {} : { devCode: code }) });
});

app.post("/api/auth/verify", async (req, res) => {
  const email = clean(req.body.email, 200).toLowerCase();
  const code = clean(req.body.code, 10);
  const r = await q(`SELECT * FROM login_codes WHERE email=$1 AND used=FALSE AND expires_at>now()
    ORDER BY id DESC LIMIT 1`, [email]);
  const row = r.rows[0];
  if (!row || !verifySecret(code, row.code_hash)) return res.status(400).json({ error: "Código incorrecto o vencido." });
  let user = (await q("SELECT * FROM users WHERE email=$1", [email])).rows[0];
  const isNew = !user;
  if (!user) {
    // Registro nuevo: fecha de nacimiento y reglas, obligatorias.
    const birth = clean(req.body.birthDate, 10);
    if (!birth || isNaN(Date.parse(birth))) return res.status(400).json({ error: "Falta tu fecha de nacimiento.", needProfile: true });
    if (ageOf(birth) < 18) return res.status(403).json({ error: "La Colonia Hot es solo para mayores de 18 años." });
    if (req.body.acceptRules !== true) return res.status(400).json({ error: "Acepta las reglas para registrarte.", needProfile: true });
    const name = clean(req.body.name, 80);
    if (!name) return res.status(400).json({ error: "Falta tu nombre.", needProfile: true });
    user = (await q(`INSERT INTO users (email,name,city,birth_date)
      VALUES ($1,$2,$3,$4) RETURNING *`,
      [email, name, clean(req.body.city, 80), birth])).rows[0];
    await notify(user.id, "welcome", "Bienvenido a La Colonia Hot: 100% gratis, para siempre.");
  }
  if (user.suspended) return res.status(403).json({ error: "Tu cuenta está suspendida." });
  await q("UPDATE login_codes SET used=TRUE WHERE id=$1", [row.id]);
  const token = await startSession(res, user.id, user.is_founder ? 3650 : 90);
  res.json({ ok: true, token, user: pubUser(user), isNew });
});
app.post("/api/auth/logout", requireUser, async (req, res) => {
  const m = (req.headers.cookie || "").match(/vecindad_session=([a-f0-9]+)/) ||
    String(req.headers.authorization || "").match(/^Bearer ([a-f0-9]+)$/);
  if (m) await q("DELETE FROM sessions WHERE token_hash=$1", [hashToken(m[1])]);
  res.setHeader("Set-Cookie", "vecindad_session=; HttpOnly; Path=/; Max-Age=0");
  res.json({ ok: true });
});
app.get("/api/me", requireUser, async (req, res) => { res.json({ user: pubUser(req.user), free: true }); });
app.post("/api/me", requireUser, async (req, res) => {
  const cur = req.user;
  const pick = (key, max) => req.body[key] === undefined ? (cur[key] ?? "") : clean(req.body[key], max);
  const relationship = req.body.relationship === undefined ? (cur.relationship || "")
    : clean(req.body.relationship, 40);
  if (!RELATIONSHIPS.includes(relationship))
    return res.status(400).json({ error: "Estado civil no válido." });
  const bDay = req.body.birthdayDay === undefined ? cur.birthday_day
    : (req.body.birthdayDay === "" || req.body.birthdayDay === null ? null : Number(req.body.birthdayDay));
  const bMonth = req.body.birthdayMonth === undefined ? cur.birthday_month
    : (req.body.birthdayMonth === "" || req.body.birthdayMonth === null ? null : Number(req.body.birthdayMonth));
  if ((bDay !== null && !(bDay >= 1 && bDay <= 31)) || (bMonth !== null && !(bMonth >= 1 && bMonth <= 12)))
    return res.status(400).json({ error: "Cumpleaños no válido: día 1-31 y mes 1-12." });
  const u = (await q(`UPDATE users SET name=CASE WHEN $2='' THEN name ELSE $2 END, city=$3, bio=$4,
      work=$5, studies=$6, relationship=$7, birthday_day=$8, birthday_month=$9
    WHERE id=$1 RETURNING *`,
    [req.user.id, clean(req.body.name, 80), pick("city", 80), pick("bio", 300),
     pick("work", 120), pick("studies", 120), relationship, bDay, bMonth])).rows[0];
  res.json({ user: pubUser(u) });
});

// Fundador: reclamar con código (env) y PIN; luego entra con PIN.
app.post("/api/founder/claim", async (req, res) => {
  if (!FOUNDER_CODE || clean(req.body.code, 100) !== FOUNDER_CODE)
    return res.status(403).json({ error: "Código de fundador no válido." });
  const pin = clean(req.body.pin, 20);
  if (pin.length < 4) return res.status(400).json({ error: "Crea un PIN de al menos 4 dígitos." });
  const email = clean(req.body.email, 200).toLowerCase() || "fundador@lavecindad.mx";
  let user = (await q("SELECT * FROM users WHERE email=$1", [email])).rows[0];
  if (!user) user = (await q(`INSERT INTO users (email,name,birth_date,is_founder)
    VALUES ($1,'Salvador','1990-01-01',TRUE) RETURNING *`, [email])).rows[0];
  await q("UPDATE users SET is_founder=TRUE, suspended=FALSE WHERE id=$1", [user.id]);
  await q(`INSERT INTO settings (key,value) VALUES ('founder_pin',$1)
    ON CONFLICT (key) DO UPDATE SET value=$1`, [hashSecret(pin)]);
  const token = await startSession(res, user.id, 3650);
  res.json({ ok: true, token, user: pubUser({ ...user, is_founder: true }) });
});
app.post("/api/founder/login", async (req, res) => {
  const row = (await q("SELECT value FROM settings WHERE key='founder_pin'")).rows[0];
  if (!row || !verifySecret(clean(req.body.pin, 20), row.value))
    return res.status(403).json({ error: "PIN incorrecto." });
  const user = (await q("SELECT * FROM users WHERE is_founder=TRUE ORDER BY id LIMIT 1")).rows[0];
  if (!user) return res.status(404).json({ error: "Fundador no reclamado." });
  const token = await startSession(res, user.id, 3650);
  res.json({ ok: true, token, user: pubUser(user) });
});

// ---------- Media (foto/video) ----------
// La foto se comprime sola en el teléfono (1600 px, JPEG 0.85); el tope del
// servidor es solo red de seguridad para fotos que no se pudieron comprimir.
const MAX_PHOTO = 25 * 1024 * 1024, MAX_VIDEO = 100 * 1024 * 1024;
async function saveMedia(userId, dataUrl) {
  const m = String(dataUrl || "").match(/^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new Error("Archivo no válido.");
  const mime = m[1], bytes = Buffer.from(m[2], "base64").length;
  if (mime.startsWith("image/") && bytes > MAX_PHOTO) throw new Error("La foto es demasiado pesada. Prueba con otra foto.");
  if (mime.startsWith("video/") && bytes > MAX_VIDEO) throw new Error("El video pasa de 100 MB. Elige uno más corto o de menor calidad.");
  if (!mime.startsWith("image/") && !mime.startsWith("video/")) throw new Error("Solo foto o video.");
  const r = await q("INSERT INTO media (owner_id,mime,data) VALUES ($1,$2,$3) RETURNING id",
    [userId, mime, m[2]]);
  return r.rows[0].id;
}
app.get("/media/:id", requireUser, async (req, res) => {
  const r = await q("SELECT * FROM media WHERE id=$1", [Number(req.params.id) || 0]);
  const media = r.rows[0];
  if (!media) return res.status(404).end();
  const blocked = await blockedIds(req.user.id);
  if (blocked.includes(media.owner_id) && media.owner_id !== req.user.id) return res.status(403).end();
  res.setHeader("Content-Type", media.mime);
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.send(Buffer.from(media.data, "base64"));
});
app.post("/api/me/photo", requireUser, async (req, res) => {
  try {
    if (!String(req.body.dataUrl || "").startsWith("data:image/"))
      return res.status(400).json({ error: "La foto de perfil debe ser una imagen. Para video usa «Video de perfil»." });
    const id = await saveMedia(req.user.id, req.body.dataUrl);
    await q("UPDATE users SET photo_media_id=$2 WHERE id=$1", [req.user.id, id]);
    res.json({ ok: true, photoMediaId: id });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Foto de perfil en movimiento: video de 1 segundo a 1:39; si dura
// más, se reproduce recortado a 1:39. El teléfono
// mide la duración antes de subir; el servidor vuelve a validar duración,
// tipo y peso para que no frene la app.
app.post("/api/me/profile-video", requireUser, async (req, res) => {
  try {
    const duration = Number(req.body.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0)
      return res.status(400).json({ error: "No se pudo leer la duración del video de perfil." });
    const effectiveDuration = Math.min(duration, 99);
    const match = String(req.body.dataUrl || "").match(/^data:(video\/[\w.+;-]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: "Sube un video válido para tu perfil." });
    const bytes = Buffer.from(match[2], "base64").length;
    if (bytes > 50 * 1024 * 1024)
      return res.status(400).json({ error: "El video de perfil pasa de 50 MB. Elige uno de menor calidad." });
    const id = await saveMedia(req.user.id, req.body.dataUrl);
    await q(`UPDATE users SET profile_video_media_id=$2,
      profile_video_duration_seconds=$3 WHERE id=$1`, [req.user.id, id, effectiveDuration]);
    res.json({ ok: true, profileVideoMediaId: id, profileVideoDurationSeconds: effectiveDuration });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete("/api/me/profile-video", requireUser, async (req, res) => {
  await q(`UPDATE users SET profile_video_media_id=NULL,
    profile_video_duration_seconds=NULL WHERE id=$1`, [req.user.id]);
  res.json({ ok: true });
});


// Encuadre de portada según la toma: x/y en % y zoom, con límites seguros.
const coverFrame = (b) => {
  const clamp = (v, lo, hi, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
  return { x: clamp(b?.coverPosX, 0, 100, 50), y: clamp(b?.coverPosY, 0, 100, 50),
    zoom: clamp(b?.coverZoom, 1, 3, 1) };
};
app.post("/api/me/cover", requireUser, async (req, res) => {
  try {
    if (!String(req.body.dataUrl || "").startsWith("data:image/"))
      return res.status(400).json({ error: "La foto de portada debe ser una imagen. Para video usa «Video de portada»." });
    const id = await saveMedia(req.user.id, req.body.dataUrl);
    const f = coverFrame(req.body);
    await q("UPDATE users SET cover_media_id=$2, cover_pos_x=$3, cover_pos_y=$4, cover_zoom=$5 WHERE id=$1",
      [req.user.id, id, f.x, f.y, f.zoom]);
    res.json({ ok: true, coverMediaId: id, coverPosX: f.x, coverPosY: f.y, coverZoom: f.zoom });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
// Portada en movimiento: video de 1 segundo a 1:39, en bucle sin sonido.
// El teléfono mide la duración; el servidor valida tipo, peso y duración.
app.post("/api/me/cover-video", requireUser, async (req, res) => {
  try {
    const duration = Number(req.body.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0)
      return res.status(400).json({ error: "No se pudo leer la duración del video de portada." });
    const match = String(req.body.dataUrl || "").match(/^data:(video\/[\w.+;-]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: "Sube un video válido para tu portada." });
    const bytes = Buffer.from(match[2], "base64").length;
    if (bytes > 50 * 1024 * 1024)
      return res.status(400).json({ error: "El video de portada pasa de 50 MB. Elige uno de menor calidad." });
    const id = await saveMedia(req.user.id, req.body.dataUrl);
    const f = coverFrame(req.body);
    await q(`UPDATE users SET cover_video_media_id=$2, cover_video_duration_seconds=$3,
      cover_pos_x=$4, cover_pos_y=$5, cover_zoom=$6 WHERE id=$1`,
      [req.user.id, id, Math.min(duration, 99), f.x, f.y, f.zoom]);
    res.json({ ok: true, coverVideoMediaId: id, coverVideoDurationSeconds: Math.min(duration, 99),
      coverPosX: f.x, coverPosY: f.y, coverZoom: f.zoom });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
// Solo ajustar el encuadre de la portada actual, sin subir archivo nuevo.
app.post("/api/me/cover-position", requireUser, async (req, res) => {
  const f = coverFrame(req.body);
  await q("UPDATE users SET cover_pos_x=$2, cover_pos_y=$3, cover_zoom=$4 WHERE id=$1",
    [req.user.id, f.x, f.y, f.zoom]);
  res.json({ ok: true, coverPosX: f.x, coverPosY: f.y, coverZoom: f.zoom });
});
app.delete("/api/me/cover-video", requireUser, async (req, res) => {
  await q(`UPDATE users SET cover_video_media_id=NULL,
    cover_video_duration_seconds=NULL WHERE id=$1`, [req.user.id]);
  res.json({ ok: true });
});

// Perfil de una persona, como el de Facebook: portada, foto grande, datos,
// amigos, fotos y publicaciones propias.
app.get("/api/profile/:id", requireUser, async (req, res) => {
  const id = Number(req.params.id) || 0;
  const target = (await q("SELECT * FROM users WHERE id=$1 AND suspended=FALSE", [id])).rows[0];
  if (!target) return res.status(404).json({ error: "Perfil no encontrado." });
  const blocked = await blockedIds(req.user.id);
  if (blocked.includes(id) && id !== req.user.id)
    return res.status(403).json({ error: "No puedes ver este perfil." });
  const rel = (await q(`SELECT * FROM friendships WHERE
    (requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1)`,
    [req.user.id, id])).rows[0];
  const friendRows = (await q(`SELECT u.* FROM friendships f JOIN users u
      ON u.id = CASE WHEN f.requester_id=$1 THEN f.addressee_id ELSE f.requester_id END
    WHERE f.status='accepted' AND (f.requester_id=$1 OR f.addressee_id=$1)
      AND u.suspended=FALSE AND u.id NOT IN ${notIn(blocked)}
    ORDER BY u.name LIMIT 60`, [id])).rows;
  const postRows = (await q(POST_SQL + " AND p.author_id=$2 ORDER BY p.created_at DESC LIMIT 50",
    [req.user.id, id])).rows;
  for (const p of postRows) {
    p.likes = (await q("SELECT COUNT(*)::int AS n FROM likes WHERE post_id=$1", [p.id])).rows[0].n;
    p.comments = (await q("SELECT COUNT(*)::int AS n FROM comments WHERE post_id=$1 AND hidden=FALSE", [p.id])).rows[0].n;
  }
  const photos = [];
  const seen = new Set();
  const addPhoto = (mediaId) => {
    if (mediaId && !seen.has(mediaId)) { seen.add(mediaId); photos.push({ mediaId }); }
  };
  addPhoto(target.cover_media_id);
  addPhoto(target.photo_media_id);
  for (const p of postRows)
    if (p.media_id && String(p.media_mime || "").startsWith("image")) addPhoto(p.media_id);
  res.json({ user: pubUser(target), isMe: id === req.user.id,
    isFriend: rel?.status === "accepted",
    sent: rel?.status === "pending" && rel.requester_id === req.user.id,
    received: rel?.status === "pending" && rel.addressee_id === req.user.id,
    friendCount: friendRows.length,
    friends: friendRows.map(u => ({ id: u.id, name: u.name, photoMediaId: u.photo_media_id, profileVideoMediaId: u.profile_video_media_id || null, city: u.city })),
    photos: photos.slice(0, 30),
    posts: postRows.map(p => postView(p, req.user)) });
});

// Buscador de la barra superior: gente y grupos.
app.get("/api/search", requireUser, async (req, res) => {
  const term = clean(req.query.q, 60);
  if (!term) return res.json({ people: [], groups: [] });
  const like = "%" + term + "%";
  const blocked = await blockedIds(req.user.id);
  const people = (await q(`SELECT * FROM users WHERE suspended=FALSE AND id NOT IN ${notIn(blocked)}
    AND (name ILIKE $1 OR city ILIKE $1) ORDER BY name LIMIT 20`, [like])).rows;
  const groups = (await q(`SELECT g.*, (gm.user_id IS NOT NULL) AS joined FROM groups g
    LEFT JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=$2
    WHERE g.name ILIKE $1 OR g.description ILIKE $1 ORDER BY g.created_at DESC LIMIT 20`,
    [like, req.user.id])).rows;
  for (const g of groups)
    g.members = (await q("SELECT COUNT(*)::int AS n FROM group_members WHERE group_id=$1", [g.id])).rows[0].n;
  res.json({ people: people.map(u => pubUser(u)),
    groups: groups.map(g => ({ id: g.id, name: g.name, description: g.description,
      members: g.members, joined: !!g.joined, ownerId: g.owner_id })) });
});

// ---------- Muro ----------
function postView(p, viewer) {
  return { id: p.id, authorId: p.author_id, authorName: p.author_name, authorPhoto: p.author_photo, authorProfileVideo: p.author_profile_video || null,
    authorFounder: !!p.author_founder,
    groupId: p.group_id, groupName: p.group_name, body: p.body,
    mediaId: p.media_id, mediaMime: p.media_mime,
    sharedPostId: p.shared_post_id, likes: Number(p.likes || 0), comments: Number(p.comments || 0),
    likedByMe: !!p.liked_by_me, createdAt: p.created_at };
}
const POST_SQL = `SELECT p.*, u.name AS author_name, u.photo_media_id AS author_photo, u.profile_video_media_id AS author_profile_video,
  u.is_founder AS author_founder, g.name AS group_name, m.mime AS media_mime,
  (ml.user_id IS NOT NULL) AS liked_by_me
  FROM posts p JOIN users u ON u.id=p.author_id
  LEFT JOIN likes ml ON ml.post_id=p.id AND ml.user_id=$1
  LEFT JOIN groups g ON g.id=p.group_id LEFT JOIN media m ON m.id=p.media_id
  WHERE p.hidden=FALSE AND u.suspended=FALSE`;
app.get("/api/feed", requireUser, async (req, res) => {
  const scope = req.query.scope === "friends" ? "friends" : "public";
  const blocked = await blockedIds(req.user.id);
  let sql = POST_SQL + ` AND p.author_id NOT IN ${notIn(blocked)}`;
  const params = [req.user.id];
  if (scope === "friends") {
    sql += ` AND (p.author_id=$1 OR p.author_id IN (
      SELECT CASE WHEN requester_id=$1 THEN addressee_id ELSE requester_id END
      FROM friendships WHERE status='accepted' AND (requester_id=$1 OR addressee_id=$1)))`;
  }
  if (req.query.groupId) { params.push(Number(req.query.groupId)); sql += ` AND p.group_id=$${params.length}`; }
  sql += " ORDER BY p.created_at DESC LIMIT 50";
  const rows = (await q(sql, params)).rows;
  for (const p of rows) {
    p.likes = (await q("SELECT COUNT(*)::int AS n FROM likes WHERE post_id=$1", [p.id])).rows[0].n;
    p.comments = (await q("SELECT COUNT(*)::int AS n FROM comments WHERE post_id=$1 AND hidden=FALSE", [p.id])).rows[0].n;
  }
  res.json({ posts: rows.map(p => postView(p, req.user)) });
});

app.post("/api/posts", requireUser, async (req, res) => {
  try {
    const body = clean(req.body.body, 2000);
    const groupId = req.body.groupId ? Number(req.body.groupId) : null;
    if (groupId) {
      const member = await q("SELECT 1 FROM group_members WHERE group_id=$1 AND user_id=$2", [groupId, req.user.id]);
      if (!member.rows.length) return res.status(403).json({ error: "Únete al grupo para publicar." });
    }
    let mediaId = null;
    if (req.body.dataUrl) mediaId = await saveMedia(req.user.id, req.body.dataUrl);
    if (!body && !mediaId) return res.status(400).json({ error: "Escribe algo o sube una foto o video." });
    const p = (await q(`INSERT INTO posts (author_id,group_id,body,media_id)
      VALUES ($1,$2,$3,$4) RETURNING id`,
      [req.user.id, groupId, body, mediaId])).rows[0];
    res.json({ ok: true, id: p.id });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/posts/:id/like", requireUser, async (req, res) => {
  const id = Number(req.params.id);
  const post = (await q("SELECT * FROM posts WHERE id=$1 AND hidden=FALSE", [id])).rows[0];
  if (!post) return res.status(404).json({ error: "Publicación no encontrada." });
  const existing = await q("DELETE FROM likes WHERE post_id=$1 AND user_id=$2 RETURNING *", [id, req.user.id]);
  if (!existing.rows.length) {
    await q("INSERT INTO likes (post_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, req.user.id]);
    if (post.author_id !== req.user.id) await notify(post.author_id, "like", `${req.user.name} le dio me gusta a tu publicación.`);
  }
  const count = (await q("SELECT COUNT(*)::int AS n FROM likes WHERE post_id=$1", [id])).rows[0].n;
  res.json({ ok: true, likes: count, liked: !existing.rows.length });
});
app.get("/api/posts/:id/comments", requireUser, async (req, res) => {
  const rows = (await q(`SELECT c.*, u.name AS author_name, u.photo_media_id AS author_photo, u.profile_video_media_id AS author_profile_video
    FROM comments c JOIN users u ON u.id=c.author_id
    WHERE c.post_id=$1 AND c.hidden=FALSE ORDER BY c.created_at`, [Number(req.params.id)])).rows;
  res.json({ comments: rows.map(c => ({ id: c.id, authorId: c.author_id, authorName: c.author_name,
    authorPhoto: c.author_photo, authorProfileVideo: c.author_profile_video || null, body: c.body, createdAt: c.created_at })) });
});
app.post("/api/posts/:id/comments", requireUser, async (req, res) => {
  const id = Number(req.params.id), body = clean(req.body.body, 1000);
  if (!body) return res.status(400).json({ error: "Escribe un comentario." });
  const post = (await q("SELECT * FROM posts WHERE id=$1 AND hidden=FALSE", [id])).rows[0];
  if (!post) return res.status(404).json({ error: "Publicación no encontrada." });
  const c = (await q("INSERT INTO comments (post_id,author_id,body) VALUES ($1,$2,$3) RETURNING id",
    [id, req.user.id, body])).rows[0];
  if (post.author_id !== req.user.id) await notify(post.author_id, "comment", `${req.user.name} comentó tu publicación.`);
  res.json({ ok: true, id: c.id });
});
app.post("/api/posts/:id/share", requireUser, async (req, res) => {
  const id = Number(req.params.id);
  const post = (await q("SELECT * FROM posts WHERE id=$1 AND hidden=FALSE", [id])).rows[0];
  if (!post) return res.status(404).json({ error: "Publicación no encontrada." });
  const p = (await q(`INSERT INTO posts (author_id,body,media_id,shared_post_id)
    VALUES ($1,$2,$3,$4) RETURNING id`,
    [req.user.id, clean(req.body.body, 500) || "Compartió una publicación", post.media_id, id])).rows[0];
  res.json({ ok: true, id: p.id });
});
app.delete("/api/posts/:id", requireUser, async (req, res) => {
  await q("UPDATE posts SET hidden=TRUE WHERE id=$1 AND (author_id=$2 OR $3)",
    [Number(req.params.id), req.user.id, !!req.user.is_founder]);
  res.json({ ok: true });
});

// ---------- Historias 24 h ----------
app.get("/api/stories", requireUser, async (req, res) => {
  const blocked = await blockedIds(req.user.id);
  const rows = (await q(`SELECT s.*, u.name AS author_name, u.photo_media_id AS author_photo,
      u.profile_video_media_id AS author_profile_video, m.mime AS media_mime FROM stories s
    JOIN users u ON u.id=s.author_id LEFT JOIN media m ON m.id=s.media_id
    WHERE s.created_at > now()-interval '24 hours' AND s.hidden=FALSE AND u.suspended=FALSE
      AND s.author_id NOT IN ${notIn(blocked)}
    ORDER BY (s.author_id=$1) DESC, s.created_at DESC LIMIT 100`, [req.user.id])).rows;
  res.json({ stories: rows.map(s => ({ id: s.id, authorId: s.author_id, authorName: s.author_name,
      authorPhoto: s.author_photo, authorProfileVideo: s.author_profile_video || null,
      body: s.body, mediaId: s.media_id, mediaMime: s.media_mime, createdAt: s.created_at })) });
});
app.post("/api/stories", requireUser, async (req, res) => {
  try {
    let mediaId = null;
    if (req.body.dataUrl) mediaId = await saveMedia(req.user.id, req.body.dataUrl);
    const body = clean(req.body.body, 300);
    if (!body && !mediaId) return res.status(400).json({ error: "Escribe algo o sube una foto." });
    const st = (await q("INSERT INTO stories (author_id,media_id,body) VALUES ($1,$2,$3) RETURNING id",
      [req.user.id, mediaId, body])).rows[0];
    res.json({ ok: true, id: st.id });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ---------- Amigos y gente cercana ----------
const roundCoord = (v) => Math.round(Number(v) * 100) / 100; // ~1 km, nunca exacto
const distanceKm = (aLat, aLng, bLat, bLng) => {
  const rad = (d) => d * Math.PI / 180, R = 6371;
  const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
};
app.post("/api/me/location", requireUser, async (req, res) => {
  const lat = Number(req.body.lat), lng = Number(req.body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    return res.status(400).json({ error: "Ubicación no válida." });
  await q("UPDATE users SET lat=$2, lng=$3, location_updated_at=now() WHERE id=$1",
    [req.user.id, roundCoord(lat), roundCoord(lng)]);
  res.json({ ok: true });
});
app.get("/api/people", requireUser, async (req, res) => {
  const blocked = await blockedIds(req.user.id);
  const rows = (await q(`SELECT u.*,
      (fa.id IS NOT NULL) AS is_friend, (fs.id IS NOT NULL) AS sent, (fr.id IS NOT NULL) AS received
    FROM users u
    LEFT JOIN friendships fa ON fa.status='accepted' AND ((fa.requester_id=$1 AND fa.addressee_id=u.id) OR (fa.requester_id=u.id AND fa.addressee_id=$1))
    LEFT JOIN friendships fs ON fs.status='pending' AND fs.requester_id=$1 AND fs.addressee_id=u.id
    LEFT JOIN friendships fr ON fr.status='pending' AND fr.requester_id=u.id AND fr.addressee_id=$1
    WHERE u.id<>$1 AND u.suspended=FALSE AND u.id NOT IN ${notIn(blocked)}
    ORDER BY u.created_at DESC LIMIT 100`, [req.user.id])).rows;
  const meRow = (await q("SELECT lat,lng FROM users WHERE id=$1", [req.user.id])).rows[0];
  const people = rows.map(u => ({ ...pubUser(u), isFriend: !!u.is_friend, sent: !!u.sent, received: !!u.received,
    distanceKm: (meRow?.lat != null && u.lat != null)
      ? distanceKm(meRow.lat, meRow.lng, u.lat, u.lng) : null }));
  if (req.query.nearby === "1")
    people.sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));
  res.json({ people, hasLocation: meRow?.lat != null });
});
// Bienvenida: el usuario nuevo puede agregar a TODOS los ya registrados,
// sin importar de dónde sean, con un solo botón.
app.post("/api/friends/add-all", requireUser, async (req, res) => {
  const blocked = await blockedIds(req.user.id);
  const rows = (await q(`SELECT id FROM users WHERE id<>$1 AND suspended=FALSE
    AND id NOT IN ${notIn(blocked)}`, [req.user.id])).rows;
  let sent = 0;
  for (const r of rows) {
    const existing = await q(`SELECT 1 FROM friendships WHERE
      (requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1)`,
      [req.user.id, r.id]);
    if (existing.rows.length) continue;
    await q("INSERT INTO friendships (requester_id,addressee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [req.user.id, r.id]);
    await notify(r.id, "friend", `${req.user.name} te envió una solicitud de amistad.`);
    sent++;
  }
  res.json({ ok: true, sent, total: rows.length });
});
app.post("/api/friends/:id/request", requireUser, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: "No puedes agregarte a ti mismo." });
  await q(`INSERT INTO friendships (requester_id,addressee_id) VALUES ($1,$2)
    ON CONFLICT (requester_id,addressee_id) DO NOTHING`, [req.user.id, id]);
  await notify(id, "friend", `${req.user.name} te envió una solicitud de amistad.`);
  res.json({ ok: true });
});
app.post("/api/friends/:id/accept", requireUser, async (req, res) => {
  const id = Number(req.params.id);
  await q(`UPDATE friendships SET status='accepted' WHERE requester_id=$1 AND addressee_id=$2 AND status='pending'`,
    [id, req.user.id]);
  await notify(id, "friend", `${req.user.name} aceptó tu solicitud de amistad.`);
  res.json({ ok: true });
});

// ---------- Grupos ----------
app.get("/api/groups", requireUser, async (req, res) => {
  const rows = (await q(`SELECT g.*, 0 AS members,
    (gm.user_id IS NOT NULL) AS joined
    FROM groups g LEFT JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=$1
    ORDER BY g.created_at DESC LIMIT 100`, [req.user.id])).rows;
  for (const g of rows) g.members = (await q("SELECT COUNT(*)::int AS n FROM group_members WHERE group_id=$1", [g.id])).rows[0].n;
  res.json({ groups: rows.map(g => ({ id: g.id, name: g.name, description: g.description,
    members: g.members, joined: !!g.joined, ownerId: g.owner_id })) });
});
app.post("/api/groups", requireUser, async (req, res) => {
  const name = clean(req.body.name, 80);
  if (!name) return res.status(400).json({ error: "Ponle nombre al grupo." });
  const g = (await q("INSERT INTO groups (owner_id,name,description) VALUES ($1,$2,$3) RETURNING id",
    [req.user.id, name, clean(req.body.description, 300)])).rows[0];
  await q("INSERT INTO group_members (group_id,user_id) VALUES ($1,$2)", [g.id, req.user.id]);
  res.json({ ok: true, id: g.id });
});
app.post("/api/groups/:id/join", requireUser, async (req, res) => {
  await q("INSERT INTO group_members (group_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
    [Number(req.params.id), req.user.id]);
  res.json({ ok: true });
});

// ---------- Mensajes (solo entre amigos) ----------
app.get("/api/messages", requireUser, async (req, res) => {
  const rows = (await q(`SELECT DISTINCT ON (other_id) other_id, u.name AS other_name, m.body, m.created_at
    FROM (SELECT CASE WHEN sender_id=$1 THEN recipient_id ELSE sender_id END AS other_id, body, created_at
          FROM messages WHERE sender_id=$1 OR recipient_id=$1) m
    JOIN users u ON u.id=m.other_id ORDER BY other_id, m.created_at DESC`, [req.user.id])).rows;
  res.json({ chats: rows.map(r => ({ userId: r.other_id, name: r.other_name, last: r.body, createdAt: r.created_at })) });
});
app.get("/api/messages/:id", requireUser, async (req, res) => {
  const id = Number(req.params.id);
  const rows = (await q(`SELECT m.* FROM messages m
    WHERE (m.sender_id=$1 AND m.recipient_id=$2)
    OR (m.sender_id=$2 AND m.recipient_id=$1) ORDER BY m.created_at LIMIT 200`, [req.user.id, id])).rows;
  await q("UPDATE messages SET read_at=now() WHERE sender_id=$1 AND recipient_id=$2 AND read_at IS NULL", [id, req.user.id]);
  res.json({ messages: rows.map(m => ({ id: m.id, mine: m.sender_id === req.user.id,
    body: m.body, createdAt: m.created_at })) });
});
app.post("/api/messages/:id", requireUser, async (req, res) => {
  const id = Number(req.params.id), body = clean(req.body.body, 2000);
  if (!body) return res.status(400).json({ error: "Escribe un mensaje." });
  if (!(await areFriends(req.user.id, id)) && !req.user.is_founder)
    return res.status(403).json({ error: "Solo puedes escribir a tus amigos. Envíale una solicitud primero." });
  const blocked = await blockedIds(req.user.id);
  if (blocked.includes(id)) return res.status(403).json({ error: "No puedes escribir a esta persona." });
  const m = (await q("INSERT INTO messages (sender_id,recipient_id,body) VALUES ($1,$2,$3) RETURNING id",
    [req.user.id, id, body])).rows[0];
  await notify(id, "message", `${req.user.name} te escribió un mensaje.`);
  res.json({ ok: true, id: m.id });
});

// ---------- Notificaciones, reportes, bloqueos ----------
app.get("/api/notifications", requireUser, async (req, res) => {
  const rows = (await q("SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50", [req.user.id])).rows;
  res.json({ notifications: rows.map(n => ({ id: n.id, kind: n.kind, body: n.body, read: !!n.read_at, createdAt: n.created_at })) });
});
app.post("/api/notifications/read", requireUser, async (req, res) => {
  await q("UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL", [req.user.id]);
  res.json({ ok: true });
});
app.post("/api/reports", requireUser, async (req, res) => {
  const type = clean(req.body.targetType, 20), id = Number(req.body.targetId), reason = clean(req.body.reason, 500);
  if (!["post", "comment", "user", "story"].includes(type) || !id || !reason)
    return res.status(400).json({ error: "Falta el motivo del reporte." });
  const r = (await q("INSERT INTO reports (reporter_id,target_type,target_id,reason) VALUES ($1,$2,$3,$4) RETURNING id",
    [req.user.id, type, id, reason])).rows[0];
  // Lo reportado como ilegal se oculta mientras el fundador lo revisa.
  if (type === "post") await q("UPDATE posts SET hidden=TRUE WHERE id=$1", [id]);
  if (type === "story") await q("UPDATE stories SET hidden=TRUE WHERE id=$1", [id]);
  res.json({ ok: true, id: r.id, message: "Reporte recibido. Lo revisamos y, si es ilegal, se elimina con la cuenta." });
});
app.post("/api/blocks/:id", requireUser, async (req, res) => {
  await q("INSERT INTO blocks (blocker_id,blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
    [req.user.id, Number(req.params.id)]);
  res.json({ ok: true });
});
app.post("/api/push/subscribe", requireUser, async (req, res) => {
  const sub = req.body.subscription;
  if (!sub?.endpoint) return res.status(400).json({ error: "Suscripción no válida." });
  await q(`INSERT INTO push_subscriptions (user_id,endpoint,keys) VALUES ($1,$2,$3)
    ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, keys=$3`,
    [req.user.id, sub.endpoint, JSON.stringify(sub.keys || {})]);
  res.json({ ok: true, vapidPublicKey: VAPID_PUB });
});
app.get("/api/push/key", (_req, res) => res.json({ vapidPublicKey: VAPID_PUB }));


// ---------- Panel del fundador (solo Salvador) ----------
app.get("/api/admin/overview", requireUser, requireFounder, async (_req, res) => {
  const users = (await q("SELECT COUNT(*)::int AS n FROM users")).rows[0].n;
  const posts = (await q("SELECT COUNT(*)::int AS n FROM posts WHERE hidden=FALSE")).rows[0].n;
  const groups = (await q("SELECT COUNT(*)::int AS n FROM groups")).rows[0].n;
  const reports = (await q(`SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
    FROM reports r JOIN users u ON u.id=r.reporter_id WHERE r.status='open' ORDER BY r.created_at DESC`)).rows;
  res.json({ users, posts, groups, reports });
});
app.post("/api/admin/reports/:id/resolve", requireUser, requireFounder, async (req, res) => {
  const report = (await q("SELECT * FROM reports WHERE id=$1", [Number(req.params.id)])).rows[0];
  if (!report) return res.status(404).json({ error: "Reporte no encontrado." });
  const action = clean(req.body.action, 20); // dismiss | hide | suspend | delete_user
  if (action === "dismiss" && report.target_type === "post")
    await q("UPDATE posts SET hidden=FALSE WHERE id=$1", [report.target_id]);
  if (action === "dismiss" && report.target_type === "story")
    await q("UPDATE stories SET hidden=FALSE WHERE id=$1", [report.target_id]);
  if (action === "hide" && report.target_type === "post")
    await q("UPDATE posts SET hidden=TRUE WHERE id=$1", [report.target_id]);
  if (action === "hide" && report.target_type === "comment")
    await q("UPDATE comments SET hidden=TRUE WHERE id=$1", [report.target_id]);
  if (action === "hide" && report.target_type === "story")
    await q("UPDATE stories SET hidden=TRUE WHERE id=$1", [report.target_id]);
  if (action === "suspend") {
    const table = { comment: "comments", story: "stories", post: "posts" }[report.target_type];
    const targetUser = report.target_type === "user" ? report.target_id
      : table ? (await q(`SELECT author_id FROM ${table} WHERE id=$1`, [report.target_id])).rows[0]?.author_id : null;
    if (targetUser) {
      await q("UPDATE users SET suspended=TRUE WHERE id=$1 AND is_founder=FALSE", [targetUser]);
      await q("DELETE FROM sessions WHERE user_id=$1", [targetUser]);
    }
  }
  if (action === "delete_user" && report.target_type === "user")
    await q("DELETE FROM users WHERE id=$1 AND is_founder=FALSE", [report.target_id]);
  await q("UPDATE reports SET status='resolved' WHERE id=$1", [report.id]);
  res.json({ ok: true });
});
app.post("/api/admin/users/:id/suspend", requireUser, requireFounder, async (req, res) => {
  await q("UPDATE users SET suspended=$2 WHERE id=$1 AND is_founder=FALSE",
    [Number(req.params.id), req.body.suspended !== false]);
  if (req.body.suspended !== false) await q("DELETE FROM sessions WHERE user_id=$1", [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- Reglas ----------
app.get("/api/rules", (_req, res) => res.json({ rules: [
  "La Colonia Hot es 100% gratis, para siempre. No hay Premium ni pagos de ningún tipo.",
  "Solo para mayores de 18 años. Al registrarte declaras tu fecha de nacimiento real.",
  "Prohibido siempre: contenido de menores de edad, contenido sin consentimiento de las personas que aparecen, y cualquier contenido ilegal. Quien lo suba pierde su cuenta de inmediato y el caso se reporta a las autoridades.",
  "Reporta lo que veas ilegal o sin consentimiento con el botón 🚩. Bloquea a quien no quieras ver.",
  "Tu ubicación para «gente cercana» es opcional y se guarda redondeada a ~1 km, nunca exacta.",
] }));

// Rutas de API inexistentes: 404 claro (no hay pagos, citas ni creadoras).
app.use("/api", (_req, res) => res.status(404).json({ error: "No existe." }));

// ---------- PWA + estáticos ----------
const ICONS = {192: "iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAIAAADdvvtQAAADrklEQVR42u3d0VHjMBSFYaPJUEWKoQsK2S0DCqEE3qiL4YEClg1OYlvSPd//yGTAkn6de+Uk5uH9fF6AW2mmAAQCgUAgEAggEAgEAoFAAIFAIBAIBAIIBAKBQCAQQCAQaG+enj9NAoFAICFEIBAoNHuEEIFAIJ0QgUAgIQQCgUBd8kYIEQgE0gkRCAQSQiAQCNQlY4QQgUAgnRCBQCAhRCCAQF1yJTyECAQC6YQIBAIJIQIBBOqVJZkhRCAQSCdEIBAIiSFEIBBosPyICiECgUA6IQKBQEgMIQKBQKNmRkIIEQgE0gkRCARCYggRCATaYt/vmhOFQ6ixRyEj0BxrVtKhxhvXRqD/rpCnZxCo2v4u5nT9Y/yaBTt4USs51KJEcbUEumU9xlytGg618va4cgKlt2gE6r8AzvME2kuL7m5NLXfLsccdagJphgjUdboHX6QZHWo2q6FlCXTnFDuOSaDiO34uxZv1NswUgbaaVp/6SBQosHeZYsihPdAsOo5/nc08Gvs9nGJn0Hk+IoEs8+CT4L0wDtUVSPyMPxvNfKGgQOwhEDbm4+2RQOJHAgEEwlaMeCf64+2xbxU7/fn748+/Xl8YM4FAo3nz7wuYRKDr1Pnx9UdqNOYRjEBXq9NXI010HXu2/SUEmi+xN1z4ZIdCE2jzJY91qLGHQwQaZZl3+uXDHsHiBDogJNJyqLGHQzUFGjm3EZdAB6dCTgg19nCIQJUZvJTXF6hjEiSEULP5IIFAoKJFpHwVk0A6aAKBQHtswUHKR+0qJoFAIBAIBHKA3/hipriPOoFA7kcTCAQCCAQCgUAodHRoZhMSCAQCgUAgoKhAUX30RIMtm0BDPXmu8GPwlDDECBRSxeYaZjO5BphVwtZP8SCdx/rLmHF76IGQJ1DJQjbpoFrt6e5exVZewLxbotmyBpLbAxVwaPYhtPIL0LGK/fqnC2yACqewSZehRgmOOMZ3CaGQfwNVRKDRCllC8aqWQBMtSaX7WKVK2OWFOSyELv+hYndBq/VA3R2KsqdmE93RoTR7lsw3U3dyKPO/79YU6PhDWc6xKyWBjnQo1p7iJewYh5LtWZbl4f18rl2kn54/f33NbY+gW+Nf+c/g1hdopUNXaVT+Uz4EutGhyyZdVfJCvkNyWuBArokeLQ9yvogddCPxsEWN+hp/1p3oA5Y27WFqKU00JBAIBAIBBAKBQCAQCAQCCAQCgUAgEEAgEAgEAoEAAoFAIBAIBBAIBAKBQCCAQLiXbxNcWqiEZqYSAAAAAElFTkSuQmCC", 512: "iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAIAAAB7GkOtAAAKJklEQVR42u3cwVUbSRSGUeSjQxQdDFkQCIQBgRCCdo6Lw8JbwwHcFqpSvfffu57xoOru91U18hxO23YDQJ5flgBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABAAAAQBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABABAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABAAAAQBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABABAAAAQAAAEAAABgL7u7l8tAgIAgACAQwAIAAACAG33/g4BCAAAAgCppwEQAAAEABwCQAAAEABouN93CEAAABAAcDIAAQBAAMAhAAQAAAGANnt8hwAEAAABAKcEEAAABAAcAkAAABAAaLOvdwhAAAAQAHBiAAEAQADAIQAEAAABAIcAEAAwx0EAQDxAAAAQAHAIAAEAQADAIQAEAMxuEAAQEhAAAAQAHAJAAAAQAHAIAAHAvAYEAEQFAbAEAAIAOAQgAAAIAOAQgACAGQ0CAAgMAgCAAIBDAAgAAAIADgEgAAAIAHTcmDsEIAAACAA4cIAAACAA4BAAAgCAAECbzbhDAAIAgACAwwcIAAACAA4BIAAACAC02YA7BCAAAAgAOIiAAAAgAOAQAAIAgABAm023QwACAIAAgEMJCAAAAgAOASAAAAgAOASAAIAhCwIA+gQCAIAAgEMACAAAAgAOASAAGKyAAIBWIQAACADgEIAAACAAgEMAAgCGKQgAoFsIAAACADgEIAAACADgEIAAACAAYAftEIAAACAA4BwDAgCAAIBDAAgAAAIAHXfNDgEIAAACAM40IAAACAA4BIAAACAA2Cn7aCAAAAgAOASAAAAIAOAQgAAAIABgd+xjIgAACADgEIAAACAAgEMAAgCAAAAOAQgA5pFpCAKA6Y9lRwAwj7DmCABmENYfAaDs9DGMQACw98SFQAAwjIw/i4AAYOLgiiAAmDW4LggA7aaMMaQBCACgAQgAYcPFDAIBwNbSbteyIACEzRQzSAMQAEADEADCRokBpAEIAIYILh8CgPGBi4gAYPSYayAA2DniUiIAtBsZRo8GIAAYFrisCADmDq4FAoAZgeuLAGA64CojALSbCxf/k40wEABAQREA1p4IJo4GIACYBbjuCABhU8C40QAEANAABICwh/8i/zkDSwMQADz2gABg+uN+QAAwaHBpEAA86rgxEABWeshNGbcHAoDH23iyyAgARgwuEAKApxp3CwKA5xkQAAQJ1wgBwJOMOwcBoPYz/L8/mGHk/kEA8PTiLkIAMFlwpRAAPLS4nRAAKj2uxgoIAKYq7isEANAABICER3TPD2zuuMEQADycuM0QABo9lgaKS4YAABqAABD2NJomIACYnrjxEAA8hKaMq4MAYJTgwiEAePZwHyIAnrp2T5054tohAHjecE8iABgigAAQOCX1wPVCAAh6xgwRlw8BwNOFuxQBADQAAfBQ+aS4iAiAxwnctJzjaAk8SD4yOAEACLkA4BECN7AA4OEBt7EA4LEBBAAAAcD2HxAATH/40u+XW4sgAJj+gAAAIADY/gMCYPqb/oAAmP4AAgDU5StAAoDtPyAAAAgAAAKQzntSQAAAEADA0RYBAEAAABAAAASgAW9LgTmOloCUe/3hcec/+fb8ZLkQAIiY+N//i3rgUCsA0Hzu//MPVAIEACLmvhLQ3uG0bVZhQf63oEuN/k/JwE5eATkBQJ/R//d/XQYQAAga/TKAAED06JeBPbz/WZm/CIbpn/LjgRMARr+jADgBODib/n5gBAAMUz82cQ+XJcAMHfrzex2EEwCE7qCTjwLeZAoApA9Nr4MQAMgdlxqAAOD4nDsoNQABgNwRqQEIAOQORw1AACB3LIZ8WF8BEgAwEH1kBAB7KKPQB0cAABAAooXvgh0CEACMP4sAAoDBZylAAIC6fAdUAPAg2fNaEAQADDvLggAAIADY52JxEAAMOCwRAsAHvlCBOxYBwN7WQoEAACAA2NVaLhAAAAQA+1mLBgLQgK9V4F5FALCTtXQgAAAIAPawFhAEAAABwO7VMoIANODLFbhLEQAABIBVeXFhMREAAAQAAAHgPFV+w+aVhSVFAAAbFAQAAAGgNy8rLCwCAIAAACAA/NDiv2fzmsLyIgCArQkCAIAAACAANOQNtUVGABjLy1ZAAAAQAAAEAJjMa0kBAEAAyOPbKZYaAcCJGxAAAAQAAAEAWvFCUgAAEAAABICQc7cvJlpwBAAAAQBAAICufAVIAAAQAGy+AAEAQAAAEAAABAAozW+hBAAAAcAWDBAAAAQAAAEAQACA0vz+SQDwHAICAIAAACAAAAgAAAJAM2/PTxYhasF99UAAWIWnERAAAAQAAAEAQAAAEADgLL50IAB4Jt/xTVBLjQAAIAAACAATeDOL2wwB8HCCGwwB8IiCWwsBYDTfTrHICAB2aripEAA8rridEAA8tLiREADaPrreUDdbXtNfANAA3DwIAB5j3DYIAHzKWyALiwBgN4cbBgHAI41bBQEg4cH2sqLukpr+AoAG4PZAAPCQ48ZAAPCo7+ctUK3FNP0FAA3AzYAAACAA2Pedx1ugEsto+y8AaABuAAQAI8AhIGP7b/ojABgELjoCgHHgEJCx/Tf9EQAMBRcaAYCaO1mLBgKAvSEuMQLAkgPCfnaF5TL9EQCMCZcVBICJw8Ih4IoLZfojABgZLiUIANcYHA4B85fI9EcAaDvgLA4IADUOAbh8CAC5Q8Q+d86ymP4IABpg+oMAYKC4WCAAXH2sOAQMWgrTHwFAA0x/EABixp+PDwJAmUMALg0CQO6gid0Fe/mDAKABiQ0w/REANCCxAaY/AoAGJDbA9EcA0IDEBpj+CAAkNsCXPhEAHAISB6X/2w8CgAYkNsD0RwDQgMQGmP4s63DaNqvApdzdv178zzw+PBr9pj9OAMSdA+oeBUx/BAANSGyA6U8JXgExxIh3QTcVXgcNapXpjxMA6RY/CvimP04AMPAQsOZRYOjot/1HANCAFTMwetdv+iMAaMByGZjwwsf0RwDQgLUyMOddv+mPAKABq5Rg5u94TX8EAA24fgnmf7fH9GfSM2IJ6OrD4N7fA9/mxAkAyh8CKrL9Zxp/EQyjzRIhAGDAWRwEAIw5y4IAgGFnQRAAMPIsBQIAgACAna9FQADA+PPxEQAwBH1wFudvAgM4AQAgAAAIAAACAIAAACAAAAgAAAIAgAAAIAAACAAAAgCAAAAgAAAIAAACAIAAACAAAAgAAAIAgAAAIAAACACAAAAgAAAIAAACAIAAACAAAAgAAAIAgAAAIAAACAAAAgCAAAAgAAAIAAACAIAAACAAAAgAAAIAgAAAIAAACACAAFgCAAEAQAAAEAAABAAAAQBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABAAAAQBAAAAQAAAEAAABAEAAABAAgGB/AI9sf5XvdcJYAAAAAElFTkSuQmCC", 180: "iVBORw0KGgoAAAANSUhEUgAAALQAAAC0CAIAAACyr5FlAAADbElEQVR42u3dwXETQRCFYXlKRRQKhiwIxIQBgRCCb8Tl4sCNg7HEymJnp19//9ElS7vT/7xurVTap5fL5QS8x7AEIAfIAXKAHCAHyAFygBwgB8gBkAPkADlADpAD5AA5CvL5y6tFIAfIITzIAXJMygzhQQ6Qw+RBDpBDeJAD5Fg8J5qHBzlADpMHOUAO4UEOkGP9bOgZHuQAOUwe5AA5hAc5QI5CedAqPMgBcpg8yAFyCA9ygBwVM6BDeEgOkMPkQQ6QQ3iQA+QQHuRQV3KQjByQHOgbHuQAOYQHOUyR5CAcOYQBOZLMSBJ0hJmxQm1i/DBz8CNajjeV2FKYCcUL8GPYo8iU45oZhlNyCDZyfGjd16lKXT+GHeloo+R4cK0PKVVFP5JnjtXqUc6PoeQOPkSOexfXVZAucmRUutBZ5F/nWLAYVfwY3Wrs4mmaHJGjw/onNTos4rJlWNwPn63wo6wcYaNGrWMbdhWu8fRyuTBjBX7++CQ5UGYzDCvlrCvJ0XnUWOrch9WBmQPF5RAb5GBGjTe02grIgfs5L5Woh3SW8/PXd//+6/s3cnQ98ytO/P2AtpacabHx8Q0VGczY+x+LvlVpJ8eDBZ7gx1Is95H9TjPp/63rTi1GctQLjLYR4joHGsux0y7vEB6DGYs8ua8JTl2jCZs7Oz/MHOgnx7Q9HRwekgPN5Ji8m1PDY0U5Fpzbe55yYHIcso8jw8PMAXIgRo4P9+AD4z2vs0gOkMNbFXKAHIt2/bCxY105Gl4KIwfIAXIguHuSAzXlMJOSA+QAOUAO5A9Vw/JBcqC3HIf/+E7Yr/8UkCO1s6x/XsM6OqPybSXJjyrnkjaQHtj1N750IcuHDYeQ5KjuR63jH3nre0hn2fKi5cwe9p9jThtIb6/15PD458sV7YYun8uMRDkWCY/bL1R6gh42pcyIbSs3CjAhPLLvs5EwcxzlR3BDiRpI5/sRb4Z3K0aNHnLMDI8bT5j0AdByN+N5kNv38nn8JxI6dJPYtrLrxY9WZmTOHDv50c2MwLaysb/c1WIiP3HdQt+bDv8p+eN3pE79FlJscpx2u9FkEzNO2dc5JpQt+5uL4RfBdi1e/Hdak9sKJAfIAXKAHCAHyAFygBwAOUAOkAPkADlADpAD5AA5QA6QAyAHyAFygBwgBxbkN3BoQazkqQmWAAAAAElFTkSuQmCC"};
app.get("/icon-:size.png", (req, res) => {
  const b64 = ICONS[req.params.size]; if (!b64) return res.status(404).end();
  res.setHeader("Content-Type", "image/png"); res.setHeader("Cache-Control", "public, max-age=604800");
  res.send(Buffer.from(b64, "base64"));
});
app.get("/manifest.webmanifest", (_req, res) => res.json({
  name: "La Colonia Hot", short_name: "La Colonia Hot", start_url: "/", scope: "/", display: "standalone",
  background_color: "#0f1115", theme_color: "#b91c1c", lang: "es", dir: "ltr",
  description: "Red social 100% gratuita: muro, historias, amigos, grupos y mensajes. Solo 18+.",
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }] }));
const publicDir = path.join(__dirname, "..", "public");
if (existsSync(publicDir)) app.use(express.static(publicDir));
app.get("*", (_req, res) => res.sendFile(path.join(publicDir, "index.html")));

app.listen(PORT, () => console.log(`La Colonia Hot en ${BASE} (puerto ${PORT})`));
