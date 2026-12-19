import type { HttpClient, RequestOptions } from '../http.js';

const NO_RETRY: RequestOptions = { retry: false };

export interface RegistryOrgSummary {
  did: string;
  name: string | null;
  description: string | null;
  verificationLevel: string;
  badges: string[];
  stats: {
    totalAgents: number;
    weeklyActiveGrants: number;
    averageRating: number;
  };
  website: string | null;
  logoUrl: string | null;
}

export interface TrustRegistryRecord {
  organizationDID: string;
  verifiedAt: string | null;
  verificationMethod: string | null;
  trustLevel: string;
  domains: string[];
  name: string | null;
  description: string | null;
  badges: string[];
  stats?: {
    totalAgents: number;
    weeklyActiveGrants: number;
    averageRating: number;
  };
  agents?: Array<Record<string, unknown>>;
}

export interface ListRegistryOrgsParams {
  q?: string;
  verified?: boolean;
  limit?: number;
  offset?: number;
}

export interface RegisterRegistryOrgParams {
  did: string;
  name: string;
  description?: string;
  website?: string;
  logoUrl?: string;
  contactEmail?: string;
  publicKey?: Record<string, unknown>;
}

export interface VerifyDnsResponse {
  verified: boolean;
  organizationDID?: string;
  domain?: string;
  verifiedAt?: string | null;
  instructions?: string;
  [key: string]: unknown;
}

export class RegistryClient {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Look up an organization trust record by DID (GET /v1/trust-registry/:orgDID). */
  lookupOrg(orgDid: string): Promise<TrustRegistryRecord> {
    return this.#http.get<TrustRegistryRecord>(`/v1/trust-registry/${encodeURIComponent(orgDid)}`);
  }

  /** List all legacy trust registry records (GET /v1/trust-registry). */
  listTrustRecords(): Promise<{ records: TrustRegistryRecord[] }> {
    return this.#http.get<{ records: TrustRegistryRecord[] }>('/v1/trust-registry');
  }

  /** Search or list public registry organizations (GET /v1/registry/orgs). */
  listOrgs(params?: ListRegistryOrgsParams): Promise<{ data: RegistryOrgSummary[]; meta: Record<string, unknown> }> {
    const qs = new URLSearchParams();
    if (params?.q !== undefined) qs.set('q', params.q);
    if (params?.verified !== undefined) qs.set('verified', String(params.verified));
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const suffix = qs.toString();
    return this.#http.get<{ data: RegistryOrgSummary[]; meta: Record<string, unknown> }>(
      `/v1/registry/orgs${suffix ? `?${suffix}` : ''}`,
    );
  }

  /** Get full public registry detail for an organization DID (GET /v1/registry/orgs/:did). */
  getOrg(did: string): Promise<Record<string, unknown>> {
    return this.#http.get<Record<string, unknown>>(`/v1/registry/orgs/${encodeURIComponent(did)}`);
  }

  /** Register an organization in the public registry (POST /v1/registry/orgs). */
  registerOrg(params: RegisterRegistryOrgParams): Promise<Record<string, unknown>> {
    return this.#http.post<Record<string, unknown>>('/v1/registry/orgs', params, NO_RETRY);
  }

  /** Trigger DNS TXT verification for a domain or did:web:<domain> (POST /v1/trust-registry/verify-dns). */
  verifyDns(domainOrDid: string): Promise<VerifyDnsResponse> {
    const domain = domainOrDid.startsWith('did:web:')
      ? decodeURIComponent(domainOrDid.slice('did:web:'.length).split(':')[0] ?? '')
      : domainOrDid;
    return this.#http.post<VerifyDnsResponse>('/v1/trust-registry/verify-dns', { domain }, NO_RETRY);
  }

  /** Trigger DNS TXT verification for a registered org ID (POST /v1/registry/orgs/:orgId/verify-dns). */
  verifyOrgDns(orgId: string): Promise<VerifyDnsResponse> {
    return this.#http.post<VerifyDnsResponse>(
      `/v1/registry/orgs/${encodeURIComponent(orgId)}/verify-dns`,
      {},
      NO_RETRY,
    );
  }
}
