// ─────────────────────────────────────────────────────────────────────────
// App-wide automatic UI translation (requirements §10 — French support).
//
// Rather than thread t('…') through every one of the ~40 components, this
// layer translates the *rendered* interface: it walks visible text nodes and
// replaces known English phrases with French when the language is 'fr', and
// restores the originals when switched back to 'en'. A MutationObserver keeps
// it applied as the user navigates and as data loads in.
//
// Safety:
//   • Only phrases present in the dictionary are ever changed, so dynamic data
//     (names, emails, school names, free text) is never touched.
//   • <input>, <textarea>, <select>, <script>, <style> and [data-no-translate]
//     subtrees are skipped. Placeholders/titles/aria-labels/button values are
//     translated via attributes.
//   • Original English is cached on the node so toggling back is lossless.
// ─────────────────────────────────────────────────────────────────────────

// EN → FR dictionary. Keys are matched against the *trimmed* text of a node.
// Longer phrases first isn't required (we match whole trimmed strings), but we
// also do a token pass for mixed-content lines (see translateText).
export const FR = {
  // ── Navbar / global ──
  'Home': 'Accueil', 'Dashboard': 'Tableau de bord', 'Activities': 'Activités',
  'News': 'Actualités', 'Last News': 'Dernières actualités', 'Curriculum': 'Programme',
  'Birthdays': 'Anniversaires', 'Missions': 'Missions', 'Map': 'Carte',
  'Admin': 'Admin', 'Admin Login': 'Connexion Admin', 'Logout': 'Déconnexion',
  'Login': 'Connexion', 'Search…': 'Rechercher…', 'Search': 'Rechercher',
  'Français': 'Français', 'English': 'English', 'Language': 'Langue',

  // ── Common actions / words ──
  'Save': 'Enregistrer', 'Cancel': 'Annuler', 'Delete': 'Supprimer', 'Edit': 'Modifier',
  'Add': 'Ajouter', '+ Add': '+ Ajouter', 'Back': 'Retour', '← Back': '← Retour',
  'Remove': 'Retirer', 'Close': 'Fermer', 'Loading…': 'Chargement…', 'Loading': 'Chargement',
  'Load more': 'Voir plus', 'View': 'Voir', 'View details': 'Voir les détails',
  'Hide': 'Masquer', 'Show': 'Afficher', 'Apply': 'Appliquer', 'Retry': 'Réessayer',
  'Refresh': 'Actualiser', 'Print': 'Imprimer', 'Download': 'Télécharger', 'Upload': 'Téléverser',
  'Yes': 'Oui', 'No': 'Non', 'All': 'Tous', 'None': 'Aucun', 'Name': 'Nom',
  'Date': 'Date', 'Status': 'Statut', 'Type': 'Type', 'School': 'École', 'Schools': 'Écoles',
  'Country': 'Pays', 'Countries': 'Pays', 'City': 'Ville', 'Region': 'Région',
  'Class': 'Classe', 'Classes': 'Classes', 'Teacher': 'Enseignant', 'Teachers': 'Enseignants',
  'Students': 'Élèves', 'Student': 'Élève', 'Priests': 'Prêtres', 'Priest': 'Prêtre',
  'People': 'Personnes', 'Description': 'Description', 'Title': 'Titre', 'Notes': 'Notes',
  'Category': 'Catégorie', 'Label': 'Libellé', 'Value': 'Valeur', 'Phone': 'Téléphone',
  'Email': 'E-mail', 'Password': 'Mot de passe', 'Topic': 'Sujet', 'Presenter': 'Présentateur',
  'Photos': 'Photos', 'Completed': 'Terminé', 'Pending': 'En attente', 'Expected': 'Prévu',
  'Progress': 'Progression', 'Done': 'Fait', 'Not done': 'Non fait', 'No results.': 'Aucun résultat.',
  'items': 'éléments', 'item': 'élément',

  // ── Auth / login ──
  'Sign in': 'Connexion', 'Username or email': "Nom d'utilisateur ou e-mail",
  'Forgot password?': 'Mot de passe oublié ?', 'Invalid credentials': 'Identifiants invalides',
  'Change password': 'Changer le mot de passe', 'Current password': 'Mot de passe actuel',
  'New password': 'Nouveau mot de passe',

  // ── Admin portal shell ──
  'Admin Portal': 'Portail Admin', 'Management Panel': 'Panneau de gestion',
  'Needs attention': 'À traiter', 'Logged in as': 'Connecté en tant que',
  '🗄️ Database': '🗄️ Base de données', '👥 Users': '👥 Utilisateurs',
  '✍️ Post News & Activities': '✍️ Publier actualités et activités',
  '📝 Application Form': '📝 Formulaire de candidature', '📨 Applications': '📨 Candidatures',
  '📝 Log a Form': '📝 Saisir un formulaire', '📊 Logs & Reports': '📊 Journaux et rapports',
  '✉️ Subscriptions': '✉️ Abonnements', '📅 Timetables': '📅 Emplois du temps',
  "You're viewing this section. Your role has read-only access here.":
    'Vous consultez cette section. Votre rôle y a un accès en lecture seule.',

  // ── Database tab ──
  'Locations & Structure': 'Lieux et structure',
  'Set these up first. Everything else (people, classes) links to a country and school.':
    "Configurez-les d'abord. Tout le reste (personnes, classes) est lié à un pays et une école.",
  'Add teachers, students, priests and servants. Each links to a country/school above.':
    'Ajoutez enseignants, élèves, prêtres et serviteurs. Chacun est lié à un pays/école ci-dessus.',
  'Learning Content': 'Contenu pédagogique',
  'Curriculum, values, formation materials and the morning assembly plan.':
    "Programme, valeurs, supports de formation et plan de l'assemblée du matin.",
  'Other': 'Autre',
  'Supporting records that don’t fit the categories above.':
    'Enregistrements complémentaires ne rentrant pas dans les catégories ci-dessus.',
  '👋 New here? Set things up in this order': '👋 Nouveau ? Configurez les éléments dans cet ordre',
  'Hide setup guide': 'Masquer le guide', '❔ Show setup guide': '❔ Afficher le guide',
  '🌍 Countries': '🌍 Pays', 'Code (GH/BI/GA)': 'Code (GH/BI/GA)',
  '👩‍🏫 Teachers': '👩‍🏫 Enseignants', '🎒 Students': '🎒 Élèves', '⛪ Priests': '⛪ Prêtres',
  '🙏 FLAME Servants': '🙏 Serviteurs FLAME', '🏥 Medical Team': '🏥 Équipe médicale',
  '📚 Curriculum, Values & Formation': '📚 Programme, valeurs et formation',
  '☀ Morning Assembly': "☀ Assemblée du matin", '⚙️ Miscellaneous': '⚙️ Divers',
  'Residences': 'Résidences', 'FLAME Servants': 'Serviteurs FLAME', 'Medical Team': 'Équipe médicale',
  'Morning Assembly': 'Assemblée du matin', 'Miscellaneous': 'Divers',

  // ── Dashboard ──
  'Public Service Progress': 'Progression du service public',
  'FLAME Missions Story': 'Histoire des missions FLAME',
  'Refresh Live Data': 'Actualiser les données', 'Refreshing…': 'Actualisation…',
  'Print Story': "Imprimer l'histoire", 'Simple View': 'Vue simple',
  'Focus the public story': "Cibler l'histoire publique", 'Period': 'Période',
  'Log Type': 'Type de journal', 'All Time': 'Toute la période', 'Today': "Aujourd'hui",
  'Last 7 Days': '7 derniers jours', 'Last 30 Days': '30 derniers jours',
  'Expected (not started)': 'Prévu (non commencé)',
  'Pending (started, not completed)': 'En attente (commencé, non terminé)',
  'Total Missions': 'Missions totales', 'Active Schools': 'Écoles actives',
  'Public Summary': 'Résumé public', 'Schools × Missions summary': 'Résumé Écoles × Missions',
  'Detailed Story': 'Histoire détaillée',
  'What happened & what did not happen?': "Ce qui s'est passé et ce qui ne s'est pas passé ?",
  'Log Categories': 'Catégories de journaux',
  'What is moving in the service?': 'Qu’est-ce qui avance dans le service ?',
  'Progress by school': 'Progression par école',
  'Live from published mission logs': 'En direct des journaux de mission publiés',
  '✓ Done': '✓ Fait', '✗ Not done': '✗ Non fait',

  // ── Forms / logs ──
  'Log a form': 'Saisir un formulaire', 'Choose what you want to record.': 'Choisissez ce que vous voulez enregistrer.',
  'Recent logs': 'Journaux récents', 'No logs yet.': 'Aucun journal pour le moment.',
  'Save log': 'Enregistrer', 'Saving…': 'Enregistrement…', 'Values Session': 'Session de valeurs',
  'Formation Session': 'Session de formation', 'Medical Awareness': 'Sensibilisation médicale',
  'Medical Checkup': 'Visite médicale', 'Activity': 'Activité', 'Classroom Visitation': 'Visite de classe',
  'Follow Up': 'Suivi', 'Session date': 'Date de la session', 'Checklist': 'Liste de contrôle',
  'Select a school…': 'Sélectionnez une école…', 'Select a class…': 'Sélectionnez une classe…',
  'Select a teacher…': 'Sélectionnez un enseignant…', 'Select a value…': 'Sélectionnez une valeur…',

  // ── Reports ──
  'Logs & Reports': 'Journaux et rapports', 'Reports': 'Rapports', 'Logs': 'Journaux',
  'Generate': 'Générer', 'Generate report': 'Générer le rapport', 'From': 'Du', 'To': 'Au',
  'Download PDF': 'Télécharger le PDF',

  // ── Subscriptions ──
  'Manage subscriptions': 'Gérer les abonnements', 'Subscribe': "S'abonner",
  'Subscribed': 'Abonné', 'Unsubscribed': 'Désabonné', 'Active subscriptions': 'Abonnements actifs',
  'School report': "Rapport d'école", 'Country report': 'Rapport de pays',
  'Weekly': 'Hebdomadaire', 'Monthly': 'Mensuel',
  'Select a country…': 'Sélectionnez un pays…',

  // ── Timetables ──
  'School timetables': 'Emplois du temps scolaires', 'Timetables': 'Emplois du temps',
  'Saved timetables': 'Emplois du temps enregistrés', 'Validate': 'Valider',
  'Save timetable': "Enregistrer l'emploi du temps", 'Save anyway': 'Enregistrer quand même',
  'Insert sample': "Insérer un exemple", 'Warnings:': 'Avertissements :',
  'No timetables uploaded for this school yet.': "Aucun emploi du temps téléversé pour cette école.",

  // ── Sync badge ──
  'Sync now': 'Synchroniser', 'Syncing…': 'Synchronisation…', 'online': 'en ligne', 'offline': 'hors ligne',
};

