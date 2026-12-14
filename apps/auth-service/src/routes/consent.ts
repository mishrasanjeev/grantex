import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { getSql } from '../db/client.js';
import { describeScope } from '../lib/scopes.js';
import { describePurpose } from '../lib/purpose.js';
import { config } from '../config.js';
import { newAuthorizationCode } from '../lib/ids.js';
import { consentViewOf, constraintsOfStoredBinding } from '../lib/registry/passport-binding.js';
import type { CommerceConstraints } from '../lib/registry/child-grant.js';
import { hashSsoToken } from '../lib/sso.js';
import type { FastifyRequest } from 'fastify';

function consentSsoTokenHash(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  const token = typeof header === 'string' ? /^Bearer[ \t]+([^\s]+)$/i.exec(header)?.[1] : undefined;
  return token ? hashSsoToken(token) : null;
}

function consentProofTokenHash(request: FastifyRequest): string | null {
  const raw = request.headers['x-grantex-consent-proof'];
  const token = typeof raw === 'string' ? raw.trim() : '';
  return token.length > 0 ? createHash('sha256').update(token).digest('hex') : null;
}

/**
 * The commerce constraints an authorization request named
 * (auth_requests.passport_binding.commerce; spec/passport-binding.md §6,
 * §8.1), for the consent view, or null when it named none. Shown only with
 * PASSPORT_BOUND_GRANTS_ENABLED on.
 */
function commerceConstraintsView(binding: unknown): Record<string, unknown> | null {
  if (!config.passportBoundGrantsEnabled || binding === null || binding === undefined) return null;
  const constraints: CommerceConstraints | null = constraintsOfStoredBinding(binding);
  if (constraints === null) return null;
  return {
    allowedMerchants: constraints.allowed_merchants,
    ...(constraints.amount_range !== undefined ? { amountRange: constraints.amount_range } : {}),
    ...(constraints.budget !== undefined ? { budget: constraints.budget } : {}),
  };
}

