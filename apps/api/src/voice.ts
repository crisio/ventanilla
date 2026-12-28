import type { Caller } from './auth.ts';
import { DAILY, DAILY_APP, LIFE, MODELS, SIZE } from './config.ts';
import { sha256 } from './crypto.ts';
import { ApiError, bad, within } from './http.ts';

/** Voz de la asistente y oído del tótem. Si algo falla, la pantalla sigue con subtítulos y botones. */

const DAY = 24 * 60 * 60_000;
const silent = (): ApiError => new ApiError(503, 'voz_no_disponible', 'La voz no está disponible en este momento. Puede leer el mensaje y tocar la pantalla.');
const deaf = (): ApiError => new ApiError(503, 'voz_no_disponible', 'No se pudo escuchar bien. Puede tocar la pantalla para responder.');

/** De dónde sale lo que se gasta hoy: de un tótem, o de un cliente con la app y también de lo de todas las apps juntas. */
export interface Purse { who: string; spokenChars: number; heardBytes: number }
export const purseOf = (who: Exclude<Caller, { kind: 'asesor' }>): Purse[] =>
  who.kind === 'totem' ? [{ who: who.kiosk.id, ...DAILY }] : [{ who: `${DAILY_APP.who}:${who.code}`, ...DAILY_APP.each }, { who: DAILY_APP.who, ...DAILY_APP.all }];

/** Suma antes de gastar: pedidos en paralelo no se cuelan por debajo del techo. */
async function spend(env: Env, purses: Purse[], spoken: number, heard: number): Promise<void> {
  const today = Math.floor(Date.now() / DAY);
  const used = await env.DB.batch<{ spoken_chars: number; heard_bytes: number }>(purses.map((p) => env.DB.prepare(
    `INSERT INTO voice_usage (kiosk_id, day, spoken_chars, heard_bytes) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (kiosk_id, day) DO UPDATE SET spoken_chars = spoken_chars + ?3, heard_bytes = heard_bytes + ?4
     RETURNING spoken_chars, heard_bytes`,
  ).bind(p.who, today, spoken, heard)));
  if (purses.some((p, n) => { const u = used[n]?.results[0]; return !u || (spoken > 0 && u.spoken_chars > p.spokenChars) || (heard > 0 && u.heard_bytes > p.heardBytes); })) {
    throw new ApiError(429, 'voz_agotada', 'Ya se usó toda la voz de hoy. Todo sigue funcionando con la pantalla.', 3600);
  }
}

const mp3 = (body: BodyInit, from: string): Response => new Response(body, { headers: { 'content-type': 'audio/mpeg', 'x-voz': from } });

/**
 * Tres escalones: la caché de Cloudflare (la más rápida, pero en direcciones workers.dev
 * puede no guardar nada), D1 (dura) y al final el modelo, que es lo que cuesta.
 * Lo que nombra a un cliente va directo al modelo: ese audio no se guarda en ningún lado. Lo que pide un
 * teléfono (`keep: false`) puede salir de lo guardado, pero no guarda nada: ahí escribe cualquiera.
 */
