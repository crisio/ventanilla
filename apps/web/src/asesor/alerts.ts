import { signal } from '@preact/signals';

/** Avisos fuera de la página: título, ícono de la pestaña y notificación del sistema. */

const TITLE = 'Ventanilla · Asesor';
let original: string | null = null;

const BUSY = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M8 39V21a16 16 0 0 1 32 0v18z" fill="#1f3fa8"/><path d="M13.5 39a10.5 10.5 0 0 1 21 0z" fill="#fff"/><circle cx="24" cy="20.5" r="5.600" fill="#fff"/><rect x="3.500" y="38" width="41" height="5.500" rx="2.200" fill="#142a72"/><circle cx="37" cy="11" r="10" fill="#f4ad1f" stroke="#fff" stroke-width="3"/></svg>',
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
