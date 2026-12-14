import { useState, useEffect, useCallback } from 'react';
import { listCredentials, type VerifiableCredentialRecord } from '../../api/credentials';
import { useToast } from '../../store/toast';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Table } from '../../components/ui/Table';
import { Spinner } from '../../components/ui/Spinner';
import { EmptyState } from '../../components/ui/EmptyState';
import { CopyButton } from '../../components/ui/CopyButton';
import { formatDate, truncateId } from '../../lib/format';

const STATUS_OPTIONS = ['all', 'active', 'revoked', 'expired'] as const;

export function CredentialList() {
  const [credentials, setCredentials] = useState<VerifiableCredentialRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [grantFilter, setGrantFilter] = useState('');
  const { show } = useToast();

  const loadCredentials = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listCredentials({
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(grantFilter.trim() ? { grantId: grantFilter.trim() } : {}),
      });
      setCredentials(data);
    } catch {
      setError('Failed to load verifiable credentials.');
      show('Failed to load credentials', 'error');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, grantFilter, show]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    listCredentials({
      ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
      ...(grantFilter.trim() ? { grantId: grantFilter.trim() } : {}),
    })
      .then((data) => { if (active) setCredentials(data); })
      .catch(() => {
        if (active) {
          setError('Failed to load verifiable credentials.');
          show('Failed to load credentials', 'error');
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [statusFilter, grantFilter, show]);

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
        <h1 className="text-xl font-semibold text-gx-text">Credentials</h1>
        <div className="flex items-center gap-1">
          {STATUS_OPTIONS.map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                statusFilter === status
                  ? 'bg-gx-accent/15 text-gx-accent'
                  : 'text-gx-muted hover:text-gx-text hover:bg-gx-bg'
              }`}
            >
              {status === 'all' ? 'All' : status.charAt(0).toUpperCase() + status.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-3 mb-4">
        <div className="sm:w-64">
          <Input
            placeholder="Filter by grant ID..."
            value={grantFilter}
            onChange={(e) => setGrantFilter(e.target.value)}
          />
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadCredentials()}>
          Refresh
        </Button>
      </div>

      {error && (
        <Card className="mb-4 border-gx-danger/40">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-gx-danger">{error}</p>
            <Button variant="secondary" size="sm" onClick={() => void loadCredentials()}>
              Retry
            </Button>
          </div>
        </Card>
      )}

      <Card className="p-0">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Spinner className="h-8 w-8" />
          </div>
        ) : credentials.length === 0 ? (
          <EmptyState
            title="No credentials"
            description="Issued W3C Verifiable Credentials and SD-JWT credentials for your grants will appear here."
          />
        ) : (
          <div className="p-4">
            <Table
              data={credentials}
              rowKey={(c) => c.id}
              columns={[
                {
                  key: 'id',
                  header: 'Credential ID',
                  render: (c) => (
                    <span className="font-mono text-xs text-gx-accent2">{truncateId(c.id)}</span>
                  ),
                },
                {
                  key: 'type',
                  header: 'Type',
                  render: (c) => (
                    <span className="text-xs text-gx-text">{c.credentialType}</span>
                  ),
                },
                {
                  key: 'format',
                  header: 'Format',
                  render: (c) => <Badge>{c.format}</Badge>,
                },
                {
                  key: 'grantId',
                  header: 'Grant',
                  render: (c) => (
                    <span className="font-mono text-xs text-gx-muted">{truncateId(c.grantId)}</span>
                  ),
                },
                {
                  key: 'principal',
                  header: 'Principal',
                  render: (c) => (
                    <span className="text-xs text-gx-muted">{c.principalId}</span>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (c) => (
                    <Badge
                      variant={
                        c.status === 'active'
                          ? 'success'
                          : c.status === 'revoked'
                            ? 'danger'
                            : 'default'
                      }
                    >
                      {c.status}
                    </Badge>
                  ),
                },
                {
                  key: 'issuedAt',
                  header: 'Issued',
                  render: (c) => (
                    <span className="text-xs text-gx-muted">{formatDate(c.issuedAt)}</span>
                  ),
                },
                {
                  key: 'actions',
                  header: '',
                  className: 'text-right',
                  render: (c) => (c.credentialJwt ? <CopyButton text={c.credentialJwt} /> : null),
                },
              ]}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
