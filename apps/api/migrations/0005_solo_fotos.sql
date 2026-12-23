-- Los rostros se hacen solo con fotos: ya no hay tomas de video ni archivos que lleguen por partes.
-- Lo hecho con video no sirve para el reproductor nuevo, así que esos rostros se van; el gasto por día se queda.
DROP TABLE human_parts;
DROP TABLE human_files;
DROP TABLE human_takes;
DELETE FROM humans;

CREATE TABLE human_photos (
  human_id TEXT NOT NULL REFERENCES humans (id) ON DELETE CASCADE,
  -- Un `StillId`, o 'retratos'.
  photo TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pedida', 'hecha', 'lista', 'fallo')),
  at INTEGER NOT NULL,
  problem TEXT,
  -- El pedido se escribe antes de llamar a Higgsfield: así dos clics no pagan dos veces.
  order_id TEXT,
  cents INTEGER NOT NULL DEFAULT 0,
  -- Vacío mientras Higgsfield no ha contestado que lo recibió.
  request_id TEXT,
  checked_at INTEGER NOT NULL DEFAULT 0,
  -- Dónde la entregó Higgsfield.
  url TEXT,
  PRIMARY KEY (human_id, photo)
) STRICT, WITHOUT ROWID;

CREATE TABLE human_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  human_id TEXT NOT NULL REFERENCES humans (id) ON DELETE CASCADE,
  -- Como en `isPackFileName`, o 'retrato/<n>'. Un retrato a medio guardar es solo 'retrato'.
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  parts INTEGER NOT NULL,
  -- Desde qué versión del paquete se usa. Vacío: subido y sin publicar.
  version INTEGER,
  at INTEGER NOT NULL,
  -- De dónde lo entregó Higgsfield (solo retratos).
  url TEXT
) STRICT;
CREATE INDEX human_files_name ON human_files (human_id, name);

-- El límite de una fila en D1 es 2 MB: un retrato sin comprimir ocupa varias. En base64 y no como BLOB:
-- D1 entrega un BLOB como arreglo de números, y leer 1 MB así gasta unas 25 veces más procesador.
CREATE TABLE human_parts (
  file_id INTEGER NOT NULL REFERENCES human_files (id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (file_id, n)
) STRICT;
