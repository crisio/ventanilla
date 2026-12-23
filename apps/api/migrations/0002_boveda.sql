-- La bóveda: llaves de otros servicios que el supervisor escribe en la consola.
CREATE TABLE vault (
  name TEXT PRIMARY KEY NOT NULL,
  -- AES-GCM con una clave que sale de AUTH_PEPPER, que no está en esta base.
  sealed TEXT NOT NULL,
  -- Para reconocerla en pantalla. Nunca es parte de lo secreto.
  hint TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  saved_by TEXT NOT NULL
) STRICT, WITHOUT ROWID;
