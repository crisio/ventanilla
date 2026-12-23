/** Errores con mensaje en español y lectura segura de lo que llega. */

type Status = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 426 | 429 | 500 | 503;

export class ApiError extends Error {
  constructor(readonly status: Status, readonly code: string, message: string, readonly retryAfter?: number) {
    super(message);
  }
}

export const bad = (message: string): ApiError => new ApiError(400, 'dato_invalido', message);
export const unauthorized = (): ApiError => new ApiError(401, 'sin_sesion', 'Su sesión terminó. Entre de nuevo.');
export const forbidden = (message = 'Su usuario no tiene permiso para esto.'): ApiError => new ApiError(403, 'no_permitido', message);
export const notFound = (message: string): ApiError => new ApiError(404, 'no_encontrado', message);
export const tooMany = (message = 'Van muchos intentos seguidos. Espere un minuto y pruebe de nuevo.', seconds = 60): ApiError => new ApiError(429, 'demasiados_intentos', message, seconds);

export function errorResponse(e: unknown): Response {
  const known = e instanceof ApiError ? e : new ApiError(500, 'fallo_interno', 'Algo falló de nuestro lado. Pruebe de nuevo en un momento.');
  // Solo el tipo y el mensaje: nunca encabezados, cuerpos ni direcciones completas.
  if (known !== e) console.error('fallo', e instanceof Error ? `${e.name}: ${e.message}` : 'desconocido');
  return Response.json(
    { error: { code: known.code, message: known.message } },
    { status: known.status, headers: known.retryAfter ? { 'retry-after': String(known.retryAfter) } : {} },
  );
}

export type Fields = Record<string, unknown>;

export async function readJson(req: Request): Promise<Fields> {
  const v: unknown = await req.json().catch(() => null);
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw bad('No se entendió la solicitud.');
  return v as Fields;
}

/** Texto de una línea, sin caracteres de control. `what` completa la frase "Escriba …". */
export function line(v: unknown, what: string, max: number): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (s === '' || s.length > max) throw bad(`Escriba ${what} (hasta ${max} letras).`);
  return s;
}

/** Freno por minuto. */
export async function throttle(limiter: RateLimit, key: string): Promise<void> {
  if (!(await limiter.limit({ key })).success) throw tooMany();
}

/** Desde dónde llega. Una conexión IPv6 trae millones de direcciones: todas las de su bloque /64 cuentan como una. */
export function clientIp(req: Request): string {
  const ip = req.headers.get('cf-connecting-ip') ?? 'sin-ip';
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head = [], tail] = ip.split('::').map((x) => (x ? x.split(':') : []));
  const full = tail ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : [...head];
  return `${full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':')}::/64`;
}

/** Se rinde a tiempo aunque el servicio no respete la señal de cancelar. */
export async function within<T>(job: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([job, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('tarde')), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}