export async function speak(env: Env, ctx: Pick<ExecutionContext, 'waitUntil'>, purses: Purse[], raw: unknown, { personal = false, keep = true } = {}): Promise<Response> {
  const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (text === '' || text.length > SIZE.speech) throw bad(`El texto debe tener entre 1 y ${SIZE.speech} letras.`);

  const hash = await sha256(`${MODELS.tts}|${MODELS.ttsSpeaker}|mp3|${text}`);
  const edgeKey = new Request(`https://voz.ventanilla.invalid/${hash}`);
  const edge = caches.default;
  const hit = personal ? undefined : await edge.match(edgeKey).catch(() => undefined);
  if (hit?.body) return mp3(hit.body, 'cache');

  const toEdge = (audio: ArrayBuffer): Promise<void> =>
    edge.put(edgeKey, new Response(audio, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=2592000' } })).catch(() => undefined);

  const today = Math.floor(Date.now() / DAY);
  const kept = personal ? null : await env.DB.prepare('SELECT audio, used_on FROM voice_cache WHERE hash = ?1').bind(hash).first<{ audio: number[]; used_on: number }>().catch(() => null);
  if (kept) {
    const audio = new Uint8Array(kept.audio).buffer;
    ctx.waitUntil(Promise.all([
      toEdge(audio),
      kept.used_on === today ? null : env.DB.prepare('UPDATE voice_cache SET used_on = ?2 WHERE hash = ?1').bind(hash, today).run().catch(() => undefined),
    ]));
    return mp3(audio, 'guardado');
  }

  if (!env.AI) throw silent();
  await spend(env, purses, text.length, 0);
  let out: unknown;
  try {
    out = await within(env.AI.run(MODELS.tts, { text, speaker: MODELS.ttsSpeaker, encoding: 'mp3' }), LIFE.ttsMs);
  } catch (e) {
    console.error('voz: decir', e instanceof Error ? e.name : '');
    throw silent();
  }
  // Los tipos dicen texto, pero el modelo devuelve el audio como flujo (o como Response si se cruzan dos llamadas).
  const stream = out instanceof Response ? (out.ok ? out.body : null) : out instanceof ReadableStream ? (out as ReadableStream<Uint8Array>) : null;
  if (!stream) throw silent();
  if (personal || !keep) return mp3(stream, 'nuevo');

  // El tótem empieza a recibir de una vez; la copia se guarda aparte y solo si llegó completa.
  const [now, copy] = stream.tee();
  ctx.waitUntil(
    new Response(copy).arrayBuffer().then(async (audio) => {
      if (audio.byteLength === 0) return;
      await toEdge(audio);
      if (audio.byteLength <= SIZE.cachedAudio) await env.DB.prepare('INSERT OR IGNORE INTO voice_cache (hash, audio, used_on) VALUES (?1, ?2, ?3)').bind(hash, audio, today).run();
    }).catch((e: unknown) => console.error('voz: sin guardar', e instanceof Error ? e.name : '')),
  );
  return mp3(now, 'nuevo');
}

export async function listen(env: Env, purses: Purse[], req: Request): Promise<string> {
  const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'].includes(type)) throw new ApiError(415, 'formato_no_valido', 'El audio debe venir en formato WAV.');
  const bytes = new Uint8Array(await req.arrayBuffer());
  const tag = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw bad('El audio llegó dañado.');
  const { AI } = env;
  if (!AI) throw deaf();
  await spend(env, purses, 0, bytes.byteLength);
  const audio = bytes.toBase64();

  const nova = async (): Promise<string> => {
    // `mip_opt_out`: Deepgram no usa estas grabaciones para mejorar sus modelos.
    const input = { audio: { body: audio, contentType: 'audio/wav' }, language: MODELS.sttLanguage, punctuate: true, smart_format: true, mip_opt_out: true };
    // El tipo pide un objeto en `body`, pero el modelo recibe el audio en base64.
    const r = await AI.run(MODELS.stt, input as unknown as Ai_Cf_Deepgram_Nova_3_Input);
    return textOf(r.results?.channels?.[0]?.alternatives?.[0]?.transcript);
  };
  const whisper = async (): Promise<string> => {
    const r = (await AI.run(MODELS.sttFallback, {
      audio, language: 'es', task: 'transcribe', vad_filter: true, condition_on_previous_text: false,
      initial_prompt: 'Un cliente habla en español de Honduras con el tótem de una empresa de internet.',
    })) as { text?: unknown };
    return textOf(r.text);
  };
  try {
    // Workers AI falla o se queda callado a ratos, y al instante ya contesta: en vivo, una de cada cinco veces.
    return await within(relay([[nova], [nova, whisper], [nova], [nova]], LIFE.sttGapMs), LIFE.sttMs);
  } catch {
    throw deaf();
  }
}

/** Por relevos: si uno falla o tarda más de `gap`, sale el siguiente sin soltar al que ya iba. Gana el primero que conteste. */
function relay(steps: (() => Promise<string>)[][], gap: number): Promise<string> {
  return new Promise((won, lost) => {
    let next = 0;
    let running = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const go = (): void => {
      const step = steps[next++] ?? [];
      if (next < steps.length) timer = setTimeout(go, gap);
      for (const job of step) {
        running++;
        job().then(
          (text) => {
            done = true;
            clearTimeout(timer);
            won(text);
          },
          (e: unknown) => {
            // El aviso es de Cloudflare («3040: sin capacidad»): no trae nada de lo que se dijo.
            console.error('voz: escuchar', e instanceof Error ? `${e.name} ${e.message.slice(0, 80)}` : '');
            running--;
            if (done) return;
            clearTimeout(timer);
            if (next < steps.length) timer = setTimeout(go, 120);
            else if (!running) lost(e);
          },
        );
      }
    };
    go();
  });
}

/** El hub acepta hasta 500 letras por frase. */
const textOf = (t: unknown): string => {
  if (typeof t !== 'string') throw new Error('sin texto');
  return t.replace(/\s+/g, ' ').trim().slice(0, 500);
};
