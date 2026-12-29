import { NextRequest, NextResponse } from 'next/server';
import { Grantex } from '@grantex/sdk';
import { cookies } from 'next/headers';

const ALLOWED_BASE_URLS = new Map<string, string>([
  ['https://api.grantex.dev', 'https://api.grantex.dev'],
  ['http://localhost:3001', 'http://localhost:3001'],
]);

function getBaseUrl(): string {
  const raw = process.env['GRANTEX_URL'] ?? 'https://api.grantex.dev';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`GRANTEX_URL must be one of: ${[...ALLOWED_BASE_URLS.keys()].join(', ')}`);
  }
  const canonical = ALLOWED_BASE_URLS.get(parsed.origin);
  if (!canonical || parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '' || parsed.username !== '' || parsed.password !== '') {
    throw new Error(`GRANTEX_URL must be one of: ${[...ALLOWED_BASE_URLS.keys()].join(', ')}`);
  }
  return canonical;
}

const API_KEY = process.env['GRANTEX_API_KEY'] ?? '';
const APP_URL = process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000';

export async function POST(request: NextRequest) {
  if (!API_KEY) {
    return NextResponse.json({ error: 'GRANTEX_API_KEY not configured' }, { status: 500 });
  }

  let baseUrl: string;
  try {
    baseUrl = getBaseUrl();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid GRANTEX_URL';
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const gx = new Grantex({ apiKey: API_KEY, baseUrl });

  let body: { code?: string; state?: string };
  try {
    body = await request.json() as { code?: string; state?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const { code, state } = body;

  if (!code || !state) {
    return NextResponse.json({ error: 'code and state are required' }, { status: 400 });
  }

  try {
    const cookieStore = await cookies();
    const agentId = cookieStore.get('grantex_agent_id')?.value;
    const agentDid = cookieStore.get('grantex_agent_did')?.value;
    const expectedState = cookieStore.get('grantex_state')?.value;

    if (!agentId || !agentDid || !expectedState) {
      return NextResponse.json({ error: 'Authorization session expired; restart the demo' }, { status: 400 });
    }
    if (state !== expectedState) {
      return NextResponse.json({ error: 'State mismatch; authorization rejected' }, { status: 400 });
    }

    // Exchange authorization code for grant token
    const token = await gx.tokens.exchange({ code, agentId, redirectUri: `${APP_URL}/callback` });

    // Log an audit entry (best-effort — don't fail the demo if this errors)
    let auditEntryId: string | null = null;
    try {
      const auditEntry = await gx.audit.log({
        agentId,
        agentDid,
        grantId: token.grantId,
        principalId: 'demo-user',
        action: 'demo.token_exchanged',
        status: 'success',
        metadata: { source: 'nextjs-starter' },
      });
      auditEntryId = auditEntry.entryId ?? null;
    } catch {
      // Audit logging is non-critical for the demo
    }

    cookieStore.delete('grantex_agent_id');
    cookieStore.delete('grantex_agent_did');
    cookieStore.delete('grantex_state');

    return NextResponse.json({
      grantToken: token.grantToken,
      grantId: token.grantId,
      scopes: token.scopes,
      expiresAt: token.expiresAt,
      ...(auditEntryId ? { auditEntryId } : {}),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
