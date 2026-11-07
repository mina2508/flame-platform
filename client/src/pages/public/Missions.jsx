import { lazy, Suspense } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { hasRole, can } from '../../lib/permissions.js';
import SectionGuide from '../../components/SectionGuide.jsx';

// Single Missions destination (no separate admin tab):
//   admin                     → full management (create/edit/delete + all logs)
//   team_member/resident/priest → "My Missions" (view scoped + own log)
// Other roles don't reach this route (nav + ProtectedRoute gate it).
const MissionsAdmin = lazy(() => import('../../components/admin/MissionsAdmin.jsx'));
const MyMissions = lazy(() => import('../../components/admin/MyMissions.jsx'));

const Fallback = () => (
  <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>
);

export default function Missions() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const isAdmin = hasRole(roles, 'admin');
  const canView = isAdmin || can(roles, 'seeMissions');

  return (
    <div className="space-y-5">
      <SectionGuide section="missions" />
      {canView ? (
        <Suspense fallback={<Fallback />}>
          {isAdmin ? <MissionsAdmin /> : <MyMissions />}
        </Suspense>
      ) : (
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          You don't have access to missions.
        </div>
      )}
    </div>
  );
}
