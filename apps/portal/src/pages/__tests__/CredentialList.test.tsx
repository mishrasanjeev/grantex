import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { CredentialList } from '../credentials/CredentialList';

const mockListCredentials = vi.fn();
const mockShow = vi.fn();

vi.mock('../../api/credentials', () => ({
  listCredentials: (...a: unknown[]) => mockListCredentials(...a),
}));
vi.mock('../../store/toast', () => ({ useToast: () => ({ show: mockShow }) }));

const sampleCredentials = [
  {
    id: 'vc_01ABC',
    grantId: 'grnt_01XYZ',
    developerId: 'dev_1',
    principalId: 'user_alice',
    agentDid: 'did:grantex:ag_01',
    credentialType: 'AgentGrantCredential',
    format: 'jwt_vc',
    credentialJwt: 'eyJhbGciOiJFZERTQSJ9.payload.sig',
    status: 'active',
    issuedAt: '2026-04-01T00:00:00Z',
    expiresAt: '2026-05-01T00:00:00Z',
    revokedAt: null,
  },
];

describe('CredentialList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListCredentials.mockResolvedValue([]);
  });

  it('renders page title', async () => {
    render(<CredentialList />);
    await waitFor(() => expect(screen.getByText('Credentials')).toBeInTheDocument());
  });

  it('shows empty state when no credentials exist', async () => {
    render(<CredentialList />);
    await waitFor(() => expect(screen.getByText('No credentials')).toBeInTheDocument());
    expect(screen.getByText(/Verifiable Credentials/)).toBeInTheDocument();
  });

  it('renders issued verifiable credentials from backend API', async () => {
    mockListCredentials.mockResolvedValue(sampleCredentials);
    render(<CredentialList />);
    await waitFor(() => expect(screen.getByText('AgentGrantCredential')).toBeInTheDocument());
    expect(screen.getByText('jwt_vc')).toBeInTheDocument();
    expect(screen.getByText('user_alice')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
  });

  it('shows error banner on API failure', async () => {
    mockListCredentials.mockRejectedValue(new Error('network error'));
    render(<CredentialList />);
    await waitFor(() => expect(screen.getByText('Failed to load verifiable credentials.')).toBeInTheDocument());
    expect(mockShow).toHaveBeenCalledWith('Failed to load credentials', 'error');
  });
});