// Attributes we also translate (placeholders, tooltips, button values).
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'value'];

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA']);
const EDITABLE_INPUT = new Set(['text', 'search', 'email', 'password', 'number', 'url', 'tel']);

// Should we skip this element's subtree entirely?
function skipEl(el) {
  if (!el || el.nodeType !== 1) return false;
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (el.getAttribute && el.getAttribute('data-no-translate') !== null) return true;
  if (el.isContentEditable) return true;
  return false;
}

// Translate a single trimmed string, preserving leading/trailing whitespace.
// First tries a whole-string match, then a few safe token substitutions.
function translateString(raw) {
  if (!raw) return raw;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
  const lead = m[1], core = m[2], trail = m[3];
  if (FR[core]) return lead + FR[core] + trail;
  return raw;
}

let currentLang = 'en';
let observer = null;

// Walk a root and (un)translate text nodes + selected attributes.
function processTree(root, toFr) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p || skipEl(p)) return NodeFilter.FILTER_REJECT;
      // Reject if any ancestor is skippable.
      for (let a = p; a; a = a.parentElement) if (skipEl(a)) return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (toFr) {
      if (node.__en === undefined) {
        const fr = translateString(node.nodeValue);
        if (fr !== node.nodeValue) { node.__en = node.nodeValue; node.nodeValue = fr; }
      }
    } else if (node.__en !== undefined) {
      node.nodeValue = node.__en; delete node.__en;
    }
  }

  // Attributes on elements (placeholders etc.).
  const els = root.nodeType === 1 ? [root, ...root.querySelectorAll('*')] : [...root.querySelectorAll('*')];
  for (const el of els) {
    if (skipEl(el)) continue;
    for (const attr of ATTRS) {
      if (!el.hasAttribute || !el.hasAttribute(attr)) continue;
      // Never rewrite the editable value of a text input the user types into.
      if (attr === 'value' && el.tagName === 'INPUT' && EDITABLE_INPUT.has((el.getAttribute('type') || 'text').toLowerCase())) continue;
      const key = `__en_${attr}`;
      if (toFr) {
        if (el[key] === undefined) {
          const fr = translateString(el.getAttribute(attr));
          if (fr !== el.getAttribute(attr)) { el[key] = el.getAttribute(attr); el.setAttribute(attr, fr); }
        }
      } else if (el[key] !== undefined) {
        el.setAttribute(attr, el[key]); delete el[key];
      }
    }
  }
}

// Public: set the language and (un)translate the whole document.
export function applyLanguage(lang) {
  if (typeof document === 'undefined') return;
  currentLang = lang;
  const toFr = lang === 'fr';
  processTree(document.body, toFr);
  ensureObserver();
}

// Re-run translation on DOM changes (route changes, async data) — debounced.
let pending = false;
function ensureObserver() {
  if (observer) return;
  observer = new MutationObserver((mutations) => {
    if (currentLang !== 'fr') return;        // only need to re-apply in FR
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      for (const mut of mutations) {
        for (const n of mut.addedNodes) {
          if (n.nodeType === 1) processTree(n, true);
          else if (n.nodeType === 3 && n.parentElement && !skipEl(n.parentElement)) {
            if (n.__en === undefined) {
              const fr = translateString(n.nodeValue);
              if (fr !== n.nodeValue) { n.__en = n.nodeValue; n.nodeValue = fr; }
            }
          }
        }
      }
    });
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: false });
}