const CONSENT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const CONSENT_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Authorization Request</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 16px; }
  .card { background: #fff; border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,0.08); max-width: 440px; width: 100%; padding: 32px; }
  .header { text-align: center; margin-bottom: 24px; }
  .header .icon { font-size: 32px; margin-bottom: 8px; }
  .header h1 { font-size: 20px; font-weight: 600; color: #111; }
  .agent-box { background: #f8f8f8; border-radius: 8px; padding: 16px; margin-bottom: 20px; }
  .agent-name { font-size: 16px; font-weight: 600; color: #111; }
  .agent-desc { font-size: 14px; color: #666; margin-top: 4px; }
  .agent-did { font-size: 11px; color: #999; margin-top: 6px; word-break: break-all; font-family: monospace; }
  .purpose-box { margin-bottom: 20px; }
  .purpose { font-size: 15px; font-weight: 600; color: #111; }
  .purpose-note { font-size: 13px; color: #666; margin-top: 4px; }
  .scopes-label { font-size: 13px; font-weight: 600; color: #444; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 10px; }
  .scope-list { list-style: none; margin-bottom: 20px; }
  .scope-list li { display: flex; align-items: flex-start; gap: 8px; padding: 8px 0; border-bottom: 1px solid #f0f0f0; font-size: 14px; color: #333; }
  .scope-list li:last-child { border-bottom: none; }
  .scope-list li::before { content: "✓"; color: #22c55e; font-weight: 700; flex-shrink: 0; margin-top: 1px; }
  .expiry { font-size: 13px; color: #888; margin-bottom: 24px; text-align: center; }
  .request-meta { margin: 0 0 20px; padding: 12px 0; border-top: 1px solid #eee; border-bottom: 1px solid #eee; }
  .request-meta div { margin: 5px 0; color: #555; font-size: 13px; overflow-wrap: anywhere; }
  .request-meta strong { color: #222; }
  .request-meta pre { margin-top: 5px; white-space: pre-wrap; font: 12px/1.4 monospace; color: #333; }
  .principal-login { margin-bottom: 20px; }
  .principal-login label { display: block; margin-bottom: 7px; color: #333; font-size: 13px; font-weight: 600; }
  .principal-login input { width: 100%; padding: 11px 12px; border: 1px solid #d1d5db; border-radius: 6px; font: inherit; }
  .expiry.expired { color: #ef4444; }
  .actions { display: flex; gap: 12px; }
  .btn { flex: 1; padding: 12px; border-radius: 8px; font-size: 15px; font-weight: 500; cursor: pointer; border: none; transition: opacity 0.15s; }
  .btn:hover { opacity: 0.85; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-deny { background: #f3f4f6; color: #374151; }
  .btn-approve { background: #111; color: #fff; }
  .status-screen { text-align: center; padding: 20px 0; }
  .status-screen .status-icon { font-size: 48px; margin-bottom: 16px; }
  .status-screen h2 { font-size: 20px; font-weight: 600; margin-bottom: 8px; }
  .status-screen p { font-size: 14px; color: #666; }
  .spinner { border: 3px solid #f0f0f0; border-top-color: #111; border-radius: 50%; width: 32px; height: 32px; animation: spin 0.7s linear infinite; margin: 40px auto; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .error-msg { background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 14px; color: #991b1b; font-size: 14px; text-align: center; margin-top: 16px; }
  .enroll-note { margin: 16px 0 0; color: #555; font-size: 13px; text-align: center; }
</style>
</head>
<body>
<div class="card">
  <div id="content"><div class="spinner"></div></div>
</div>
<script>
(async () => {
  const params = new URLSearchParams(location.search);
  const reqId = params.get('req');
  const el = document.getElementById('content');

  function esc(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showError(msg) {
    el.innerHTML = '<div class="error-msg">' + esc(msg) + '</div>' +
      '<p class="enroll-note">No passkey yet? Ask your application for a one-use enrollment link, then return to this request.</p>';
  }

  function showSsoSignIn(org) {
    const returnTo = '/consent?req=' + encodeURIComponent(reqId);
    const href = '/dashboard/login?org=' + encodeURIComponent(org) + '&return=' + encodeURIComponent(returnTo);
    el.innerHTML = '<div class="header"><h1>Organization sign-in required</h1></div>' +
      '<p class="enroll-note">Sign in with your organization before reviewing this request.</p>' +
      '<p class="enroll-note"><a href="' + href + '">Continue with SSO</a></p>';
  }

  function consentHeaders(consentProof) {
    const headers = {};
    const token = sessionStorage.getItem('grantex_principal_sso_token') || sessionStorage.getItem('grantex_api_key');
    if (token && token.startsWith('gx_sso_')) {
      headers.Authorization = 'Bearer ' + token;
    }
    if (consentProof) {
      headers['X-Grantex-Consent-Proof'] = consentProof;
    }
    return headers;
  }

  function showStatus(title, msg) {
    el.innerHTML =
      '<div class="status-screen">' +
        '<div class="status-icon">&#128274;</div>' +
        '<h2>' + esc(title) + '</h2>' +
        '<p>' + esc(msg) + '</p>' +
      '</div>';
  }

  function formatExpiry(isoStr) {
    const diff = Math.floor((new Date(isoStr) - Date.now()) / 1000);
    if (diff <= 0) return { text: 'Expired', expired: true };
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    if (h > 0) return { text: 'Expires in ' + h + 'h ' + m + 'm', expired: false };
    return { text: 'Expires in ' + m + 'm', expired: false };
  }

  async function postJson(url, payload) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async function responseMessage(res, fallback) {
    try {
      const body = await res.json();
      return body && body.message ? body.message : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function base64urlToBuffer(value) {
    const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function bufferToBase64url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
  }

  function browserPublicKeyOptions(publicKey) {
    const options = Object.assign({}, publicKey);
    options.challenge = base64urlToBuffer(publicKey.challenge);
    if (Array.isArray(publicKey.allowCredentials)) {
      options.allowCredentials = publicKey.allowCredentials.map(function(credential) {
        return Object.assign({}, credential, { id: base64urlToBuffer(credential.id) });
      });
    }
    return options;
  }

  function assertionToJson(assertion) {
    const response = {
      clientDataJSON: bufferToBase64url(assertion.response.clientDataJSON),
      authenticatorData: bufferToBase64url(assertion.response.authenticatorData),
      signature: bufferToBase64url(assertion.response.signature),
    };
    if (assertion.response.userHandle) {
      response.userHandle = bufferToBase64url(assertion.response.userHandle);
    }
    return {
      id: assertion.id,
      rawId: bufferToBase64url(assertion.rawId),
      type: assertion.type,
      response: response,
      authenticatorAttachment: assertion.authenticatorAttachment || undefined,
    };
  }

  async function verifyPrincipalPresence(action) {
    if (!window.PublicKeyCredential || !navigator.credentials || !navigator.credentials.get) {
      throw new Error('This decision requires a passkey, but this browser does not support passkeys.');
    }

    const optionsPayload = { authRequestId: reqId, action: action };
    if (data.principalSelectionRequired) {
      const principalInput = document.getElementById('principal-id');
      const principalId = principalInput ? principalInput.value.trim() : '';
      if (!principalId) throw new Error('Enter your principal identifier before passkey verification.');
      optionsPayload.principalId = principalId;
    }
    // Read the selected principal before replacing the form with progress UI.
    showStatus('Passkey required', 'Follow your browser prompt to verify this request.');
    const optionsRes = await postJson('/v1/webauthn/assert/options', optionsPayload);
    if (!optionsRes.ok) {
      throw new Error(await responseMessage(optionsRes, 'Could not start passkey verification.'));
    }
    const optionsBody = await optionsRes.json();
    const assertion = await navigator.credentials.get({
      publicKey: browserPublicKeyOptions(optionsBody.publicKey),
    });
    if (!assertion) {
      throw new Error('Passkey verification was cancelled.');
    }

    const verifyRes = await postJson('/v1/webauthn/assert/verify', {
      challengeId: optionsBody.challengeId,
      response: assertionToJson(assertion),
    });
    if (!verifyRes.ok) {
      throw new Error(await responseMessage(verifyRes, 'Passkey verification failed.'));
    }
    const verifyBody = await verifyRes.json().catch(() => ({}));
    return verifyBody.consentProof || null;
  }

  async function approveRequest(allowVerificationRetry, consentProof) {
    const res = await fetch('/v1/consent/' + encodeURIComponent(reqId) + '/approve', {
      method: 'POST',
      headers: consentHeaders(consentProof),
    });
    let forbidden = null;
    if (res.status === 403) {
      forbidden = await res.json().catch(() => ({}));
      if (forbidden.code === 'SSO_REQUIRED') { showSsoSignIn(data.ssoOrg); return; }
    }
    if (res.status === 410) { showError('This request has expired or was already processed.'); return; }
    if (res.status === 404) { showError('Authorization request not found.'); return; }
    if (res.status === 403) {
      const body = forbidden || {};
      if (allowVerificationRetry && (body.code === 'FIDO_REQUIRED' || body.code === 'PRINCIPAL_VERIFICATION_REQUIRED')) {
        const proof = await verifyPrincipalPresence('approve');
        return approveRequest(false, proof);
      }
      showError(body.message || 'Approval requires additional verification.');
      return;
    }
    if (!res.ok) { showError(await responseMessage(res, 'Failed to approve. Please try again.')); return; }

    const body = await res.json();
    if (body.redirectUri) {
      const url = new URL(body.redirectUri);
      url.searchParams.set('code', body.code);
      if (body.state) url.searchParams.set('state', body.state);
      if (body.iss) url.searchParams.set('iss', body.iss);
      location.href = url.toString();
    } else {
      el.innerHTML =
        '<div class="status-screen">' +
          '<div class="status-icon">&#10003;</div>' +
          '<h2>Approved</h2>' +
          '<p>You have granted access. You may close this window.</p>' +
        '</div>';
    }
  }

  async function denyRequest(allowVerificationRetry, consentProof) {
    const res = await fetch('/v1/consent/' + encodeURIComponent(reqId) + '/deny', {
      method: 'POST',
      headers: consentHeaders(consentProof),
    });
    let forbidden = null;
    if (res.status === 403) {
      forbidden = await res.json().catch(() => ({}));
      if (forbidden.code === 'SSO_REQUIRED') { showSsoSignIn(data.ssoOrg); return; }
    }
    if (res.status === 403) {
      const body = forbidden || {};
      if (allowVerificationRetry && (body.code === 'FIDO_REQUIRED' || body.code === 'PRINCIPAL_VERIFICATION_REQUIRED')) {
        const proof = await verifyPrincipalPresence('deny');
        return denyRequest(false, proof);
      }
      showError(body.message || 'Denial requires additional verification.');
      return;
    }
    if (!res.ok && res.status !== 404) { showError(await responseMessage(res, 'Failed to deny. Please try again.')); return; }
    const body = await res.json();
    if (body.redirectUri) {
      const url = new URL(body.redirectUri);
      url.searchParams.set('error', 'access_denied');
      if (body.state) url.searchParams.set('state', body.state);
      if (body.iss) url.searchParams.set('iss', body.iss);
      location.href = url.toString();
    } else {
      el.innerHTML =
        '<div class="status-screen">' +
          '<div class="status-icon">&#10007;</div>' +
          '<h2>Denied</h2>' +
          '<p>You have denied access. You may close this window.</p>' +
        '</div>';
    }
  }

  if (!reqId) { showError('Missing request ID'); return; }

  let data;
  try {
    const res = await fetch('/v1/consent/' + encodeURIComponent(reqId));
    if (res.status === 404) { showError('Authorization request not found.'); return; }
    if (res.status === 410) { showError('This authorization request has expired or has already been processed.'); return; }
    if (!res.ok) { showError('Failed to load authorization request.'); return; }
    data = await res.json();
  } catch (e) {
    showError('Network error. Please try again.');
    return;
  }

  if (data.ssoRequired && !Object.keys(consentHeaders()).length) {
    showSsoSignIn(data.ssoOrg);
    return;
  }

  const expiry = formatExpiry(data.expiresAt);
  const scopeItems = (data.scopeDescriptions || []).map(function(d) {
    return '<li>' + esc(d) + '</li>';
  }).join('');

  el.innerHTML =
    '<div class="header"><div class="icon">&#128274;</div><h1>Authorization Request</h1></div>' +
    '<div class="agent-box">' +
      '<div class="agent-name">' + esc(data.agentName) + ' wants permission:</div>' +
      (data.agentDescription ? '<div class="agent-desc">' + esc(data.agentDescription) + '</div>' : '') +
      '<div class="agent-did">' + esc(data.agentDid) + '</div>' +
    '</div>' +
    (data.purpose ?
      '<div class="purpose-box"><div class="scopes-label">Purpose</div>' +
        '<div class="purpose" id="purpose">' + esc(data.purposeDescription || data.purpose) + '</div>' +
        '<div class="purpose-note">The agent may use this access only for this purpose.</div>' +
      '</div>' : '') +
    (data.agentPassport ?
      '<div class="request-meta" id="agent-passport">' +
        '<div class="scopes-label">Agent Passport</div>' +
        (data.agentPassport.softwareName ?
          '<div><strong>Software:</strong> ' + esc(data.agentPassport.softwareName + (data.agentPassport.softwareVersion ? ' ' + data.agentPassport.softwareVersion : '')) + '</div>' : '') +
        '<div><strong>Registry trust level:</strong> ' + esc(data.agentPassport.trustLevel) + '</div>' +
        '<div><strong>Verification level:</strong> ' + esc(data.agentPassport.verificationLevel) + '</div>' +
        '<div><strong>Accredited issuers:</strong> ' + esc((data.agentPassport.issuers || []).join(', ')) + '</div>' +
        (data.agentPassport.declaredLimits ?
          '<div><strong>Declared limits:</strong><pre>' + esc(JSON.stringify(data.agentPassport.declaredLimits, null, 2)) + '</pre></div>' : '') +
      '</div>' : '') +
    (data.commerceConstraints ?
      '<div class="request-meta" id="commerce-constraints">' +
        '<div class="scopes-label">Where and how much</div>' +
        '<div><strong>Allowed merchants:</strong> ' + esc((data.commerceConstraints.allowedMerchants || []).join(', ')) + '</div>' +
        (data.commerceConstraints.amountRange ?
          '<div><strong>Amount per payment:</strong> ' +
            esc((data.commerceConstraints.amountRange.min ? data.commerceConstraints.amountRange.min + ' to ' : 'up to ') +
              data.commerceConstraints.amountRange.max + ' ' + data.commerceConstraints.amountRange.currency) + '</div>' : '') +
        (data.commerceConstraints.budget ?
          '<div><strong>Total budget:</strong> ' +
            esc(data.commerceConstraints.budget.amount + ' ' + data.commerceConstraints.budget.currency) + '</div>' : '') +
      '</div>' : '') +
    '<div class="scopes-label">Requested permissions</div>' +
    '<ul class="scope-list">' + scopeItems + '</ul>' +
    (data.targetResource ?
      '<div class="request-meta">' +
        '<div><strong>Responsible developer:</strong> ' + esc(data.developerName) + '</div>' +
        '<div><strong>Target resource:</strong> ' + esc(data.targetResource) + '</div>' +
        '<div><strong>Access token:</strong> ' + esc(data.accessTokenLifetime) + '</div>' +
        '<div><strong>Refresh authorization:</strong> ' + esc(data.refreshTokenLifetime) + '</div>' +
        '<div><strong>Grant lifetime:</strong> ' + esc(data.grantLifetime) + '</div>' +
        (data.authorizationDetails ?
          '<div><strong>Structured constraints:</strong><pre>' + esc(JSON.stringify(data.authorizationDetails, null, 2)) + '</pre></div>' : '') +
      '</div>' : '') +
    (data.principalSelectionRequired ?
      '<div class="principal-login">' +
        '<label for="principal-id">Principal identifier</label>' +
        '<input id="principal-id" name="principal-id" type="text" autocomplete="username webauthn" maxlength="256" required>' +
      '</div>' : '') +
    '<div class="expiry' + (expiry.expired ? ' expired' : '') + '">' + expiry.text + '</div>' +
    '<div class="actions">' +
      '<button class="btn btn-deny" id="btn-deny">Deny</button>' +
      '<button class="btn btn-approve" id="btn-approve">Approve</button>' +
    '</div>';

  document.getElementById('btn-approve').addEventListener('click', async function() {
    this.disabled = true;
    document.getElementById('btn-deny').disabled = true;
    try {
      await approveRequest(true);
    } catch (e) {
      showError(e && e.message ? e.message : 'Network error. Please try again.');
    }
  });

  document.getElementById('btn-deny').addEventListener('click', async function() {
    this.disabled = true;
    document.getElementById('btn-approve').disabled = true;
    try {
      await denyRequest(true);
    } catch (e) {
      showError(e && e.message ? e.message : 'Network error. Please try again.');
    }
  });
})();
</script>
</body>
</html>`;

export async function consentRoutes(app: FastifyInstance): Promise<void> {
  // GET /consent — serve the HTML consent page (public)
  app.get<{ Querystring: { req?: string } }>(
    '/consent',
    { config: { skipAuth: true } },
    async (_request, reply) => {
      return reply
        .header('Content-Security-Policy', CONSENT_CSP)
        .type('text/html')
        .send(CONSENT_HTML);
    },
  );

  // GET /v1/consent/:id — return auth request details (public)
  app.get<{ Params: { id: string } }>(
    '/v1/consent/:id',
    { config: { skipAuth: true, rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const sql = getSql();
      const rows = await sql<{
        id: string;
        scopes: string[];
        expires_at: string;
        status: string;
        redirect_uri: string | null;
        state: string | null;
        agent_name: string;
        agent_description: string | null;
        agent_did: string;
        fido_required: boolean;
        mode: string;
        audience: string | null;
        expires_in: string;
        protocol: string;
        developer_name: string;
        authorization_details: unknown;
        principal_id: string;
        sso_enforced: boolean;
        developer_id: string;
        purpose: string | null;
        passport_binding?: unknown;
      }[]>`
        SELECT ar.id, ar.scopes, ar.expires_at, ar.status, ar.redirect_uri, ar.state, ar.principal_id,
               ar.developer_id, d.sso_enforced,
               ar.audience, ar.expires_in, ar.protocol, ar.authorization_details, ar.purpose, ar.passport_binding,
               a.name AS agent_name, a.description AS agent_description, a.did AS agent_did,
               d.fido_required, d.mode, d.name AS developer_name
        FROM auth_requests ar
        JOIN agents a ON a.id = ar.agent_id
        JOIN developers d ON d.id = ar.developer_id
        WHERE ar.id = ${request.params.id}
      `;

      const row = rows[0];
      if (!row) {
        return reply.status(404).send({ message: 'Auth request not found', code: 'NOT_FOUND', requestId: request.id });
      }

      const expired = new Date(row.expires_at) <= new Date();
      if (expired || row.status !== 'pending') {
        return reply.status(410).send({ message: 'Auth request expired or already processed', code: 'GONE', requestId: request.id });
      }
      const agentPassport = consentViewOf(row.passport_binding);
      const commerceConstraints = commerceConstraintsView(row.passport_binding);

      return reply.send({
        id: row.id,
        agentName: row.agent_name,
        agentDid: row.agent_did,
        agentDescription: row.agent_description ?? null,
        scopes: row.scopes,
        scopeDescriptions: row.scopes.map(describeScope),
        ...(typeof row.purpose === 'string'
          ? { purpose: row.purpose, purposeDescription: describePurpose(row.purpose) }
          : {}),
        expiresAt: row.expires_at,
        status: row.status,
        fidoRequired: row.mode === 'live' || Boolean(row.fido_required),
        ssoRequired: config.ssoHumanEnforcementEnabled && row.sso_enforced === true,
        ...(config.ssoHumanEnforcementEnabled && row.sso_enforced === true ? { ssoOrg: row.developer_id } : {}),
        principalSelectionRequired: row.protocol === 'oauth-agent-grants-03'
          && row.mode === 'live'
          && typeof row.principal_id === 'string'
          && row.principal_id.length === 0,
        ...(row.audience ? {
          targetResource: row.audience,
          developerName: row.developer_name,
          accessTokenLifetime: row.protocol === 'oauth-agent-grants-03' ? '5 minutes' : row.expires_in,
          refreshTokenLifetime: row.protocol === 'oauth-agent-grants-03' ? 'up to 24 hours, rotated on every use' : 'up to the grant lifetime',
          grantLifetime: row.expires_in,
        } : {}),
        ...(Array.isArray(row.authorization_details)
          ? { authorizationDetails: row.authorization_details }
          : {}),
        // PRD §7: what the registry checked about the agent, shown before the
        // Principal decides (spec/passport-binding.md §6).
        ...(agentPassport !== null ? { agentPassport } : {}),
        // Where the grant may be used and how much it may spend (§8.1),
        // shown before the Principal decides.
        ...(commerceConstraints !== null ? { commerceConstraints } : {}),
      });
    },
  );

  // POST /v1/consent/:id/approve — the request is public, but a live
  // decision succeeds only after a WebAuthn assertion bound to this request
  // and matching the 'approve' action plus browser-held consent proof token.
  app.post<{ Params: { id: string } }>(
    '/v1/consent/:id/approve',
    { config: { skipAuth: true, rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const sql = getSql();
      const code = newAuthorizationCode();
      const ssoTokenHash = consentSsoTokenHash(request);
      const proofHash = consentProofTokenHash(request);

      const rows = await sql<{ id: string; code: string; redirect_uri: string | null; state: string | null; protocol: string }[]>`
        UPDATE auth_requests
        SET status = 'approved', code = ${code}, fido_proof_hash = NULL
        WHERE id = ${request.params.id}
          AND status = 'pending'
          AND expires_at > NOW()
          AND principal_id <> ''
          AND EXISTS (
            SELECT 1 FROM developers d
            WHERE d.id = auth_requests.developer_id
              AND (
                (d.mode = 'sandbox' AND COALESCE(d.fido_required, FALSE) = FALSE)
                OR (
                  auth_requests.fido_verified = TRUE
                  AND (auth_requests.fido_verified_action IS NULL OR auth_requests.fido_verified_action = 'approve')
                  AND (auth_requests.fido_proof_hash IS NULL OR auth_requests.fido_proof_hash = ${proofHash})
                )
              )
          )
          AND (
            ${!config.ssoHumanEnforcementEnabled}
            OR NOT EXISTS (
              SELECT 1 FROM developers d
              WHERE d.id = auth_requests.developer_id AND d.sso_enforced = TRUE
            )
            OR EXISTS (
              SELECT 1 FROM sso_sessions ss
              JOIN sso_connections sc ON sc.id = ss.connection_id
              WHERE ss.token_hash = ${ssoTokenHash}
                AND ss.subject_namespace_version = 1
                AND ss.developer_id = auth_requests.developer_id
                AND ss.principal_id = auth_requests.principal_id
                AND ss.principal_id IS NOT NULL
                AND ss.expires_at > NOW()
                AND sc.status = 'active'
                AND sc.developer_id = ss.developer_id
            )
          )
        RETURNING id, code, redirect_uri, state, protocol
      `;

      const row = rows[0];
      if (!row) {
        const fidoCheck = await sql`
          SELECT d.fido_required, d.mode, d.sso_enforced,
                 ar.fido_verified, ar.fido_verified_action, ar.fido_proof_hash,
                 ar.principal_id, ar.status, ar.expires_at,
                 EXISTS (
                   SELECT 1 FROM sso_sessions ss
                   JOIN sso_connections sc ON sc.id = ss.connection_id
                   WHERE ss.token_hash = ${ssoTokenHash}
                     AND ss.subject_namespace_version = 1
                     AND ss.developer_id = ar.developer_id
                     AND ss.principal_id = ar.principal_id
                     AND ss.principal_id IS NOT NULL
                     AND ss.expires_at > NOW()
                     AND sc.status = 'active'
                 ) AS sso_valid
          FROM auth_requests ar
          JOIN developers d ON d.id = ar.developer_id
          WHERE ar.id = ${request.params.id}
        `;
        const fc = fidoCheck[0];
        if (fc && fc['status'] === 'pending' && new Date(fc['expires_at'] as string) > new Date()) {
          if (config.ssoHumanEnforcementEnabled && fc['sso_enforced'] === true && fc['sso_valid'] !== true) {
            return reply.status(403).send({ message: 'A matching, active SSO session is required', code: 'SSO_REQUIRED', requestId: request.id });
          }
          const requiresFido = fc['mode'] === 'live' || Boolean(fc['fido_required']);
          const actionMismatch = fc['fido_verified_action'] != null && fc['fido_verified_action'] !== 'approve';
          const proofMismatch = fc['fido_proof_hash'] != null && fc['fido_proof_hash'] !== proofHash;
          if (requiresFido && (!fc['fido_verified'] || actionMismatch || proofMismatch || fc['principal_id'] === '')) {
            return reply.status(403).send({
              message: 'Principal passkey verification is required before approval',
              code: fc['mode'] === 'live' ? 'PRINCIPAL_VERIFICATION_REQUIRED' : 'FIDO_REQUIRED',
              requestId: request.id,
            });
          }
        }
        return reply.status(410).send({ message: 'Auth request expired or already processed', code: 'GONE', requestId: request.id });
      }

      const result: { code: string; redirectUri?: string; state?: string; iss?: string } = { code: row.code };
      if (row.redirect_uri) result.redirectUri = row.redirect_uri;
      if (row.state) result.state = row.state;
      if (row.protocol === 'oauth-agent-grants-03') result.iss = config.jwtIssuer.replace(/\/$/, '');
      return reply.send(result);
    },
  );

  // POST /v1/consent/:id/deny — live denial also requires proof of the
  // Principal bound to the 'deny' action so an attacker cannot invalidate a
  // captured consent URL or race a Deny assertion into Approve.
  app.post<{ Params: { id: string } }>(
    '/v1/consent/:id/deny',
    { config: { skipAuth: true, rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const sql = getSql();
      const ssoTokenHash = consentSsoTokenHash(request);
      const proofHash = consentProofTokenHash(request);

      const rows = await sql<{ id: string; redirect_uri: string | null; state: string | null; protocol: string }[]>`
        UPDATE auth_requests
        SET status = 'denied', fido_proof_hash = NULL
        WHERE id = ${request.params.id}
          AND status = 'pending'
          AND expires_at > NOW()
          AND EXISTS (
            SELECT 1 FROM developers d
            WHERE d.id = auth_requests.developer_id
              AND (
                (d.mode = 'sandbox' AND COALESCE(d.fido_required, FALSE) = FALSE)
                OR (
                  (auth_requests.fido_verified = TRUE OR auth_requests.fido_verified_action = 'deny')
                  AND (auth_requests.fido_verified_action IS NULL OR auth_requests.fido_verified_action = 'deny')
                  AND (auth_requests.fido_proof_hash IS NULL OR auth_requests.fido_proof_hash = ${proofHash})
                )
              )
          )
          AND (
            ${!config.ssoHumanEnforcementEnabled}
            OR NOT EXISTS (
              SELECT 1 FROM developers d
              WHERE d.id = auth_requests.developer_id AND d.sso_enforced = TRUE
            )
            OR EXISTS (
              SELECT 1 FROM sso_sessions ss
              JOIN sso_connections sc ON sc.id = ss.connection_id
              WHERE ss.token_hash = ${ssoTokenHash}
                AND ss.subject_namespace_version = 1
                AND ss.developer_id = auth_requests.developer_id
                AND ss.principal_id = auth_requests.principal_id
                AND ss.principal_id IS NOT NULL
                AND ss.expires_at > NOW()
                AND sc.status = 'active'
                AND sc.developer_id = ss.developer_id
            )
          )
        RETURNING id, redirect_uri, state, protocol
      `;

      const row = rows[0];
      if (!row) {
        const proofCheck = await sql`
          SELECT d.fido_required, d.mode, d.sso_enforced,
                 ar.fido_verified, ar.fido_verified_action, ar.fido_proof_hash,
                 ar.status, ar.expires_at,
                 EXISTS (
                   SELECT 1 FROM sso_sessions ss
                   JOIN sso_connections sc ON sc.id = ss.connection_id
                   WHERE ss.token_hash = ${ssoTokenHash}
                     AND ss.subject_namespace_version = 1
                     AND ss.developer_id = ar.developer_id
                     AND ss.principal_id = ar.principal_id
                     AND ss.principal_id IS NOT NULL
                     AND ss.expires_at > NOW()
                     AND sc.status = 'active'
                 ) AS sso_valid
          FROM auth_requests ar
          JOIN developers d ON d.id = ar.developer_id
          WHERE ar.id = ${request.params.id}
        `;
        const pc = proofCheck[0];
        if (pc && pc['status'] === 'pending' && new Date(pc['expires_at'] as string) > new Date()) {
          if (config.ssoHumanEnforcementEnabled && pc['sso_enforced'] === true && pc['sso_valid'] !== true) {
            return reply.status(403).send({ message: 'A matching, active SSO session is required', code: 'SSO_REQUIRED', requestId: request.id });
          }
          const requiresFido = pc['mode'] === 'live' || Boolean(pc['fido_required']);
          const hasDenyVerification = pc['fido_verified'] === true || pc['fido_verified_action'] === 'deny';
          const actionMismatch = pc['fido_verified_action'] != null && pc['fido_verified_action'] !== 'deny';
          const proofMismatch = pc['fido_proof_hash'] != null && pc['fido_proof_hash'] !== proofHash;
          if (requiresFido && (!hasDenyVerification || actionMismatch || proofMismatch)) {
            return reply.status(403).send({
              message: 'Principal passkey verification is required before denial',
              code: pc['mode'] === 'live' ? 'PRINCIPAL_VERIFICATION_REQUIRED' : 'FIDO_REQUIRED',
              requestId: request.id,
            });
          }
        }
        return reply.status(404).send({ message: 'Auth request not found or already processed', code: 'NOT_FOUND', requestId: request.id });
      }

      const result: { redirectUri?: string; state?: string; iss?: string } = {};
      if (row.redirect_uri) result.redirectUri = row.redirect_uri;
      if (row.state) result.state = row.state;
      if (row.protocol === 'oauth-agent-grants-03') result.iss = config.jwtIssuer.replace(/\/$/, '');
      return reply.send(result);
    },
  );
}
