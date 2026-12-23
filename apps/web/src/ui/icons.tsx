import type { ComponentChildren } from 'preact';

/** Trazo de 2 px sobre 24, puntas redondas. */
const I = ({ children, size = 24, fill = false }: { children: ComponentChildren; size?: number | string; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);
type P = { size?: number | string };

export const Mic = (p: P) => <I {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.500a6.5 6.5 0 0 0 13 0M12 18v3" /></I>;
export const MicOff = (p: P) => <I {...p}><path d="M15 9.500V6a3 3 0 0 0-5.7-1.300M9 9v2a3 3 0 0 0 4.5 2.600M5.5 11.500a6.5 6.5 0 0 0 10.3 5.300M18.3 13.500c.1-.6.2-1.3.2-2M12 18v3M4 4l16 16" /></I>;
export const Video = (p: P) => <I {...p}><rect x="3" y="6.5" width="12" height="11" rx="2.5" /><path d="m15 11 5.5-3v8L15 13" /></I>;
export const VideoOff = (p: P) => <I {...p}><path d="M10 6.500h2.500A2.5 2.5 0 0 1 15 9v2l5.5-3v8M15 15.500a2.5 2.5 0 0 1-2.5 2h-7A2.5 2.5 0 0 1 3 15V9a2.5 2.5 0 0 1 1.8-2.400M4 4l16 16" /></I>;
export const Hangup = (p: P) => <I {...p} fill><path d="M12 8.600c-3.4 0-6.5.9-8.7 2.5-.9.7-1.3 1.8-1.1 2.900l.3 1.400c.2.9 1 1.4 1.9 1.300l2.7-.5c.8-.1 1.4-.8 1.4-1.600v-1.300c1.1-.3 2.3-.5 3.5-.5s2.4.2 3.5.5v1.300c0 .8.6 1.5 1.4 1.600l2.7.5c.9.1 1.7-.4 1.9-1.300l.3-1.400c.2-1.1-.2-2.2-1.1-2.9-2.2-1.6-5.3-2.5-8.7-2.500z" /></I>;
export const Phone = (p: P) => <I {...p}><path d="M6 3.500h2.600l1.5 4-2 1.600a12 12 0 0 0 5.8 5.800l1.6-2 4 1.500V17a3 3 0 0 1-3.2 3A15 15 0 0 1 3 6.7 3 3 0 0 1 6 3.500z" /></I>;
export const Person = (p: P) => <I {...p}><circle cx="12" cy="8" r="4" /><path d="M4.5 20.500a7.5 7.5 0 0 1 15 0" /></I>;
export const Card = (p: P) => <I {...p}><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 10h19M6.5 15h3" /></I>;
export const Contactless = (p: P) => <I {...p}><path d="M7 9.500a5 5 0 0 1 0 5M10.5 7a9 9 0 0 1 0 10M14 4.500a13 13 0 0 1 0 15" /></I>;
export const Wifi = (p: P) => <I {...p}><path d="M2.5 9a14 14 0 0 1 19 0M6 12.700a9 9 0 0 1 12 0M9.3 16.300a4 4 0 0 1 5.4 0" /><circle cx="12" cy="19.5" r=".6" fill="currentColor" /></I>;
export const WifiOff = (p: P) => <I {...p}><path d="M2.5 9a14 14 0 0 1 5.2-3.100M11.5 5.200a14 14 0 0 1 10 3.800M6 12.700a9 9 0 0 1 4.3-2.200M15.5 11a9 9 0 0 1 2.5 1.700M9.3 16.300a4 4 0 0 1 5.4 0M4 3.500l16 17" /></I>;
export const Check = (p: P) => <I {...p}><path d="m5 12.5 4.5 4.500L19 7.5" /></I>;
export const X = (p: P) => <I {...p}><path d="M6 6l12 12M18 6 6 18" /></I>;
export const Search = (p: P) => <I {...p}><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></I>;
export const Clock = (p: P) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.3 2" /></I>;
export const Alert = (p: P) => <I {...p}><path d="M12 3.5 2.5 20h19zM12 10v4.5" /><circle cx="12" cy="17.3" r=".6" fill="currentColor" /></I>;
export const Shield = (p: P) => <I {...p}><path d="M12 3 4.5 6v5.500c0 4.5 3 8 7.5 9.5 4.5-1.5 7.5-5 7.5-9.500V6zM9 12l2.2 2.200L15.3 10" /></I>;
export const Backspace = (p: P) => <I {...p}><path d="M8.5 5H20a1.5 1.5 0 0 1 1.5 1.500v11A1.5 1.5 0 0 1 20 19H8.500L2.5 12zM11.5 9.500l5 5M16.5 9.500l-5 5" /></I>;
export const Volume = (p: P) => <I {...p}><path d="M4 9.500v5h3.500L12 18.500v-13L7.5 9.500zM15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.300a8 8 0 0 1 0 11.4" /></I>;
export const VolumeOff = (p: P) => <I {...p}><path d="M4 9.500v5h3.500L12 18.500v-13L7.5 9.500zM16 9.500l5 5M21 9.500l-5 5" /></I>;
export const Settings = (p: P) => <I {...p}><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></I>;
export const Exit = (p: P) => <I {...p}><path d="M14 4H6.500A1.5 1.5 0 0 0 5 5.500v13A1.5 1.5 0 0 0 6.5 20H14M10 12h11M17.5 8.5 21 12l-3.5 3.5" /></I>;
export const Screen = (p: P) => <I {...p}><rect x="7" y="2.5" width="10" height="15" rx="1.8" /><path d="M12 17.500v4M8.5 21.500h7" /></I>;
export const Moon = (p: P) => <I {...p}><path d="M20 14.500A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.500z" /></I>;
export const Sun = (p: P) => <I {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.500v2M12 19.500v2M2.5 12h2M19.5 12h2M5.3 5.300l1.4 1.400M17.3 17.300l1.4 1.400M5.3 18.700l1.4-1.400M17.3 6.700l1.4-1.4" /></I>;
export const Refresh = (p: P) => <I {...p}><path d="M20 11.500A8 8 0 1 0 18 17M20.5 5.500v6h-6" /></I>;
export const Download = (p: P) => <I {...p}><path d="M12 3.500v11M7.5 10.500 12 15l4.500-4.500M4.5 19.500h15" /></I>;
export const Back = (p: P) => <I {...p}><path d="M15 4.500 7.500 12l7.500 7.500" /></I>;
export const Receipt = (p: P) => <I {...p}><path d="M5.5 3.500h13v17l-2.200-1.500-2.200 1.500-2.100-1.500-2.100 1.500-2.200-1.500-2.200 1.500zM9 8.500h6M9 12.500h6" /></I>;
