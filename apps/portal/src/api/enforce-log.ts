import { api } from './client';
import type { AuditEntry } from './types';

export interface EnforceLogEntry {
  id: string;
  timestamp: string;
  agentId: string;
  agentDid: string;
  connector: string;
  tool: string;
  permission: string;
  result: 'allowed' | 'denied';
  reason: string;
  scopes: string[];
  grantId: string;
}

export interface EnforceLogResponse {
  entries: EnforceLogEntry[];
  total: number;
  page: number;
  pageSize: number;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function toEnforceEntry(entry: AuditEntry): EnforceLogEntry {
  const meta = entry.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
  const actionParts = entry.action.split('.');
  const inferredConnector = actionParts.length > 1 ? actionParts[0]! : 'general';
  const inferredTool = actionParts.length > 1 ? actionParts.slice(1).join('.') : entry.action;
  const result: 'allowed' | 'denied' = entry.status === 'success' ? 'allowed' : 'denied';
  return {
    id: entry.entryId,
    timestamp: entry.timestamp,
    agentId: entry.agentId,
    agentDid: entry.agentDid,
    connector: asString(meta['connector'], inferredConnector),
    tool: asString(meta['tool'], inferredTool),
    permission: asString(meta['permission'], 'execute'),
    result,
    reason: asString(meta['reason'], entry.status === 'blocked' ? 'Blocked by policy or scope check' : entry.status === 'failure' ? 'Enforcement failure' : 'Allowed'),
    scopes: asStringArray(meta['scopes']),
    grantId: entry.grantId,
  };
}

export async function listEnforceLogs(params?: {
  result?: string;
  connector?: string;
  agentId?: string;
  page?: number;
  pageSize?: number;
}): Promise<EnforceLogResponse> {
  const q = new URLSearchParams();
  if (params?.agentId) q.set('agentId', params.agentId);
  const qs = q.toString();
  const res = await api.get<{ entries?: AuditEntry[] }>(`/v1/audit/entries${qs ? `?${qs}` : ''}`);
  let mapped = (res.entries ?? []).map(toEnforceEntry);

  if (params?.result && params.result !== 'all') {
    mapped = mapped.filter((e) => e.result === params.result);
  }
  if (params?.connector && params.connector !== 'all') {
    mapped = mapped.filter((e) => e.connector === params.connector);
  }

  const page = Math.max(1, params?.page ?? 1);
  const pageSize = Math.max(1, params?.pageSize ?? 50);
  const start = (page - 1) * pageSize;
  return {
    entries: mapped.slice(start, start + pageSize),
    total: mapped.length,
    page,
    pageSize,
  };
}
