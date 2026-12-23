import type { FC } from 'hono/jsx';

/**
 * Eitt táknasett fyrir allan vefinn og vefumsjón.
 * Öll tákn eru teiknuð með sömu línuþykkt og fá lit úr CSS (.icon), svo þau eru alls staðar eins á litinn.
 */
const PATHS = {
  heart: <path d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0112 7.4a4.4 4.4 0 017.5 2.5C19.5 15.4 12 20 12 20z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></>,
  leaf: <><path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" /><path d="M5 19l7-7" /></>,
  ruler: <><path d="M4 16.5L16.5 4 20 7.5 7.5 20z" /><path d="M8 12.5l1.5 1.5M10.5 10l2 2M13 7.5l1.5 1.5" /></>,
  flower: <><circle cx="12" cy="10" r="2.2" /><path d="M12 7.8C12 4 15.5 4 15 7.2 18 6 19 9.6 15.6 10.4 18 12.6 15.4 15 13.4 12.6 13 16 9.6 15.4 10.6 12.4 7 13.4 6 10 9 9.6 6.6 7 9.6 5 12 7.8zM12 12.2V21M12 18c-2 0-3.5-1-4-3" /></>,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  chevronUp: <path d="M6 15l6-6 6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="1.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  pin: <><path d="M12 21s-6.5-6.2-6.5-11.2a6.5 6.5 0 0113 0C18.5 14.8 12 21 12 21z" /><circle cx="12" cy="9.8" r="2.3" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  file: <><path d="M14 3.5H7a1.5 1.5 0 00-1.5 1.5v14A1.5 1.5 0 007 20.5h10a1.5 1.5 0 001.5-1.5V8z" /><path d="M14 3.5V8h4.5" /></>,
  download: <><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5" /><path d="M4.5 19.5h15" /></>,
  link: <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1.2 1.2M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1.2-1.2" />,
  share: <><circle cx="17.5" cy="5.5" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.5" r="2.5" /><path d="M8.7 10.7l6.6-3.9M8.7 13.3l6.6 3.9" /></>,
  external: <><path d="M14 4.5h5.5V10M19.5 4.5L11 13" /><path d="M17 14v4.5a1.5 1.5 0 01-1.5 1.5h-10A1.5 1.5 0 014 18.5v-10A1.5 1.5 0 015.5 7H10" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  mail: <><rect x="3.5" y="5.5" width="17" height="13" rx="1.5" /><path d="M4 7l8 6 8-6" /></>,
  phone: <path d="M5 4.5h3.5l1.5 4-2 1.3a10 10 0 005.2 5.2l1.3-2 4 1.5V18a1.5 1.5 0 01-1.6 1.5A15 15 0 013.5 6.1 1.5 1.5 0 015 4.5z" />,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" /><circle cx="9" cy="10" r="1.8" /><path d="M20.5 16l-5-5-8.5 8.5" /></>,
  facebook: <path d="M14.5 8.5H16V5h-2a4 4 0 00-4 4v2.5H8V15h2v6h3.5v-6H16l.5-3.5h-3V9.5a1 1 0 011-1z" />,
  instagram: <><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" /><circle cx="12" cy="12" r="4" /><circle cx="17.2" cy="6.8" r=".6" /></>,
  youtube: <><rect x="2.5" y="5.5" width="19" height="13" rx="3.5" /><path d="M10 9.2v5.6l4.8-2.8z" /></>,
  tiktok: <path d="M13.5 3.5v11.2a3.3 3.3 0 11-3.3-3.3M13.5 3.5c.4 2.6 2.2 4.3 5 4.5" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.8v.2" /></>,
  users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19.5c.6-3.4 2.8-5.2 5.5-5.2s4.9 1.8 5.5 5.2" /><circle cx="16.8" cy="9.5" r="2.5" /><path d="M15.6 14.4c2.6.1 4.3 1.7 4.9 4.6" /></>,
  trophy: <><path d="M8 4.5h8v5a4 4 0 01-8 0z" /><path d="M8 6.5H5a3 3 0 003 4M16 6.5h3a3 3 0 01-3 4M12 13.5v3.5M8.5 20h7M9.5 17h5v3h-5z" /></>,
  bulb: <><path d="M9 17.5h6M10 20.5h4M12 3.5a5.5 5.5 0 00-3.2 10c.6.5 1 1.2 1.2 2h4c.2-.8.6-1.5 1.2-2A5.5 5.5 0 0012 3.5z" /></>,
  star: <path d="M12 4l2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z" />,
  whistle: <><circle cx="9" cy="14.5" r="5" /><path d="M13.5 12l7-3.5v-3H9.5M9 14.5h.01" /></>,
  ticket: <path d="M4 7.5A1.5 1.5 0 015.5 6h13A1.5 1.5 0 0120 7.5V10a2 2 0 000 4v2.5a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 16.5V14a2 2 0 000-4zM14 6v12" />,
  coin: <><circle cx="12" cy="12" r="8.5" /><path d="M14.5 9a2.8 2.8 0 00-2.5-1.3c-1.5 0-2.6.8-2.6 2s1.1 1.7 2.6 2 2.6.9 2.6 2.1-1.1 2-2.6 2A2.9 2.9 0 019.4 15M12 6v1.7M12 16.3V18" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.2 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.2-3.5-8.5s1.1-6.1 3.5-8.5z" /></>,
  grid: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" /></>,
  news: <><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" /><path d="M7 8.5h10M7 12h10M7 15.5h6" /></>,
  layers: <><path d="M12 4l8.5 4.5L12 13 3.5 8.5z" /><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" /></>,
  sliders: <path d="M6 4v5M6 13v7M12 4v9M12 17v3M18 4v3M18 11v9M3.5 11h5M9.5 15h5M15.5 9h5" />,
  folder: <path d="M3.5 7a1.5 1.5 0 011.5-1.5h4l2 2.5h8a1.5 1.5 0 011.5 1.5v8.5a1.5 1.5 0 01-1.5 1.5H5a1.5 1.5 0 01-1.5-1.5z" />,
  user: <><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20c.9-4 3.8-6 7.5-6s6.6 2 7.5 6" /></>,
  key: <><circle cx="8" cy="15" r="3.8" /><path d="M10.8 12.2L19 4M16 7l2.5 2.5M14 9l2 2" /></>,
  logout: <><path d="M14 4.5H6.5A1.5 1.5 0 005 6v12a1.5 1.5 0 001.5 1.5H14" /><path d="M10 12h10M16.5 8.5L20 12l-3.5 3.5" /></>,
  clipboard: <><path d="M9 4.5H7A1.5 1.5 0 005.5 6v13A1.5 1.5 0 007 20.5h10a1.5 1.5 0 001.5-1.5V6A1.5 1.5 0 0017 4.5h-2" /><rect x="9" y="3" width="6" height="3" rx="1" /><path d="M9 11h6M9 15h4" /></>,
  shield: <path d="M12 3.5l7 2.5v5.5c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" />,
  chart: <><path d="M4 20h16" /><path d="M7 16.5v-5M12 16.5V7M17 16.5v-8" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  eye: <><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 16.8v.2" /></>,
  chevronsRight: <path d="M6 7l5 5-5 5M13 7l5 5-5 5" />,
} as const;

export type IconName = keyof typeof PATHS;
export const isIconName = (s: string): s is IconName => Object.prototype.hasOwnProperty.call(PATHS, s);

export const Icon: FC<{ name: IconName; label?: string; class?: string }> = ({ name, label, class: cls }) => (
  <svg class={cls ? `icon ${cls}` : 'icon'} viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden={label ? undefined : 'true'} role={label ? 'img' : undefined} aria-label={label}>
    {PATHS[name]}
  </svg>
);
