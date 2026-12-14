import { api } from './client';

export interface VerifiableCredentialRecord {
  id: string;
  grantId: string;
  developerId: string;
  principalId: string;
  agentDid: string;
  credentialType: string;
  format: string;
  credentialJwt: string;
  status: string;
  statusListIdx?: number | null;
  issuedAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export async function listCredentials(params?: {
  grantId?: string;
  principalId?: string;
  status?: string;
}): Promise<VerifiableCredentialRecord[]> {
  const query = new URLSearchParams();
  if (params?.grantId) query.set('grantId', params.grantId);
  if (params?.principalId) query.set('principalId', params.principalId);
  if (params?.status) query.set('status', params.status);
  const qs = query.toString();
  const res = await api.get<{ credentials: VerifiableCredentialRecord[] }>(`/v1/credentials${qs ? '?' + qs : ''}`);
  return res.credentials ?? [];
}

export async function getCredential(id: string): Promise<VerifiableCredentialRecord> {
  return api.get<VerifiableCredentialRecord>(`/v1/credentials/${encodeURIComponent(id)}`);
}
