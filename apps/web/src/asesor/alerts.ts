import { signal } from '@preact/signals';

/** Avisos fuera de la página: título, ícono de la pestaña y notificación del sistema. */

const TITLE = 'ASI Network · Consola del asesor';
let original: string | null = null;

/** El ícono de siempre con el punto del logo encendido: alguien espera. */
const BUSY = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="11" fill="#ffc800"/><g fill="none" stroke="#0b1b5e" stroke-width="4.600" stroke-linecap="round"><circle cx="15" cy="24" r="8" fill="#0b1b5e" stroke="none"/><path d="M27.500 13.500a16 16 0 0 1 0 21M35.500 7.500a25 25 0 0 1 0 33"/></g></svg>',
)}`;

export function setBadge(count: number, title: string | null): void {
  document.title = title ?? TITLE;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) {
    original ??= link.href;
    const want = count > 0 ? BUSY : original;
    if (link.href !== want) link.href = want;
  }
  const nav = navigator as Navigator & { setAppBadge?(n: number): Promise<void>; clearAppBadge?(): Promise<void> };
  void (count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.())?.catch(() => undefined);
}

export type NoticePermission = NotificationPermission | 'no_soportado';
export const noticePermission = signal<NoticePermission>('Notification' in window ? Notification.permission : 'no_soportado');

export async function askNotices(): Promise<void> {
  if (!('Notification' in window)) return;
  noticePermission.value = await Notification.requestPermission();
}

let open: Notification | null = null;
export function notify(title: string, body: string): void {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  try {
    open = new Notification(title, { body, tag: 'ventanilla-espera', requireInteraction: true });
    open.onclick = () => {
      window.focus();
      open?.close();
    };
  } catch {
    // Algunos teléfonos solo permiten avisos desde un service worker; el timbre y el título bastan.
  }
}
export function closeNotice(): void {
  open?.close();
  open = null;
}
