import { useState, useEffect } from 'react';
import {
  listSsoConnections,
  createSsoConnection,
  deleteSsoConnection,
  testSsoConnection,
  getSsoEnforcement,
  setSsoEnforcement,
  type SsoConnection,
  type CreateConnectionData,
} from '../../api/sso';
import { useToast } from '../../store/toast';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Table } from '../../components/ui/Table';
import { Badge } from '../../components/ui/Badge';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Spinner } from '../../components/ui/Spinner';
import { ApiError } from '../../api/client';

type Protocol = 'oidc' | 'saml' | 'ldap';

const protocolOptions = [
  { value: 'oidc', label: 'OIDC' },
  { value: 'saml', label: 'SAML' },
  { value: 'ldap', label: 'LDAP' },
];

const statusVariant: Record<string, 'success' | 'warning' | 'danger' | 'default'> = {
  active: 'success',
  testing: 'warning',
  inactive: 'danger',
};

export function SsoConfigPage() {
  const [connections, setConnections] = useState<SsoConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SsoConnection | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [orgEnforced, setOrgEnforced] = useState(false);
  const [savingEnforcement, setSavingEnforcement] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [protocol, setProtocol] = useState<Protocol>('oidc');
  const [domains, setDomains] = useState('');
  const [jitProvisioning, setJitProvisioning] = useState(false);

  // OIDC fields
  const [issuerUrl, setIssuerUrl] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');

  // SAML fields
  const [idpEntityId, setIdpEntityId] = useState('');
  const [idpSsoUrl, setIdpSsoUrl] = useState('');
  const [idpCertificate, setIdpCertificate] = useState('');
  const [spEntityId, setSpEntityId] = useState('');
  const [spAcsUrl, setSpAcsUrl] = useState('');

  // LDAP fields
  const [ldapUrl, setLdapUrl] = useState('');
  const [ldapBindDn, setLdapBindDn] = useState('');
  const [ldapBindPassword, setLdapBindPassword] = useState('');
  const [ldapSearchBase, setLdapSearchBase] = useState('');
  const [ldapSearchFilter, setLdapSearchFilter] = useState('');
  const [ldapGroupSearchBase, setLdapGroupSearchBase] = useState('');
  const [ldapGroupSearchFilter, setLdapGroupSearchFilter] = useState('');
  const [ldapTlsEnabled, setLdapTlsEnabled] = useState(false);
  const [groupMappingsText, setGroupMappingsText] = useState('');

  const { show } = useToast();

  useEffect(() => {
    loadConnections();
    getSsoEnforcement().then((state) => setOrgEnforced(state.enforce)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadConnections() {
    setLoading(true);
    try {
      const res = await listSsoConnections();
      setConnections(res.connections);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setConnections([]);
      } else {
        show('Failed to load SSO connections', 'error');
      }
    } finally {
      setLoading(false);
    }
  }

  function resetForm() {
    setName('');
    setProtocol('oidc');
    setDomains('');
    setJitProvisioning(false);
    setIssuerUrl('');
    setClientId('');
    setClientSecret('');
    setIdpEntityId('');
    setIdpSsoUrl('');
    setIdpCertificate('');
    setSpEntityId('');
    setSpAcsUrl('');
    setLdapUrl('');
    setLdapBindDn('');
    setLdapBindPassword('');
    setLdapSearchBase('');
    setLdapSearchFilter('');
    setLdapGroupSearchBase('');
    setLdapGroupSearchFilter('');
    setLdapTlsEnabled(false);
    setGroupMappingsText('');
  }

  function isFormValid(): boolean {
    if (!name) return false;
    if (protocol === 'oidc' && (!issuerUrl || !clientId || !clientSecret)) return false;
    if (protocol === 'saml' && (!idpEntityId || !idpSsoUrl || !idpCertificate || !spEntityId || !spAcsUrl)) return false;
    if (protocol === 'ldap' && (!ldapUrl || !ldapBindDn || !ldapBindPassword || !ldapSearchBase)) return false;
    return true;
  }

  function parseGroupMappings(raw: string): Record<string, string[]> | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const mappings: Record<string, string[]> = {};
    for (const line of trimmed.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      const group = line.slice(0, idx).trim();
      const scopes = line.slice(idx + 1).split(',').map((s) => s.trim()).filter(Boolean);
      if (group && scopes.length > 0) {
        mappings[group] = scopes;
      }
    }
    return Object.keys(mappings).length > 0 ? mappings : undefined;
  }

  async function handleCreate() {
    if (!isFormValid()) return;
    setCreating(true);
    try {
      const groupMappings = parseGroupMappings(groupMappingsText);
      const data: CreateConnectionData = {
        name,
        protocol,
        ...(domains ? { domains: domains.split(',').map((d) => d.trim()).filter(Boolean) } : {}),
        ...(jitProvisioning ? { jitProvisioning: true } : {}),
        ...(groupMappings ? { groupMappings } : {}),
      };

      if (protocol === 'oidc') {
        data.issuerUrl = issuerUrl;
        data.clientId = clientId;
        data.clientSecret = clientSecret;
      } else if (protocol === 'saml') {
        data.idpEntityId = idpEntityId;
        data.idpSsoUrl = idpSsoUrl;
        data.idpCertificate = idpCertificate;
        data.spEntityId = spEntityId;
        data.spAcsUrl = spAcsUrl;
      } else if (protocol === 'ldap') {
        data.ldapUrl = ldapUrl;
        data.ldapBindDn = ldapBindDn;
        data.ldapBindPassword = ldapBindPassword;
        data.ldapSearchBase = ldapSearchBase;
        if (ldapSearchFilter) data.ldapSearchFilter = ldapSearchFilter;
        if (ldapGroupSearchBase) data.ldapGroupSearchBase = ldapGroupSearchBase;
        if (ldapGroupSearchFilter) data.ldapGroupSearchFilter = ldapGroupSearchFilter;
        if (ldapTlsEnabled) data.ldapTlsEnabled = true;
      }

      await createSsoConnection(data);
      show('SSO connection created', 'success');
      setShowCreate(false);
      resetForm();
      await loadConnections();
    } catch {
      show('Failed to create SSO connection', 'error');
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteSsoConnection(deleteTarget.id);
      show('SSO connection deleted', 'success');
      setDeleteTarget(null);
      await loadConnections();
    } catch {
      show('Failed to delete SSO connection', 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function handleTest(id: string) {
    setTestingId(id);
    try {
      const result = await testSsoConnection(id);
      if (result.success) {
        show('Connection test passed', 'success');
      } else {
        show(`Connection test failed: ${result.error ?? 'unknown error'}`, 'error');
      }
    } catch {
      show('Failed to test connection', 'error');
    } finally {
      setTestingId(null);
    }
  }

  async function handleEnforcement(enforce: boolean) {
    setSavingEnforcement(true);
    try {
      const result = await setSsoEnforcement(enforce);
      setOrgEnforced(result.enforce);
      show(result.enforce ? 'Human SSO enforcement enabled' : 'Human SSO enforcement disabled', 'success');
    } catch (err) {
      show(err instanceof ApiError ? err.message : 'Could not update SSO enforcement', 'error');
    } finally {
      setSavingEnforcement(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }

  const columns = [
    {
      key: 'name',
      header: 'Name',
      render: (row: SsoConnection) => (
        <span className="font-medium text-gx-text">{row.name}</span>
      ),
    },
    {
      key: 'protocol',
      header: 'Protocol',
      render: (row: SsoConnection) => (
        <Badge>{row.protocol.toUpperCase()}</Badge>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row: SsoConnection) => (
        <Badge variant={statusVariant[row.status] ?? 'default'}>
          {row.status}
        </Badge>
      ),
    },
    {
      key: 'domains',
      header: 'Domains',
      render: (row: SsoConnection) => (
        <span className="text-sm text-gx-muted">{row.domains.join(', ') || '\u2014'}</span>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (row: SsoConnection) => (
        <div className="flex items-center gap-2 justify-end">
          <Button
            size="sm"
            variant="secondary"
            onClick={(e) => { e.stopPropagation(); handleTest(row.id); }}
            disabled={testingId === row.id}
          >
            {testingId === row.id ? 'Testing...' : 'Test'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={(e) => { e.stopPropagation(); setDeleteTarget(row); }}
          >
            Delete
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-4xl">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold text-gx-text">SSO Connections</h1>
          <Badge>{connections.length}</Badge>
        </div>
        <Button size="sm" onClick={() => { resetForm(); setShowCreate(true); }}>
          Create Connection
        </Button>
      </div>

      <Card className="mb-6">
        {connections.length === 0 ? (
          <p className="text-sm text-gx-muted py-4 text-center">
            No SSO connections configured. Create one to enable single sign-on for your organization.
          </p>
        ) : (
          <Table
            columns={columns}
            data={connections}
            rowKey={(row) => row.id}
          />
        )}
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-4 mb-3">
          <h2 className="text-sm font-semibold text-gx-text">Human SSO enforcement</h2>
          <input id="org-sso-enforcement" type="checkbox" checked={orgEnforced}
            disabled={savingEnforcement || (!orgEnforced && !connections.some((c) => c.status === 'active' && c.protocol === 'oidc' && c.jitProvisioning))}
            onChange={(event) => void handleEnforcement(event.target.checked)} />
        </div>
        <label htmlFor="org-sso-enforcement" className="text-xs text-gx-muted leading-relaxed block mb-3">
          Require an active SSO session for dashboard sign-in and matching-principal consent. First complete an OIDC administrator login; enabling signs out existing browser sessions. Machine API keys remain valid.
        </label>
        <p className="text-xs text-gx-muted leading-relaxed">
          Developer API keys remain authorized for machine API calls. Verify an administrator login and principal mapping before enabling.
        </p>
      </Card>

      {/* Create Connection Modal */}
      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Create SSO Connection"
      >
        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          <Input
            label="Name"
            placeholder="e.g. Corporate Okta"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />

          <Select
            label="Protocol"
            options={protocolOptions}
            value={protocol}
            onChange={(e) => setProtocol(e.target.value as Protocol)}
          />

          <Input
            label="Domains"
            hint="comma-separated"
            placeholder="corp.com, example.io"
            value={domains}
            onChange={(e) => setDomains(e.target.value)}
          />

          {/* OIDC-specific fields */}
          {protocol === 'oidc' && (
            <>
              <Input
                label="Issuer URL"
                placeholder="https://accounts.google.com"
                value={issuerUrl}
                onChange={(e) => setIssuerUrl(e.target.value)}
              />
              <Input
                label="Client ID"
                placeholder="your-client-id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
              <Input
                label="Client Secret"
                placeholder="your-client-secret"
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
              />
            </>
          )}

          {/* SAML-specific fields */}
          {protocol === 'saml' && (
            <>
              <Input
                label="IdP Entity ID"
                placeholder="urn:okta:entity-id"
                value={idpEntityId}
                onChange={(e) => setIdpEntityId(e.target.value)}
              />
              <Input
                label="IdP SSO URL"
                placeholder="https://idp.example.com/sso/saml"
                value={idpSsoUrl}
                onChange={(e) => setIdpSsoUrl(e.target.value)}
              />
              <Input
                label="IdP Certificate"
                hint="PEM format"
                placeholder="MIICert..."
                value={idpCertificate}
                onChange={(e) => setIdpCertificate(e.target.value)}
              />
              <Input
                label="SP Entity ID"
                placeholder="urn:grantex:sp"
                value={spEntityId}
                onChange={(e) => setSpEntityId(e.target.value)}
              />
              <Input
                label="SP ACS URL"
                placeholder="https://grantex.dev/sso/callback/saml"
                value={spAcsUrl}
                onChange={(e) => setSpAcsUrl(e.target.value)}
              />
            </>
          )}

          {/* LDAP-specific fields */}
          {protocol === 'ldap' && (
            <>
              <Input
                label="LDAP URL"
                placeholder="ldap://ldap.corp.com:389"
                value={ldapUrl}
                onChange={(e) => setLdapUrl(e.target.value)}
              />
              <Input
                label="Bind DN"
                placeholder="cn=admin,dc=corp,dc=com"
                value={ldapBindDn}
                onChange={(e) => setLdapBindDn(e.target.value)}
              />
              <Input
                label="Bind Password"
                placeholder="service account password"
                type="password"
                value={ldapBindPassword}
                onChange={(e) => setLdapBindPassword(e.target.value)}
              />
              <Input
                label="Search Base"
                placeholder="ou=users,dc=corp,dc=com"
                value={ldapSearchBase}
                onChange={(e) => setLdapSearchBase(e.target.value)}
              />
              <Input
                label="Search Filter"
                hint="optional, default: (uid={{username}})"
                placeholder="(uid={{username}})"
                value={ldapSearchFilter}
                onChange={(e) => setLdapSearchFilter(e.target.value)}
              />
              <Input
                label="Group Search Base"
                hint="optional"
                placeholder="ou=groups,dc=corp,dc=com"
                value={ldapGroupSearchBase}
                onChange={(e) => setLdapGroupSearchBase(e.target.value)}
              />
              <Input
                label="Group Search Filter"
                hint="optional, default: (member={{dn}})"
                placeholder="(member={{dn}})"
                value={ldapGroupSearchFilter}
                onChange={(e) => setLdapGroupSearchFilter(e.target.value)}
              />
              <div className="flex items-center gap-3">
                <input
                  id="ldap-tls"
                  type="checkbox"
                  checked={ldapTlsEnabled}
                  onChange={(e) => setLdapTlsEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-gx-border bg-gx-bg text-gx-accent focus:ring-gx-accent"
                />
                <label htmlFor="ldap-tls" className="text-sm font-medium text-gx-text">
                  Enable TLS
                </label>
              </div>
            </>
          )}

          {/* Group mappings */}
          <div>
            <label htmlFor="sso-group-mappings" className="block text-sm font-medium text-gx-text mb-1">
              Group Mappings <span className="text-xs font-normal text-gx-muted">(optional, one per line: group=scope1,scope2)</span>
            </label>
            <textarea
              id="sso-group-mappings"
              rows={2}
              placeholder="PlatformAdmins=admin"
              value={groupMappingsText}
              onChange={(e) => setGroupMappingsText(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-gx-bg border border-gx-border rounded-md text-gx-text placeholder:text-gx-muted focus:outline-none focus:border-gx-accent font-mono"
            />
          </div>

          {/* Common toggles */}
          <div className="flex items-center gap-6 pt-2">
            <div className="flex items-center gap-3">
              <input
                id="jit-provisioning"
                type="checkbox"
                checked={jitProvisioning}
                onChange={(e) => setJitProvisioning(e.target.checked)}
                className="h-4 w-4 rounded border-gx-border bg-gx-bg text-gx-accent focus:ring-gx-accent"
              />
              <label htmlFor="jit-provisioning" className="text-sm font-medium text-gx-text">
                JIT Provisioning
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-gx-border mt-4">
            <Button variant="ghost" size="sm" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleCreate}
              disabled={!isFormValid() || creating}
            >
              {creating ? 'Creating...' : 'Create Connection'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete SSO Connection"
        message={`This will permanently delete the "${deleteTarget?.name ?? ''}" SSO connection. Users authenticating through this connection will lose access.`}
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
