import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Compass, Home, ShieldAlert } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { Button } from '@/components/ui/Button';
import { buttonClasses } from '@/components/ui/Button';
import { useDocumentTitle } from '@/lib/hooks';
import { useAuthStore, homePathForUser } from '@/stores/auth';

function ErrorShell({
  code,
  title,
  message,
  tone = 'navy',
}: {
  code: string;
  title: string;
  message: string;
  tone?: 'navy' | 'amber';
}) {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const home = user ? homePathForUser(user) : '/';

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="flex items-center justify-between px-5 py-5 sm:px-10">
        <Logo to="/" />
        <Link to="/" className="text-[13px] font-medium text-navy-600 transition hover:text-navy-900">
          Back to homepage
        </Link>
      </header>
      <main className="flex flex-1 items-center justify-center px-5 pb-20">
        <div className="w-full max-w-lg animate-fade-up text-center">
          <div
            className={
              tone === 'amber'
                ? 'mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-50 text-amber-600'
                : 'mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-navy-50 text-navy-800'
            }
          >
            {tone === 'amber' ? <ShieldAlert className="h-7 w-7" aria-hidden /> : <Compass className="h-7 w-7" aria-hidden />}
          </div>
          <p className="mt-6 text-[13px] font-semibold uppercase tracking-[0.2em] text-navy-400">Error {code}</p>
          <h1 className="mt-2 text-[30px] font-semibold tracking-tight text-navy-950 sm:text-[36px]">{title}</h1>
          <p className="mx-auto mt-3 max-w-md text-[15px] leading-relaxed text-slate-600">{message}</p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button variant="outline" onClick={() => navigate(-1)} size="md">
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Go back
            </Button>
            {user ? (
              <Link to={home} className={buttonClasses('primary', 'md')}>
                <Home className="h-4 w-4" aria-hidden />
                Open my dashboard
              </Link>
            ) : (
              <Link to="/login" className={buttonClasses('primary', 'md')}>
                Sign in
              </Link>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export function ForbiddenPage() {
  useDocumentTitle('Access denied');
  return (
    <ErrorShell
      code="403"
      tone="amber"
      title="You don't have access to this page"
      message="Your account doesn't have permission to open this area. If you believe this is a mistake, sign in with the right account or contact your administrator."
    />
  );
}

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <ErrorShell
      code="404"
      title="We couldn't find that page"
      message="The page may have been moved or the link may be broken. Check the address or head back to a place you know."
    />
  );
}
