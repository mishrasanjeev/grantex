import { API_BASE_URL } from '../lib/constants';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Server request id from the error body, when the route sends one. */
    public requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let _apiKey: string | null = null;
let _unauthorizedHandler: (() => void) | null = null;

export function setApiKey(key: string | null) {
  _apiKey = key;
}

export function getApiKey(): string | null {
  return _apiKey;
}

export function registerUnauthorizedHandler(handler: (() => void) | null) {
  _unauthorizedHandler = handler;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const keyUsed = _apiKey;
  if (keyUsed) {
    headers['Authorization'] = `Bearer ${keyUsed}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    if (res.status === 401 && keyUsed && _unauthorizedHandler && path !== '/v1/sso/sessions/current') {
      _unauthorizedHandler();
    }
    const payload: unknown = await res.json().catch(() => null);
    const err = payload && typeof payload === 'object'
      ? payload as Record<string, unknown>
      : {};
    const nestedError = err['error'] && typeof err['error'] === 'object' && !Array.isArray(err['error'])
      ? err['error'] as Record<string, unknown>
      : null;
    const code = typeof err['code'] === 'string'
      ? err['code']
      : typeof nestedError?.['code'] === 'string'
        ? nestedError['code']
        : 'UNKNOWN';
    const message = typeof err['message'] === 'string'
      ? err['message']
      : typeof nestedError?.['message'] === 'string'
        ? nestedError['message']
        : typeof err['detail'] === 'string'
          ? err['detail']
          : res.statusText;
    const requestId = typeof err['requestId'] === 'string'
      ? err['requestId']
      : typeof nestedError?.['request_id'] === 'string'
        ? nestedError['request_id']
        : typeof err['request_id'] === 'string'
          ? err['request_id']
          : undefined;
    throw new ApiError(res.status, code, message, requestId);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: (path: string) => request<void>('DELETE', path),
};
