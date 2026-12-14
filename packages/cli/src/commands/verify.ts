import { Command } from 'commander';
import chalk from 'chalk';
import * as jose from 'jose';
import { readFileSync } from 'node:fs';
import { isJsonMode } from '../format.js';
import { readTokenInput } from '../token-input.js';
import { defaultConfigPath, loadConfig } from '../config.js';

const PRODUCTION_BASE_URL = 'https://api.grantex.dev';
const PRODUCTION_JWKS_URI = 'https://api.grantex.dev/.well-known/jwks.json';
const PRODUCTION_ISSUER = 'https://grantex.dev';

/** Same derivation as @grantex/sdk verify.ts: the hosted JWKS maps to grantex.dev. */
function deriveIssuerFromJwksUrl(jwksUrl: URL): string {
  if (jwksUrl.href.replace(/\/$/, '') === PRODUCTION_JWKS_URI) return PRODUCTION_ISSUER;
  const suffix = '/.well-known/jwks.json';
  return jwksUrl.pathname.endsWith(suffix)
    ? `${jwksUrl.origin}${jwksUrl.pathname.slice(0, -suffix.length)}`
    : `${jwksUrl.origin}${jwksUrl.pathname.replace(/\/$/, '')}`;
}

/**
 * Where the CLI trusts keys from. The token's own `iss` is never consulted:
 * an unverified claim choosing its own JWKS lets a forged token bring its
 * own key (and points the CLI at any URL the attacker names). Trust comes
 * from `--jwks`, else the configured base URL, else production.
 */
async function resolveTrustedJwks(explicit?: string): Promise<{ jwksUrl: URL; issuer: string }> {
  let jwksUrl: URL;
  if (explicit) {
    jwksUrl = new URL(explicit);
  } else {
    const fileConfig = await loadConfig(defaultConfigPath());
    const baseUrl = process.env['GRANTEX_URL'] ?? fileConfig?.baseUrl ?? PRODUCTION_BASE_URL;
    jwksUrl = new URL(`${baseUrl.replace(/\/$/, '')}/.well-known/jwks.json`);
  }
  jwksUrl.hash = '';
  return { jwksUrl, issuer: deriveIssuerFromJwksUrl(jwksUrl) };
}

interface GrantRecordClaim {
  grant_id?: string;
  agent_did?: string;
  developer_id?: string;
  delegation_depth?: number;
  parent_agent_did?: string;
  parent_grant_id?: string;
}

interface GrantTokenClaims {
  iss?: string;
  sub?: string;
  agt?: string;
  dev?: string;
  scp?: string[];
  scope?: string;
  jti?: string;
  grnt?: string;
  iat?: number;
  exp?: number;
  aud?: string | string[];
  bdg?: number;
  parentAgt?: string;
  parentGrnt?: string;
  delegationDepth?: number;
  'urn:grantex:grant'?: GrantRecordClaim;
}

interface VerifyResult {
  status: 'valid' | 'expired' | 'invalid_signature' | 'revocation_check_failed' | 'malformed';
  grantId?: string;
  agentDid?: string;
  principal?: string;
  developer?: string;
  scopes?: string[];
  issuedAt?: string;
  expiresAt?: string;
  tokenId?: string;
  budget?: number;
  delegation?: {
    depth: number;
    parentAgent?: string;
    parentGrant?: string;
  };
  algorithm?: string;
  keyId?: string;
  audience?: string | string[];
  revocation?: 'checked_valid' | 'checked_revoked' | 'check_failed' | 'not_checked';
  elapsedMs?: number;
  mode?: 'offline' | 'online';
  error?: string;
}

function relativeTime(date: Date, now: Date): string {
  const diffMs = date.getTime() - now.getTime();
  const absDiff = Math.abs(diffMs);
  const hours = Math.floor(absDiff / 3600000);
  const minutes = Math.floor((absDiff % 3600000) / 60000);

  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return diffMs > 0 ? `in ${days}d` : `${days}d ago`;
  }
  if (hours > 0) {
    return diffMs > 0 ? `in ${hours}h${minutes > 0 ? ` ${minutes}m` : ''}` : `${hours}h${minutes > 0 ? ` ${minutes}m` : ''} ago`;
  }
  return diffMs > 0 ? `in ${minutes}m` : `${minutes}m ago`;
}

function formatUtcDate(ts: number): string {
  const d = new Date(ts * 1000);
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }) + ' ' + d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    hour12: false,
  }) + ' UTC';
}

