import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EnforceLog } from '../enforce/EnforceLog';

const mockListEnforceLogs = vi.fn();
const mockShow = vi.fn();

vi.mock('../../api/enforce-log', () => ({
  listEnforceLogs: (...a: unknown[]) => mockListEnforceLogs(...a),
}));
vi.mock('../../store/toast', () => ({ useToast: () => ({ show: mockShow }) }));

const sampleEntries = [
  {
    id: 'enf_001',
    timestamp: '2026-04-03T10:23:41Z',
    agentId: 'ag_finance_01',
    agentDid: 'did:grantex:ag_finance_01',
    connector: 'quickbooks',
    tool: 'get_invoice',
    permission: 'read',
    scopes: ['finance:read'],
    result: 'allowed' as const,
    reason: 'Scope finance:read covers read permission',
    grantId: 'grnt_01',
  },
  {
    id: 'enf_002',
    timestamp: '2026-04-03T10:24:02Z',
    agentId: 'ag_finance_01',
    agentDid: 'did:grantex:ag_finance_01',
    connector: 'stripe',
    tool: 'run_payment',
    permission: 'admin',
    scopes: ['finance:read'],
    result: 'denied' as const,
    reason: 'admin permission requires finance:admin scope',
    grantId: 'grnt_01',
  },
];

function r() {
  return render(<EnforceLog />);
}

describe('EnforceLog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListEnforceLogs.mockResolvedValue({
      entries: sampleEntries,
      total: sampleEntries.length,
      page: 1,
      pageSize: 500,
    });
  });

  it('renders heading "Enforce Audit Log"', async () => {
    r();
    await waitFor(() => expect(screen.getByText('Enforce Audit Log')).toBeInTheDocument());
  });

  it('renders stats bar from live tenant audit entries', async () => {
    r();
    await waitFor(() => expect(screen.getByText('Total Calls')).toBeInTheDocument());
    expect(screen.getAllByText('Allowed').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Denied').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Denial Rate')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('50.0%')).toBeInTheDocument();
  });

  it('renders table with loaded audit entries', async () => {
    r();
    await waitFor(() => expect(screen.getByText('get_invoice')).toBeInTheDocument());
    expect(screen.getByText('Timestamp')).toBeInTheDocument();
    expect(screen.getByText('Agent')).toBeInTheDocument();
    expect(screen.getByText('Connector')).toBeInTheDocument();
    expect(screen.getByText('Tool')).toBeInTheDocument();
    expect(screen.getByText('Permission')).toBeInTheDocument();
    expect(screen.getByText('Result')).toBeInTheDocument();
    expect(screen.getByText('Reason')).toBeInTheDocument();
    expect(screen.getAllByText('ag_finance_01').length).toBe(2);
    expect(screen.getByText('ALLOWED')).toBeInTheDocument();
    expect(screen.getByText('DENIED')).toBeInTheDocument();
  });

  it('"Denied" filter shows only denied rows', async () => {
    const user = userEvent.setup();
    r();
    await waitFor(() => expect(screen.getByText('get_invoice')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Denied' }));
    expect(screen.getAllByText('DENIED').length).toBe(1);
    expect(screen.queryByText('ALLOWED')).not.toBeInTheDocument();
    expect(screen.getByText('100.0%')).toBeInTheDocument();
  });

  it('empty state when no data matches filter', async () => {
    const user = userEvent.setup();
    r();
    await waitFor(() => expect(screen.getByText('get_invoice')).toBeInTheDocument());
    const input = screen.getByPlaceholderText('Search agent...');
    await user.type(input, 'zzz_nonexistent_agent');
    expect(screen.getByText('No enforce events')).toBeInTheDocument();
    expect(screen.getByText(/No enforcement events match the current filters/)).toBeInTheDocument();
  });

  it('shows honest empty state without fabricated demo entries when tenant has no audit logs', async () => {
    mockListEnforceLogs.mockResolvedValue({ entries: [], total: 0, page: 1, pageSize: 500 });
    r();
    await waitFor(() => expect(screen.getByText('No enforce events')).toBeInTheDocument());
    expect(screen.queryByText('agent:finance-bot')).not.toBeInTheDocument();
  });

  it('note about client-side enforcement is visible', async () => {
    r();
    await waitFor(() => {
      expect(screen.getByText(/Scope enforcement runs client-side in the SDK/)).toBeInTheDocument();
    });
  });
});
