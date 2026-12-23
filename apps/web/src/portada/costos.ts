/** Cuánto cuesta mandar a alguien a cubrir oficinas. Todo en lempiras enteros. */
export interface TripCosts {
  /** Oficinas que se cubren así. */
  offices: number;
  /** Días al año que se cubre cada una. */
  days: number;
  /** Por persona y por día. */
  hotel: number;
  food: number;
  transport: number;
}

/** Números de ejemplo, no un promedio ni un estudio: cada quien pone los suyos. */
export const EXAMPLE: TripCosts = { offices: 4, days: 24, hotel: 900, food: 450, transport: 600 };

export interface TripTotals {
  perDay: number;
  perOffice: number;
  perYear: number;
  perMonth: number;
  hotel: number;
  food: number;
  transport: number;
}

export function totals(c: TripCosts): TripTotals {
  const visits = c.offices * c.days;
  const perDay = c.hotel + c.food + c.transport;
  const perYear = visits * perDay;
  return {
    perDay, perYear,
    perOffice: c.days * perDay,
    perMonth: Math.round(perYear / 12),
    hotel: visits * c.hotel, food: visits * c.food, transport: visits * c.transport,
  };
}

/** Meses en que se iguala una cotización del tótem con lo que hoy se va en viáticos. */
export function monthsToEven(quotePerOffice: number, c: TripCosts): number | null {
  const perOffice = totals(c).perOffice;
  return quotePerOffice > 0 && perOffice > 0 ? Math.ceil(quotePerOffice / (perOffice / 12)) : null;
}

/** Acepta "1,200", "L 1200" o vacío; nunca devuelve NaN ni negativos. */
export function parseAmount(raw: string, max: number): number {
  const n = Number(raw.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? Math.min(max, Math.round(n)) : 0;
}

export const lempiras = (n: number): string => `L ${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
