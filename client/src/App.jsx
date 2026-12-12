import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar.jsx';
import GlobalLoader from './components/GlobalLoader.jsx';
import Loader from './components/Loader.jsx';
import SyncBadge from './components/SyncBadge.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Notify from './components/Notify.jsx';
import { useAuth } from './lib/auth.jsx';
import { useI18n } from './lib/i18n.jsx';
import { translateString } from './lib/autoTranslate.js';

// Route-level code splitting: each page loads its own chunk on demand.
// This keeps the initial bundle small (esp. WorldMap/leaflet and the whole
// admin tree), so first paint is much faster.
// The Dashboard IS the home page (labeled "Home" in the nav). The old separate
// Home page was removed; "/" and "/dashboard" both render the Dashboard.
const Dashboard = lazy(() => import('./pages/public/Dashboard.jsx'));
const Activities = lazy(() => import('./pages/public/Activities.jsx'));
const News = lazy(() => import('./pages/public/News.jsx'));
const Curriculum = lazy(() => import('./pages/public/Curriculum.jsx'));
const Birthdays = lazy(() => import('./pages/public/Birthdays.jsx'));
const WorldMap = lazy(() => import('./pages/public/WorldMap.jsx'));
const Missions = lazy(() => import('./pages/public/Missions.jsx'));
const MyTimetable = lazy(() => import('./pages/public/MyTimetable.jsx'));
const MySchools = lazy(() => import('./pages/public/MySchools.jsx'));
const MySchool = lazy(() => import('./pages/public/MySchool.jsx'));
const MyClasses = lazy(() => import('./pages/public/MyClasses.jsx'));
const MyStudents = lazy(() => import('./pages/public/MyStudents.jsx'));
const MySubjects = lazy(() => import('./pages/public/MySubjects.jsx'));
const Login = lazy(() => import('./pages/admin/Login.jsx'));
const ResetPassword = lazy(() => import('./pages/admin/ResetPassword.jsx'));
const AdminHome = lazy(() => import('./pages/admin/AdminHome.jsx'));
const DetailPage = lazy(() => import('./pages/DetailPage.jsx'));

// ── Login-gated platform ──
// The whole app is private. Only /login and /admin/reset are reachable without
// a session; everything else requires auth. Login is the landing page and we
// remember the intended URL so the user lands where they wanted after signing in.
// Page title per route ("Birthdays · FLAME"), so browser tabs, history and
// screen readers say where you are. Follows the language toggle.
const ROUTE_TITLES = [
  [/^\/$/, 'Home'], [/^\/activities/, 'Activities'], [/^\/activity\//, 'Activity'], [/^\/news\/./, 'News'], [/^\/news/, 'News'],
  [/^\/curriculum/, 'Curriculum'], [/^\/birthdays/, 'Birthdays'], [/^\/map/, 'Map'], [/^\/missions/, 'Missions'],
  [/^\/mission\//, 'Mission'], [/^\/my-timetable/, 'My Timetable'], [/^\/my-schools/, 'My Schools'], [/^\/my-school\//, 'My School'],
  [/^\/my-classes/, 'My Classes'], [/^\/my-students/, 'My Students'], [/^\/my-subjects/, 'My Subjects'], [/^\/my-curriculum/, 'My Curriculum'],
  [/^\/admin\/reset/, 'Reset password'], [/^\/admin/, 'Administration'], [/^\/login/, 'Sign in'],
  [/^\/person\//, 'Person'], [/^\/student\//, 'Student'], [/^\/school\//, 'School'], [/^\/country\//, 'Country'],
  [/^\/class\//, 'Class'], [/^\/timetable\//, 'Timetable'],
];
function RouteTitle() {
  const { pathname } = useLocation();
  const { lang } = useI18n();
  useEffect(() => {
    const hit = ROUTE_TITLES.find(([re]) => re.test(pathname));
    const name = hit ? (lang === 'fr' ? translateString(hit[1]) : hit[1]) : null;
    document.title = name ? `${name} · FLAME` : 'FLAME Function';
  }, [pathname, lang]);
  return null;
}

function GatedApp() {
  const { user, loading } = useAuth();
  const location = useLocation();

  // While we validate the stored token, show a light loader (no chrome).
  if (loading) {
    return (
      <div className="min-h-screen grid place-items-center">
        <div className="w-8 h-8 border-[3px] border-flame border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Not signed in → only the public auth screens are reachable.
  if (!user) {
    return (
      <div className="min-h-screen">
        <GlobalLoader />
        <Notify />
        <RouteTitle />
        <Suspense fallback={<Loader label="Loading…" />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/admin/reset" element={<ResetPassword />} />
            {/* Any other path → login, remembering where they wanted to go. */}
            <Route path="*" element={<Navigate to="/login" replace state={{ from: location }} />} />
          </Routes>
        </Suspense>
      </div>
    );
  }

  // Signed in → full application shell with the unified navigation.
  return (
    <div className="min-h-screen">
      <GlobalLoader />
      <Notify />
      <RouteTitle />
      <SyncBadge />
      <Navbar />
      <main className="app-main max-w-6xl mx-auto px-4 pt-28 pb-16" style={{ width: 'min(1240px, calc(100% - 28px))' }}>
        <ErrorBoundary>
          <Suspense fallback={<Loader label="Loading…" />}>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              <Route path="/activities" element={<Activities />} />
              <Route path="/news" element={<News />} />
              <Route path="/curriculum" element={<Curriculum />} />
              <Route path="/birthdays" element={<Birthdays />} />
              <Route path="/map" element={<WorldMap />} />
              <Route path="/missions" element={<Missions />} />
              <Route path="/my-timetable" element={<MyTimetable />} />
              <Route path="/my-schools" element={<MySchools />} />
              <Route path="/my-school/:id" element={<MySchool />} />
              <Route path="/my-classes" element={<MyClasses />} />
              <Route path="/my-students" element={<MyStudents />} />
              <Route path="/my-subjects" element={<MySubjects />} />
              <Route path="/my-curriculum" element={<Curriculum />} />
              {/* Already signed in — login/reset just send you home. */}
              <Route path="/login" element={<Navigate to="/" replace />} />
              <Route path="/admin/reset" element={<ResetPassword />} />
              <Route path="/admin" element={<AdminHome />} />
              <Route path="/news/:id" element={<DetailPage type="news" />} />
              <Route path="/activity/:kind/:id" element={<DetailPage type="activity" />} />
              <Route path="/person/:id" element={<DetailPage type="person" />} />
              <Route path="/student/:id" element={<DetailPage type="student" />} />
              <Route path="/school/:id" element={<DetailPage type="school" />} />
              <Route path="/country/:id" element={<DetailPage type="country" />} />
              <Route path="/class/:id" element={<DetailPage type="class" />} />
              <Route path="/mission/:id" element={<DetailPage type="mission" />} />
              <Route path="/timetable/:id" element={<DetailPage type="timetable" />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>
      <footer className="text-center py-8 text-sm" style={{ color: 'var(--muted)' }}>
        FLAME Function · St. Paul Coptic Service
      </footer>
    </div>
  );
}

export default function App() {
  return <GatedApp />;
}
