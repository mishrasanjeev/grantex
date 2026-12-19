import type { HttpClient, RequestOptions } from '../http.js';

const NO_RETRY: RequestOptions = { retry: false };

export interface EmergencyStopScope {
  type: 'grant' | 'agent' | 'principal' | 'developer';
  id: string;
}

export interface EmergencyStopParams {
  scope: EmergencyStopScope;
  reason: string;
  /** Exact confirmation phrase: `stop <scope.type>:<scope.id>`. */
  confirm: string;
  dryRun?: boolean;
  lockout?: boolean;
}

export interface EmergencyUnfreezeParams {
  scope: EmergencyStopScope;
  reason: string;
  /** Exact confirmation phrase: `unfreeze <scope.type>:<scope.id>`. */
  confirm: string;
}

export interface ListEmergencyStopsParams {
  page?: number;
  pageSize?: number;
}

/**
 * Operator override / emergency stop endpoints (POST /v1/emergency-stop,
 * POST /v1/emergency-stop/unfreeze, GET /v1/emergency-stops).
 */
export class EmergencyStopClient {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Halt grants under a scope (or simulate blast radius with dryRun: true). */
  stop(params: EmergencyStopParams): Promise<Record<string, unknown>> {
    return this.#http.post<Record<string, unknown>>('/v1/emergency-stop', params, NO_RETRY);
  }

  /** Lift an issuance lockout placed by the developer on a scope. */
  unfreeze(params: EmergencyUnfreezeParams): Promise<Record<string, unknown>> {
    return this.#http.post<Record<string, unknown>>('/v1/emergency-stop/unfreeze', params, NO_RETRY);
  }

  /** List recorded emergency stops and active issuance lockouts. */
  list(params?: ListEmergencyStopsParams): Promise<Record<string, unknown>> {
    const qs = new URLSearchParams();
    if (params?.page !== undefined) qs.set('page', String(params.page));
    if (params?.pageSize !== undefined) qs.set('pageSize', String(params.pageSize));
    const suffix = qs.toString();
    return this.#http.get<Record<string, unknown>>(
      `/v1/emergency-stops${suffix ? `?${suffix}` : ''}`,
    );
  }
}
