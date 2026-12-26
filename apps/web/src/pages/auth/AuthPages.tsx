import { type FormEvent, type ReactNode, useState } from 'react';
import { Logo } from '@/components/ui/Logo';
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Smartphone, Truck, UserRound } from 'lucide-react';
import { Checkbox, Input } from '@/components/ui/Field';
import { InlineAlert } from '@/components/ui/Feedback';
import { useDocumentTitle } from '@/lib/hooks';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { homePathForUser, useAuthStore } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { ApiError, apiPost, errorMessage, fieldErrors } from '@/lib/api';
import { isValidKenyanPhone, normalizeKenyanPhone } from '@/lib/format';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen bg-white">
      {/* Brand panel */}
      <aside className="relative hidden w-[44%] max-w-[600px] flex-col justify-between overflow-hidden bg-navy-950 p-10 text-white lg:flex xl:p-14">
        <div className="pointer-events-none absolute inset-0 opacity-[0.06]" style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '56px 56px' }} aria-hidden />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-96 w-96 rounded-full bg-volt-500/10 blur-3xl" aria-hidden />
        <div className="relative">
          <Logo to="/" variant="light" />
        </div>
        <div className="relative">
          <p className="eyebrow text-volt-400">Nexalink presents NexaMove</p>
          <h2 className="mt-4 text-[40px] font-semibold leading-[1.08] tracking-tight xl:text-[46px]">
            Move it. Track it.
            <br />
            <span className="text-volt-400">Delivered.</span>
          </h2>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-navy-100/80">
            Cargo, home and office relocations, and passenger transport — booked in minutes with verified drivers and live GPS tracking.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-navy-100/90">
            {['Transparent, itemised quotes before you book', 'Pay with M-Pesa or cash on delivery', 'Track your trip live and chat with your driver', 'Proof of delivery and protected payments'].map((t) => (
              <li key={t} className="flex items-center gap-3">
                <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-volt-400" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-navy-200/70">© {new Date().getFullYear()} Nexalink · Nairobi, Kenya</p>
      </aside>

      {/* Form panel */}
      <main className="flex flex-1 flex-col">
        <div className="flex items-center justify-between px-5 py-5 sm:px-10 lg:hidden">
          <Logo to="/" />
        </div>
        <div className="flex flex-1 items-center justify-center px-5 pb-12 sm:px-10">
          <div className="w-full max-w-[440px] animate-fade-up">
            <div className="mb-7">
              <h1 className="text-[26px] font-semibold tracking-tight text-navy-950">{title}</h1>
              {subtitle && <p className="mt-2 text-sm leading-relaxed text-slate-600">{subtitle}</p>}
            </div>
            {children}
            {footer && <div className="mt-7 text-center text-sm text-slate-600">{footer}</div>}
          </div>
        </div>
      </main>
    </div>
  );
}

function PasswordInput({
  label,
  value,
  onChange,
  error,
  hint,
  placeholder = '••••••••',
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: string;
  placeholder?: string;
  autoComplete?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        label={label}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        error={error}
        hint={hint}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="[&_input]:pr-11"
      />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="absolute right-3 top-[31px] flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-navy-50 hover:text-navy-800"
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
      </button>
    </div>
  );
}

function DevOtpBanner({ code, onUse }: { code: string; onUse?: () => void }) {
  return (
    <InlineAlert
      tone="info"
      title="Development mode"
      action={
        onUse ? (
          <button type="button" onClick={onUse} className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-sky-800 ring-1 ring-inset ring-sky-200 transition hover:bg-sky-50">
            Autofill code
          </button>
        ) : undefined
      }
    >
      SMS delivery is not configured in this environment, so the API returned your code:{' '}
      <span className="rounded-md bg-white px-1.5 py-0.5 font-mono text-sm font-semibold tracking-widest text-navy-950 ring-1 ring-inset ring-sky-200">{code}</span>
    </InlineAlert>
  );
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

export function LoginPage() {
  useDocumentTitle('Sign in');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const login = useAuthStore((s) => s.login);
  const user = useAuthStore((s) => s.user);
  const tokens = useAuthStore((s) => s.tokens);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const nextParam = params.get('next');
  const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : null;

  if (user && tokens) return <Navigate to={safeNext ?? homePathForUser(user)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    const errs: Record<string, string> = {};
    if (identifier.trim().length < 3) errs.identifier = 'Enter your phone number or email address';
    if (!password) errs.password = 'Enter your password';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const signedIn = await login(identifier.trim(), password);
      toast.success(`Welcome back, ${signedIn.firstName}`);
      navigate(safeNext ?? homePathForUser(signedIn), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PHONE_NOT_VERIFIED') {
        const looksEmail = identifier.includes('@');
        navigate(`/verify-otp?phone=${encodeURIComponent(looksEmail ? '' : normalizeKenyanPhone(identifier))}&reason=unverified`);
        return;
      }
      const fe = fieldErrors(err);
      setErrors(fe);
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to book moves, track deliveries or manage your fleet."
      footer={
        <>
          New to NexaMove?{' '}
          <Link to="/register" className="font-semibold text-navy-900 underline-offset-2 hover:underline">
            Create a free account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <InlineAlert tone="error">{formError}</InlineAlert>}
        <Input
          label="Phone number or email"
          placeholder="0712 345 678 or you@example.com"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          error={errors.identifier}
          autoComplete="username"
          autoFocus
        />
        <PasswordInput label="Password" value={password} onChange={setPassword} error={errors.password} autoComplete="current-password" />
        <div className="flex items-center justify-between">
          <span className="text-xs text-slate-500">Use the phone number or email you registered with.</span>
          <Link to="/forgot-password" className="shrink-0 text-[13px] font-semibold text-navy-900 underline-offset-2 hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="md" fullWidth loading={busy}>
          Sign in <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </form>
      <div className="mt-6 grid grid-cols-2 gap-3">
        <Link to="/register?role=DRIVER" className="flex items-center gap-2.5 rounded-xl border border-navy-100 px-3.5 py-3 text-[13px] font-medium text-navy-900 transition hover:border-navy-200 hover:bg-navy-50">
          <Truck className="h-4 w-4 text-navy-500" aria-hidden /> Drive with us
        </Link>
        <Link to="/register?role=COMPANY" className="flex items-center gap-2.5 rounded-xl border border-navy-100 px-3.5 py-3 text-[13px] font-medium text-navy-900 transition hover:border-navy-200 hover:bg-navy-50">
          <Building2 className="h-4 w-4 text-navy-500" aria-hidden /> For companies
        </Link>
      </div>
    </AuthShell>
  );
}

// ---------------------------------------------------------------------------
// Register
// ---------------------------------------------------------------------------

export function RegisterPage() {
  useDocumentTitle('Create account');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const register = useAuthStore((s) => s.register);
  const roleParam = params.get('role')?.toUpperCase();
  const isCompanyIntent = roleParam === 'COMPANY';
  const nextParam = params.get('next');
  const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : isCompanyIntent ? '/company/register' : null;
  const [role, setRole] = useState<'CUSTOMER' | 'DRIVER'>(roleParam === 'DRIVER' ? 'DRIVER' : 'CUSTOMER');
  const [form, setForm] = useState({ firstName: '', lastName: '', phone: '', email: '', password: '', confirm: '' });
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    const errs: Record<string, string> = {};
    if (!form.firstName.trim()) errs.firstName = 'Enter your first name';
    if (!form.lastName.trim()) errs.lastName = 'Enter your last name';
    if (!form.phone.trim()) errs.phone = 'Enter your phone number';
    else if (!isValidKenyanPhone(form.phone)) errs.phone = 'Enter a valid Kenyan mobile number, e.g. 0712 345 678';
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errs.email = 'Enter a valid email address';
    if (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/[0-9]/.test(form.password)) errs.password = 'At least 8 characters with a letter and a number';
    if (form.confirm !== form.password) errs.confirm = 'Passwords do not match';
    if (!agree) errs.agree = 'Please accept the terms to continue';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const phone = normalizeKenyanPhone(form.phone);
      const result = await register({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        phone,
        email: form.email.trim() || undefined,
        password: form.password,
        role,
      });
      toast.success('Account created', 'Enter the verification code we sent to your phone.');
      navigate(`/verify-otp?phone=${encodeURIComponent(phone)}${safeNext ? `&next=${encodeURIComponent(safeNext)}` : ''}`, { replace: true, state: { devOtp: result.devOtp } });
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (err instanceof ApiError && err.code === 'CONFLICT') setFormError(errorMessage(err));
      else if (!Object.keys(fe).length) setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={isCompanyIntent ? 'Create your company account' : 'Create your NexaMove account'}
      subtitle={
        isCompanyIntent
          ? 'Start with a free account, verify your phone, then register your transport company in the next step.'
          : 'Verify your phone number and start booking or earning in minutes.'
      }
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-navy-900 underline-offset-2 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <InlineAlert tone="error">{formError}</InlineAlert>}
        {!isCompanyIntent && (
          <div>
            <p className="label">I want to</p>
            <div className="grid grid-cols-2 gap-3">
              {[
                { value: 'CUSTOMER' as const, title: 'Book moves', desc: 'Send cargo, relocate or ride', icon: UserRound },
                { value: 'DRIVER' as const, title: 'Drive & earn', desc: 'Accept jobs with my vehicle', icon: Truck },
              ].map((opt) => {
                const active = role === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRole(opt.value)}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition',
                      active ? 'border-navy-900 bg-navy-50 ring-1 ring-navy-900' : 'border-navy-100 hover:border-navy-200 hover:bg-navy-50/50',
                    )}
                    aria-pressed={active}
                  >
                    <opt.icon className={cn('mt-0.5 h-[18px] w-[18px] shrink-0', active ? 'text-navy-900' : 'text-slate-400')} aria-hidden />
                    <span>
                      <span className="block text-[13px] font-semibold text-navy-950">{opt.title}</span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{opt.desc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {role === 'DRIVER' && (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-200">
                Driver accounts need onboarding details, a valid driving licence and an approved vehicle before going online. You can complete these right after verification.
              </p>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Input label="First name" value={form.firstName} onChange={set('firstName')} error={errors.firstName} autoComplete="given-name" autoFocus />
          <Input label="Last name" value={form.lastName} onChange={set('lastName')} error={errors.lastName} autoComplete="family-name" />
        </div>
        <Input
          label="Phone number"
          placeholder="0712 345 678"
          value={form.phone}
          onChange={set('phone')}
          error={errors.phone}
          hint={!errors.phone ? 'We will send a 6-digit verification code by SMS.' : undefined}
          inputMode="tel"
          autoComplete="tel"
        />
        <Input label="Email (optional)" type="email" placeholder="you@example.com" value={form.email} onChange={set('email')} error={errors.email} autoComplete="email" />
        <div className="grid gap-4 sm:grid-cols-2">
          <PasswordInput label="Password" value={form.password} onChange={(v) => setForm((f) => ({ ...f, password: v }))} error={errors.password} autoComplete="new-password" />
          <PasswordInput label="Confirm password" value={form.confirm} onChange={(v) => setForm((f) => ({ ...f, confirm: v }))} error={errors.confirm} autoComplete="new-password" />
        </div>
        <div>
          <Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} label="I agree to NexaMove’s terms of service and privacy policy" />
          {errors.agree && <p className="mt-1 text-xs font-medium text-red-600">{errors.agree}</p>}
        </div>
        <Button type="submit" size="md" fullWidth loading={busy}>
          Create account <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </form>
    </AuthShell>
  );
}

// ---------------------------------------------------------------------------
// Verify OTP
// ---------------------------------------------------------------------------

export function VerifyOtpPage() {
  useDocumentTitle('Verify your phone');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const locationState = (window.history.state?.usr ?? null) as { devOtp?: string } | null;
  const verifyOtp = useAuthStore((s) => s.verifyOtp);
  const nextParam = params.get('next');
  const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : null;
  const [phone, setPhone] = useState(params.get('phone') ?? '');
  const [code, setCode] = useState('');
  const [devOtp, setDevOtp] = useState<string | undefined>(locationState?.devOtp);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState(params.get('reason') === 'unverified' ? 'Your phone number is not verified yet. Enter the code we sent you or request a new one.' : '');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    setInfo('');
    const errs: Record<string, string> = {};
    if (!isValidKenyanPhone(phone)) errs.phone = 'Enter the Kenyan phone number you registered with';
    if (!/^\d{6}$/.test(code.trim())) errs.code = 'Enter the 6-digit code';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const normalized = normalizeKenyanPhone(phone);
      const user = await verifyOtp(normalized, code.trim());
      toast.success('Phone verified', `Welcome to NexaMove, ${user.firstName}!`);
      navigate(safeNext ?? homePathForUser(user), { replace: true });
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).length) setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!isValidKenyanPhone(phone)) {
      setErrors((e) => ({ ...e, phone: 'Enter the Kenyan phone number you registered with' }));
      return;
    }
    setResending(true);
    setFormError('');
    setInfo('');
    try {
      const res = await apiPost<{ message: string; devOtp?: string }>('/api/v1/auth/resend-otp', { phone: normalizeKenyanPhone(phone), purpose: 'PHONE_VERIFICATION' }, { auth: false });
      setInfo(res.message || 'A new verification code has been sent.');
      setDevOtp(res.devOtp);
      setCode('');
      if (!res.devOtp) setErrors({});
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).length) setFormError(errorMessage(err));
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShell
      title="Verify your phone number"
      subtitle="Enter the 6-digit code sent by SMS to activate your account and sign in."
      footer={
        <>
          Wrong number?{' '}
          <Link to="/register" className="font-semibold text-navy-900 underline-offset-2 hover:underline">
            Use a different number
          </Link>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <InlineAlert tone="error">{formError}</InlineAlert>}
        {info && <InlineAlert tone="success">{info}</InlineAlert>}
        {devOtp && <DevOtpBanner code={devOtp} onUse={() => setCode(devOtp)} />}
        <Input
          label="Phone number"
          placeholder="0712 345 678"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          error={errors.phone}
          leading={<Smartphone className="h-4 w-4" aria-hidden />}
          inputMode="tel"
          autoComplete="tel"
        />
        <Input
          label="Verification code"
          placeholder="123456"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          error={errors.code}
          leading={<KeyRound className="h-4 w-4" aria-hidden />}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="[&_input]:font-mono [&_input]:text-base [&_input]:tracking-[0.35em]"
          autoFocus
        />
        <Button type="submit" size="md" fullWidth loading={busy}>
          Verify & continue <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
        <div className="flex items-center justify-between text-[13px]">
          <span className="text-slate-500">Didn’t receive the SMS?</span>
          <button type="button" onClick={() => void resend()} disabled={resending} className="font-semibold text-navy-900 underline-offset-2 hover:underline disabled:opacity-60">
            {resending ? 'Sending…' : 'Resend code'}
          </button>
        </div>
      </form>
    </AuthShell>
  );
}

