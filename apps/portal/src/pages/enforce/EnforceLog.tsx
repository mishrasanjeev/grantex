import { useState, useMemo, useEffect, useCallback } from 'react';
import { listEnforceLogs, type EnforceLogEntry } from '../../api/enforce-log';
import { useToast } from '../../store/toast';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Spinner } from '../../components/ui/Spinner';
import { EmptyState } from '../../components/ui/EmptyState';
import { cn } from '../../lib/cn';

const PAGE_SIZE = 50;

const RESULT_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'allowed', label: 'Allowed' },
  { value: 'denied', label: 'Denied' },
];

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function EnforceLog() {
  const [entries, setEntries] = useState<EnforceLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState('all');
  const [connector, setConnector] = useState('all');
  const [agentSearch, setAgentSearch] = useState('');
  const [page, setPage] = useState(0);
  const { show } = useToast();

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listEnforceLogs({ page: 1, pageSize: 500 });
      setEntries(res.entries);
    } catch {
      setError('Failed to load enforcement audit entries.');
      show('Failed to load enforce audit log', 'error');
    } finally {
      setLoading(false);
    }
  }, [show]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    listEnforceLogs({ page: 1, pageSize: 500 })
      .then((res) => {
        if (active) setEntries(res.entries);
      })
      .catch(() => {
        if (active) {
          setError('Failed to load enforcement audit entries.');
          show('Failed to load enforce audit log', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [show]);

  const connectorOptions = useMemo(
    () => [
      { value: 'all', label: 'All connectors' },
      ...Array.from(new Set(entries.map((e) => e.connector)))
        .sort()
        .map((c) => ({ value: c, label: c })),
    ],
    [entries],
  );

  const filtered = useMemo(() => {
    let list = entries;
    if (resultFilter !== 'all') {
      list = list.filter((e) => e.result === resultFilter);
    }
    if (connector !== 'all') {
      list = list.filter((e) => e.connector === connector);
    }
    if (agentSearch.trim()) {
      const q = agentSearch.toLowerCase();
      list = list.filter((e) => e.agentId.toLowerCase().includes(q) || e.agentDid.toLowerCase().includes(q));
    }
    return list;
  }, [entries, resultFilter, connector, agentSearch]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const allowedCount = filtered.filter((e) => e.result === 'allowed').length;
  const deniedCount = filtered.filter((e) => e.result === 'denied').length;
  const denialRate = filtered.length > 0 ? ((deniedCount / filtered.length) * 100).toFixed(1) : '0.0';

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-xl font-semibold text-gx-text">Enforce Audit Log</h1>
          <p className="text-sm text-gx-muted mt-1">
            Scope enforcement runs client-side in the SDK. Events logged via audit.log() appear here from your tenant audit trail.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadLogs()}>
          Refresh
        </Button>
      </div>

      {error && (
        <Card className="mb-5 border-gx-danger/40">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-gx-danger">{error}</p>
            <Button variant="secondary" size="sm" onClick={() => void loadLogs()}>
              Retry
            </Button>
          </div>
        </Card>
      )}

      {/* Filter row */}
      <div className="flex flex-col sm:flex-row gap-3 mb-5">
        <div className="flex gap-1.5 items-center">
          {RESULT_FILTERS.map((f) => (
            <button
              key={f.value}
              onClick={() => { setResultFilter(f.value); setPage(0); }}
              className={cn(
                'px-3 py-1.5 text-xs rounded-full font-medium transition-colors border',
                resultFilter === f.value
                  ? 'bg-gx-accent/15 text-gx-accent border-gx-accent/30'
                  : 'bg-gx-surface text-gx-muted border-gx-border hover:text-gx-text hover:border-gx-accent/30',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="sm:w-48">
          <Select
            options={connectorOptions}
            value={connector}
            onChange={(e) => { setConnector(e.target.value); setPage(0); }}
          />
        </div>
        <div className="sm:w-56">
          <Input
            placeholder="Search agent..."
            value={agentSearch}
            onChange={(e) => { setAgentSearch(e.target.value); setPage(0); }}
          />
        </div>
      </div>

      {/* Stats bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-5">
        <Card>
          <p className="text-sm text-gx-muted">Total Calls</p>
          <p className="text-2xl font-semibold text-gx-text mt-1">{filtered.length}</p>
        </Card>
        <Card>
          <p className="text-sm text-gx-muted">Allowed</p>
          <p className="text-2xl font-semibold text-gx-accent mt-1">{allowedCount}</p>
        </Card>
        <Card>
          <p className="text-sm text-gx-muted">Denied</p>
          <p className="text-2xl font-semibold text-gx-danger mt-1">{deniedCount}</p>
        </Card>
        <Card>
          <p className="text-sm text-gx-muted">Denial Rate</p>
          <p className="text-2xl font-semibold text-gx-warning mt-1">{denialRate}%</p>
        </Card>
      </div>

      {/* Table */}
      <Card className="p-0">
        {paged.length === 0 ? (
          <EmptyState
            title="No enforce events"
            description="No enforcement events match the current filters. Record enforcement checks with audit.log() in your application to inspect them here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gx-border">
                  <th className="text-left py-2.5 px-4 text-xs font-medium text-gx-muted">Timestamp</th>
                  <th className="text-left py-2.5 px-4 text-xs font-medium text-gx-muted">Agent</th>
                  <th className="text-left py-2.5 px-4 text-xs font-medium text-gx-muted">Connector</th>
                  <th className="text-left py-2.5 px-4 text-xs font-medium text-gx-muted">Tool</th>
                  <th className="text-left py-2.5 px-4 text-xs font-medium text-gx-muted">Permission</th>
                  <th className="text-left py-2.5 px-4 text-xs font-medium text-gx-muted">Result</th>
                  <th className="text-left py-2.5 px-4 text-xs font-medium text-gx-muted">Reason</th>
                </tr>
              </thead>
              <tbody>
                {paged.map((entry) => (
                  <tr key={entry.id} className="border-b border-gx-border/50 last:border-0">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="font-mono text-xs text-gx-muted">{formatTimestamp(entry.timestamp)}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-mono text-xs text-gx-text">{entry.agentId}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-mono text-xs text-gx-text">{entry.connector}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-mono text-xs text-gx-accent">{entry.tool}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-xs text-gx-muted uppercase">{entry.permission}</span>
                    </td>
                    <td className="py-3 px-4">
                      <Badge variant={entry.result === 'allowed' ? 'success' : 'danger'}>
                        {entry.result === 'allowed' ? 'ALLOWED' : 'DENIED'}
                      </Badge>
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-xs text-gx-muted">{entry.reason}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gx-border">
            <span className="text-xs text-gx-muted">
              Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, filtered.length)} of {filtered.length}
            </span>
            <div className="flex gap-2">
              <button
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1 text-xs rounded-md font-medium transition-colors bg-gx-surface border border-gx-border text-gx-muted hover:text-gx-text disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Previous
              </button>
              <button
                disabled={page >= totalPages - 1}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 text-xs rounded-md font-medium transition-colors bg-gx-surface border border-gx-border text-gx-muted hover:text-gx-text disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
