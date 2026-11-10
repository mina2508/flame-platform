import { createContext, useContext, useEffect, useState } from 'react';
import i18next from 'i18next';
import enJson from '../locales/en.json';
import frJson from '../locales/fr.json';
import { applyLanguage } from './autoTranslate.js';

// ─────────────────────────────────────────────────────────────────────────
// Real i18n (react-i18next / i18next). English + French.
//
// Keys ARE the English source text (natural-language keys). So:
//   • en.json  = identity  (key === English)   → English always correct
//   • fr.json  = English → French
//   • fallback = the key itself (English)       → a missing FR string shows
//                                                 English, NEVER a raw key
// A missingKeyHandler logs any string that lacks a French translation while in
// French mode, so coverage gaps are detectable (open the console) instead of
// silently leaking. Zero runtime cost: pure in-memory lookup, no network.
// ─────────────────────────────────────────────────────────────────────────

const missingFr = new Set();

i18next.init({
  lng: localStorage.getItem('flame_lang') || 'en',
  fallbackLng: 'en',
  resources: {
    en: { translation: enJson },
    fr: { translation: frJson },
  },
  keySeparator: false,      // keys contain dots/punctuation → treat as flat
  nsSeparator: false,
  interpolation: { escapeValue: false },
  returnEmptyString: false,
  parseMissingKeyHandler: (key) => key, // show the English source, never a key
  saveMissing: false,
});

// Track FR gaps for the dev leak-detector (logged, not shown to users).
function translate(key, fallback) {
  if (key == null) return key;
  const lng = i18next.language;
  const val = i18next.t(key);
  if (lng === 'fr' && (val === key) && !(key in frJson)) {
    if (!missingFr.has(key)) { missingFr.add(key); if (typeof window !== 'undefined') window.__frMissing = [...missingFr]; }
  }
  return val === key ? (fallback ?? key) : val;
}

export function applyDefaultLanguage(lang) {
  if (lang !== 'en' && lang !== 'fr') return;
  if (localStorage.getItem('flame_lang_manual') === '1') return;
  localStorage.setItem('flame_lang', lang);
  window.dispatchEvent(new CustomEvent('flame-lang', { detail: lang }));
}

const I18nContext = createContext(null);

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => localStorage.getItem('flame_lang') || 'en');
  // Persist + reload so the whole UI renders cleanly in the chosen language.
  // The DOM-walker can't reliably restore React-owned nodes that were created
  // while in French (no English cache), so a route-preserving reload is the
  // robust way to switch languages both ways without leftovers.
  const setLang = (l) => {
    localStorage.setItem('flame_lang_manual', '1');
    localStorage.setItem('flame_lang', l);
    if (typeof window !== 'undefined') { window.location.reload(); return; }
    setLangState(l);
  };
  useEffect(() => {
    const h = (e) => setLangState(e.detail);
    window.addEventListener('flame-lang', h);
    return () => window.removeEventListener('flame-lang', h);
  }, []);
  useEffect(() => {
    localStorage.setItem('flame_lang', lang);
    document.documentElement.lang = lang;
    i18next.changeLanguage(lang);
    // DOM safety-net: translates any string not YET wrapped in t() during the
    // migration. Once a string is converted to t(), it renders French directly
    // and the walker leaves it alone. Coverage only goes up, never breaks.
    applyLanguage(lang);
    // React re-renders AFTER this effect run and may reset text nodes back to
    // English (via characterData updates the MutationObserver ignores). Re-run
    // the walker a few times across the next frames so a live toggle (no page
    // reload) actually switches the whole UI, not just the first paint.
    const timers = [60, 200, 500, 1000].map((ms) => setTimeout(() => applyLanguage(lang), ms));
    return () => timers.forEach(clearTimeout);
  }, [lang]);
  // t is identity-keyed: t('Save') → 'Enregistrer' in FR, 'Save' in EN.
  const t = (key, fallback) => translate(key, fallback);
  return <I18nContext.Provider value={{ lang, setLang, t }}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  return ctx || { lang: i18next.language || 'en', setLang: () => {}, t: (k, f) => translate(k, f) };
}
