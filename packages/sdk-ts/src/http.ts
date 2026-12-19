import { GrantexApiError, GrantexAuthError, GrantexNetworkError } from './errors.js';
import type { RateLimit } from './types.js';

const SDK_VERSION = '0.10.0';
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 10_000;
const RETRY_AFTER_MAX_DELAY_MS = 120_000;
const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504]);

function parseRateLimitHeaders(headers: Headers): RateLimit | undefined {
  const limit = headers.get('x-ratelimit-limit');
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');

  if (limit === null || remaining === null || reset === null) {
    return undefined;
  }

  const retryAfterRaw = headers.get('retry-after');
  const retryAfterNum = retryAfterRaw !== null ? Number(retryAfterRaw) : Number.NaN;
  return {
    limit: Number(limit),
    remaining: Number(remaining),
    reset: Number(reset),
    ...(retryAfterRaw !== null && Number.isFinite(retryAfterNum) ? { retryAfter: retryAfterNum } : {}),
  };
}

export interface HttpClientOptions {
  baseUrl: string;
  apiKey: string;
  timeout?: number;
  maxRetries?: number;
  rejectRedirects?: boolean;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  /**
   * Set to `false` for non-idempotent requests that must never be replayed
   * (e.g. an authorization-code exchange: a retry after a timeout or 5xx can
   * burn a single-use code whose first request actually committed).
   * Defaults to `true`.
   */
  retry?: boolean;
}

export class HttpClient {
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #timeout: number;
  readonly #maxRetries: number;
  readonly #rejectRedirects: boolean;
  #lastRateLimit: RateLimit | undefined;

  constructor(options: HttpClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/$/, '');
    this.#apiKey = options.apiKey.trim();
    this.#timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    this.#maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    if (options.rejectRedirects !== undefined && typeof options.rejectRedirects !== 'boolean') {
      throw new TypeError('rejectRedirects must be a boolean');
    }
    this.#rejectRedirects = options.rejectRedirects ?? false;
  }

  get lastRateLimit(): RateLimit | undefined {
    return this.#lastRateLimit;
  }

  async get<T>(path: string, options?: RequestOptions): Promise<T> {
    return this.#request<T>('GET', path, undefined, options);
  }

  async post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.#request<T>('POST', path, body, options);
  }

  async put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.#request<T>('PUT', path, body, options);
  }

  async patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.#request<T>('PATCH', path, body, options);
  }

  async delete<T>(path: string, options?: RequestOptions): Promise<T> {
    return this.#request<T>('DELETE', path, undefined, options);
  }

  /**
   * A raw GET, for responses read as a stream (event streams). `signal` lets
   * the caller close a long-lived stream.
   */
  async rawGet(path: string, signal?: AbortSignal): Promise<Response> {
    const url = `${this.#baseUrl}${path}`;
    return fetch(url, {
      ...(this.#rejectRedirects ? { redirect: 'error' as const } : {}),
      headers: {
        Authorization: `Bearer ${this.#apiKey}`,
      },
      ...(signal !== undefined ? { signal } : {}),
    });
  }

  async #request<T>(method: string, path: string, body: unknown, options?: RequestOptions): Promise<T> {
    const url = `${this.#baseUrl}${path}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      'User-Agent': `@grantex/sdk/${SDK_VERSION}`,
      Accept: 'application/json',
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options?.headers) {
      for (const [key, value] of Object.entries(options.headers)) {
        headers[key] = value;
      }
    }

    let lastError: unknown;
    let pendingRetryAfterMs: number | undefined;
    const maxRetries = options?.retry === false ? 0 : this.#maxRetries;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        await this.#sleep(this.#retryDelay(attempt - 1, pendingRetryAfterMs));
        pendingRetryAfterMs = undefined;
      }

      const controller = new AbortController();
      const timerId = setTimeout(() => controller.abort(), this.#timeout);

      try {
        let response: Response;
        try {
          response = await fetch(url, {
            ...(this.#rejectRedirects ? { redirect: 'error' as const } : {}),
            method,
            headers,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: controller.signal,
          });
        } catch (err) {
          const isTimeout =
            err instanceof Error && err.name === 'AbortError';
          lastError = new GrantexNetworkError(
            isTimeout
              ? `Request timed out after ${this.#timeout}ms`
              : `Network error: ${err instanceof Error ? err.message : String(err)}`,
            err,
          );
          // Network errors are retryable
          if (attempt < maxRetries) {
            continue;
          }
          throw lastError;
        }

        const requestId = response.headers.get('x-request-id') ?? undefined;
        this.#lastRateLimit = parseRateLimitHeaders(response.headers);

        if (!response.ok) {
          let responseBody: unknown;
          try {
            responseBody = await response.json();
          } catch {
            responseBody = await response.text().catch(() => null);
          }

          // Retry on transient status codes
          if (RETRYABLE_STATUS_CODES.has(response.status) && attempt < maxRetries) {
            pendingRetryAfterMs = this.#parseRetryAfter(response.headers);
            continue;
          }

          const message = extractErrorMessage(responseBody, response.status);
          const errorCode = extractErrorCode(responseBody);
          const errorRequestId = requestId ?? extractRequestId(responseBody);

          if (response.status === 401 || response.status === 403) {
            throw new GrantexAuthError(
              message,
              response.status as 401 | 403,
              responseBody,
              errorRequestId,
              errorCode,
              this.#lastRateLimit,
            );
          }

          throw new GrantexApiError(message, response.status, responseBody, errorRequestId, errorCode, this.#lastRateLimit);
        }

        if (response.status === 204) {
          return undefined as T;
        }

        try {
          return (await response.json()) as T;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            lastError = new GrantexNetworkError(`Request timed out after ${this.#timeout}ms`, err);
            if (attempt < maxRetries) {
              continue;
            }
            throw lastError;
          }
          throw err;
        }
      } finally {
        clearTimeout(timerId);
      }
    }

    // Should not reach here, but satisfy TypeScript
    throw lastError;
  }

  #retryDelay(attempt: number, retryAfterMs?: number): number {
    // If a Retry-After header was parsed, use it
    if (retryAfterMs !== undefined) {
      return Math.min(Math.max(0, retryAfterMs), RETRY_AFTER_MAX_DELAY_MS);
    }
    // Exponential backoff with jitter
    const exponential = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
    const jitter = Math.random() * RETRY_BASE_DELAY_MS;
    return Math.min(exponential + jitter, RETRY_MAX_DELAY_MS);
  }

  #parseRetryAfter(headers: Headers): number | undefined {
    const value = headers.get('retry-after');
    if (value === null) return undefined;
    const seconds = Number(value);
    if (!Number.isNaN(seconds)) return seconds * 1000;
    // Try parsing as HTTP-date
    const date = Date.parse(value);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
    return undefined;
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