// ---------------------------------------------------------------------------
// Forgot password
// ---------------------------------------------------------------------------

export function ForgotPasswordPage() {
  useDocumentTitle('Forgot password');
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ message: string; devOtp?: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (identifier.trim().length < 3) {
      setError('Enter your registered phone number or email address');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = await apiPost<{ message: string; devOtp?: string }>('/api/v1/auth/forgot-password', { identifier: identifier.trim() }, { auth: false });
      setSent(res);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your account phone number or email. If it matches an account, we will send a 6-digit reset code."
      footer={
        <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-navy-900 underline-offset-2 hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to sign in
        </Link>
      }
    >
      {sent ? (
        <div className="space-y-4">
          <InlineAlert tone="success" title="Check your messages">{sent.message}</InlineAlert>
          {sent.devOtp && <DevOtpBanner code={sent.devOtp} />}
          <Button
            fullWidth
            onClick={() => navigate(`/reset-password?identifier=${encodeURIComponent(identifier.trim())}`, { state: { devOtp: sent.devOtp } })}
          >
            I have a reset code <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
          <button type="button" onClick={() => setSent(null)} className="w-full text-center text-[13px] font-medium text-slate-500 hover:text-navy-900">
            Use a different phone or email
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {formError && <InlineAlert tone="error">{formError}</InlineAlert>}
          <Input
            label="Phone number or email"
            placeholder="0712 345 678 or you@example.com"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            error={error}
            autoFocus
          />
          <Button type="submit" size="md" fullWidth loading={busy}>
            Send reset code <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

// ---------------------------------------------------------------------------
// Reset password
// ---------------------------------------------------------------------------

export function ResetPasswordPage() {
  useDocumentTitle('Choose a new password');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const locationState = (window.history.state?.usr ?? null) as { devOtp?: string } | null;
  const [identifier, setIdentifier] = useState(params.get('identifier') ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const devOtp = locationState?.devOtp;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    const errs: Record<string, string> = {};
    if (identifier.trim().length < 3) errs.identifier = 'Enter your phone number or email';
    if (!/^\d{6}$/.test(code.trim())) errs.code = 'Enter the 6-digit reset code';
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) errs.password = 'At least 8 characters with a letter and a number';
    if (confirm !== password) errs.confirm = 'Passwords do not match';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await apiPost<any>('/api/v1/auth/reset-password', { identifier: identifier.trim(), code: code.trim(), newPassword: password }, { auth: false });
      toast.success('Password updated', 'Sign in with your new password.');
      navigate('/login', { replace: true });
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).length) setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Choose a new password"
      subtitle="Enter the reset code and a strong new password for your account."
      footer={
        <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-navy-900 underline-offset-2 hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to sign in
        </Link>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <InlineAlert tone="error">{formError}</InlineAlert>}
        {devOtp && (
          <InlineAlert tone="info" title="Development mode" action={<button type="button" onClick={() => setCode(devOtp)} className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-sky-800 ring-1 ring-inset ring-sky-200">Autofill code</button>}>
            Your reset code is <span className="rounded-md bg-white px-1.5 py-0.5 font-mono text-sm font-semibold tracking-widest text-navy-950 ring-1 ring-inset ring-sky-200">{devOtp}</span>
          </InlineAlert>
        )}
        <Input label="Phone number or email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} error={errors.identifier} />
        <Input
          label="Reset code"
          placeholder="123456"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          error={errors.code}
          inputMode="numeric"
          maxLength={6}
          className="[&_input]:font-mono [&_input]:tracking-[0.3em]"
        />
        <PasswordInput label="New password" value={password} onChange={setPassword} error={errors.password} hint={!errors.password ? 'At least 8 characters, including a letter and a number.' : undefined} autoComplete="new-password" />
        <PasswordInput label="Confirm new password" value={confirm} onChange={setConfirm} error={errors.confirm} autoComplete="new-password" />
        <Button type="submit" size="md" fullWidth loading={busy}>
          Update password <ShieldCheck className="h-4 w-4" aria-hidden />
        </Button>
      </form>
    </AuthShell>
  );
}

export default function AuthPages() {
  const location = useLocation();
  const path = location.pathname;

  const pageMap: Record<string, React.ComponentType> = {
    '/login': LoginPage,
    '/register': RegisterPage,
    '/verify-otp': VerifyOtpPage,
    '/forgot-password': ForgotPasswordPage,
    '/reset-password': ResetPasswordPage,
  };

  const Page = pageMap[path] || LoginPage;

  return <Page />;
}
