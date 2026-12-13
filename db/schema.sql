-- La Colonia Hot — red social 100% gratuita, solo mayores de 18 años.
-- Solo social: sin pagos, sin citas, sin creadoras. Lo ilegal se reporta,
-- se revisa en el panel del fundador y se elimina con la cuenta.
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', photo_media_id INT,
  birth_date DATE NOT NULL,
  is_founder BOOLEAN NOT NULL DEFAULT FALSE,
  suspended BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS login_codes (
  id SERIAL PRIMARY KEY, email TEXT NOT NULL, code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL, used BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS media (
  id SERIAL PRIMARY KEY, owner_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL, data TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS posts (
  id SERIAL PRIMARY KEY, author_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INT, body TEXT NOT NULL DEFAULT '', media_id INT REFERENCES media(id),
  shared_post_id INT REFERENCES posts(id),
  hidden BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS likes (
  post_id INT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id));
CREATE TABLE IF NOT EXISTS comments (
  id SERIAL PRIMARY KEY, post_id INT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS friendships (
  id SERIAL PRIMARY KEY, requester_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (requester_id, addressee_id));
CREATE TABLE IF NOT EXISTS stories (
  id SERIAL PRIMARY KEY, author_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_id INT REFERENCES media(id), body TEXT NOT NULL DEFAULT '',
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS groups (
  id SERIAL PRIMARY KEY, owner_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS group_members (
  group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id));
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY, sender_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL,
  read_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, body TEXT NOT NULL, link TEXT NOT NULL DEFAULT '',
  read_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (blocker_id, blocked_id));
CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY, reporter_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL, target_id INT NOT NULL, reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT UNIQUE NOT NULL, keys JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Perfil completo: portada (foto o video en movimiento), datos y cumpleaños día/mes.
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_media_id INT REFERENCES media(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_video_media_id INT REFERENCES media(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_video_duration_seconds DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS work TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS studies TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS relationship TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS birthday_day INT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS birthday_month INT;
-- Foto de perfil en movimiento: video de de 1 segundo a 1:39, bucle sin sonido.
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_video_media_id INT REFERENCES media(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_video_duration_seconds DOUBLE PRECISION;
-- Gente cercana: GPS opcional, guardado redondeado (~1 km), nunca exacto.
ALTER TABLE users ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMPTZ;
-- Encuadre de la portada: posición (0-100%) y zoom (1-3) según la toma.
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_pos_x DOUBLE PRECISION NOT NULL DEFAULT 50;
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_pos_y DOUBLE PRECISION NOT NULL DEFAULT 50;
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_zoom DOUBLE PRECISION NOT NULL DEFAULT 1;
