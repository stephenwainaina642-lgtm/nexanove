import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Building2,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  Compass,
  FileBarChart2,
  FileText,
  Gauge,
  Headphones,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Map as MapIcon,
  Menu,
  Package,
  Scale,
  Settings,
  ShieldAlert,
  Star,
  Tags,
  UserCheck,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { useDocumentTitle, useLiveEvents } from '@/lib/hooks';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useAuthStore, homePathForUser, isAdminUser, type AuthUser } from '@/stores/auth';
import { Logo } from '@/components/ui/Logo';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';

export type PortalKind = 'customer' | 'driver' | 'company' | 'admin';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

interface NavGroup {
  title?: string;
  items: NavItem[];
}

const NAV: Record<PortalKind, NavGroup[]> = {
  customer: [
    {
      items: [
        { to: '/app', label: 'Overview', icon: LayoutDashboard, end: true },
        { to: '/app/book', label: 'Book a move', icon: Package },
        { to: '/app/bookings', label: 'My bookings', icon: ClipboardList },
        { to: '/app/support', label: 'Help & support', icon: LifeBuoy },
        { to: '/app/profile', label: 'Profile & addresses', icon: Users },
      ],
    },
  ],
  driver: [
    {
      items: [
        { to: '/driver', label: 'Dashboard', icon: Gauge, end: true },
        { to: '/driver/bookings', label: 'Trips', icon: ClipboardList },
        { to: '/driver/earnings', label: 'Earnings', icon: Wallet },
        { to: '/driver/vehicles', label: 'My vehicles', icon: Package },
        { to: '/driver/profile', label: 'Profile & documents', icon: UserCheck },
        { to: '/driver/support', label: 'Support', icon: LifeBuoy },
      ],
    },
  ],
  company: [
    {
      title: 'Operate',
      items: [
        { to: '/company', label: 'Overview', icon: LayoutDashboard, end: true },
        { to: '/company/bookings', label: 'Bookings & dispatch', icon: ClipboardList },
        { to: '/company/fleet', label: 'Live fleet', icon: MapIcon },
        { to: '/company/earnings', label: 'Earnings & payouts', icon: Wallet },
        { to: '/company/reports', label: 'Reports', icon: FileBarChart2 },
      ],
    },
    {
      title: 'Manage',
      items: [
        { to: '/company/drivers', label: 'Drivers', icon: Users },
        { to: '/company/vehicles', label: 'Vehicles', icon: Package },
        { to: '/company/staff', label: 'Staff & permissions', icon: ShieldAlert },
        { to: '/company/profile', label: 'Company profile', icon: Building2 },
        { to: '/company/support', label: 'Support', icon: Headphones },
      ],
    },
  ],
  admin: [
    {
      title: 'Overview',
      items: [
        { to: '/admin', label: 'Dashboard', icon: Gauge, end: true },
        { to: '/admin/bookings', label: 'Bookings', icon: ClipboardList },
        { to: '/admin/disputes', label: 'Disputes', icon: Scale },
        { to: '/admin/support', label: 'Support tickets', icon: LifeBuoy },
      ],
    },
    {
      title: 'Supply',
      items: [
        { to: '/admin/drivers', label: 'Drivers', icon: UserCheck },
        { to: '/admin/vehicles', label: 'Vehicles', icon: Package },
        { to: '/admin/companies', label: 'Companies', icon: Building2 },
        { to: '/admin/users', label: 'Users', icon: Users },
      ],
    },
    {
      title: 'Finance & growth',
      items: [
        { to: '/admin/finance', label: 'Finance', icon: CircleDollarSign },
        { to: '/admin/pricing', label: 'Pricing & promos', icon: Tags },
        { to: '/admin/reports', label: 'Reports', icon: FileBarChart2 },
        { to: '/admin/reviews', label: 'Reviews', icon: Star },
      ],
    },
    {
      title: 'System',
      items: [
        { to: '/admin/settings', label: 'Settings & help', icon: Settings },
        { to: '/admin/audit', label: 'Audit log', icon: FileText },
      ],
    },
  ],
};

const PORTAL_LABEL: Record<PortalKind, string> = {
  customer: 'Customer portal',
  driver: 'Driver portal',
  company: 'Company portal',
  admin: 'Admin console',
};

