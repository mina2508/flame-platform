import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Navbar from './components/Navbar.jsx';
import GlobalLoader from './components/GlobalLoader.jsx';
import Loader from './components/Loader.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import SyncBadge from './components/SyncBadge.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Notify from './components/Notify.jsx';

// Route-level code splitting: each page loads its own chunk on demand.
// This keeps the initial bundle small (esp. WorldMap/leaflet and the whole
// admin tree), so first paint is much faster.
const Home = lazy(() => import('./pages/public/Home.jsx'));
const Dashboard = lazy(() => import('./pages/public/Dashboard.jsx'));
const Activities = lazy(() => import('./pages/public/Activities.jsx'));
const News = lazy(() => import('./pages/public/News.jsx'));
const Curriculum = lazy(() => import('./pages/public/Curriculum.jsx'));
const Birthdays = lazy(() => import('./pages/public/Birthdays.jsx'));
const WorldMap = lazy(() => import('./pages/public/WorldMap.jsx'));
const Missions = lazy(() => import('./pages/public/Missions.jsx'));
const Login = lazy(() => import('./pages/admin/Login.jsx'));
const ResetPassword = lazy(() => import('./pages/admin/ResetPassword.jsx'));
const AdminHome = lazy(() => import('./pages/admin/AdminHome.jsx'));
const DetailPage = lazy(() => import('./pages/DetailPage.jsx'));

export default function App() {
  return (
    <div className="min-h-screen">
      <GlobalLoader />
      <Notify />
      <SyncBadge />
      <Navbar />
      <main className="max-w-6xl mx-auto px-4 pt-28 pb-16" style={{ width: 'min(1240px, calc(100% - 28px))' }}>
        <ErrorBoundary>
        <Suspense fallback={<Loader label="Loading…" />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/activities" element={<Activities />} />
          <Route path="/news" element={<News />} />
          <Route path="/curriculum" element={<Curriculum />} />
          <Route path="/birthdays" element={<Birthdays />} />
          <Route path="/map" element={<WorldMap />} />
          <Route path="/missions" element={<ProtectedRoute role="admin"><Missions /></ProtectedRoute>} />
          <Route path="/login" element={<Login />} />
          <Route path="/admin/reset" element={<ResetPassword />} />
          <Route path="/admin" element={<ProtectedRoute><AdminHome /></ProtectedRoute>} />
          {/* Public content detail screens (news & activities are public content). */}
          <Route path="/news/:id" element={<DetailPage type="news" />} />
          <Route path="/activity/:kind/:id" element={<DetailPage type="activity" />} />
          {/* People/school detail screens stay behind auth (scope enforced by the API). */}
          <Route path="/person/:id" element={<ProtectedRoute><DetailPage type="person" /></ProtectedRoute>} />
          <Route path="/student/:id" element={<ProtectedRoute><DetailPage type="student" /></ProtectedRoute>} />
          <Route path="/school/:id" element={<ProtectedRoute><DetailPage type="school" /></ProtectedRoute>} />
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
