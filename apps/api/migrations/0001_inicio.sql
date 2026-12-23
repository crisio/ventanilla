-- Ventanilla: esquema inicial. El dinero va en centavos enteros y las horas en milisegundos UTC.

CREATE TABLE customers (
  code TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  -- Completo solo aquí: la capa de datos nunca entrega más que los últimos 4.
  phone TEXT NOT NULL DEFAULT '',
  town TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'activo' CHECK (status IN ('activo', 'suspendido')),
  demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1)),
  -- Igual que normalize() del núcleo: minúsculas, sin tildes (la ñ se queda) y sin puntuación.
  -- La calcula la base para que sirva también con clientes cargados por fuera.
  search TEXT NOT NULL GENERATED ALWAYS AS (
    lower(
      replace(replace(replace(replace(replace(replace(replace(
      replace(replace(replace(replace(replace(replace(replace(replace(
      replace(replace(replace(replace(replace(replace(replace(replace(
        code || ' ' || name || ' ' || town,
      'Á', 'a'), 'É', 'e'), 'Í', 'i'), 'Ó', 'o'), 'Ú', 'u'), 'Ü', 'u'), 'Ñ', 'ñ'), 'á', 'a'),
      'é', 'e'), 'í', 'i'), 'ó', 'o'), 'ú', 'u'), 'ü', 'u'), 'ç', 'c'), 'Ç', 'c'), 'ã', 'a'),
      'õ', 'o'), 'ö', 'o'), '.', ' '), ',', ' '), '-', ' '), '''', ' '), '/', ' ')
    )
  ) STORED
) STRICT;

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL,
  kiosk_id TEXT NOT NULL,
  customer_code TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'HNL' CHECK (currency = 'HNL'),
  state TEXT NOT NULL CHECK (state IN ('esperando_tarjeta', 'procesando', 'aprobado', 'rechazado', 'cancelado', 'vencido')),
  requested_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  simulated INTEGER NOT NULL CHECK (simulated IN (0, 1)),
  auth_code TEXT,
  last4 TEXT CHECK (last4 IS NULL OR (length(last4) = 4 AND last4 NOT GLOB '*[^0-9]*')),
  brand TEXT,
  decline_reason TEXT,
  decided_at INTEGER,
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  reviewed_by TEXT,
  reviewed_at INTEGER,
  -- Solo el SHA-256 de la llave del recibo.
  receipt_key_hash TEXT,
  -- Cuándo se aplicó a las facturas. Una vez puesto, el cobro ya no se vuelve a aplicar.
  settled_at INTEGER
) STRICT;
CREATE INDEX payments_review ON payments (decided_at) WHERE needs_review = 1;
CREATE INDEX payments_customer ON payments (customer_code, created_at);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY NOT NULL,
  customer_code TEXT NOT NULL REFERENCES customers (code),
  period TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'pagada')),
  paid_at INTEGER,
  payment_id TEXT REFERENCES payments (id)
) STRICT;
CREATE INDEX invoices_customer ON invoices (customer_code, status, period);
CREATE INDEX invoices_payment ON invoices (payment_id) WHERE payment_id IS NOT NULL;

CREATE TABLE payment_invoices (
  payment_id TEXT NOT NULL REFERENCES payments (id),
  invoice_id TEXT NOT NULL,
  PRIMARY KEY (payment_id, invoice_id)
) STRICT, WITHOUT ROWID;

-- Cada atención, sin lo que se dijo: la conversación no se guarda.
CREATE TABLE visits (
  id TEXT PRIMARY KEY NOT NULL,
  kiosk_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  goal TEXT,
  customer_code TEXT,
  operator_id TEXT,
  talked_to_person INTEGER NOT NULL,
  paid_cents INTEGER NOT NULL,
  stars INTEGER
) STRICT;
CREATE INDEX visits_time ON visits (started_at);

CREATE TABLE callbacks (
  id TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  kiosk_id TEXT NOT NULL,
  phone TEXT NOT NULL,
  customer_code TEXT,
  reason TEXT NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT
) STRICT;
CREATE INDEX callbacks_open ON callbacks (at) WHERE resolved_at IS NULL;

CREATE TABLE outages (
  id TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  kiosk_id TEXT NOT NULL,
  customer_code TEXT NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT
) STRICT;
CREATE INDEX outages_open ON outages (at) WHERE resolved_at IS NULL;

CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  subject TEXT,
  detail TEXT
) STRICT;
CREATE INDEX audit_time ON audit (at);

CREATE TABLE operators (
  id TEXT PRIMARY KEY NOT NULL,
  user TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('asesor', 'supervisor')),
  -- HMAC-SHA256(AUTH_PEPPER, usuario:llave). La clave nunca llega al servidor.
  key_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
) STRICT;

CREATE TABLE operator_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  operator_id TEXT NOT NULL REFERENCES operators (id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX operator_sessions_operator ON operator_sessions (operator_id);

-- Claves equivocadas por ventana de tiempo. La llave es un HMAC: aquí no quedan usuarios ni direcciones IP.
CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY NOT NULL,
  fails INTEGER NOT NULL,
  first_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE kiosks (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  place TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  disabled_at INTEGER,
  token_hash TEXT UNIQUE,
  paired_at INTEGER,
  pairing_hash TEXT UNIQUE,
  pairing_expires_at INTEGER,
  -- Secreto del puente del pinpad, cifrado con AES-GCM.
  bridge_secret TEXT
) STRICT;

-- Audios ya generados: el saludo se dice cientos de veces al día y se paga una sola.
CREATE TABLE voice_cache (
  hash TEXT PRIMARY KEY NOT NULL,
  audio BLOB NOT NULL,
  used_on INTEGER NOT NULL
) STRICT;

-- Lo que cada tótem lleva gastado hoy en voz: pone techo a la cuenta si alguien se roba una ficha.
CREATE TABLE voice_usage (
  kiosk_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  spoken_chars INTEGER NOT NULL DEFAULT 0,
  heard_bytes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kiosk_id, day)
) STRICT, WITHOUT ROWID;
