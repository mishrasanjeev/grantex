/**
 * Personal data breach register helpers.
 *
 * DPDP Act 2023 s.8(6) and DPDP Rules 2025 r.7 — Data Fiduciaries must notify
 * the Data Protection Board and affected Data Principals of personal data
 * breaches and file a detailed report within 72 hours (or an approved
 * extension).
 */

import type {
  BreachIntimationParams,
  BreachPage,
  BreachRecord,
  ListBreachesOptions,
  RecordBreachParams,
  UpdateBreachParams,
} from '../types.js';
import { BreachError } from '../errors.js';
import { asObject, dpdpRequest, dpdpUrl, nextCursorOf, seg, type HttpFailure } from '../http.js';

const BREACHES = seg('breaches');
const PRINCIPAL_INTIMATIONS = seg('principal-intimations');

function failure(fallback: string) {
  return (f: HttpFailure) => new BreachError(f.message ?? `${fallback} (${f.statusCode})`, f);
}

/**
 * Record a personal data breach (`POST /v1/dpdp/breaches`).
 */
export async function recordBreach(
  params: RecordBreachParams,
  apiKey: string,
  baseUrl: string,
): Promise<BreachRecord> {
  if (!params.description) throw new BreachError('description is required');
  if (!params.nature) throw new BreachError('nature is required');
  if (!params.extent) throw new BreachError('extent is required');
  if (params.affectedCount === undefined && (!params.affectedDataPrincipalIds || params.affectedDataPrincipalIds.length === 0)) {
    throw new BreachError('affectedCount or affectedDataPrincipalIds is required');
  }

  const { data } = await dpdpRequest(
    { method: 'POST', url: dpdpUrl(baseUrl, [BREACHES]), apiKey, body: params },
    failure('Failed to record personal data breach'),
  );
  return asObject(data) as unknown as BreachRecord;
}

/**
 * List recorded personal data breaches, newest first (`GET /v1/dpdp/breaches`).
 */
export async function listBreaches(
  apiKey: string,
  baseUrl: string,
  options: ListBreachesOptions = {},
): Promise<BreachPage> {
  const { data } = await dpdpRequest(
    {
      method: 'GET',
      url: dpdpUrl(baseUrl, [BREACHES], {
        status: options.status,
        limit: options.limit,
        cursor: options.cursor,
      }),
      apiKey,
    },
    failure('Failed to list personal data breaches'),
  );
  const raw = asObject(data);
  return {
    breaches: Array.isArray(raw.breaches) ? (raw.breaches as BreachRecord[]) : [],
    nextCursor: nextCursorOf(raw),
  };
}

/**
 * Get a recorded personal data breach and its intimation summary
 * (`GET /v1/dpdp/breaches/:breachId`).
 */
export async function getBreach(
  breachId: string,
  apiKey: string,
  baseUrl: string,
): Promise<BreachRecord> {
  const { data } = await dpdpRequest(
    { method: 'GET', url: dpdpUrl(baseUrl, [BREACHES, breachId]), apiKey },
    failure(`Failed to get personal data breach ${breachId}`),
  );
  return asObject(data) as unknown as BreachRecord;
}

/**
 * Update a personal data breach (`PATCH /v1/dpdp/breaches/:breachId`).
 */
export async function updateBreach(
  breachId: string,
  params: UpdateBreachParams,
  apiKey: string,
  baseUrl: string,
): Promise<BreachRecord> {
  const { data } = await dpdpRequest(
    { method: 'PATCH', url: dpdpUrl(baseUrl, [BREACHES, breachId]), apiKey, body: params },
    failure(`Failed to update personal data breach ${breachId}`),
  );
  return asObject(data) as unknown as BreachRecord;
}

/**
 * Record intimations sent to affected Data Principals for a breach
 * (`POST /v1/dpdp/breaches/:breachId/principal-intimations`).
 */
export async function recordBreachIntimations(
  breachId: string,
  params: BreachIntimationParams,
  apiKey: string,
  baseUrl: string,
): Promise<Record<string, unknown>> {
  if (!params.channel) throw new BreachError('channel is required');
  if (!Array.isArray(params.dataPrincipalIds) || params.dataPrincipalIds.length === 0) {
    throw new BreachError('dataPrincipalIds must be a non-empty array');
  }
  const { data } = await dpdpRequest(
    {
      method: 'POST',
      url: dpdpUrl(baseUrl, [BREACHES, breachId, PRINCIPAL_INTIMATIONS]),
      apiKey,
      body: params,
    },
    failure(`Failed to record principal intimations for breach ${breachId}`),
  );
  return asObject(data);
}
