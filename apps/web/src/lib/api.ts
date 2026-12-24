/**
 * Typed fetch wrapper for the NexaMove API.
 *
 * - Unwraps the `{ data }` success envelope and throws `ApiError` for `{ error }` responses.
 * - Attaches the bearer access token.
 * - On a 401, rotates the refresh token once (single-flight across concurrent requests) and
 *   replays the original request. If rotation fails the auth store is notified so the user is
 *   returned to the sign-in screen.
 */

export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) {
    if (error.name === 'AbortError') return 'The request timed out. Please try again.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(error.message)) {
      return 'We could not reach the NexaMove server. Check your internet connection and try again.';
    }
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}

export function isApiError(error: unknown, status?: number, code?: string): error is ApiError {
  return error instanceof ApiError && (status === undefined || error.status === status) && (code === undefined || error.code === code);
}

/** Field-level validation messages returned with 422 responses (Zod issues). */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return {};
  const out: Record<string, string> = {};
  for (const item of error.details as { path?: (string | number)[]; message?: string }[]) {
    if (!item || typeof item.message !== 'string') continue;
    const key = Array.isArray(item.path) && item.path.length ? item.path.join('.') : '_form';
    if (!out[key]) out[key] = item.message;
  }
  return out;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType?: string;
  expiresIn?: number;
}

interface ApiConfig {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  onTokens: (tokens: TokenPair) => void;
  onAuthFailure: () => void;
}

let config: ApiConfig | null = null;
export function configureApi(next: ApiConfig): void {
  config = next;
}

export type QueryValue = string | number | boolean | null | undefined | (string | number)[];

export function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const v of value) params.append(key, String(v));
    } else {
      params.append(key, String(value));
    }
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

const AUTH_PATHS_WITHOUT_REFRESH = ['/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/auth/register', '/api/v1/auth/verify-otp', '/api/v1/auth/resend-otp', '/api/v1/auth/forgot-password', '/api/v1/auth/reset-password', '/api/v1/auth/logout', '/api/v1/auth/google'];

async function parseError(res: Response): Promise<ApiError> {
  let code = 'REQUEST_FAILED';
  let message = `Request failed with status ${res.status}`;
  let details: unknown;
  try {
    const json = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
    if (json?.error) {
      code = json.error.code || code;
      message = json.error.message || message;
      details = json.error.details;
    }
  } catch {
    // Non-JSON error body (proxy/gateway error) — keep the generic message.
  }
  if (res.status === 429) message = message || 'Too many requests. Please slow down and try again shortly.';
  if (res.status >= 500 && code === 'REQUEST_FAILED') message = 'The NexaMove service is temporarily unavailable. Please try again shortly.';
  return new ApiError(res.status, code, message, details);
}

let refreshInFlight: Promise<string | null> | null = null;

async function rotateAccessToken(): Promise<string | null> {
  const refreshToken = config?.getRefreshToken();
  if (!refreshToken || !config) return null;
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { data?: { tokens?: TokenPair } };
        const tokens = json?.data?.tokens;
        if (!tokens?.accessToken || !tokens?.refreshToken) return null;
        config?.onTokens(tokens);
        return tokens.accessToken;
      } catch {
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  formData?: FormData;
  query?: Record<string, QueryValue>;
  auth?: boolean;
  signal?: AbortSignal;
}

async function send(path: string, options: RequestOptions, accessTokenOverride?: string | null): Promise<Response> {
  const { method = 'GET', body, formData, query, auth = true, signal } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = accessTokenOverride ?? (auth ? config?.getAccessToken() : null);
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (formData) {
    payload = formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  return fetch(`${API_BASE}${path}${buildQuery(query)}`, { method, headers, body: payload, signal });
}

async function authorizedFetch(path: string, options: RequestOptions): Promise<Response> {
  const { auth = true } = options;
  let res: Response;
  try {
    res = await send(path, options);
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'We could not reach the NexaMove server. Check your internet connection and try again.');
  }
  if (res.status === 401 && auth && !AUTH_PATHS_WITHOUT_REFRESH.includes(path)) {
    const newToken = await rotateAccessToken();
    if (newToken) {
      try {
        res = await send(path, options, newToken);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        throw new ApiError(0, 'NETWORK_ERROR', 'We could not reach the NexaMove server. Check your internet connection and try again.');
      }
    } else {
      config?.onAuthFailure();
    }
  }
  return res;
}

/** Performs an API request and returns the unwrapped `data` payload. */
export async function api<T = unknown>(method: RequestOptions['method'], path: string, options: Omit<RequestOptions, 'method'> = {}): Promise<T> {
  const res = await authorizedFetch(path, { ...options, method });
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  const json = JSON.parse(text) as { data?: T };
  return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
}

export const apiGet = <T = unknown>(path: string, query?: Record<string, QueryValue>, options: Omit<RequestOptions, 'method' | 'query'> = {}) =>
  api<T>('GET', path, { ...options, query });

export const apiPost = <T = unknown>(path: string, body?: unknown, options: Omit<RequestOptions, 'method' | 'body'> = {}) =>
  api<T>('POST', path, { ...options, body: body ?? {} });

export const apiPatch = <T = unknown>(path: string, body?: unknown, options: Omit<RequestOptions, 'method' | 'body'> = {}) =>
  api<T>('PATCH', path, { ...options, body: body ?? {} });

export const apiPut = <T = unknown>(path: string, body?: unknown, options: Omit<RequestOptions, 'method' | 'body'> = {}) =>
  api<T>('PUT', path, { ...options, body: body ?? {} });

export const apiDelete = <T = unknown>(path: string, options: Omit<RequestOptions, 'method'> = {}) => api<T>('DELETE', path, options);

export interface FileAsset {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  purpose: string;
  bookingId?: string | null;
  createdAt?: string;
}

/** Uploads a single image/document and returns the stored FileAsset. */
export async function uploadFile(file: File, purpose: string, bookingId?: string): Promise<FileAsset> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('purpose', purpose);
  if (bookingId) fd.append('bookingId', bookingId);
  return api<FileAsset>('POST', '/api/v1/files', { formData: fd });
}

/** Fetches an authenticated file (e.g. proof photo) as an object URL. */
export async function fetchFileObjectUrl(fileId: string): Promise<string> {
  const res = await authorizedFetch(`/api/v1/files/${encodeURIComponent(fileId)}`, { method: 'GET' });
  if (!res.ok) throw await parseError(res);
  return URL.createObjectURL(await res.blob());
}

/** Downloads a CSV/report response and triggers the browser save dialog. */
export async function downloadFromApi(path: string, query?: Record<string, QueryValue>, fallbackName = 'nexamove.csv'): Promise<string> {
  const res = await authorizedFetch(path, { method: 'GET', query });
  if (!res.ok) throw await parseError(res);
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}
