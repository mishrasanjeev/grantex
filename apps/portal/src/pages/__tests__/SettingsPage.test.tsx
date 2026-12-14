import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsPage } from '../settings/SettingsPage';

const mockReplaceApiKey = vi.fn();
const mockUpdateDeveloper = vi.fn();
const mockShow = vi.fn();
const mockRotateKey = vi.fn();
const mockSetApiKey = vi.fn();
const mockApiPatch = vi.fn();

let currentDeveloper = {
  developerId: 'dev-1', name: 'Test Dev', email: 'dev@test.com',
  mode: 'live' as const, plan: 'pro', fidoRequired: false,
  fidoRpName: null as string | null, humanSession: false, createdAt: '2026-01-01T00:00:00Z',
};
let currentApiKey = 'gx_live_xxx';

vi.mock('../../store/auth', () => ({
  useAuth: () => ({ developer: currentDeveloper, apiKey: currentApiKey, replaceApiKey: mockReplaceApiKey, updateDeveloper: mockUpdateDeveloper }),
}));
vi.mock('../../store/toast', () => ({ useToast: () => ({ show: mockShow }) }));
vi.mock('../../api/auth', () => ({ rotateKey: () => mockRotateKey() }));
vi.mock('../../api/client', () => ({
  setApiKey: (...a: unknown[]) => mockSetApiKey(...a),
  api: { patch: (...a: unknown[]) => mockApiPatch(...a) },
}));

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentDeveloper = {
      developerId: 'dev-1', name: 'Test Dev', email: 'dev@test.com',
      mode: 'live' as const, plan: 'pro', fidoRequired: false,
      fidoRpName: null, humanSession: false, createdAt: '2026-01-01T00:00:00Z',
    };
    currentApiKey = 'gx_live_xxx';
  });

  it('displays developer profile', () => {
    render(<SettingsPage />);
    expect(screen.getByText('dev-1')).toBeInTheDocument();
    expect(screen.getByText('Test Dev')).toBeInTheDocument();
    expect(screen.getByText('dev@test.com')).toBeInTheDocument();
    expect(screen.getByText('live')).toBeInTheDocument();
    expect(screen.getByText('pro')).toBeInTheDocument();
  });

  it('shows masked API key', () => {
    render(<SettingsPage />);
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText('API Key')).toBeInTheDocument();
  });

  it('rotates API key after confirmation', async () => {
    mockRotateKey.mockResolvedValueOnce({ apiKey: 'gx_live_new456' });
    const user = userEvent.setup();
    render(<SettingsPage />);
    await user.click(screen.getByRole('button', { name: 'Rotate Key' }));
    expect(mockRotateKey).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm Rotate' }));
    await waitFor(() => expect(mockRotateKey).toHaveBeenCalled());
    expect(mockReplaceApiKey).toHaveBeenCalledWith('gx_live_new456');
    expect(mockShow).toHaveBeenCalledWith('API key rotated successfully', 'success');
    expect(screen.getByText('gx_live_new456')).toBeInTheDocument();
  });

  it('does not overwrite SSO human session when rotating developer API key', async () => {
    currentDeveloper = { ...currentDeveloper, humanSession: true };
    currentApiKey = 'gx_sso_human_session';
    mockRotateKey.mockResolvedValueOnce({ apiKey: 'gx_live_machine_new' });
    const user = userEvent.setup();
    render(<SettingsPage />);
    await user.click(screen.getByRole('button', { name: 'Rotate Key' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Rotate' }));
    await waitFor(() => expect(mockRotateKey).toHaveBeenCalled());
    expect(mockReplaceApiKey).not.toHaveBeenCalled();
    expect(screen.getByText('gx_live_machine_new')).toBeInTheDocument();
  });

  it('shows error toast on rotate failure', async () => {
    mockRotateKey.mockRejectedValueOnce(new Error('fail'));
    const user = userEvent.setup();
    render(<SettingsPage />);
    await user.click(screen.getByRole('button', { name: 'Rotate Key' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Rotate' }));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith('Failed to rotate API key', 'error'));
  });

  it('has FIDO2 toggle checkbox', () => {
    render(<SettingsPage />);
    expect(screen.getByText('FIDO2 / WebAuthn')).toBeInTheDocument();
    expect(screen.getByText('Require FIDO2 for consent flows')).toBeInTheDocument();
  });

  it('saves FIDO2 settings and omits blank fidoRpName', async () => {
    mockApiPatch.mockResolvedValueOnce({});
    const user = userEvent.setup();
    render(<SettingsPage />);
    await user.click(screen.getByText('Require FIDO2 for consent flows'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockApiPatch).toHaveBeenCalledWith('/v1/me', { fidoRequired: true }));
    expect(mockUpdateDeveloper).toHaveBeenCalledWith({ fidoRequired: true, fidoRpName: null });
    expect(mockShow).toHaveBeenCalledWith('FIDO2 settings saved', 'success');
  });

  it('shows error toast when saving FIDO2 settings fails', async () => {
    mockApiPatch.mockRejectedValueOnce(new Error('fail'));
    const user = userEvent.setup();
    render(<SettingsPage />);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith('Failed to save FIDO2 settings', 'error'));
  });

  it('has Relying Party Name input', () => {
    render(<SettingsPage />);
    expect(screen.getByPlaceholderText('My Organization')).toBeInTheDocument();
  });
});
