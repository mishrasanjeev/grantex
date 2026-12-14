import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { getAgent, deleteAgent, updateAgent } from '../../api/agents';
import { ApiError } from '../../api/client';
import { listGrants } from '../../api/grants';
import type { Agent, Grant } from '../../api/types';
import { useToast } from '../../store/toast';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Spinner } from '../../components/ui/Spinner';
import { CopyButton } from '../../components/ui/CopyButton';
import { ScopePills } from '../../components/ui/ScopePills';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Table } from '../../components/ui/Table';
import { formatDate, formatDateTime, truncateId } from '../../lib/format';

export function AgentDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { show } = useToast();

  const [agent, setAgent] = useState<Agent | null>(null);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [loading, setLoading] = useState(true);
  const [showDelete, setShowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);

  useEffect(() => {
    if (!id) return;
    let active = true;
    Promise.all([
      getAgent(id),
      listGrants({ agentId: id }).catch(() => []),
    ])
      .then(([a, g]) => {
        if (!active) return;
        setAgent(a);
        setGrants(g);
      })
      .catch(() => {
        if (!active) return;
        show('Agent not found', 'error');
        navigate('/dashboard/agents');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, show, navigate]);

  async function handleDelete() {
    if (!id) return;
    setDeleting(true);
    try {
      await deleteAgent(id);
      show('Agent deleted', 'success');
      navigate('/dashboard/agents');
    } catch (err) {
      show(err instanceof ApiError ? err.message : 'Failed to delete agent', 'error');
    } finally {
      setDeleting(false);
      setShowDelete(false);
    }
  }

  async function toggleStatus() {
    if (!id || !agent || agent.status === 'retired') return;
    setTogglingStatus(true);
    const newStatus = agent.status === 'active' ? 'suspended' : 'active';
    try {
      const updated = await updateAgent(id, { status: newStatus });
      setAgent(updated);
      show(`Agent ${newStatus}`, 'success');
    } catch (err) {
      show(err instanceof ApiError ? err.message : 'Failed to update status', 'error');
    } finally {
      setTogglingStatus(false);
    }
  }

  if (loading || !agent) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }

  const statusBadgeVariant =
    agent.status === 'active'
      ? 'success'
      : agent.status === 'retired'
        ? 'danger'
        : agent.status === 'draft'
          ? 'default'
          : 'warning';

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <Link to="/dashboard/agents" className="text-xs text-gx-muted hover:text-gx-text transition-colors">
            &larr; Agents
          </Link>
          <h1 className="text-xl font-semibold text-gx-text mt-1">{agent.name}</h1>
        </div>
        <div className="flex items-center gap-2">
          {agent.status !== 'retired' && (
            <Button
              variant="secondary"
              size="sm"
              onClick={toggleStatus}
              disabled={togglingStatus}
            >
              {agent.status === 'active' ? 'Suspend' : 'Activate'}
            </Button>
          )}
          <Link to={`/dashboard/agents/${agent.agentId}/edit`}>
            <Button variant="secondary" size="sm">Edit</Button>
          </Link>
          <Button variant="danger" size="sm" onClick={() => setShowDelete(true)}>
            Delete
          </Button>
        </div>
      </div>

      {/* Agent details */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <Card>
          <h2 className="text-xs font-medium text-gx-muted mb-4">Details</h2>
          <dl className="space-y-3">
            <div>
              <dt className="text-xs text-gx-muted">Agent ID</dt>
              <dd className="flex items-center gap-2 mt-0.5">
                <code className="text-sm font-mono text-gx-accent2">{agent.agentId}</code>
                <CopyButton text={agent.agentId} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gx-muted">DID</dt>
              <dd className="flex items-center gap-2 mt-0.5">
                <code className="text-sm font-mono text-gx-text">{agent.did}</code>
                <CopyButton text={agent.did} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gx-muted">Status</dt>
              <dd className="mt-0.5">
                <Badge variant={statusBadgeVariant}>
                  {agent.status}
                </Badge>
              </dd>
            </div>
            {agent.description && (
              <div>
                <dt className="text-xs text-gx-muted">Description</dt>
                <dd className="text-sm text-gx-text mt-0.5">{agent.description}</dd>
              </div>
            )}
          </dl>
        </Card>

        <Card>
          <h2 className="text-xs font-medium text-gx-muted mb-4">Metadata</h2>
          <dl className="space-y-3">
            <div>
              <dt className="text-xs text-gx-muted">Scopes</dt>
              <dd className="mt-1">
                <ScopePills scopes={agent.scopes} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gx-muted">Redirect URIs</dt>
              <dd className="mt-1">
                {agent.redirectUris?.length ? (
                  <ul className="space-y-1">
                    {agent.redirectUris.map((uri) => (
                      <li key={uri} className="flex items-center gap-2 min-w-0">
                        <code className="text-xs font-mono text-gx-text break-all">{uri}</code>
                        <CopyButton text={uri} />
                      </li>
                    ))}
                  </ul>
                ) : <span className="text-sm text-gx-muted">None registered</span>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gx-muted">Created</dt>
              <dd className="text-sm text-gx-text mt-0.5">{formatDateTime(agent.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gx-muted">Last Updated</dt>
              <dd className="text-sm text-gx-text mt-0.5">{formatDateTime(agent.updatedAt)}</dd>
            </div>
          </dl>
        </Card>
      </div>

      {/* Scope enforcement — permission breakdown */}
      {agent.scopes.length > 0 && (
        <Card className="mb-6">
          <h2 className="text-sm font-semibold text-gx-text mb-4">Scope Enforcement</h2>
          <p className="text-xs text-gx-muted mb-3">
            Permission levels derived from this agent's scopes. Tools at or below the granted level are allowed.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gx-border">
                  <th className="text-left py-2 pr-4 text-xs font-medium text-gx-muted">Scope</th>
                  <th className="text-left py-2 pr-4 text-xs font-medium text-gx-muted">Connector</th>
                  <th className="text-left py-2 pr-4 text-xs font-medium text-gx-muted">Permission</th>
                  <th className="text-left py-2 pr-4 text-xs font-medium text-gx-muted">Allows</th>
                </tr>
              </thead>
              <tbody>
                {agent.scopes.map((scope) => {
                  const parts = scope.split(':');
                  const connector = parts[1] ?? '—';
                  const perm = parts[2] ?? 'read';
                  const permColor = perm === 'admin' ? 'text-purple-400' : perm === 'delete' ? 'text-gx-danger' : perm === 'write' ? 'text-gx-warning' : 'text-gx-accent';
                  const allows = perm === 'admin' ? 'READ, WRITE, DELETE, ADMIN' : perm === 'delete' ? 'READ, WRITE, DELETE' : perm === 'write' ? 'READ, WRITE' : 'READ only';
                  return (
                    <tr key={scope} className="border-b border-gx-border/50 last:border-0">
                      <td className="py-2.5 pr-4 font-mono text-xs text-gx-accent2">{scope}</td>
                      <td className="py-2.5 pr-4 text-xs text-gx-text">{connector}</td>
                      <td className="py-2.5 pr-4">
                        <span className={`text-xs font-semibold uppercase ${permColor}`}>{perm}</span>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-gx-muted">{allows}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Sample tool-level breakdown for known connectors */}
          <h3 className="text-xs font-medium text-gx-muted mt-6 mb-3">Tool-Level Access (based on permission hierarchy)</h3>
          <div className="space-y-3">
            {agent.scopes.map((scope) => {
              const parts = scope.split(':');
              const connector = parts[1] ?? '';
              const grantedPerm = parts[2] ?? 'read';
              const levels = ['read', 'write', 'delete', 'admin'];
              const grantedIdx = levels.indexOf(grantedPerm);
              // Sample tools for this connector
              const sampleTools: Record<string, {name: string; perm: string}[]> = {
                salesforce: [{name:'query',perm:'read'},{name:'create_lead',perm:'write'},{name:'delete_contact',perm:'delete'}],
                hubspot: [{name:'list_contacts',perm:'read'},{name:'create_deal',perm:'write'}],
                jira: [{name:'search_issues',perm:'read'},{name:'create_issue',perm:'write'},{name:'transition_issue',perm:'write'}],
                stripe: [{name:'list_charges',perm:'read'},{name:'create_payment_intent',perm:'write'},{name:'create_refund',perm:'write'}],
                s3: [{name:'list_objects',perm:'read'},{name:'upload_document',perm:'write'},{name:'delete_object',perm:'delete'}],
              };
              const tools = sampleTools[connector];
              if (!tools) return null;
              return (
                <div key={scope} className="bg-gx-bg rounded-lg p-3">
                  <div className="text-xs font-mono text-gx-accent2 mb-2">{connector} (granted: {grantedPerm})</div>
                  <div className="flex flex-wrap gap-2">
                    {tools.map(t => {
                      const toolIdx = levels.indexOf(t.perm);
                      const allowed = toolIdx <= grantedIdx;
                      return (
                        <span key={t.name} className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-mono ${allowed ? 'bg-gx-accent/10 text-gx-accent' : 'bg-gx-danger/10 text-gx-danger line-through'}`}>
                          {allowed ? '\u2713' : '\u2717'} {t.name}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Associated grants */}
      <Card>
        <h2 className="text-sm font-semibold text-gx-text mb-4">
          Grants ({grants.length})
        </h2>
        {grants.length === 0 ? (
          <p className="text-sm text-gx-muted py-4 text-center">No grants for this agent</p>
        ) : (
          <Table
            data={grants}
            rowKey={(g) => g.grantId}
            onRowClick={(g) => navigate(`/dashboard/grants/${g.grantId}`)}
            columns={[
              {
                key: 'id',
                header: 'Grant ID',
                render: (g) => (
                  <span className="font-mono text-xs text-gx-accent2">
                    {truncateId(g.grantId)}
                  </span>
                ),
              },
              {
                key: 'principal',
                header: 'Principal',
                render: (g) => (
                  <span className="text-gx-muted text-xs">{g.principalId}</span>
                ),
              },
              {
                key: 'scopes',
                header: 'Scopes',
                render: (g) => <ScopePills scopes={g.scopes} />,
              },
              {
                key: 'status',
                header: 'Status',
                render: (g) => (
                  <Badge
                    variant={
                      g.status === 'active' ? 'success' : g.status === 'revoked' ? 'danger' : 'default'
                    }
                  >
                    {g.status}
                  </Badge>
                ),
              },
              {
                key: 'issued',
                header: 'Issued',
                render: (g) => (
                  <span className="text-gx-muted text-xs">{formatDate(g.issuedAt)}</span>
                ),
              },
            ]}
          />
        )}
      </Card>

      <ConfirmDialog
        open={showDelete}
        onClose={() => setShowDelete(false)}
        onConfirm={handleDelete}
        title="Delete Agent"
        message={`Are you sure you want to delete "${agent.name}"? This action cannot be undone.`}
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
