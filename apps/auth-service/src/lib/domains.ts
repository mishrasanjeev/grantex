/**
 * Custom domain DNS verification.
 *
 * Verifies domain ownership via DNS TXT record: _grantex.{domain} = {verificationToken}
 */

import { resolve } from 'node:dns/promises';

export const DNS_VERIFY_TIMEOUT_MS = 5_000;

/**
 * Verify a custom domain by checking for a DNS TXT record.
 *
 * Expects: TXT record at `_grantex.{domain}` containing the verification token.
 */
export async function verifyDomainDns(
  domain: string,
  expectedToken: string,
  timeoutMs: number = DNS_VERIFY_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('DNS verification timed out')), timeoutMs);
      timer.unref?.();
    });
    const records = await Promise.race([
      resolve(`_grantex.${domain}`, 'TXT'),
      timeout,
    ]);
    // DNS TXT records come as arrays of string chunks
    for (const record of records) {
      const value = Array.isArray(record) ? record.join('') : String(record);
      if (value === expectedToken) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
