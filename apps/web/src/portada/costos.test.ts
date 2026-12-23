import { describe, expect, it } from 'vitest';
import { EXAMPLE, lempiras, monthsToEven, parseAmount, totals } from './costos.ts';

describe('costo de cubrir oficinas', () => {
  it('suma oficinas por días por lo que se gasta en un día', () => {
    const t = totals({ offices: 4, days: 24, hotel: 900, food: 450, transport: 600 });
    expect(t.perDay).toBe(1950);
    expect(t.perOffice).toBe(46_800);
    expect(t.perYear).toBe(187_200);
    expect(t.hotel + t.food + t.transport).toBe(t.perYear);
  });

  it('con todo en cero no inventa nada', () => {
    expect(totals({ offices: 0, days: 0, hotel: 0, food: 0, transport: 0 }).perYear).toBe(0);
    expect(monthsToEven(50_000, { ...EXAMPLE, days: 0 })).toBeNull();
    expect(monthsToEven(0, EXAMPLE)).toBeNull();
  });

  it('compara contra la cotización que ponga el visitante', () => {
    expect(monthsToEven(46_800, EXAMPLE)).toBe(12);
  });

  it('entiende montos escritos de cualquier manera', () => {
    expect(parseAmount('L 1,200', 99_999)).toBe(1200);
    expect(parseAmount('', 99)).toBe(0);
    expect(parseAmount('-5', 99)).toBe(5);
    expect(parseAmount('1.2.3', 99)).toBe(0);
    expect(parseAmount('999999', 500)).toBe(500);
    expect(lempiras(187200)).toBe('L 187,200');
  });
});
