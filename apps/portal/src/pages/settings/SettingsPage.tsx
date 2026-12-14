import { useState } from 'react';
import { useAuth } from '../../store/auth';
import { rotateKey } from '../../api/auth';
import { api } from '../../api/client';
import { useToast } from '../../store/toast';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Spinner } from '../../components/ui/Spinner';
import { CopyButton } from '../../components/ui/CopyButton';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';

export function SettingsPage() {
  const { developer, apiKey, replaceApiKey, updateDeveloper } = useAuth();
  const { show } = useToast();
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [fidoRequired, setFidoRequired] = useState(developer?.fidoRequired ?? false);
  const [fidoRpName, setFidoRpName] = useState(developer?.fidoRpName ?? '');
  const [savingFido, setSavingFido] = useState(false);

  async function handleRotateKey() {
    setRotating(true);
    try {
      const { apiKey: rotatedKey } = await rotateKey();
      setNewKey(rotatedKey);
      if (!developer?.humanSession && !apiKey?.startsWith('gx_sso_')) {
        replaceApiKey(rotatedKey);
      }
      show('API key rotated successfully', 'success');
    } catch {
      show('Failed to rotate API key', 'error');
    } finally {
      setRotating(false);
      setConfirmRotate(false);
    }
  }

  if (!developer) return null;

  const isHumanSso = developer.humanSession === true || apiKey?.startsWith('gx_sso_') === true;

  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold text-gx-text mb-6">Settings</h1>

      {/* Profile */}
      <Card className="mb-6">
        <h2 className="text-sm font-semibold text-gx-text mb-4">Profile</h2>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gx-muted">Developer ID</span>
            <span className="text-sm font-mono text-gx-text">{developer.developerId}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gx-muted">Name</span>
            <span className="text-sm text-gx-text">{developer.name}</span>
          </div>
          {developer.email && (
            <div className="flex items-center justify-between">
              <span className="text-sm text-gx-muted">Email</span>
              <span className="text-sm text-gx-text">{developer.email}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-sm text-gx-muted">Mode</span>
            <Badge>{developer.mode}</Badge>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gx-muted">Plan</span>
            <Badge>{developer.plan}</Badge>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gx-muted">Created</span>
            <span className="text-sm text-gx-text">{new Date(developer.createdAt).toLocaleDateString()}</span>
          </div>
        </div>
      </Card>

      {/* API Key */}
      <Card>
        <h2 className="text-sm font-semibold text-gx-text mb-4">API Key</h2>

        <div className="p-3 bg-gx-bg rounded-md border border-gx-border mb-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-gx-muted mb-1">
                {isHumanSso ? 'Active SSO Session' : 'Current Key'}
              </p>
              <p className="text-sm font-mono text-gx-text">
                {apiKey ? `${apiKey.slice(0, 8)}${'•'.repeat(24)}` : '••••••••••••••••'}
              </p>
            </div>
            {apiKey && !isHumanSso && <CopyButton text={apiKey} />}
          </div>
        </div>

        {newKey && (
          <div className="p-3 bg-gx-accent/10 rounded-md border border-gx-accent/30 mb-4">
            <p className="text-xs text-gx-accent font-semibold mb-1">New API Key (save it now!)</p>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-mono text-gx-text break-all">{newKey}</p>
              <CopyButton text={newKey} />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between">
          <p className="text-xs text-gx-muted">
            Rotating your key will invalidate the current one immediately.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setConfirmRotate(true)}
            disabled={rotating}
          >
            {rotating ? <Spinner className="h-3 w-3" /> : 'Rotate Key'}
          </Button>
        </div>
      </Card>

      <ConfirmDialog
        open={confirmRotate}
        onClose={() => setConfirmRotate(false)}
        onConfirm={handleRotateKey}
        title="Rotate API Key"
        message="Rotating your developer API key immediately invalidates the previous machine API key. Existing integrations using the old key will fail until updated."
        confirmLabel="Confirm Rotate"
        loading={rotating}
      />

      {/* FIDO2 / WebAuthn */}
      <Card className="mt-6">
        <h2 className="text-sm font-semibold text-gx-text mb-4">FIDO2 / WebAuthn</h2>
        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={fidoRequired}
              onChange={(e) => setFidoRequired(e.target.checked)}
              className="h-4 w-4 rounded border-gx-border text-gx-accent focus:ring-gx-accent"
            />
            <span className="text-sm text-gx-text">Require FIDO2 for consent flows</span>
          </label>

          <div>
            <label className="block text-xs text-gx-muted mb-1">Relying Party Name</label>
            <input
              type="text"
              value={fidoRpName}
              onChange={(e) => setFidoRpName(e.target.value)}
              placeholder="My Organization"
              className="w-full px-3 py-2 text-sm bg-gx-bg border border-gx-border rounded-md text-gx-text placeholder:text-gx-muted focus:outline-none focus:border-gx-accent"
            />
          </div>

          <div className="flex items-center justify-between">
            <p className="text-xs text-gx-muted">
              When enabled, end-users must authenticate with a passkey during consent.
            </p>
            <Button
              variant="secondary"
              size="sm"
              disabled={savingFido}
              onClick={async () => {
                setSavingFido(true);
                try {
                  const trimmedRpName = fidoRpName.trim();
                  const payload = trimmedRpName
                    ? { fidoRequired, fidoRpName: trimmedRpName }
                    : { fidoRequired };
                  await api.patch('/v1/me', payload);
                  updateDeveloper({ fidoRequired, fidoRpName: trimmedRpName || null });
                  show('FIDO2 settings saved', 'success');
                } catch {
                  show('Failed to save FIDO2 settings', 'error');
                } finally {
                  setSavingFido(false);
                }
              }}
            >
              {savingFido ? <Spinner className="h-3 w-3" /> : 'Save'}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
