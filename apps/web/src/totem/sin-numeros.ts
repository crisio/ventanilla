const DIGITS = '(?:cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)';
const CODE = new RegExp(`^${DIGITS}(?:, ${DIGITS})+\\. `);
const PHONE = new RegExp(` Le van a llamar al ${DIGITS}(?:[,.] ${DIGITS})+\\.`);

/** La misma frase sin el número que alguien marcó: no se puede grabar una por cada código. */
export const withoutDigits = (speech: string): string => speech.replace(CODE, '').replace(PHONE, '');
