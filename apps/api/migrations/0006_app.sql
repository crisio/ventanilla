-- La app del cliente: entra quien tiene en la mano el teléfono que la empresa ya tenía anotado.

-- Un código de seis números que se mandó a ese teléfono. Aquí no queda el código, solo su huella con el
-- secreto del servidor: seis números sin eso se adivinan en un segundo.
CREATE TABLE app_pins (
  request_hash TEXT PRIMARY KEY NOT NULL,
  customer_code TEXT NOT NULL REFERENCES customers (code),
  pin_hash TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Un teléfono que ya lo comprobó. `id` es su nombre en la fila de atención, como el de un tótem.
CREATE TABLE app_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  id TEXT NOT NULL UNIQUE,
  customer_code TEXT NOT NULL REFERENCES customers (code),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX app_sessions_customer ON app_sessions (customer_code, expires_at);
