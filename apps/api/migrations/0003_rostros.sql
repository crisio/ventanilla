-- Rostros realistas: lo que se le pide a Higgsfield y los archivos que bajan los tótems.
CREATE TABLE humans (
  id TEXT PRIMARY KEY NOT NULL,
  -- JSON de `Persona`: la descripción con la que se filma.
  persona TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- Cuántos retratos hay y cuál se escogió. Van numerados desde 1 y nunca cambian de número.
  portraits INTEGER NOT NULL DEFAULT 0,
  chosen INTEGER,
  spent_cents INTEGER NOT NULL DEFAULT 0,
  -- El `HumanPack` publicado. La versión sube con cada publicación.
  pack TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE human_takes (
  human_id TEXT NOT NULL REFERENCES humans (id) ON DELETE CASCADE,
  -- Un `ShotId`, o 'retratos'.
  shot TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pedida', 'filmada', 'lista', 'fallo')),
  at INTEGER NOT NULL,
  problem TEXT,
  -- El pedido se escribe antes de llamar a Higgsfield: así dos clics no pagan dos veces.
  order_id TEXT,
  cents INTEGER NOT NULL DEFAULT 0,
  -- Vacío mientras Higgsfield no ha contestado que lo recibió.
  request_id TEXT,
  checked_at INTEGER NOT NULL DEFAULT 0,
  url TEXT,
  PRIMARY KEY (human_id, shot)
) STRICT, WITHOUT ROWID;

CREATE TABLE human_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  human_id TEXT NOT NULL REFERENCES humans (id) ON DELETE CASCADE,
  -- Como en `isPackFileName`, o 'retrato/<n>'.
  name TEXT NOT NULL,
  -- La sesión que lo sube: dos consolas a la vez no mezclan sus partes.
  upload TEXT NOT NULL,
  type TEXT NOT NULL,
  parts INTEGER NOT NULL,
  -- Vacío hasta que están todas las partes.
  size INTEGER,
  -- Desde qué versión del paquete se usa. Vacío: subido y sin publicar.
  version INTEGER,
  touched_at INTEGER NOT NULL,
  -- De dónde lo entregó Higgsfield (solo retratos).
  url TEXT
) STRICT;
CREATE INDEX human_files_name ON human_files (human_id, name);
CREATE UNIQUE INDEX human_files_open ON human_files (human_id, name, upload) WHERE size IS NULL;

-- El límite de una fila en D1 es 2 MB. En base64 y no como BLOB: D1 entrega un BLOB como arreglo
-- de números, y leer 1 MB así gasta unas 25 veces más procesador.
CREATE TABLE human_parts (
  file_id INTEGER NOT NULL REFERENCES human_files (id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  size INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (file_id, n)
) STRICT;

-- Lo pedido cada día entre todos los rostros. Aparte, para que borrar uno no le devuelva cupo al día.
CREATE TABLE human_spend (
  day INTEGER PRIMARY KEY NOT NULL,
  cents INTEGER NOT NULL
) STRICT;
