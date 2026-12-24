import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BadgeCheck,
  Bike,
  Building2,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  Home,
  MapPinned,
  Package,
  Phone,
  Radar,
  ShieldCheck,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { apiGet } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { cn } from '@/lib/cn';
import { formatKes, formatNumber } from '@/lib/format';
import { useAuthStore, homePathForUser } from '@/stores/auth';
import { Logo } from '@/components/ui/Logo';
import { buttonClasses } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Feedback';
import { MapView } from '@/components/MapView';

interface ServiceRow {
  code: string;
  name: string;
  description: string;
  icon?: string;
  isActive?: boolean;
}
interface VehicleRow {
  code: string;
  name: string;
  description: string;
  maxWeightKg: number | string;
  maxPassengers?: number;
  maxVolumeM3?: number | string;
  icon?: string;
}
interface PromotionRow {
  id: string;
  code: string;
  title: string;
  description?: string | null;
  type: string;
  value: string | number;
  validUntil: string;
}
interface HelpRow {
  id: string;
  slug: string;
  title: string;
  category: string;
  body: string;
}
interface FaqResponse {
  articles: HelpRow[];
  contact?: { phone?: string; email?: string; whatsapp?: string };
}

const ICONS: Record<string, LucideIcon> = {
  package: Package,
  home: Home,
  building: Building2,
  users: Users,
  truck: Truck,
  bike: Bike,
};

function serviceIcon(icon?: string): LucideIcon {
  return ICONS[icon ?? ''] ?? Package;
}

const STEPS = [
  { n: '01', title: 'Get an instant quote', body: 'Tell us what you are moving and where. See a transparent, itemised price before you commit — distance, vehicle, extras, taxes and any promo.', icon: CircleDollarSign },
  { n: '02', title: 'Book & pay your way', body: 'Confirm with M-Pesa or pay the driver in cash. Your booking goes straight to vetted drivers and transport companies near your pickup.', icon: Wallet },
  { n: '03', title: 'Track every move live', body: 'Watch your driver approach on the map, chat in-app, and follow the trip from pickup to delivery with status updates at every step.', icon: Radar },
  { n: '04', title: 'Confirm delivery, rate & relax', body: 'Your driver captures proof of delivery and you confirm with a secure code. Rate the trip and reach support any time if something is off.', icon: BadgeCheck },
];

