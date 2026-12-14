import { useState, useEffect, type FormEvent } from 'react';
import { listDomains, createDomain, verifyDomain, deleteDomain } from '../../api/domains';
import type { Domain } from '../../api/types';
import { ApiError } from '../../api/client';
import { useToast } from '../../store/toast';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Table } from '../../components/ui/Table';
import { Spinner } from '../../components/ui/Spinner';
import { EmptyState } from '../../components/ui/EmptyState';
import { Badge } from '../../components/ui/Badge';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { CopyButton } from '../../components/ui/CopyButton';
import { formatDate } from '../../lib/format';

export function DomainList() {
  const [domains, setDomains] = useState<Domain[]>([]);
  const [loading, setLoading] = useState(true);
  const [newDomain, setNewDomain] = useState('');
  const [creating, setCreating] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Domain | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [createdInstructions, setCreatedInstructions] = useState<{ domain: string; instructions: string; token?: string } | null>(null);
  const { show } = useToast();

  useEffect(() => {
    let active = true;
    listDomains()
      .then((list) => { if (active) setDomains(list ?? []); })
      .catch(() => { if (active) show('Failed to load domains', 'error'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [show]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const trimmed = newDomain.trim().toLowerCase();
    if (!trimmed) return;
    setCreating(true);
    try {
      const created = await createDomain(trimmed);
      setDomains((prev) => [created, ...prev]);
      setNewDomain('');
      setCreatedInstructions({
        domain: created.domain,
        instructions: created.instructions
          ?? (created.verificationToken
            ? `Add a TXT record at _grantex.${created.domain} with value "${created.verificationToken}"`
            : `Add the DNS verification TXT record for ${created.domain}`),
        token: created.verificationToken,
      });
      show('Domain added. Complete DNS verification to activate.', 'success');
    } catch (err) {
      show(err instanceof ApiError ? err.message : 'Failed to add domain', 'error');
    } finally {
      setCreating(false);
    }
  }

  async function handleVerify(domain: Domain) {
    setVerifyingId(domain.id);
    try {
      const res = await verifyDomain(domain.id);
      if (res.verified) {
        setDomains((prev) =>
          prev.map((d) => (d.id === domain.id ? { ...d, verified: true, verifiedAt: new Date().toISOString() } : d)),
        );
        show('Domain verified', 'success');
      } else {
        show('DNS TXT record not found yet. Check DNS propagation and retry.', 'error');
      }
    } catch (err) {
      show(err instanceof ApiError ? err.message : 'Failed to verify domain', 'error');
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDomain(deleteTarget.id);
      setDomains((prev) => prev.filter((d) => d.id !== deleteTarget.id));
      show('Domain deleted', 'success');
    } catch (err) {
      show(err instanceof ApiError ? err.message : 'Failed to delete domain', 'error');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }

  if (loading) return <Spinner />;

  return (
    <div>
      <h1 className="text-xl font-semibold text-gx-text mb-6">Custom Domains</h1>

      <Card className="mb-6">
        <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-3 items-end">
          <div className="flex-1 w-full">
            <Input
              id="custom-domain"
              label="Add Custom Domain"
              placeholder="auth.example.com"
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
            />
          </div>
          <Button type="submit" size="sm" disabled={creating || !newDomain.trim()}>
            {creating ? 'Adding...' : 'Add Domain'}
          </Button>
        </form>

        {createdInstructions && (
          <div className="mt-4 p-3 rounded-md border border-gx-accent/30 bg-gx-accent/10 text-xs space-y-1">
            <p className="font-medium text-gx-text">
              DNS Verification for <span className="font-mono">{createdInstructions.domain}</span>
            </p>
            <p className="text-gx-muted">{createdInstructions.instructions}</p>
            {createdInstructions.token && (
              <div className="flex items-center gap-2 pt-1">
                <code className="font-mono text-gx-accent2 break-all">{createdInstructions.token}</code>
                <CopyButton text={createdInstructions.token} />
              </div>
            )}
          </div>
        )}
      </Card>

      <Card className="p-0">
        {domains.length === 0 ? (
          <EmptyState title="No custom domains" description="Add a custom domain to get started." />
        ) : (
          <div className="p-4">
            <Table
              data={domains}
              rowKey={(d) => d.id}
              columns={[
                {
                  key: 'domain',
                  header: 'Domain',
                  render: (d) => <span className="font-mono text-sm text-gx-text">{d.domain}</span>,
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (d) =>
                    d.verified ? (
                      <Badge variant="success">Verified</Badge>
                    ) : (
                      <Badge variant="warning">Pending</Badge>
                    ),
                },
                {
                  key: 'createdAt',
                  header: 'Created',
                  render: (d) => <span className="text-gx-muted text-sm">{formatDate(d.createdAt)}</span>,
                },
                {
                  key: 'actions',
                  header: '',
                  className: 'text-right',
                  render: (d) => (
                    <div className="flex items-center justify-end gap-2">
                      {!d.verified && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={verifyingId === d.id}
                          onClick={() => void handleVerify(d)}
                        >
                          {verifyingId === d.id ? 'Verifying...' : 'Verify'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDeleteTarget(d)}
                      >
                        Delete
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete Custom Domain"
        message={`Remove custom domain "${deleteTarget?.domain ?? ''}"?`}
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
