import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';

export default function ProtectedRoute({ children, role }) {
  const { user, loading } = useAuth();
  if (loading)
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 border-[3px] border-flame border-t-transparent rounded-full animate-spin" />
      </div>
    );
  if (!user) return <Navigate to="/login" />;
  // Optional role gate (e.g. Missions is admin-only). Send others home.
  if (role) {
    const roles = Array.isArray(user.roles) ? user.roles : [];
    if (!roles.includes(role)) return <Navigate to="/" />;
  }
  return children;
}
