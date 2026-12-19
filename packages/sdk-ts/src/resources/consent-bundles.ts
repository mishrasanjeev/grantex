import type { HttpClient, RequestOptions } from '../http.js';

const NO_RETRY: RequestOptions = { retry: false };

export interface CreateConsentBundleParams {
  agentId: string;
  userId: string;
  scopes: string[];
  grantId?: string;
  audience?: string;
  offlineTTL?: string;
  offlineAuditKeyAlgorithm?: 'Ed25519';
  deviceId?: string;
  devicePlatform?: string;
}

export interface ListConsentBundlesParams {
  agentId?: string;
  userId?: string;
  status?: string;
  limit?: number;
}

export interface OfflineAuditSyncEntry {
  seq: number;
  timestamp: string;
  action: string;
  agentDID: string;
  grantId: string;
  scopes: string[];
  result: string;
  metadata?: Record<string, unknown>;
  prevHash: string;
  hash: string;
  signature: string;
}

export interface OfflineAuditSyncParams {
  bundleId: string;
  deviceId?: string;
  entries: OfflineAuditSyncEntry[];
}

export class ConsentBundlesClient {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Issue an offline consent bundle (POST /v1/consent-bundles). */
  create(params: CreateConsentBundleParams): Promise<Record<string, unknown>> {
    return this.#http.post<Record<string, unknown>>('/v1/consent-bundles', params, NO_RETRY);
  }

  /** List consent bundles (GET /v1/consent-bundles). */
  list(params?: ListConsentBundlesParams): Promise<{ bundles: Array<Record<string, unknown>> }> {
    const qs = new URLSearchParams();
    if (params?.agentId) qs.set('agentId', params.agentId);
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.status) qs.set('status', params.status);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    const suffix = qs.toString();
    return this.#http.get<{ bundles: Array<Record<string, unknown>> }>(
      `/v1/consent-bundles${suffix ? `?${suffix}` : ''}`,
    );
  }

  /** Get one consent bundle by ID (GET /v1/consent-bundles/:bundleId). */
  get(bundleId: string): Promise<Record<string, unknown>> {
    return this.#http.get<Record<string, unknown>>(`/v1/consent-bundles/${encodeURIComponent(bundleId)}`);
  }

  /** Read synced offline audit entries for a consent bundle (GET /v1/consent-bundles/:bundleId/audit). */
  getAudit(bundleId: string): Promise<Record<string, unknown>> {
    return this.#http.get<Record<string, unknown>>(`/v1/consent-bundles/${encodeURIComponent(bundleId)}/audit`);
  }

  /** Check current revocation status for a consent bundle (GET /v1/consent-bundles/:bundleId/revocation-status). */
  getRevocationStatus(bundleId: string): Promise<Record<string, unknown>> {
    return this.#http.get<Record<string, unknown>>(
      `/v1/consent-bundles/${encodeURIComponent(bundleId)}/revocation-status`,
    );
  }

  /** Refresh a consent bundle checkpoint (POST /v1/consent-bundles/:bundleId/refresh). */
  refresh(bundleId: string): Promise<Record<string, unknown>> {
    return this.#http.post<Record<string, unknown>>(
      `/v1/consent-bundles/${encodeURIComponent(bundleId)}/refresh`,
      {},
      NO_RETRY,
    );
  }

  /** Revoke a consent bundle (POST /v1/consent-bundles/:bundleId/revoke). */
  revoke(bundleId: string): Promise<Record<string, unknown>> {
    return this.#http.post<Record<string, unknown>>(
      `/v1/consent-bundles/${encodeURIComponent(bundleId)}/revoke`,
      {},
      NO_RETRY,
    );
  }

  /** Upload signed offline audit entries for a consent bundle (POST /v1/audit/offline-sync). */
  offlineAuditSync(params: OfflineAuditSyncParams): Promise<Record<string, unknown>> {
    return this.#http.post<Record<string, unknown>>('/v1/audit/offline-sync', params, NO_RETRY);
  }
}
