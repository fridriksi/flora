// Fánar á málhnöppunum í haus vefsins. Litirnir eru litir fánanna sjálfra, ekki litir vefsins.
export const FLAG_GB = '<svg class="flag" viewBox="0 0 60 36" aria-hidden="true" focusable="false"><rect width="60" height="36" fill="#012169"/><path d="M0 0l60 36M60 0L0 36" stroke="#fff" stroke-width="7"/><path d="M0 0l60 36M60 0L0 36" stroke="#C8102E" stroke-width="2.5"/><path d="M30 0v36M0 18h60" stroke="#fff" stroke-width="11"/><path d="M30 0v36M0 18h60" stroke="#C8102E" stroke-width="6.5"/></svg>';
export const FLAG_IS = '<svg class="flag" viewBox="0 0 25 18" aria-hidden="true" focusable="false"><rect width="25" height="18" fill="#02529C"/><path d="M9 0v18M0 9h25" stroke="#fff" stroke-width="4"/><path d="M9 0v18M0 9h25" stroke="#DC1E35" stroke-width="2"/></svg>';
export const FLAG_PL = '<svg class="flag" viewBox="0 0 16 10" aria-hidden="true" focusable="false"><rect width="16" height="10" fill="#fff"/><rect y="5" width="16" height="5" fill="#DC143C"/></svg>';

/** Erlendu útgáfur vefsins: slóðarforskeyti, heiti á eigin máli og fáni */
export type Lang = 'en' | 'pl';
export const LANGS: Lang[] = ['en', 'pl'];
export const LANG_UI: Record<Lang, { prefix: string; label: string; flag: string; feature: 'enska' | 'polska' }> = {
  en: { prefix: '/en', label: 'English', flag: FLAG_GB, feature: 'enska' },
  pl: { prefix: '/pl', label: 'Polski', flag: FLAG_PL, feature: 'polska' },
};
export const langPath = (lang: Lang, p: string) => (p === '/' ? LANG_UI[lang].prefix : LANG_UI[lang].prefix + p);