function printPretty(result: VerifyResult, header?: jose.ProtectedHeaderParameters, claims?: GrantTokenClaims, verbose?: boolean): void {
  const line = '\u2500'.repeat(45);
  console.log('');
  console.log('  Grantex Grant Token');
  console.log(`  ${line}`);
  console.log('');

  // Status
  if (result.status === 'valid') {
    console.log(`  Status         ${chalk.green('\u2713 Valid')}`);
  } else if (result.status === 'expired') {
    console.log(`  Status         ${chalk.red('\u2717 Expired')}`);
  } else if (result.status === 'revocation_check_failed') {
    console.log(`  Status         ${chalk.red('\u2717 Revocation Check Failed')}`);
  } else if (result.status === 'invalid_signature') {
    console.log(`  Status         ${chalk.red('\u2717 Invalid Signature')}`);
  } else {
    console.log(`  Status         ${chalk.red('\u2717 Not a valid JWT')}`);
  }

  if (result.grantId) {
    console.log(`  Grant ID       ${result.grantId}`);
  }
  if (result.agentDid) {
    console.log(`  Agent DID      ${result.agentDid}`);
  }
  if (result.principal) {
    console.log(`  Principal      ${result.principal}`);
  }
  if (result.developer) {
    console.log(`  Developer      ${result.developer}`);
  }

  const now = new Date();

  if (result.issuedAt) {
    const iatDate = new Date(result.issuedAt);
    console.log('');
    console.log(`  Issued         ${formatUtcDate(Math.floor(iatDate.getTime() / 1000))} (${relativeTime(iatDate, now)})`);
  }
  if (result.expiresAt) {
    const expDate = new Date(result.expiresAt);
    const expStr = formatUtcDate(Math.floor(expDate.getTime() / 1000));
    const rel = relativeTime(expDate, now);
    if (result.status === 'expired') {
      console.log(`  Expires        ${chalk.red(expStr)} (${chalk.red(rel)})`);
    } else {
      console.log(`  Expires        ${expStr} (${rel})`);
    }
  }

  // Scopes
  if (result.scopes && result.scopes.length > 0) {
    console.log('');
    console.log(`  Scopes (${result.scopes.length})`);
    result.scopes.forEach((scope, i) => {
      const prefix = i < result.scopes!.length - 1 ? '\u251C' : '\u2514';
      console.log(`  ${prefix} ${scope}`);
    });
  }

  // Budget
  if (result.budget !== undefined) {
    console.log('');
    console.log(`  Budget         ${result.budget} remaining`);
  }

  // Delegation
  if (result.delegation) {
    console.log('');
    console.log('  Delegation');
    const depthLabel = result.delegation.depth === 0
      ? 'depth: 0 (direct grant)'
      : `depth: ${result.delegation.depth}`;
    console.log(`  \u2514 ${depthLabel}`);
    if (result.delegation.parentAgent) {
      console.log(`    parent agent: ${result.delegation.parentAgent}`);
    }
    if (result.delegation.parentGrant) {
      console.log(`    parent grant: ${result.delegation.parentGrant}`);
    }
  }

  // Signature
  console.log('');
  if (result.algorithm) {
    const kidPart = result.keyId ? `  kid: ${result.keyId}` : '';
    if (result.status === 'valid') {
      console.log(`  Signature      ${result.algorithm} ${chalk.green('\u2713')}${kidPart}`);
    } else if (result.status === 'invalid_signature') {
      console.log(`  Signature      ${result.algorithm} ${chalk.red('\u2717')}${kidPart}`);
    } else {
      console.log(`  Signature      ${result.algorithm}${kidPart}`);
    }
  }

  // Revocation
  if (result.revocation === 'checked_valid') {
    console.log(`  Revocation     ${chalk.green('\u2713 Not revoked')}`);
  } else if (result.revocation === 'checked_revoked') {
    console.log(`  Revocation     ${chalk.red('\u2717 Revoked')}`);
  } else if (result.revocation === 'check_failed') {
    console.log(`  Revocation     ${chalk.red('\u2717 Check failed (fail closed)')}`);
  } else {
    console.log(`  Revocation     ${chalk.dim('\u25CB Not checked (use --check-revocation)')}`);
  }

  // Timing
  console.log('');
  console.log(`  ${line}`);
  if (result.elapsedMs !== undefined) {
    console.log(`  Verified in ${result.elapsedMs}ms (${result.mode ?? 'offline'})`);
  }

  // Verbose: raw JWT data
  if (verbose && header && claims) {
    console.log('');
    console.log(chalk.bold('  JWT Header'));
    console.log('  ' + JSON.stringify(header, null, 2).split('\n').join('\n  '));
    console.log('');
    console.log(chalk.bold('  JWT Claims'));
    console.log('  ' + JSON.stringify(claims, null, 2).split('\n').join('\n  '));
  }

  // Suggestions for error states
  if (result.status === 'expired') {
    console.log('');
    console.log(chalk.yellow('  Hint: Token has expired. Re-authorize to obtain a new grant token.'));
  } else if (result.status === 'revocation_check_failed') {
    console.log('');
    console.log(chalk.red('  Warning: Live revocation check could not complete; verification failed closed.'));
  } else if (result.status === 'invalid_signature') {
    console.log('');
    console.log(chalk.red('  Warning: Signature verification failed. This token may be tampered with.'));
  }
  if (result.error && result.status !== 'malformed') {
    console.log(chalk.dim(`  Reason: ${result.error}`));
  }
  console.log('');
}

