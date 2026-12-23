import type { Schedule } from './types.ts';
import { toWords } from './numbers.ts';

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY = ['el domingo', 'el lunes', 'el martes', 'el miércoles', 'el jueves', 'el viernes', 'el sábado'];

export function localTime(now: number, timeZone: string): { weekday: number; minutes: number; hour: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  return { weekday: WD[p.weekday ?? 'Sun'] ?? 0, minutes, hour: minutes / 60 };
}

export function isOpen(s: Schedule, now: number): boolean {
  const { weekday, minutes } = localTime(now, s.timeZone);
  const d = s.days[weekday];
  return !!d && minutes >= d.open && minutes < d.close;
}

function speakTime(min: number): string {
  const h24 = Math.floor(min / 60);
  const h = h24 % 12 || 12;
  const m = min % 60;
  const tail = m === 0 ? '' : m === 30 ? ' y media' : ` y ${toWords(m)}`;
  if (h24 === 12 && m === 0) return 'al mediodía';
  const part = h24 < 12 ? 'de la mañana' : h24 < 19 ? 'de la tarde' : 'de la noche';
  return `${h === 1 ? 'a la una' : `a las ${toWords(h)}`}${tail} ${part}`;
}

/** "hoy a las ocho de la mañana", "mañana a las…", "el lunes a las…" */
export function nextOpening(s: Schedule, now: number): string | undefined {
  const { weekday, minutes } = localTime(now, s.timeZone);
  for (let i = 0; i < 8; i++) {
    const wd = (weekday + i) % 7;
    const d = s.days[wd];
    if (!d || (i === 0 && minutes >= d.open)) continue;
    return `${i === 0 ? 'hoy' : i === 1 ? 'mañana' : DAY[wd]} ${speakTime(d.open)}`;
  }
  return undefined;
}

/** "de lunes a viernes, de ocho de la mañana a cinco de la tarde; y el sábado, de…" */
export function speakSchedule(s: Schedule): string {
  const groups: { from: number; to: number; open: number; close: number }[] = [];
  for (const wd of [1, 2, 3, 4, 5, 6, 0]) {
    const d = s.days[wd];
    const g = groups.at(-1);
    if (!d) continue;
    if (g && (g.to + 1) % 7 === wd && g.open === d.open && g.close === d.close) g.to = wd;
    else groups.push({ from: wd, to: wd, open: d.open, close: d.close });
  }
  const at = (m: number) => speakTime(m).replace(/^a(l| las?) /, '');
  const day = (n: number) => DAY[n]!.slice(3);
  const la = (m: number) => (Math.floor(m / 60) % 12 === 1 ? 'la ' : '');
  const say = groups.map((g) => `${g.from === g.to ? DAY[g.from] : `de ${day(g.from)} a ${day(g.to)}`}, de ${la(g.open)}${at(g.open)} a ${la(g.close)}${at(g.close)}`);
  return say.length > 1 ? `${say.slice(0, -1).join('; ')}; y ${say.at(-1)}` : (say[0] ?? '');
}

export function greetingFor(hour: number): string {
  return hour >= 5 && hour < 12 ? 'Buenos días' : hour >= 12 && hour < 18.5 ? 'Buenas tardes' : 'Buenas noches';
}