export default function LandingPage() {
  useDocumentTitle('Move it. Track it. Delivered.');
  const user = useAuthStore((s) => s.user);
  const [openFaq, setOpenFaq] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const services = useQuery({ queryKey: ['catalog', 'services'], queryFn: () => apiGet<ServiceRow[]>('/api/v1/catalog/services'), staleTime: 300_000 });
  const vehicles = useQuery({ queryKey: ['catalog', 'vehicle-categories'], queryFn: () => apiGet<VehicleRow[]>('/api/v1/catalog/vehicle-categories'), staleTime: 300_000 });
  const promos = useQuery({ queryKey: ['catalog', 'promotions'], queryFn: () => apiGet<PromotionRow[]>('/api/v1/catalog/promotions'), staleTime: 300_000 });
  const help = useQuery({ queryKey: ['support', 'faqs'], queryFn: () => apiGet<FaqResponse>('/api/v1/support/faqs'), staleTime: 300_000 });

  const activeServices = useMemo(() => (services.data ?? []).filter((s) => s.isActive !== false), [services.data]);
  const faqs = useMemo(() => (help.data?.articles ?? []).slice(0, 6), [help.data]);
  const contact = help.data?.contact;
  const promoCards = promos.data ?? [];
  const startLink = user ? homePathForUser(user) : '/register';

  return (
    <div className="min-h-screen bg-white">
      {/* Header */}
      <header className={cn('fixed inset-x-0 top-0 z-40 transition-all', scrolled ? 'border-b border-navy-100 bg-white/95 backdrop-blur' : 'bg-transparent')}>
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <Logo to="/" variant={scrolled ? 'dark' : 'light'} />
          <nav className="hidden items-center gap-7 text-sm font-medium lg:flex">
            {[
              { href: '#services', label: 'Services' },
              { href: '#how-it-works', label: 'How it works' },
              { href: '#fleet', label: 'Vehicles' },
              { href: '#pricing', label: 'Pricing' },
              { href: '#faq', label: 'Help' },
            ].map((l) => (
              <a key={l.href} href={l.href} className={cn('transition-colors', scrolled ? 'text-navy-700 hover:text-navy-950' : 'text-white/80 hover:text-white')}>
                {l.label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {user ? (
              <Link to={startLink} className={buttonClasses('volt', 'sm')}>
                Open dashboard
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            ) : (
              <>
                <Link to="/login" className={cn('hidden rounded-xl px-3.5 py-2 text-sm font-medium transition sm:inline-flex', scrolled ? 'text-navy-800 hover:bg-navy-50' : 'text-white/85 hover:bg-white/10 hover:text-white')}>
                  Sign in
                </Link>
                <Link to="/register" className={buttonClasses('volt', 'sm')}>
                  Get started
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden bg-navy-950 pb-24 pt-[120px] text-white sm:pb-28 sm:pt-[140px]">
        <div className="pointer-events-none absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '64px 64px' }} aria-hidden />
        <div className="pointer-events-none absolute -left-40 top-10 h-[420px] w-[420px] rounded-full bg-navy-700/40 blur-3xl" aria-hidden />
        <div className="pointer-events-none absolute -right-32 bottom-0 h-[380px] w-[380px] rounded-full bg-volt-500/10 blur-3xl" aria-hidden />
        <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-5 sm:px-8 lg:grid-cols-[1.08fr_0.92fr]">
          <div className="animate-fade-up">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-3.5 py-1.5 text-xs font-medium text-volt-300 ring-1 ring-inset ring-white/15">
              <span className="h-1.5 w-1.5 rounded-full bg-volt-400" aria-hidden />
              Nexalink presents NexaMove
            </span>
            <h1 className="mt-6 text-[42px] font-semibold leading-[1.04] tracking-tight sm:text-[58px] lg:text-[64px]">
              Move it. Track it.
              <br />
              <span className="text-volt-400">Delivered.</span>
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-navy-100/85">
              Book verified drivers and the right vehicle for cargo deliveries, house and office relocations, and passenger transport across Kenya — with transparent upfront pricing and live GPS tracking.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to={user ? '/app/book' : '/register'} className={buttonClasses('volt', 'lg')}>
                Get an instant quote
                <ArrowRight className="h-4.5 w-4.5" style={{ width: 18, height: 18 }} aria-hidden />
              </Link>
              <Link to="/register?role=DRIVER" className={buttonClasses('outline', 'lg', 'border-white/20 bg-white/[0.06] text-white hover:border-white/35 hover:bg-white/10')}>
                Drive with NexaMove
              </Link>
            </div>
            <div className="mt-10 grid max-w-xl grid-cols-1 gap-3 text-sm text-navy-100/80 sm:grid-cols-3">
              {[
                { icon: ShieldCheck, text: 'Vetted drivers & vehicles' },
                { icon: MapPinned, text: 'Live GPS trip tracking' },
                { icon: CircleDollarSign, text: 'Upfront itemised pricing' },
              ].map((f) => (
                <div key={f.text} className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-volt-500/15 text-volt-300">
                    <f.icon className="h-4 w-4" aria-hidden />
                  </span>
                  <span>{f.text}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Hero visual */}
          <div className="relative animate-fade-up [animation-delay:120ms]">
            <div className="rounded-[28px] border border-white/10 bg-white/[0.06] p-3 shadow-pop backdrop-blur">
              <div className="overflow-hidden rounded-[20px] bg-white">
                <div className="flex items-center justify-between px-5 pb-3 pt-4">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">Live route</p>
                    <p className="mt-1 text-[15px] font-semibold text-navy-950">Westlands → JKIA, Nairobi</p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-volt-50 px-2.5 py-1 text-[11px] font-semibold text-volt-800 ring-1 ring-inset ring-volt-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-volt-500" aria-hidden />
                    In transit
                  </span>
                </div>
                <MapView
                  height={300}
                  interactive={false}
                  className="rounded-none border-x-0 border-b-0"
                  points={[
                    { id: 'p', lat: -1.2673, lng: 36.8065, label: 'Pickup', description: 'Westlands', tone: 'navy' },
                    { id: 'd', lat: -1.3192, lng: 36.9278, label: 'Destination', description: 'JKIA Cargo Terminal', tone: 'green' },
                    { id: 'v', lat: -1.2921, lng: 36.8585, label: 'Your driver', description: 'On Mombasa Road', tone: 'amber', pulse: true },
                  ]}
                  polyline={[
                    [-1.2673, 36.8065],
                    [-1.281, 36.823],
                    [-1.2921, 36.8585],
                    [-1.305, 36.892],
                    [-1.3192, 36.9278],
                  ]}
                />
                <div className="grid grid-cols-3 gap-2 px-4 py-4">
                  {[
                    { label: 'Distance', value: '17.4 km' },
                    { label: 'Vehicle', value: 'Pickup' },
                    { label: 'ETA', value: '34 min' },
                  ].map((s) => (
                    <div key={s.label} className="rounded-xl bg-navy-50/70 px-3 py-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{s.label}</p>
                      <p className="mt-0.5 text-sm font-semibold text-navy-950">{s.value}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="absolute -bottom-5 -left-3 hidden items-center gap-2.5 rounded-2xl bg-white px-4 py-3 text-navy-950 shadow-pop sm:flex">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-volt-100 text-volt-700">
                <BadgeCheck className="h-[18px] w-[18px]" aria-hidden />
              </span>
              <div>
                <p className="text-[13px] font-semibold leading-tight">Proof of delivery</p>
                <p className="text-xs text-slate-500">Photo + secure confirmation code</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Services */}
      <section id="services" className="scroll-mt-20 py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="max-w-2xl">
            <p className="eyebrow text-volt-700">What we move</p>
            <h2 className="mt-2.5 text-3xl font-semibold tracking-tight text-navy-950 sm:text-[36px]">One platform for every move</h2>
            <p className="mt-3 text-[15px] leading-relaxed text-slate-600">From a single parcel to a full office relocation, choose the service that fits and get matched with the right vehicle and crew.</p>
          </div>
          {services.isLoading ? (
            <div className="flex justify-center py-14"><Spinner /></div>
          ) : services.isError ? (
            <p className="mt-8 rounded-2xl border border-navy-100 bg-canvas px-5 py-6 text-sm text-slate-500">Service information is temporarily unavailable. Please refresh in a moment.</p>
          ) : (
            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {activeServices.map((s) => {
                const Icon = serviceIcon(s.icon);
                return (
                  <article key={s.code} className="card group flex flex-col p-6 transition hover:-translate-y-0.5 hover:shadow-lift">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-navy-900 text-white transition group-hover:bg-volt-500 group-hover:text-navy-950">
                      <Icon className="h-5 w-5" aria-hidden />
                    </div>
                    <h3 className="mt-5 text-[17px] font-semibold tracking-tight text-navy-950">{s.name}</h3>
                    <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-600">{s.description}</p>
                    <Link to={user ? '/app/book' : `/register?next=${encodeURIComponent('/app/book')}`} className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-navy-900 transition group-hover:text-volt-700">
                      Get a quote <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="scroll-mt-20 bg-canvas py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="max-w-2xl">
            <p className="eyebrow text-volt-700">How it works</p>
            <h2 className="mt-2.5 text-3xl font-semibold tracking-tight text-navy-950 sm:text-[36px]">From quote to delivery in four clear steps</h2>
          </div>
          <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
            {STEPS.map((s) => (
              <article key={s.n} className="card relative overflow-hidden p-6">
                <span className="absolute right-5 top-4 text-[40px] font-semibold leading-none tracking-tight text-navy-50">{s.n}</span>
                <div className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-volt-50 text-volt-700">
                  <s.icon className="h-5 w-5" aria-hidden />
                </div>
                <h3 className="relative mt-5 text-[16px] font-semibold tracking-tight text-navy-950">{s.title}</h3>
                <p className="relative mt-2 text-sm leading-relaxed text-slate-600">{s.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Fleet */}
      <section id="fleet" className="scroll-mt-20 py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="eyebrow text-volt-700">The right vehicle</p>
              <h2 className="mt-2.5 text-3xl font-semibold tracking-tight text-navy-950 sm:text-[36px]">A vehicle for every load</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-slate-600">Pick a category and we match you with approved drivers who have the right vehicle, capacity and equipment.</p>
            </div>
            <Link to={user ? '/app/book' : '/register'} className={buttonClasses('outline', 'md', 'hidden sm:inline-flex')}>
              Compare options <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
          {vehicles.isLoading ? (
            <div className="flex justify-center py-14"><Spinner /></div>
          ) : vehicles.isError ? (
            <p className="mt-8 rounded-2xl border border-navy-100 bg-canvas px-5 py-6 text-sm text-slate-500">Vehicle categories are temporarily unavailable.</p>
          ) : (
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {(vehicles.data ?? []).map((v) => {
                const Icon = ICONS[v.icon ?? ''] ?? Truck;
                const passengers = Number(v.maxPassengers ?? 0);
                return (
                  <article key={v.code} className="card flex items-start gap-4 p-5 transition hover:border-navy-200 hover:shadow-lift">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-navy-50 text-navy-800">
                      <Icon className="h-5 w-5" aria-hidden />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-navy-950">{v.name}</h3>
                        {passengers > 0 && <span className="rounded-full bg-volt-50 px-2 py-0.5 text-[10px] font-semibold text-volt-800 ring-1 ring-inset ring-volt-200">Up to {passengers} seats</span>}
                      </div>
                      <p className="mt-1 text-[13px] leading-relaxed text-slate-600">{v.description}</p>
                      <p className="mt-2.5 text-xs font-medium text-slate-500">
                        Capacity: <span className="text-navy-900">{formatNumber(v.maxWeightKg)} kg</span>
                        {v.maxVolumeM3 ? <> · <span className="text-navy-900">{Number(v.maxVolumeM3)} m³</span></> : null}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Pricing / promotions */}
      <section id="pricing" className="scroll-mt-20 bg-navy-950 py-20 text-white sm:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 sm:px-8 lg:grid-cols-[0.95fr_1.05fr] lg:items-center">
          <div>
            <p className="eyebrow text-volt-400">Pricing</p>
            <h2 className="mt-2.5 text-3xl font-semibold tracking-tight sm:text-[36px]">Know the price before the truck moves</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-navy-100/80">
              Every quote is itemised — base fare, distance, vehicle class, any extra services you choose, and applicable taxes. No haggling at the pickup. Pay via M-Pesa or in cash on delivery.
            </p>
            <ul className="mt-7 space-y-3.5">
              {[
                { icon: Clock3, title: 'Flexible scheduling', text: 'Book now or schedule ahead — scheduled moves can unlock discounted rates.' },
                { icon: ShieldCheck, title: 'Goods-in-transit cover', text: 'Add declared-value insurance to eligible moves during checkout.' },
                { icon: Wallet, title: 'Promotions applied upfront', text: 'Enter a promo code in the quote builder and see the discount before booking.' },
              ].map((f) => (
                <li key={f.title} className="flex items-start gap-3.5">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-volt-300 ring-1 ring-inset ring-white/10">
                    <f.icon className="h-[18px] w-[18px]" aria-hidden />
                  </span>
                  <div>
                    <p className="text-[15px] font-semibold">{f.title}</p>
                    <p className="mt-0.5 text-sm leading-relaxed text-navy-100/75">{f.text}</p>
                  </div>
                </li>
              ))}
            </ul>
            <Link to={user ? '/app/book' : '/register'} className={buttonClasses('volt', 'lg', 'mt-8')}>
              Build your quote <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
          <div className="rounded-3xl border border-white/10 bg-white/[0.05] p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-volt-400">Active offers</p>
                <h3 className="mt-1 text-xl font-semibold tracking-tight">Promotions you can use today</h3>
              </div>
              <CircleDollarSign className="h-8 w-8 text-volt-400/70" aria-hidden />
            </div>
            {promos.isLoading ? (
              <div className="flex justify-center py-10"><Spinner className="text-white/70" /></div>
            ) : promoCards.length === 0 ? (
              <div className="mt-6 rounded-2xl border border-dashed border-white/15 px-5 py-9 text-center">
                <p className="text-sm font-medium text-white">No public promotions running right now</p>
                <p className="mt-1.5 text-sm leading-relaxed text-navy-100/70">Register and enable notifications — we will let you know when new offers go live. Scheduled bookings may still qualify for a discount automatically.</p>
              </div>
            ) : (
              <ul className="mt-6 space-y-3">
                {promoCards.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/[0.06] px-4 py-3.5 ring-1 ring-inset ring-white/10">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">{p.title}</p>
                      {p.description && <p className="mt-0.5 text-xs leading-relaxed text-navy-100/70">{p.description}</p>}
                      <p className="mt-1 text-[11px] text-navy-200/80">Valid until {new Date(p.validUntil).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-lg bg-volt-500/15 px-2.5 py-1 font-mono text-xs font-semibold tracking-wider text-volt-300 ring-1 ring-inset ring-volt-400/25">{p.code}</span>
                      <span className="text-sm font-semibold text-white">{p.type === 'PERCENTAGE' ? `${Number(p.value)}% off` : `${formatKes(p.value)} off`}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-5 text-xs leading-relaxed text-navy-200/70">Minimum spend, caps and usage limits apply. The exact discount is always shown in your quote breakdown before payment.</p>
          </div>
        </div>
      </section>

      {/* Audiences */}
      <section className="py-20 sm:py-24">
        <div className="mx-auto grid max-w-7xl gap-5 px-5 sm:px-8 lg:grid-cols-3">
          {[
            { title: 'For customers', body: 'Instant quotes, M-Pesa or cash, live tracking, in-app chat with your driver, and real support when you need it.', cta: 'Book a move', to: user ? '/app' : '/register', icon: Package, dark: false },
            { title: 'For drivers & owners', body: 'Get matched with nearby jobs, manage your vehicle and documents, track earnings and request payouts to M-Pesa.', cta: 'Drive with us', to: '/register?role=DRIVER', icon: Truck, dark: false },
            { title: 'For transport companies', body: 'Register your fleet, add drivers and vehicles, dispatch jobs, track your fleet live and export performance reports.', cta: 'Register your company', to: '/register?role=COMPANY', icon: Building2, dark: true },
          ].map((c) => (
            <article key={c.title} className={cn('flex flex-col rounded-3xl p-7 sm:p-8', c.dark ? 'bg-navy-900 text-white' : 'card')}>
              <div className={cn('flex h-11 w-11 items-center justify-center rounded-xl', c.dark ? 'bg-volt-500 text-navy-950' : 'bg-navy-50 text-navy-800')}>
                <c.icon className="h-5 w-5" aria-hidden />
              </div>
              <h3 className={cn('mt-5 text-xl font-semibold tracking-tight', c.dark ? 'text-white' : 'text-navy-950')}>{c.title}</h3>
              <p className={cn('mt-2.5 flex-1 text-sm leading-relaxed', c.dark ? 'text-navy-100/80' : 'text-slate-600')}>{c.body}</p>
              <Link to={c.to} className={buttonClasses(c.dark ? 'volt' : 'outline', 'md', 'mt-6 self-start')}>
                {c.cta} <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </article>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="scroll-mt-20 bg-canvas py-20 sm:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 sm:px-8 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <p className="eyebrow text-volt-700">Help centre</p>
            <h2 className="mt-2.5 text-3xl font-semibold tracking-tight text-navy-950 sm:text-[36px]">Questions, answered</h2>
            <p className="mt-3 text-[15px] leading-relaxed text-slate-600">Can’t find what you need? Our support team is one message away inside the app.</p>
            {contact && (contact.phone || contact.email) && (
              <div className="mt-6 space-y-2.5 text-sm">
                {contact.phone && (
                  <a href={`tel:${contact.phone}`} className="flex items-center gap-2.5 font-medium text-navy-900 hover:text-volt-700">
                    <Phone className="h-4 w-4 text-slate-400" aria-hidden /> {contact.phone}
                  </a>
                )}
                {contact.email && (
                  <a href={`mailto:${contact.email}`} className="flex items-center gap-2.5 font-medium text-navy-900 hover:text-volt-700">
                    <Users className="h-4 w-4 text-slate-400" aria-hidden /> {contact.email}
                  </a>
                )}
              </div>
            )}
          </div>
          <div className="space-y-3">
            {help.isLoading ? (
              <div className="flex justify-center py-10"><Spinner /></div>
            ) : faqs.length === 0 ? (
              <div className="card px-6 py-10 text-center text-sm text-slate-500">Help articles will appear here once published. Sign in to contact support at any time.</div>
            ) : (
              faqs.map((f) => {
                const open = openFaq === f.id;
                return (
                  <div key={f.id} className="card overflow-hidden">
                    <button type="button" onClick={() => setOpenFaq(open ? null : f.id)} className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left sm:px-6" aria-expanded={open}>
                      <span className="text-[15px] font-semibold text-navy-950">{f.title}</span>
                      <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} aria-hidden />
                    </button>
                    {open && <div className="border-t border-navy-50 px-5 py-4 text-sm leading-relaxed text-slate-600 whitespace-pre-line sm:px-6">{f.body}</div>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-5 pb-20 pt-4 sm:px-8">
        <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[32px] bg-navy-900 px-7 py-14 text-white sm:px-14 sm:py-16">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-volt-500/15 blur-3xl" aria-hidden />
          <div className="relative flex flex-wrap items-center justify-between gap-8">
            <div className="max-w-2xl">
              <p className="eyebrow text-volt-400">Ready when you are</p>
              <h2 className="mt-2.5 text-3xl font-semibold tracking-tight sm:text-[38px]">Your next move starts with a quote</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-navy-100/80">Create a free NexaMove account in under a minute and see live pricing for your route.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to={user ? '/app/book' : '/register'} className={buttonClasses('volt', 'lg')}>
                Get started free <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link to="/login" className={buttonClasses('outline', 'lg', 'border-white/20 bg-transparent text-white hover:border-white/40 hover:bg-white/10')}>
                Sign in
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-navy-100 bg-white">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 sm:px-8 md:grid-cols-[1.3fr_1fr_1fr_1fr]">
          <div>
            <Logo to="/" />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-slate-600">NexaMove by Nexalink — transport and relocation made simple, transparent and trackable across Kenya.</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Services</p>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              {activeServices.map((s) => (
                <li key={s.code}><Link to={user ? '/app/book' : '/register'} className="hover:text-navy-950">{s.name}</Link></li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Company</p>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li><a href="#how-it-works" className="hover:text-navy-950">How it works</a></li>
              <li><Link to="/register?role=DRIVER" className="hover:text-navy-950">Drive with NexaMove</Link></li>
              <li><Link to="/company/register" className="hover:text-navy-950">Transport companies</Link></li>
              <li><Link to="/login" className="hover:text-navy-950">Sign in</Link></li>
            </ul>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Contact</p>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              {contact?.phone && <li>{contact.phone}</li>}
              {contact?.email && <li>{contact.email}</li>}
              {contact?.whatsapp && <li>WhatsApp: {contact.whatsapp}</li>}
              <li>Nairobi, Kenya</li>
            </ul>
          </div>
        </div>
        <div className="border-t border-navy-100 px-5 py-5 text-center text-xs text-slate-400 sm:px-8">
          © {new Date().getFullYear()} Nexalink. NexaMove is a Nexalink product. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
