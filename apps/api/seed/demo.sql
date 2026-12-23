-- Clientes inventados para la demostración: los mismos de packages/core/src/demo-data.ts.
-- Se puede correr las veces que haga falta: deja a los clientes y sus facturas como dice aquí.
-- Nunca toca a un cliente real aunque comparta código (solo cambia filas con demo = 1).

INSERT INTO customers (code, name, phone, town, plan, status, demo) VALUES
  ('1002', 'Ramón Antonio Mejía Rivera', '00004821', 'Santa Rosa de Copán', 'Familiar Favorito 500 Mbps', 'suspendido', 1),
  ('2045', 'Marta Lidia Orellana Cruz', '00001190', 'La Esperanza, Intibucá', 'Pareja Esencial 250 Mbps', 'suspendido', 1),
  ('3310', 'José Santos Alvarado Ramos', '00007702', 'Copán Ruinas', 'Hogar Total Premium 900 Mbps', 'activo', 1),
  ('4127', 'Reina Isabel Portillo Díaz', '00003358', 'Santa Bárbara', 'Familiar Favorito 500 Mbps', 'activo', 1)
ON CONFLICT (code) DO UPDATE SET name = excluded.name, phone = excluded.phone, town = excluded.town, plan = excluded.plan, status = excluded.status
  WHERE customers.demo = 1;

INSERT INTO invoices (id, customer_code, period, amount_cents, due_date, status)
SELECT v.id, c.code, v.period, v.amount, v.period || '-05', v.status
FROM (
  SELECT 'F-1002-202610' AS id, '1002' AS code, '2026-10' AS period, 99999 AS amount, 'pagada' AS status
  UNION ALL SELECT 'F-1002-202611', '1002', '2026-11', 99999, 'pagada'
  UNION ALL SELECT 'F-1002-202612', '1002', '2026-12', 99999, 'pendiente'
  UNION ALL SELECT 'F-2045-202610', '2045', '2026-10', 79999, 'pagada'
  UNION ALL SELECT 'F-2045-202611', '2045', '2026-11', 79999, 'pendiente'
) AS v
JOIN customers AS c ON c.code = v.code AND c.demo = 1
WHERE true
ON CONFLICT (id) DO UPDATE SET amount_cents = excluded.amount_cents, status = excluded.status, paid_at = NULL, payment_id = NULL
  WHERE invoices.customer_code = excluded.customer_code;

INSERT INTO invoices (id, customer_code, period, amount_cents, due_date, status)
SELECT v.id, c.code, v.period, v.amount, v.period || '-05', v.status
FROM (
  SELECT 'F-2045-202612' AS id, '2045' AS code, '2026-12' AS period, 79999 AS amount, 'pendiente' AS status
  UNION ALL SELECT 'F-3310-202611', '3310', '2026-11', 119999, 'pagada'
  UNION ALL SELECT 'F-3310-202612', '3310', '2026-12', 119999, 'pagada'
  UNION ALL SELECT 'F-4127-202611', '4127', '2026-11', 99999, 'pagada'
  UNION ALL SELECT 'F-4127-202612', '4127', '2026-12', 99999, 'pendiente'
) AS v
JOIN customers AS c ON c.code = v.code AND c.demo = 1
WHERE true
ON CONFLICT (id) DO UPDATE SET amount_cents = excluded.amount_cents, status = excluded.status, paid_at = NULL, payment_id = NULL
  WHERE invoices.customer_code = excluded.customer_code;