const ALLOWED_VERIFY_ALGORITHMS = ['RS256', 'ES256'];

function isValidGrantTokenTyp(
  header: jose.ProtectedHeaderParameters,
  claims: GrantTokenClaims,
): boolean {
  const isPre06 = claims['urn:grantex:grant'] === undefined && claims.scp !== undefined;
  if (header.typ === undefined && isPre06) return true;
  return typeof header.typ === 'string'
    && header.typ.toLowerCase().replace(/^application\//, '') === 'at+jwt';
}

function extractScopes(claims: GrantTokenClaims): string[] | undefined {
  const isPre06 = claims['urn:grantex:grant'] === undefined && claims.scp !== undefined;
  if (!isPre06 && typeof claims.scope === 'string') {
    return claims.scope.split(' ').filter((s) => s.length > 0);
  }
  if (Array.isArray(claims.scp)) {
    return claims.scp.filter((s): s is string => typeof s === 'string');
  }
  if (typeof claims.scope === 'string') {
    return claims.scope.split(' ').filter((s) => s.length > 0);
  }
  return undefined;
}

export function verifyCommand(): Command {
  const cmd = new Command('verify')
    .description('Verify a Grantex grant token and display rich information')
    .argument('[token]', 'Grant token (JWT) to verify')
    .option('--verbose', 'Show full JWT header and claims')
    .option('--json', 'Machine-readable JSON output')
    .option('--check-revocation', 'Perform live revocation check via API')
    .option('--audience <aud>', 'Expected token audience (aud claim)')
    .option('--jwks <url>', 'JWKS endpoint URL (overrides auto-discovery)')
    .option('--jwks-file <path>', 'Path to local JWKS JSON file')
    .option('--file <path>', 'Read token from a file')
    .option('--stdin', 'Read token from stdin')
    .option('--env <name>', 'Read token from an environment variable')
    .action(async (tokenArg: string | undefined, opts: {
      verbose?: boolean;
      json?: boolean;
      checkRevocation?: boolean;
      audience?: string;
      jwks?: string;
      jwksFile?: string;
      file?: string;
      stdin?: boolean;
      env?: string;
    }) => {
      const startTime = performance.now();
      const useJson = opts.json || isJsonMode();

      // Read token
      let token: string;
      try {
        token = readTokenInput(tokenArg, {
          file: opts.file,
          stdin: opts.stdin,
          env: opts.env,
        });
      } catch (err) {
        if (useJson) {
          console.log(JSON.stringify({ status: 'error', error: (err as Error).message }));
        } else {
          console.error(chalk.red('\u2717') + ` ${(err as Error).message}`);
        }
        process.exit(1);
        return;
      }

      // Decode header + payload
      let header: jose.ProtectedHeaderParameters;
      let claims: GrantTokenClaims;
      try {
        header = jose.decodeProtectedHeader(token);
        claims = jose.decodeJwt(token) as unknown as GrantTokenClaims;
      } catch {
        const result: VerifyResult = {
          status: 'malformed',
          error: 'Not a valid JWT',
          elapsedMs: Math.round(performance.now() - startTime),
        };
        if (useJson) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          printPretty(result);
        }
        process.exit(1);
        return;
      }

      // Check expiration
      const now = Math.floor(Date.now() / 1000);
      const hasExp = typeof claims.exp === 'number' && Number.isFinite(claims.exp);
      const isExpired = hasExp && claims.exp! < now;

      // Signature verification. Always performed: a token is never reported
      // valid on the strength of a successful decode alone.
      let signatureValid = false;
      let verifyError: string | undefined;
      let mode: 'offline' | 'online' = 'offline';
      // For an expired token the signature is still checked (so "expired"
      // is only reported for a token the issuer actually signed); jose's
      // exp check is bypassed by pinning the clock.
      const currentDate = isExpired ? new Date(0) : undefined;
      try {
        const verifyOpts: jose.JWTVerifyOptions = {
          algorithms: ALLOWED_VERIFY_ALGORITHMS,
          requiredClaims: ['exp'],
          ...(opts.audience !== undefined ? { audience: opts.audience } : {}),
          ...(currentDate !== undefined ? { currentDate } : {}),
        };
        if (opts.jwksFile) {
          // Offline JWKS file
          const jwksData = JSON.parse(readFileSync(opts.jwksFile, 'utf8'));
          const keySet = jose.createLocalJWKSet(jwksData);
          await jose.jwtVerify(token, keySet, verifyOpts);
        } else {
          mode = 'online';
          const { jwksUrl, issuer } = await resolveTrustedJwks(opts.jwks);
          const keySet = jose.createRemoteJWKSet(jwksUrl);
          await jose.jwtVerify(token, keySet, { ...verifyOpts, issuer });
        }
        if (!isValidGrantTokenTyp(header, claims)) {
          throw new Error('Token typ must be at+jwt');
        }
        signatureValid = true;
      } catch (err) {
        verifyError = err instanceof Error ? err.message : String(err);
      }

      // Only report "expired" when the issuer's signature was actually verified;
      // a forged expired token is always invalid_signature.
      let status: VerifyResult['status'];
      if (!signatureValid) {
        status = 'invalid_signature';
      } else {
        status = isExpired ? 'expired' : 'valid';
      }

      // Revocation check — fails closed if live check was requested and fails.
      let revocation: VerifyResult['revocation'] = 'not_checked';
      if (opts.checkRevocation) {
        try {
          // Dynamically import to avoid requiring config when not needed
          const { requireClient } = await import('../client.js');
          const client = await requireClient();
          const res = await client.tokens.verify(token);
          revocation = res.valid ? 'checked_valid' : 'checked_revoked';
          mode = 'online';
        } catch (err) {
          revocation = 'check_failed';
          verifyError = `Revocation check failed: ${err instanceof Error ? err.message : String(err)}`;
          if (status === 'valid') {
            status = 'revocation_check_failed';
          }
        }
      }

      const grantRecord = claims['urn:grantex:grant'];
      const grantId = grantRecord?.grant_id ?? claims.grnt ?? claims.jti;
      const agentDid = grantRecord?.agent_did ?? claims.agt;
      const developer = grantRecord?.developer_id ?? claims.dev;
      const delegationDepth = grantRecord?.delegation_depth ?? claims.delegationDepth;
      const parentAgent = grantRecord?.parent_agent_did ?? claims.parentAgt;
      const parentGrant = grantRecord?.parent_grant_id ?? claims.parentGrnt;
      const scopes = extractScopes(claims);

      const result: VerifyResult = {
        status: revocation === 'checked_revoked' ? 'invalid_signature' : status,
        grantId,
        agentDid,
        principal: claims.sub,
        developer,
        scopes,
        issuedAt: claims.iat ? new Date(claims.iat * 1000).toISOString() : undefined,
        expiresAt: claims.exp ? new Date(claims.exp * 1000).toISOString() : undefined,
        tokenId: claims.jti,
        budget: claims.bdg,
        audience: claims.aud,
        ...(delegationDepth !== undefined ? {
          delegation: {
            depth: delegationDepth,
            parentAgent,
            parentGrant,
          },
        } : {}),
        algorithm: header.alg,
        keyId: header.kid,
        revocation,
        elapsedMs: Math.round(performance.now() - startTime),
        mode,
        ...(verifyError !== undefined ? { error: verifyError } : {}),
      };

      if (useJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        printPretty(result, header, claims, opts.verbose);
      }

      if (result.status !== 'valid') {
        process.exit(1);
      }
    });

  return cmd;
}
