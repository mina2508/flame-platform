// Role-aware "What you can do here" manuals for every tab/page. Each guide is
// COMPUTED from the same capability map the UI uses (permissions.js) so the
// manual always matches the buttons the user actually sees — it can't drift.
//
// Fully bilingual (EN/FR): guideFor(section, roles, lang) returns the guide in
// the active language. This is real i18n (not DOM scraping) so the guide boxes
// are GUARANTEED translated with zero runtime cost.
//
// guideFor(section, roles, lang) → { icon, title, intro, canDo:[], cantDo:[] } | null
import { can, hasRole } from './permissions.js';

// ── Bilingual phrase table. T(lang).KEY returns the string in that language. ──
const STR = {
  en: {
    g_home_t: 'Welcome to your workspace', g_home_i: 'This is your home. Everything below is scoped to what your role may see.',
    g_home_1: 'See your live service dashboard: KPIs, schools × areas, and progress.',
    g_home_2: 'Use the quick-link cards to jump to any section you can access.',
    g_home_3: 'Open News and Activities to see what is happening.',
    g_news_t: 'News', g_news_i: 'Service news and announcements.',
    g_news_1: 'Browse published news and open any item for full details and photos.',
    g_news_2: 'Create, edit, and delete news posts with the editor (search existing posts to manage them).',
    g_news_2n: 'Only content roles (admin, team member, resident, priest) can post news.',
    g_news_3: 'Review and publish AI-generated news drafts.',
    g_act_t: 'Activities', g_act_i: 'Day-to-day activities across the service.',
    g_act_1: 'Browse activities and open any for its photo gallery and details.',
    g_act_2: 'Log a new activity (title, school, photos), and edit or delete existing ones.',
    g_act_2n: 'Only content roles (admin, team member, resident, priest) can post activities.',
    g_cur_t: 'Curriculum & Materials', g_cur_i: 'The shared library of learning materials.',
    g_cur_1: 'Browse and open curriculum, values, and formation materials.',
    g_cur_2: 'Upload new documents and edit or remove existing ones.',
    g_cur_2n: 'Uploading and editing documents is limited to content roles.',
    g_bd_t: 'Birthdays', g_bd_i: 'A friendly calendar of upcoming birthdays in your scope.',
    g_bd_1: 'See whose birthday is coming up, filtered to the people you can view.',
    g_mis_t: 'Missions', g_mis_t_my: 'My Missions',
    g_mis_i: 'Plan and track service missions.', g_mis_i_my: 'Missions you take part in or that fall in your area.',
    g_mis_a1: 'Create missions: set schools, dates, participants (priests/servants) and medical team.',
    g_mis_a2: 'Edit or delete missions and set per-school status and notes.',
    g_mis_a3: 'See every participant’s mission log and who is still missing one.',
    g_mis_u1: 'View missions in your area.',
    g_mis_u2: 'After a mission is completed, add your own mission log and attach files (PDF, Word, image).',
    g_mis_u3: 'Edit your log for 24 hours after submitting; after that it locks.',
    g_mis_un1: 'Only admins can create or edit missions.',
    g_mis_un2: 'You can only see your own log, not other participants’.',
    g_map_t: 'Map', g_map_i: 'Where the service operates.',
    g_map_1: 'Explore schools and countries on the interactive map.',
    g_ppl_t: 'People', g_ppl_i: 'Everyone in the service — add, edit, and open any person for full details.',
    g_ppl_1: 'Manage teachers, students, priests, servants, workers, residents and the medical team.',
    g_ppl_2: 'Open any person to see their details and related records, and edit them there.',
    g_cty_t: 'Countries', g_cty_i: 'The countries you serve (set these up first).',
    g_cty_1: 'Add/edit countries with their code, default language and phone code; manage residences.',
    g_sch_t: 'Schools', g_sch_i: 'Schools, their classes and map location.',
    g_sch_1: 'Add/edit schools and their classes; open a school to see students, teachers, missions, timetable and logs.',
    g_ctr_t: 'Education Centers', g_ctr_i: 'Learning centers with courses/levels and learners.',
    g_ctr_1: 'Add/edit education centers, their courses/levels and learners.',
    g_ctr_n: 'Centers have no morning assembly, no per-class timetable, and no values/activity classes.',
    g_usr_t: 'Users & Roles', g_usr_i: 'Create and manage accounts and their scope.',
    g_usr_1: 'Create users with a role and scope (schools/countries).',
    g_usr_2: 'Link staff roles (team member, resident, priest, principal, teacher) to a person record — pick an existing person or create a new one.',
    g_usr_3: 'Reset passwords, activate/deactivate, and send welcome emails.',
    g_frm_t: 'Application Form', g_frm_i: 'Design the public “Apply to FLAME” form.',
    g_frm_1: 'Add, edit, and reorder the fields applicants fill in.',
    g_app_t: 'Applications', g_app_i: 'Review submissions from the public Apply form.',
    g_app_1: 'Read applications and accept or decline them.',
    g_lf_t: 'Log a Form', g_lf_i: 'Record what happened, day to day.',
    g_lf_1: 'Fill the structured service forms you are allowed to submit (morning assembly, values, visitation, activities, and more).',
    g_lf_2: 'Attach photos where relevant. Your submissions feed the dashboard and reports.',
    g_lf_n: 'Teachers can only fill the forms their flags enable.',
    g_tt_t: 'Timetables', g_tt_i: 'Class schedules that drive attendance.',
    g_tt_m1: 'Build and update class timetables (periods, days, and the teacher per period).',
    g_tt_m2: 'Manage per-country holidays that are excluded from attendance.',
    g_tt_v1: 'View the timetables for your school.',
    g_tt_vn: 'Editing timetables is limited to admins, residents and priests.',
    g_att_t: 'Attendance', g_att_i: 'Mark per-student attendance from the timetable.',
    g_att_1: 'Open a class period and mark each student present, late, absent, or excused.',
    g_att_2: 'Attendance is per student, per period, per day.',
    g_ar_t: 'Attendance Reports', g_ar_i: 'Analyse attendance across your scope.',
    g_ar_1: 'View attendance rates by school, class, or student and drill into details.',
    g_log_t: 'Logs & Reports', g_log_i: 'The record of everything logged, plus printable reports.',
    g_log_1: 'Browse submitted logs for the schools in your scope.',
    g_log_2: 'Open the report types and export them to PDF.',
    g_sub_t: 'Subscriptions', g_sub_i: 'Email updates.',
    g_sub_1: 'Manage whether you receive email updates (needs an email on your account).',
  },
  fr: {
    g_home_t: 'Bienvenue dans votre espace', g_home_i: 'Ceci est votre accueil. Tout ci-dessous est limité à ce que votre rôle peut voir.',
    g_home_1: 'Consultez votre tableau de bord en direct : indicateurs, écoles × domaines et progression.',
    g_home_2: 'Utilisez les cartes de raccourci pour accéder à toute section autorisée.',
    g_home_3: 'Ouvrez Actualités et Activités pour voir ce qui se passe.',
    g_news_t: 'Actualités', g_news_i: 'Actualités et annonces du service.',
    g_news_1: 'Parcourez les actualités publiées et ouvrez un élément pour les détails et photos.',
    g_news_2: "Créez, modifiez et supprimez des actualités avec l'éditeur (recherchez les publications existantes pour les gérer).",
    g_news_2n: "Seuls les rôles de contenu (admin, membre d'équipe, résident, prêtre) peuvent publier des actualités.",
    g_news_3: 'Vérifiez et publiez les brouillons générés par IA.',
    g_act_t: 'Activités', g_act_i: 'Les activités quotidiennes du service.',
    g_act_1: 'Parcourez les activités et ouvrez-en une pour sa galerie photo et ses détails.',
    g_act_2: 'Enregistrez une nouvelle activité (titre, école, photos), et modifiez ou supprimez les existantes.',
    g_act_2n: "Seuls les rôles de contenu (admin, membre d'équipe, résident, prêtre) peuvent publier des activités.",
    g_cur_t: 'Programme et supports', g_cur_i: 'La bibliothèque partagée de supports pédagogiques.',
    g_cur_1: 'Parcourez et ouvrez le programme, les valeurs et les supports de formation.',
    g_cur_2: 'Téléversez de nouveaux documents et modifiez ou supprimez les existants.',
    g_cur_2n: "Le téléversement et la modification de documents sont réservés aux rôles de contenu.",
    g_bd_t: 'Anniversaires', g_bd_i: 'Un calendrier convivial des anniversaires à venir dans votre périmètre.',
    g_bd_1: 'Voyez les anniversaires à venir, filtrés selon les personnes que vous pouvez voir.',
    g_mis_t: 'Missions', g_mis_t_my: 'Mes missions',
    g_mis_i: 'Planifiez et suivez les missions du service.', g_mis_i_my: 'Missions auxquelles vous participez ou qui relèvent de votre zone.',
    g_mis_a1: 'Créez des missions : écoles, dates, participants (prêtres/serviteurs) et équipe médicale.',
    g_mis_a2: 'Modifiez ou supprimez des missions et définissez le statut et les notes par école.',
    g_mis_a3: 'Consultez le journal de chaque participant et qui doit encore en soumettre un.',
    g_mis_u1: 'Consultez les missions de votre zone.',
    g_mis_u2: 'Une fois la mission terminée, ajoutez votre propre journal et joignez des fichiers (PDF, Word, image).',
    g_mis_u3: 'Modifiez votre journal pendant 24 h après la soumission ; ensuite il se verrouille.',
    g_mis_un1: 'Seuls les admins peuvent créer ou modifier des missions.',
    g_mis_un2: 'Vous ne voyez que votre propre journal, pas celui des autres participants.',
    g_map_t: 'Carte', g_map_i: 'Où le service opère.',
    g_map_1: 'Explorez les écoles et les pays sur la carte interactive.',
    g_ppl_t: 'Personnes', g_ppl_i: 'Toutes les personnes du service — ajoutez, modifiez et ouvrez une fiche complète.',
    g_ppl_1: "Gérez enseignants, élèves, prêtres, serviteurs, ouvriers, résidents et l'équipe médicale.",
    g_ppl_2: 'Ouvrez une personne pour voir ses détails et fiches liées, et les modifier là.',
    g_cty_t: 'Pays', g_cty_i: "Les pays que vous servez (à configurer en premier).",
    g_cty_1: 'Ajoutez/modifiez les pays avec code, langue par défaut et indicatif ; gérez les résidences.',
    g_sch_t: 'Écoles', g_sch_i: 'Les écoles, leurs classes et leur emplacement sur la carte.',
    g_sch_1: 'Ajoutez/modifiez les écoles et leurs classes ; ouvrez une école pour voir élèves, enseignants, missions, emploi du temps et journaux.',
    g_ctr_t: "Centres d'éducation", g_ctr_i: "Centres d'apprentissage avec cours/niveaux et apprenants.",
    g_ctr_1: "Ajoutez/modifiez les centres d'éducation, leurs cours/niveaux et apprenants.",
    g_ctr_n: "Les centres n'ont pas d'assemblée du matin, pas d'emploi du temps par classe, ni de cours de valeurs/activités.",
    g_usr_t: 'Utilisateurs et rôles', g_usr_i: 'Créez et gérez les comptes et leur périmètre.',
    g_usr_1: 'Créez des utilisateurs avec un rôle et un périmètre (écoles/pays).',
    g_usr_2: "Liez les rôles du personnel (membre d'équipe, résident, prêtre, directeur, enseignant) à une fiche personne — existante ou nouvelle.",
    g_usr_3: 'Réinitialisez les mots de passe, activez/désactivez et envoyez des e-mails de bienvenue.',
    g_frm_t: 'Formulaire de candidature', g_frm_i: 'Concevez le formulaire public « Postuler à FLAME ».',
    g_frm_1: 'Ajoutez, modifiez et réorganisez les champs que remplissent les candidats.',
    g_app_t: 'Candidatures', g_app_i: 'Examinez les soumissions du formulaire public de candidature.',
    g_app_1: 'Lisez les candidatures et acceptez-les ou refusez-les.',
    g_lf_t: 'Saisir un formulaire', g_lf_i: 'Enregistrez ce qui se passe, au jour le jour.',
    g_lf_1: "Remplissez les formulaires de service que vous êtes autorisé à soumettre (assemblée du matin, valeurs, visites, activités, etc.).",
    g_lf_2: 'Joignez des photos si pertinent. Vos saisies alimentent le tableau de bord et les rapports.',
    g_lf_n: 'Les enseignants ne peuvent remplir que les formulaires que leurs indicateurs autorisent.',
    g_tt_t: 'Emplois du temps', g_tt_i: "Les horaires de classe qui pilotent la présence.",
    g_tt_m1: "Construisez et mettez à jour les emplois du temps (périodes, jours et l'enseignant par période).",
    g_tt_m2: 'Gérez les jours fériés par pays, exclus de la présence.',
    g_tt_v1: 'Consultez les emplois du temps de votre école.',
    g_tt_vn: 'La modification des emplois du temps est réservée aux admins, résidents et prêtres.',
    g_att_t: 'Présence', g_att_i: "Faites l'appel par élève à partir de l'emploi du temps.",
    g_att_1: 'Ouvrez une période de classe et marquez chaque élève présent, en retard, absent ou excusé.',
    g_att_2: 'La présence est par élève, par période, par jour.',
    g_ar_t: 'Rapports de présence', g_ar_i: 'Analysez la présence dans votre périmètre.',
    g_ar_1: 'Consultez les taux de présence par école, classe ou élève et explorez les détails.',
    g_log_t: 'Journaux et rapports', g_log_i: 'Le registre de tout ce qui est saisi, plus des rapports imprimables.',
    g_log_1: 'Parcourez les journaux soumis pour les écoles de votre périmètre.',
    g_log_2: 'Ouvrez les types de rapports et exportez-les en PDF.',
    g_sub_t: 'Abonnements', g_sub_i: 'Mises à jour par e-mail.',
    g_sub_1: 'Gérez la réception des mises à jour par e-mail (nécessite un e-mail sur votre compte).',
  },
};

