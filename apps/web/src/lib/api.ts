import type { ApiErrorResponse } from '@/types/api';

const TOKEN_STORAGE_KEY = 'infrawatch_access_token';
const USER_STORAGE_KEY = 'infrawatch_user';

let memoryToken: string | null = null;

export class ApiError extends Error {
  statusCode: number;
  code: string;
  validationErrors?: Record<string, string[]>;

  constructor(message: string, statusCode: number, code = 'API_ERROR', validationErrors?: Record<string, string[]>) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.validationErrors = validationErrors;
  }
}

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL) as string | undefined;
  if (!configured) return '';
  return configured.replace(/\/$/, '');
}

export function getAccessToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    const stored =
      localStorage.getItem(TOKEN_STORAGE_KEY) || sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (stored) {
      memoryToken = stored;
      localStorage.setItem(TOKEN_STORAGE_KEY, stored);
      return stored;
    }
  } catch {
    // storage pode estar indisponível em contextos restritos
  }
  return null;
}

export function setAccessToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
      sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignora erro de storage
  }
}

export function getStoredUser<T>(): T | null {
  try {
    const raw =
      localStorage.getItem(USER_STORAGE_KEY) || sessionStorage.getItem(USER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function setStoredUser(user: unknown | null): void {
  try {
    if (user) {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
      sessionStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(USER_STORAGE_KEY);
      sessionStorage.removeItem(USER_STORAGE_KEY);
    }
  } catch {
    // ignora erro de storage
  }
}

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

function notifyUnauthorized(): void {
  setAccessToken(null);
  setStoredUser(null);
  unauthorizedListeners.forEach((fn) => fn());
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  params?: Record<string, string | number | boolean | null | undefined>;
  skipAuthRedirect?: boolean;
}

function buildUrl(path: string, params?: RequestOptions['params']): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${base}${normalizedPath}`, window.location.origin);

  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
  }

  return base ? url.toString() : `${url.pathname}${url.search}`;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const fallbackMessage = `Erro na comunicação com o servidor (HTTP ${res.status}).`;
  try {
    const data = (await res.json()) as ApiErrorResponse & { title?: string; detail?: string };
    const message = data.message || data.detail || data.title || fallbackMessage;
    return new ApiError(message, res.status, data.code || `HTTP_${res.status}`, data.validationErrors);
  } catch {
    return new ApiError(fallbackMessage, res.status, `HTTP_${res.status}`);
  }
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, params, headers, skipAuthRedirect, ...rest } = options;
  const token = getAccessToken();

  const requestHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(headers as Record<string, string> | undefined),
  };

  const response = await fetch(buildUrl(path, params), {
    ...rest,
    headers: requestHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401) {
    if (!skipAuthRedirect) {
      notifyUnauthorized();
    }
    throw await parseErrorResponse(response);
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }

  return (await response.text()) as unknown as T;
}

export const api = {
  get: <T>(path: string, params?: RequestOptions['params'], options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'GET', params }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T>(path: string, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
  downloadFile: (path: string, filename: string, params?: RequestOptions['params']) =>
    downloadFile(path, filename, params),
};

export async function downloadFile(
  path: string,
  filename: string,
  params?: RequestOptions['params']
): Promise<void> {
  const token = getAccessToken();
  const response = await fetch(buildUrl(path, params), {
    method: 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (response.status === 401) {
    notifyUnauthorized();
    throw new ApiError('Sessão expirada. Faça login novamente.', 401, 'UNAUTHORIZED');
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
