import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { PageLoader } from '@/components/ui/Feedback';
import { useAuthStore, isAdminUser, isCompanyUser, type Role } from '@/stores/auth';

export function ProtectedRoute({
  children,
  allow,
  requireCompanyUser = false,
}: {
  children: ReactNode;
  allow?: Role[];
  requireCompanyUser?: boolean;
}) {
  const user = useAuthStore((s) => s.user);
  const tokens = useAuthStore((s) => s.tokens);
  const bootstrapped = useAuthStore((s) => s.bootstrapped);
  const location = useLocation();

  if (!bootstrapped && tokens) return <PageLoader label="Restoring your session…" />;
  if (!user || !tokens) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  if (user.status !== 'ACTIVE') {
    return <Navigate to="/login" replace />;
  }
  if (allow && !allow.includes(user.role)) {
    // Allow company staff members whose primary role is a company role, and admins everywhere they are permitted.
    if (!isAdminUser(user) || !allow.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN')) {
      return <Navigate to="/403" replace />;
    }
  }
  if (requireCompanyUser && !isCompanyUser(user)) {
    return <Navigate to="/company/register" replace />;
  }
  return <>{children}</>;
}

export function HomeRedirect() {
  const user = useAuthStore((s) => s.user);
  const bootstrapped = useAuthStore((s) => s.bootstrapped);
  const tokens = useAuthStore((s) => s.tokens);
  if (!bootstrapped && tokens) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'DRIVER') return <Navigate to="/driver" replace />;
  if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') return <Navigate to="/admin" replace />;
  if (isCompanyUser(user)) return <Navigate to="/company" replace />;
  return <Navigate to="/app" replace />;
}