// Error bodies such as the DPDP routes' {message, code, requestId} carry the
// request id in the body; the x-request-id header wins when both are present.
function extractRequestId(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') return undefined;
  const value = (body as Record<string, unknown>)['requestId'];
  return typeof value === 'string' ? value : undefined;
}

function extractErrorCode(body: unknown): string | undefined {
  if (
    body !== null &&
    typeof body === 'object' &&
    'code' in body &&
    typeof (body as Record<string, unknown>)['code'] === 'string'
  ) {
    return (body as Record<string, string>)['code']!;
  }
  const nested = nestedError(body);
  if (nested && typeof nested['code'] === 'string') {
    return nested['code'];
  }
  return undefined;
}

function extractErrorMessage(body: unknown, status: number): string {
  if (
    body !== null &&
    typeof body === 'object' &&
    'message' in body &&
    typeof (body as Record<string, unknown>)['message'] === 'string'
  ) {
    return (body as Record<string, string>)['message']!;
  }
  const nested = nestedError(body);
  if (nested && typeof nested['message'] === 'string') {
    return nested['message'];
  }
  if (
    body !== null &&
    typeof body === 'object' &&
    'error' in body &&
    typeof (body as Record<string, unknown>)['error'] === 'string'
  ) {
    return (body as Record<string, string>)['error']!;
  }
  return `HTTP ${status}`;
}

function nestedError(body: unknown): Record<string, unknown> | undefined {
  if (body === null || typeof body !== 'object') return undefined;
  const error = (body as Record<string, unknown>)['error'];
  if (error === null || typeof error !== 'object' || Array.isArray(error)) return undefined;
  return error as Record<string, unknown>;
}