function mk() {
  const canDo = [];
  const cantDo = [];
  const add = (cond, yes, no) => { if (cond) canDo.push(yes); else if (no) cantDo.push(no); };
  return { canDo, cantDo, add };
}

const GUIDES = {
  home: (roles, T) => {
    const g = mk();
    g.canDo.push(T.g_home_1); g.canDo.push(T.g_home_2);
    g.add(can(roles, 'seeNews'), T.g_home_3);
    return { icon: '🏠', title: T.g_home_t, intro: T.g_home_i, ...g };
  },
  news: (roles, T) => {
    const g = mk();
    g.canDo.push(T.g_news_1);
    g.add(can(roles, 'postNews'), T.g_news_2, T.g_news_2n);
    g.add(hasRole(roles, 'admin'), T.g_news_3);
    return { icon: '📰', title: T.g_news_t, intro: T.g_news_i, ...g };
  },
  activities: (roles, T) => {
    const g = mk();
    g.canDo.push(T.g_act_1);
    g.add(can(roles, 'postNews'), T.g_act_2, T.g_act_2n);
    return { icon: '🎒', title: T.g_act_t, intro: T.g_act_i, ...g };
  },
  curriculum: (roles, T) => {
    const g = mk();
    g.canDo.push(T.g_cur_1);
    g.add(can(roles, 'postNews') || hasRole(roles, 'admin'), T.g_cur_2, T.g_cur_2n);
    return { icon: '📚', title: T.g_cur_t, intro: T.g_cur_i, ...g };
  },
  birthdays: (roles, T) => ({ icon: '🎂', title: T.g_bd_t, intro: T.g_bd_i, canDo: [T.g_bd_1], cantDo: [] }),
  missions: (roles, T) => {
    const admin = hasRole(roles, 'admin');
    const g = mk();
    if (admin) { g.canDo.push(T.g_mis_a1); g.canDo.push(T.g_mis_a2); g.canDo.push(T.g_mis_a3); }
    else {
      g.canDo.push(T.g_mis_u1); g.canDo.push(T.g_mis_u2); g.canDo.push(T.g_mis_u3);
      g.cantDo.push(T.g_mis_un1); g.cantDo.push(T.g_mis_un2);
    }
    return { icon: '🚩', title: admin ? T.g_mis_t : T.g_mis_t_my, intro: admin ? T.g_mis_i : T.g_mis_i_my, ...g };
  },
  map: (roles, T) => ({ icon: '🗺️', title: T.g_map_t, intro: T.g_map_i, canDo: [T.g_map_1], cantDo: [] }),
  people: (roles, T) => ({ icon: '👥', title: T.g_ppl_t, intro: T.g_ppl_i, canDo: [T.g_ppl_1, T.g_ppl_2], cantDo: [] }),
  countries: (roles, T) => ({ icon: '🌍', title: T.g_cty_t, intro: T.g_cty_i, canDo: [T.g_cty_1], cantDo: [] }),
  schools: (roles, T) => ({ icon: '🏫', title: T.g_sch_t, intro: T.g_sch_i, canDo: [T.g_sch_1], cantDo: [] }),
  centers: (roles, T) => ({ icon: '🎓', title: T.g_ctr_t, intro: T.g_ctr_i, canDo: [T.g_ctr_1], cantDo: [T.g_ctr_n] }),
  database: (roles, T) => GUIDES.people(roles, T),
  users: (roles, T) => ({ icon: '👥', title: T.g_usr_t, intro: T.g_usr_i, canDo: [T.g_usr_1, T.g_usr_2, T.g_usr_3], cantDo: [] }),
  content: (roles, T) => GUIDES.news(roles, T),
  form: (roles, T) => ({ icon: '📝', title: T.g_frm_t, intro: T.g_frm_i, canDo: [T.g_frm_1], cantDo: [] }),
  applications: (roles, T) => ({ icon: '📨', title: T.g_app_t, intro: T.g_app_i, canDo: [T.g_app_1], cantDo: [] }),
  logforms: (roles, T) => {
    const g = mk();
    g.canDo.push(T.g_lf_1); g.canDo.push(T.g_lf_2);
    if (hasRole(roles, 'teacher')) g.cantDo.push(T.g_lf_n);
    return { icon: '🗒️', title: T.g_lf_t, intro: T.g_lf_i, ...g };
  },
  timetables: (roles, T) => {
    const manage = can(roles, 'uploadTimetable') && !hasRole(roles, 'principal');
    const g = mk();
    if (manage) { g.canDo.push(T.g_tt_m1); g.canDo.push(T.g_tt_m2); }
    else { g.canDo.push(T.g_tt_v1); g.cantDo.push(T.g_tt_vn); }
    return { icon: '📅', title: T.g_tt_t, intro: T.g_tt_i, ...g };
  },
  attendance: (roles, T) => ({ icon: '🧮', title: T.g_att_t, intro: T.g_att_i, canDo: [T.g_att_1, T.g_att_2], cantDo: [] }),
  attreport: (roles, T) => ({ icon: '📈', title: T.g_ar_t, intro: T.g_ar_i, canDo: [T.g_ar_1], cantDo: [] }),
  logs: (roles, T) => {
    const g = mk();
    g.canDo.push(T.g_log_1);
    g.add(can(roles, 'seeReports'), T.g_log_2);
    return { icon: '📊', title: T.g_log_t, intro: T.g_log_i, ...g };
  },
  subs: (roles, T) => ({ icon: '✉️', title: T.g_sub_t, intro: T.g_sub_i, canDo: [T.g_sub_1], cantDo: [] }),
};

export function guideFor(section, roles, lang = 'en') {
  const fn = GUIDES[section];
  if (!fn) return null;
  const T = STR[lang === 'fr' ? 'fr' : 'en'];
  const g = fn(roles || [], T);
  if (!g || (!g.canDo.length && !g.cantDo.length)) return null;
  return g;
}