const ROLE_LABEL: Record<string, string> = {
  CUSTOMER: 'Customer',
  DRIVER: 'Driver',
  COMPANY_OWNER: 'Company owner',
  FLEET_MANAGER: 'Fleet manager',
  DISPATCHER: 'Dispatcher',
  ACCOUNTANT: 'Accountant',
  ADMIN: 'Administrator',
  SUPER_ADMIN: 'Super admin',
};

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  type: string;
  readAt: string | null;
  createdAt: string;
  data?: Record<string, unknown> | null;
}

function NotificationBell({ portal }: { portal: PortalKind }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiGet<{ items: NotificationRow[]; unreadCount: number }>('/api/v1/notifications'),
    refetchInterval: 45_000,
  });
  const items = data?.items ?? [];
  const unread = data?.unreadCount ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const openNotification = async (n: NotificationRow) => {
    if (!n.readAt) {
      try {
        await apiPost(`/api/v1/notifications/${n.id}/read`);
      } catch {
        // Non-critical; refresh will restore state.
      }
    }
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    setOpen(false);
    const bookingId = typeof n.data?.bookingId === 'string' ? n.data.bookingId : null;
    const ticketId = typeof n.data?.ticketId === 'string' ? n.data.ticketId : null;
    const base =
      portal === 'admin' ? '/admin' : portal === 'company' ? '/company' : portal === 'driver' ? '/driver' : '/app';
    if (bookingId) navigate(`${base}/bookings/${bookingId}`);
    else if (ticketId && portal !== 'admin') navigate(`${base}/support`);
  };

  const markAll = async () => {
    const unreadItems = items.filter((n) => !n.readAt);
    await Promise.allSettled(unreadItems.map((n) => apiPost(`/api/v1/notifications/${n.id}/read`)));
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-navy-100 bg-white text-navy-700 transition hover:bg-navy-50"
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`}
        aria-expanded={open}
      >
        <Bell className="h-[18px] w-[18px]" aria-hidden />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-volt-500 px-1 text-[10px] font-bold text-navy-950 ring-2 ring-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[340px] max-w-[calc(100vw-2rem)] animate-fade-up overflow-hidden rounded-2xl border border-navy-100 bg-white shadow-pop">
          <div className="flex items-center justify-between border-b border-navy-50 px-4 py-3">
            <p className="text-sm font-semibold text-navy-950">Notifications</p>
            {unread > 0 && (
              <button type="button" onClick={() => void markAll()} className="text-xs font-medium text-navy-600 hover:underline">
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-slate-400">You have no notifications yet.</p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void openNotification(n)}
                  className={cn('flex w-full items-start gap-3 border-b border-navy-50 px-4 py-3 text-left transition last:border-b-0 hover:bg-navy-50/60', !n.readAt && 'bg-volt-50/40')}
                >
                  <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-volt-500')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-navy-950">{n.title}</span>
                    <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-slate-600">{n.body}</span>
                    <span className="mt-1 block text-[11px] text-slate-400">{timeAgo(n.createdAt)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function otherPortals(user: AuthUser, portal: PortalKind): { label: string; to: string }[] {
  const links: { label: string; to: string }[] = [];
  const isCompany = user.role.startsWith('COMPANY_') || Boolean(user.companyEmployees?.some((m) => m.status === 'ACTIVE' && m.role !== 'DRIVER'));
  if (portal !== 'admin' && isAdminUser(user)) links.push({ label: 'Admin console', to: '/admin' });
  if (portal !== 'company' && isCompany) links.push({ label: 'Company portal', to: '/company' });
  if (portal !== 'driver' && user.role === 'DRIVER') links.push({ label: 'Driver portal', to: '/driver' });
  if (portal !== 'customer' && (user.role === 'CUSTOMER' || user.role === 'ADMIN' || user.role === 'SUPER_ADMIN')) links.push({ label: 'Customer portal', to: '/app' });
  return links;
}

export function PortalLayout({ portal }: { portal: PortalKind }) {
  const user = useAuthStore((s) => s.user)!;
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useLiveEvents();

  const flatNav = NAV[portal].flatMap((g) => g.items);
  const activeItem = [...flatNav].sort((a, b) => b.to.length - a.to.length).find((i) => (i.end ? location.pathname === i.to : location.pathname.startsWith(i.to)));
  useDocumentTitle(activeItem?.label ?? PORTAL_LABEL[portal]);

  useEffect(() => {
    setSidebarOpen(false);
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const extras = otherPortals(user, portal);
  const membership = user.companyEmployees?.find((m) => m.status === 'ACTIVE');
  const subtitle = membership && portal === 'company' ? membership.company?.name ?? ROLE_LABEL[user.role] : ROLE_LABEL[user.role] ?? user.role;

  const sidebar = (
    <div className="flex h-full flex-col bg-navy-950 text-white">
      <div className="flex h-16 items-center justify-between px-5">
        <Logo to={homePathForUser(user)} variant="light" size="sm" />
        <button type="button" onClick={() => setSidebarOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-xl text-navy-200 hover:bg-white/10 lg:hidden" aria-label="Close navigation">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className="px-5 pb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-navy-300">{PORTAL_LABEL[portal]}</p>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4 pt-2">
        {NAV[portal].map((group, gi) => (
          <div key={group.title ?? gi}>
            {group.title && <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-navy-300/80">{group.title}</p>}
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => cn('nav-link', isActive && 'nav-link-active')}>
                  <item.icon className="h-[17px] w-[17px] shrink-0" aria-hidden />
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
        {extras.length > 0 && (
          <div className="border-t border-white/10 pt-4">
            <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-navy-300/80">Switch portal</p>
            {extras.map((l) => (
              <NavLink key={l.to} to={l.to} className="nav-link">
                <Compass className="h-[17px] w-[17px] shrink-0" aria-hidden />
                {l.label}
              </NavLink>
            ))}
          </div>
        )}
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-xl bg-white/[0.05] px-3 py-2.5">
          <Avatar firstName={user.firstName} lastName={user.lastName} tone="white" size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-white">
              {user.firstName} {user.lastName}
            </p>
            <p className="truncate text-[11px] text-navy-200">{subtitle}</p>
          </div>
          <button type="button" onClick={() => void handleLogout()} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-navy-200 transition hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">
            <LogOut className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 lg:block">{sidebar}</aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 animate-fade-in bg-navy-950/60" onClick={() => setSidebarOpen(false)} aria-hidden />
          <aside className="absolute inset-y-0 left-0 w-[280px] animate-fade-in shadow-pop">{sidebar}</aside>
        </div>
      )}

      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-navy-100 bg-white/90 px-4 backdrop-blur sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-navy-100 text-navy-800 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" aria-hidden />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-navy-950">{activeItem?.label ?? PORTAL_LABEL[portal]}</p>
              <p className="hidden truncate text-xs text-slate-500 sm:block">{PORTAL_LABEL[portal]}</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <NotificationBell portal={portal} />
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-xl border border-navy-100 bg-white py-1 pl-1 pr-2 text-left transition hover:bg-navy-50"
                aria-expanded={menuOpen}
                aria-label="Account menu"
              >
                <Avatar firstName={user.firstName} lastName={user.lastName} size="sm" />
                <span className="hidden max-w-[140px] sm:block">
                  <span className="block truncate text-[13px] font-semibold leading-tight text-navy-950">
                    {user.firstName} {user.lastName}
                  </span>
                  <span className="block truncate text-[11px] leading-tight text-slate-500">{ROLE_LABEL[user.role] ?? user.role}</span>
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              </button>
              {menuOpen && (
                <div className="absolute right-0 z-50 mt-2 w-60 animate-fade-up overflow-hidden rounded-2xl border border-navy-100 bg-white py-1.5 shadow-pop">
                  <div className="border-b border-navy-50 px-4 py-2.5">
                    <p className="truncate text-sm font-semibold text-navy-950">
                      {user.firstName} {user.lastName}
                    </p>
                    <p className="truncate text-xs text-slate-500">{user.email ?? user.phone}</p>
                  </div>
                  {extras.map((l) => (
                    <button key={l.to} type="button" onClick={() => navigate(l.to)} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] text-navy-800 hover:bg-navy-50">
                      <Compass className="h-4 w-4 text-slate-400" aria-hidden />
                      {l.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] font-medium text-red-600 hover:bg-red-50"
                  >
                    <LogOut className="h-4 w-4" aria-hidden />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
        <footer className="border-t border-navy-100/70 px-6 py-4 text-center text-[11px] text-slate-400">
          © {new Date().getFullYear()} Nexalink · NexaMove. Move it. Track it. Delivered.
        </footer>
      </div>
    </div>
  );
}

export function SignOutButton() {
  const logout = useAuthStore((s) => s.logout);
  return (
    <Button variant="outline" size="sm" onClick={() => void logout()}>
      <LogOut className="h-3.5 w-3.5" aria-hidden />
      Sign out
    </Button>
  );
}

export { ROLE_LABEL, PORTAL_LABEL };
