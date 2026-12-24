import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api, configureApi, type TokenPair } from '@/lib/api';
import { disconnectSocket } from '@/lib/socket';
import { toast } from '@/stores/toast';

export type Role = 'CUSTOMER' | 'DRIVER' | 'COMPANY_OWNER' | 'FLEET_MANAGER' | 'DISPATCHER' | 'ACCOUNTANT' | 'ADMIN' | 'SUPER_ADMIN';

export const COMPANY_ROLES: Role[] = ['COMPANY_OWNER', 'FLEET_MANAGER', 'DISPATCHER', 'ACCOUNTANT'];
export const ADMIN_ROLES: Role[] = ['ADMIN', 'SUPER_ADMIN'];

export interface CompanyMembership {
  companyId: string;
  role: Role;
  title?: string | null;
  permissions: string[];
  status: string;
  company?: { id: string; name: string; slug: string; status: string };
}

export interface AuthUser {
  id: string;
  role: Role;
  status: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  createdAt?: string;
  phoneVerifiedAt?: string | null;
  emailVerifiedAt?: string | null;
  customerProfile?: Record<string, unknown> | null;
  driverProfile?: { id: string; approvalStatus: string; companyId: string | null; licenseExpiry?: string; [k: string]: unknown } | null;
  companyEmployees?: CompanyMembership[];
}

export interface PlatformSettings {
  name?: string;
  tagline?: string;
  currency?: string;
  supportPhone?: string;
  supportEmail?: string;
  whatsapp?: string;
  [key: string]: unknown;
}

interface MeResponse {
  user: AuthUser;
  platform: PlatformSettings;
}

interface LoginResponse {
  user: AuthUser;
  tokens: TokenPair;
}

interface VerifyResponse {
  user: AuthUser;
  tokens: TokenPair;
}

export interface RegisterInput {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  password: string;
  role: 'CUSTOMER' | 'DRIVER';
}

export interface RegisterResult {
  userId: string;
  phone: string;
  message: string;
  devOtp?: string;
}

interface AuthState {
  user: AuthUser | null;
  tokens: TokenPair | null;
  platform: PlatformSettings | null;
  bootstrapped: boolean;
  setBootstrapped: (value: boolean) => void;
  login: (identifier: string, password: string) => Promise<AuthUser>;
  register: (input: RegisterInput) => Promise<RegisterResult>;
  verifyOtp: (phone: string, code: string) => Promise<AuthUser>;
  refreshMe: () => Promise<AuthUser | null>;
  logout: () => Promise<void>;
  setUser: (user: AuthUser) => void;
  clearSession: () => void;
}

export function homePathForUser(user: AuthUser | null | undefined): string {
  if (!user) return '/login';
  if (ADMIN_ROLES.includes(user.role)) return '/admin';
  if (COMPANY_ROLES.includes(user.role)) return '/company';
  if (user.role === 'DRIVER') return '/driver';
  if (user.companyEmployees?.some((m) => m.status === 'ACTIVE' && COMPANY_ROLES.includes(m.role))) return '/company';
  return '/app';
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      tokens: null,
      platform: null,
      bootstrapped: false,

      setBootstrapped(value) {
        set({ bootstrapped: value });
      },

      async login(identifier, password) {
        const data = await api<LoginResponse>('POST', '/api/v1/auth/login', {
          body: { identifier, password },
          auth: false,
        });
        set({ user: data.user, tokens: data.tokens, bootstrapped: true });
        try {
          const me = await api<MeResponse>('GET', '/api/v1/auth/me');
          set({ user: me.user, platform: me.platform });
          return me.user;
        } catch {
          return data.user;
        }
      },

      async register(input) {
        return api<RegisterResult>('POST', '/api/v1/auth/register', { body: input, auth: false });
      },

      async verifyOtp(phone, code) {
        const data = await api<VerifyResponse>('POST', '/api/v1/auth/verify-otp', {
          body: { phone, code, purpose: 'PHONE_VERIFICATION' },
          auth: false,
        });
        set({ user: data.user, tokens: data.tokens, bootstrapped: true });
        try {
          const me = await api<MeResponse>('GET', '/api/v1/auth/me');
          set({ user: me.user, platform: me.platform });
          return me.user;
        } catch {
          return data.user;
        }
      },

      async refreshMe() {
        if (!get().tokens) return null;
        try {
          const me = await api<MeResponse>('GET', '/api/v1/auth/me');
          set({ user: me.user, platform: me.platform });
          return me.user;
        } catch {
          return null;
        }
      },

      async logout() {
        const refreshToken = get().tokens?.refreshToken;
        if (refreshToken) {
          try {
            await api('POST', '/api/v1/auth/logout', { body: { refreshToken }, auth: false });
          } catch {
            // Best effort — the local session is cleared regardless.
          }
        }
        disconnectSocket();
        set({ user: null, tokens: null, bootstrapped: false });
      },

      setUser(user) {
        set({ user });
      },

      clearSession() {
        disconnectSocket();
        set({ user: null, tokens: null, bootstrapped: false });
      },
    }),
    {
      name: 'nexamove-auth',
      partialize: (state) => ({ user: state.user, tokens: state.tokens }),
    },
  ),
);

// Wire the API client to the store (token getters, refresh rotation, auth failure).
configureApi({
  getAccessToken: () => useAuthStore.getState().tokens?.accessToken ?? null,
  getRefreshToken: () => useAuthStore.getState().tokens?.refreshToken ?? null,
  onTokens: (tokens) => useAuthStore.setState({ tokens }),
  onAuthFailure: () => {
    const hadSession = Boolean(useAuthStore.getState().tokens);
    disconnectSocket();
    useAuthStore.setState({ user: null, tokens: null, bootstrapped: true });
    if (hadSession) toast.info('Session expired', 'Please sign in again to continue.');
  },
});

export function isCompanyUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return COMPANY_ROLES.includes(user.role) || Boolean(user.companyEmployees?.some((m) => m.status === 'ACTIVE' && COMPANY_ROLES.includes(m.role)));
}

export function isAdminUser(user: AuthUser | null | undefined): boolean {
  return Boolean(user && ADMIN_ROLES.includes(user.role));
}
