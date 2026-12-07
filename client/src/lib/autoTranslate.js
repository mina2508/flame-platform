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

import { FR_AUTO } from './frAuto.js';
import { FR_AUDIT, FR_AUDIT_PATTERNS } from './frAudit.js';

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
  'Last 7 Days': '7 derniers jours', 'Last 30 Days': '30 derniers jours', 'Custom Range': 'Plage personnalisée',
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

  // ── Home / hero ──
  'St. Paul Coptic Service': 'Service copte Saint-Paul',
  'A unified digital home for school missions, public service progress, follow-up, values, medical care, activities, and clear reporting for decision makers.':
    'Un espace numérique unifié pour les missions scolaires, la progression du service public, le suivi, les valeurs, les soins médicaux, les activités et des rapports clairs pour les décideurs.',
  'Open Public Dashboard': 'Ouvrir le tableau de bord public',
  'Birthdays Calendar': 'Calendrier des anniversaires',
  'Apply to FLAME Function': 'Postuler à FLAME Function',
  'Public Story': 'Histoire publique', 'PUBLIC STORY': 'HISTOIRE PUBLIQUE',
  'One clear entrance to the service dashboard.': 'Une entrée claire vers le tableau de bord du service.',
  'This page gives visitors a simple path to the live public dashboard, where missions are grouped by school, category, period, and completion signals.':
    'Cette page offre aux visiteurs un accès simple au tableau de bord public en direct, où les missions sont regroupées par école, catégorie, période et indicateurs d’achèvement.',
  'Major dashboard access button': 'Bouton d’accès principal au tableau de bord',
  'Public summary mission tables': 'Tableaux récapitulatifs publics des missions',
  'Published service data view': 'Vue des données de service publiées',
  'Live': 'En direct', 'Service Areas': 'Domaines de service',
  'Daily care made visible.': 'Le soin quotidien rendu visible.',
  'Principals Visits': 'Visites des directeurs',
  'Values, Medical & Activities': 'Valeurs, médical et activités',
  'Prayer, movement, inspection, announcements, anthem, and daily school start follow-up.':
    'Prière, mouvement, inspection, annonces, hymne et suivi du début de journée scolaire.',
  'Class visits, teacher checks, preparation notes, and leadership follow-up.':
    'Visites de classe, contrôles des enseignants, notes de préparation et suivi de la direction.',
  'Priest-led follow-up actions and service care records across schools.':
    'Actions de suivi menées par le prêtre et registres de soins du service dans les écoles.',
  'Values lessons, medical care, formation, and activity movement summarized clearly.':
    'Leçons de valeurs, soins médicaux, formation et activités résumés clairement.',

  // ── VideoHero controls ──
  'Pause Intro': 'Pause', 'Play Intro': 'Lire', 'Sound On': 'Activer le son', 'Sound Off': 'Couper le son',

  // ── Dashboard statuses / small labels ──
  'Growing': 'En progression', 'Strong': 'Solide', 'Entry': 'Entrée',
  'activities': 'activités', 'types': 'types', 'signal': 'signal',
  'N/A': 'N/D', 'latest': 'dernier',

  // ── Dashboard: KPIs, Areas table, status labels (were showing in English) ──
  'Tracked Areas': 'Domaines suivis', 'School × activity areas in the period': "Domaines d'activité × école sur la période",
  'Active Schools': 'Écoles actives', 'Schools with at least one logged form': 'Écoles avec au moins un formulaire saisi',
  'Complete': 'Terminé', 'All expected sessions logged': 'Toutes les séances prévues saisies',
  'Not started': 'Non commencé', 'Nothing logged yet': 'Rien de saisi pour le moment',
  'In progress': 'En cours', 'Some but not all sessions logged': 'Certaines séances saisies, pas toutes',
  '✅ Complete': '✅ Terminé', '🔄 In progress': '🔄 En cours', '🕓 Not started': '🕓 Non commencé',
  'Schools × Areas summary': 'Résumé Écoles × Domaines', 'Areas': 'Domaines', 'Progress': 'Progression',
  "Each school is tracked on 8 activity areas. An area's status compares logged sessions to the expected number for the period: Complete = all expected logged · In progress = some logged · Not started = none yet.":
    "Chaque école est suivie sur 8 domaines d'activité. Le statut d'un domaine compare les séances saisies au nombre attendu sur la période : Terminé = tout saisi · En cours = partiellement saisi · Non commencé = rien encore.",
  'Grouped by school. Open any school to see each activity area: how many sessions were logged versus expected.':
    "Regroupé par école. Ouvrez une école pour voir chaque domaine d'activité : séances saisies versus attendues.",
  'No activity areas tracked.': "Aucun domaine d'activité suivi.",
  'Activity Areas': "Domaines d'activité", 'Missions': 'Missions',
  'complete': 'terminé', 'in progress': 'en cours', 'not started': 'non commencé',

  // ── Content pages: Activities / News list controls ──
  '+ New': '+ Nouveau', 'Latest Activities': 'Dernières activités',
  'Day-to-day activities across the service.': 'Les activités quotidiennes du service.',
  'View details →': 'Voir les détails →', 'No activities found.': 'Aucune activité trouvée.',
  'No news found.': 'Aucune actualité trouvée.',
  'Browse activities and open any for its photo gallery and details.':
    'Parcourez les activités et ouvrez-en une pour sa galerie photo et ses détails.',
  'Log a new activity (title, school, photos), and edit or delete existing ones.':
    'Enregistrez une nouvelle activité (titre, école, photos), et modifiez ou supprimez les existantes.',

  // ── Library / Curriculum page ──
  'Library': 'Bibliothèque', 'FLAME Public Library': 'Bibliothèque publique FLAME',
  'Browse curriculum, values classes, and formation materials.':
    'Parcourez le programme, les cours de valeurs et les supports de formation.',
  '+ New document': '+ Nouveau document', 'Values Classes': 'Cours de valeurs', 'Formation': 'Formation',
  'Search by title or description…': 'Rechercher par titre ou description…',
  'files': 'fichiers', 'file': 'fichier',

  // ── Attendance Reports page ──
  'Attendance Reports': 'Rapports de présence', 'Attendance': 'Présence',
  'Mark attendance': 'Faire l’appel', 'Submit attendance': 'Soumettre la présence',
  'Present': 'Présent', 'Absent': 'Absent', 'Late': 'En retard', 'Excused': 'Excusé',
  'Period': 'Période', 'Roster': 'Liste', 'Locked': 'Verrouillé',

  // ── Public page subtitles ──
  'Service updates for our function family.': 'Nouvelles du service pour notre famille.',
  'Joyful moments from our function family.': 'Moments joyeux de notre famille.',
  'No news yet.': "Aucune actualité pour l'instant.", 'No activities yet.': 'Aucune activité pour le moment.',

  // ── World Map page ──
  'World Missions': 'Missions mondiales', 'Mission Map': 'Carte des missions',
  'Interactive map of FLAME schools and mission locations.':
    'Carte interactive des écoles FLAME et des lieux de mission.',
  'City / Region': 'Ville / Région', 'All Countries': 'Tous les pays', 'All Cities': 'Toutes les villes',
  'Clear filters ✕': 'Effacer les filtres ✕', 'locations': 'lieux', 'countries': 'pays',
  'Tip: click a 🌍 country bubble on the map to view its schools.':
    'Astuce : cliquez sur une bulle 🌍 de pays sur la carte pour voir ses écoles.',
  'View schools': 'Voir les écoles', 'Active': 'Actif', 'Inactive': 'Inactif',
  'people': 'personnes', '≈ approximate (no exact coordinates)': '≈ approximatif (pas de coordonnées exactes)',

  // ── Admin: documents / curriculum ──
  'Upload a PDF (≤12MB) and assign it to multiple classes and schools.':
    'Téléversez un PDF (≤12 Mo) et attribuez-le à plusieurs classes et écoles.',
  'Assign to Schools': 'Attribuer aux écoles', 'ASSIGN TO SCHOOLS': 'ATTRIBUER AUX ÉCOLES',
  'Assign to Classes': 'Attribuer aux classes', 'ASSIGN TO CLASSES': 'ATTRIBUER AUX CLASSES',
  '(select schools first)': '(sélectionnez les écoles d’abord)',
  '+ Upload & Assign': '+ Téléverser et attribuer', 'Uploading…': 'Téléversement…',
  'Edit assignments': 'Modifier les attributions', 'Save assignments': 'Enregistrer les attributions',
  'Choose File': 'Choisir un fichier', 'No file chosen': 'Aucun fichier choisi',
  'Arabic': 'Arabe', 'French': 'Français', 'English': 'Anglais',

  // ── Admin: common form placeholders / labels ──
  'Title *': 'Titre *', 'Full name *': 'Nom complet *', 'Full name': 'Nom complet',
  'Specialty': 'Spécialité', 'Contact': 'Contact', 'Name of presenter': 'Nom du présentateur',
  'Session topic': 'Sujet de la session', 'Activity title': "Titre de l'activité",
  'What happened': "Ce qui s'est passé", 'Mission title *': 'Titre de la mission *',
  'Enter mission type *': 'Saisir le type de mission *', 'Number of people': 'Nombre de personnes',
  'Duration (days)': 'Durée (jours)', 'Anonymous count': 'Nombre anonyme', 'Mission summary': 'Résumé de la mission',
  'Start': 'Début', 'End': 'Fin', 'Start date': 'Date de début', 'End date': 'Date de fin',
  'Assigned country...': 'Pays attribué...', 'Field label (e.g. Phone Number)': 'Libellé du champ (ex. Numéro de téléphone)',
  'Ongoing missions mark their members as unavailable': 'Les missions en cours marquent leurs membres comme indisponibles',

  // ── Admin: content editor (news/activities) ──
  'Publish': 'Publier', 'Save changes': 'Enregistrer les modifications', 'Save activity': "Enregistrer l'activité",
  'Upload failed. Try a smaller image.': 'Échec du téléversement. Essayez une image plus petite.',
  'Photo upload failed': 'Échec du téléversement de la photo',

  // ── Admin: misc ──
  'A priest is mainly assigned to a country, can also serve as principal/teacher/resident, and may be linked to a school.':
    "Un prêtre est principalement affecté à un pays, peut aussi être directeur/enseignant/résident, et peut être lié à une école.",
  'Principal': 'Directeur', 'Resident': 'Résident', 'Servant': 'Serviteur',
  'Available': 'Disponible', 'Unavailable': 'Indisponible', 'Content': 'Contenu',
  // Batch-2 auto-extracted strings (frAuto.js) merged in for full coverage.
  ...FR_AUTO,
};
// Audit batch fills gaps only — never overrides a hand-curated entry above.
for (const [en, fr] of Object.entries(FR_AUDIT)) if (!(en in FR)) FR[en] = fr;

