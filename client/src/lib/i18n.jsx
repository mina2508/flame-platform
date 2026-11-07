import { createContext, useContext, useEffect, useState } from 'react';
import { applyLanguage } from './autoTranslate.js';

// Lightweight i18n (requirements §10). English + French. The chosen language is
// remembered in localStorage; default is English (per-country default language
// is applied on login in a later refinement). Typed content (news/activities)
// is NOT translated — it stays in the language it was written in.

const STRINGS = {
  en: {
    // nav
    'nav.home': 'Home', 'nav.dashboard': 'Dashboard', 'nav.activities': 'Activities',
    'nav.news': 'News', 'nav.curriculum': 'Curriculum', 'nav.birthdays': 'Birthdays',
    'nav.missions': 'Missions', 'nav.map': 'Map', 'nav.admin': 'Admin', 'nav.login': 'Admin Login',
    'nav.logout': 'Logout', 'nav.search': 'Search…',
    // common
    'common.loading': 'Loading…', 'common.save': 'Save', 'common.cancel': 'Cancel',
    'common.delete': 'Delete', 'common.edit': 'Edit', 'common.back': 'Back',
    'common.loadMore': 'Load more', 'common.viewDetails': 'View details',
    'common.showing': 'Showing', 'common.of': 'of', 'common.noResults': 'No results.',
    // auth
    'auth.signIn': 'Sign in', 'auth.password': 'Password', 'auth.usernameOrEmail': 'Username or email',
    'auth.login': 'Login', 'auth.forgot': 'Forgot password?',
    // portal
    'portal.title': 'Management Panel', 'portal.loggedInAs': 'Logged in as',
    'portal.needsAttention': 'Needs attention',
    'tab.database': 'Database', 'tab.users': 'Users', 'tab.content': 'Post News & Activities',
    'tab.form': 'Application Form', 'tab.applications': 'Applications', 'tab.logforms': 'Log a Form',
    'tab.logs': 'Logs & Reports', 'tab.subs': 'Subscriptions',
    // pages
    'page.news.title': 'Last News', 'page.news.subtitle': 'Service updates for our function family.',
    'page.activities.title': 'Activities', 'page.activities.subtitle': 'Joyful moments from our function family.',
  },
  fr: {
    'nav.home': 'Accueil', 'nav.dashboard': 'Tableau de bord', 'nav.activities': 'Activités',
    'nav.news': 'Actualités', 'nav.curriculum': 'Programme', 'nav.birthdays': 'Anniversaires',
    'nav.missions': 'Missions', 'nav.map': 'Carte', 'nav.admin': 'Admin', 'nav.login': 'Connexion Admin',
    'nav.logout': 'Déconnexion', 'nav.search': 'Rechercher…',
    'common.loading': 'Chargement…', 'common.save': 'Enregistrer', 'common.cancel': 'Annuler',
    'common.delete': 'Supprimer', 'common.edit': 'Modifier', 'common.back': 'Retour',
    'common.loadMore': 'Voir plus', 'common.viewDetails': 'Voir les détails',
    'common.showing': 'Affichage de', 'common.of': 'sur', 'common.noResults': 'Aucun résultat.',
    'auth.signIn': 'Connexion', 'auth.password': 'Mot de passe', 'auth.usernameOrEmail': "Nom d'utilisateur ou e-mail",
    'auth.login': 'Se connecter', 'auth.forgot': 'Mot de passe oublié ?',
    'portal.title': 'Panneau de gestion', 'portal.loggedInAs': 'Connecté en tant que',
    'portal.needsAttention': 'À traiter',
    'tab.database': 'Base de données', 'tab.users': 'Utilisateurs', 'tab.content': 'Publier actualités et activités',
    'tab.form': 'Formulaire de candidature', 'tab.applications': 'Candidatures', 'tab.logforms': 'Saisir un formulaire',
    'tab.logs': 'Journaux et rapports', 'tab.subs': 'Abonnements',
    'page.news.title': 'Dernières actualités', 'page.news.subtitle': 'Nouvelles du service pour notre famille.',
    'page.activities.title': 'Activités', 'page.activities.subtitle': 'Moments joyeux de notre famille.',
  },
};

const I18nContext = createContext(null);

// Apply a country's default language on login (requirements §5) — but ONLY if
// the user hasn't manually picked a language before. Stored outside React so
// auth can call it; the provider picks it up via a storage read + event.
export function applyDefaultLanguage(lang) {
  if (lang !== 'en' && lang !== 'fr') return;
  if (localStorage.getItem('flame_lang_manual') === '1') return; // respect manual choice
  localStorage.setItem('flame_lang', lang);
  window.dispatchEvent(new CustomEvent('flame-lang', { detail: lang }));
}

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => localStorage.getItem('flame_lang') || 'en');
  // Wrap setLang so an explicit user toggle is remembered as a manual choice.
  const setLang = (l) => { localStorage.setItem('flame_lang_manual', '1'); setLangState(l); };
  // React to applyDefaultLanguage() calls (login) without a manual choice.
  useEffect(() => {
    const h = (e) => setLangState(e.detail);
    window.addEventListener('flame-lang', h);
    return () => window.removeEventListener('flame-lang', h);
  }, []);
  useEffect(() => {
    localStorage.setItem('flame_lang', lang);
    document.documentElement.lang = lang;
    // App-wide DOM translation so every screen (dashboard, admin database,
    // buttons, headers) switches language — not just the t()-wired strings.
    applyLanguage(lang);
  }, [lang]);
  const t = (key, fallback) => (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key] || fallback || key;
  return <I18nContext.Provider value={{ lang, setLang, t }}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  // Safe fallback if a component renders outside the provider.
  return ctx || { lang: 'en', setLang: () => {}, t: (k, f) => STRINGS.en[k] || f || k };
}
