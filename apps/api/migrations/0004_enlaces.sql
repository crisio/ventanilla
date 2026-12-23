-- Entrar con un enlace y recordar el equipo.

-- 1: el equipo queda recordado y la sesión se alarga sola mientras se use.
ALTER TABLE operator_sessions ADD COLUMN remembered INTEGER NOT NULL DEFAULT 0 CHECK (remembered IN (0, 1));

-- Del enlace solo queda la huella. Quien no tiene contraseña lleva operators.key_hash = '' y entra solo por aquí.
CREATE TABLE operator_links (
  token_hash TEXT PRIMARY KEY NOT NULL,
  operator_id TEXT NOT NULL REFERENCES operators (id),
  created_at INTEGER NOT NULL,
  -- Vacío: sirve siempre. Con fecha: una sola vez y antes de esa hora.
  expires_at INTEGER,
  used_at INTEGER
) STRICT, WITHOUT ROWID;
CREATE INDEX operator_links_operator ON operator_links (operator_id);