// Compile "{}" patterns once: each {} captures dynamic text re-inserted in order.
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = FR_AUDIT_PATTERNS.map(([en, fr]) => [
  new RegExp('^' + en.split('{}').map(esc).join('(.+?)') + '$', 's'), fr,
]);

// Prefix patterns: for text nodes whose English part is a fixed label followed
// by dynamic data (names, dates, counts), e.g. "Latest movement: N/A". The key
// is the English prefix; the value is the French prefix. Only the prefix is
// swapped; the dynamic tail is kept as-is.
export const FR_PREFIX = {
  'Latest movement: ': 'Dernier mouvement : ',
  'Last updated ': 'Dernière mise à jour ',
  'Logged in as ': 'Connecté en tant que ',
  'Signed in as ': 'Connecté en tant que ',
  'Hello, ': 'Bonjour, ',
  'Showing ': 'Affichage de ',
  'across ': 'dans ',
  'by ': 'par ',
};

// Whole-word tokens translated inside mixed-content lines (e.g. "0 activities").
// Applied only when the whole-string and prefix matches both fail.
export const FR_TOKEN = {
  'activities': 'activités', 'types': 'types', 'signal': 'signal',
  'missions': 'missions', 'completed': 'terminées', 'pending': 'en attente',
  'done': 'faites', 'school': 'école', 'schools': 'écoles',
  'task records': 'enregistrements', 'activities ·': 'activités ·',
  'residents': 'résidents', 'resident': 'résident', 'users': 'utilisateurs',
  'user': 'utilisateur', 'birthdays': 'anniversaires', 'files': 'fichiers',
  'students': 'élèves', 'teachers': 'enseignants', 'classes': 'classes',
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
// Order: (1) whole-string dictionary, (2) fixed-prefix + dynamic tail,
// (3) safe token substitution for short count-style labels.
export function translateString(raw) {
  if (!raw) return raw;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
  const lead = m[1], core = m[2], trail = m[3];

  // (1) Exact whole-string.
  if (FR[core]) return lead + FR[core] + trail;

  // (1b) Whitespace-normalized match: JSX often wraps long paragraphs across
  // lines, so the DOM text node keeps newlines + indentation. Collapse runs of
  // whitespace to a single space and try again.
  const norm = core.replace(/\s+/g, ' ');
  if (norm !== core && FR[norm]) return lead + FR[norm] + trail;

  // (2) Fixed prefix followed by dynamic content.
  for (const [en, fr] of Object.entries(FR_PREFIX)) {
    if (core.startsWith(en) && core.length > en.length) {
      return lead + fr + core.slice(en.length) + trail;
    }
    if (core === en.trim()) return lead + fr.trimEnd() + trail;
  }

  // (2b) "{}" patterns (dynamic text inside a fixed sentence).
  const flat = core.replace(/\s+/g, ' ');
  for (const [re, fr] of PATTERNS) {
    const mm = re.exec(flat);
    if (mm) { let i = 0; return lead + fr.replace(/\{\}/g, () => mm[++i] ?? '') + trail; }
  }

  // (3) Token substitution — ONLY for short labels that contain a digit
  // (dashboard counts like "0 activities", "3 schools"), to avoid touching
  // free text or proper nouns.
  if (core.length <= 30 && /\d/.test(core)) {
    let out = core;
    for (const [en, fr] of Object.entries(FR_TOKEN)) {
      out = out.replace(new RegExp(`\\b${en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), fr);
    }
    if (out !== core) return lead + out + trail;
  }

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
        // React often updates text by rewriting an existing node's value
        // (characterData) rather than replacing the node. Re-translate those
        // so a live toggle / re-render doesn't leave English behind.
        if (mut.type === 'characterData') {
          const n = mut.target;
          if (n && n.nodeType === 3 && n.parentElement && !skipEl(n.parentElement)) {
            // The node was reset to English by React → clear cache + retranslate.
            if (n.__en !== undefined && n.nodeValue === n.__en) { /* unchanged */ }
            delete n.__en;
            const fr = translateString(n.nodeValue);
            if (fr !== n.nodeValue) { n.__en = n.nodeValue; n.nodeValue = fr; }
          }
          continue;
        }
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
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}
