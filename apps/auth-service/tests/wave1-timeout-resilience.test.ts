import { describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_LIST_CAPACITY,
  TOKEN_STATUS,
  decodeBitstringStatusListAsync,
  decodeTokenStatusListAsync,
  encodeBitstringStatusList,
  encodeBitstringStatusListAsync,
  encodeTokenStatusList,
  encodeTokenStatusListAsync,
} from '../src/lib/registry/status-list-codec.js';
import { resolvePinnedOutboundTarget } from '../src/lib/url-security.js';

describe('Wave 1 auth-service timeout & async codec resilience', () => {
  it('aborts hung DNS resolution immediately when caller signal fires', async () => {
    const controller = new AbortController();
    const hangingResolver = () => new Promise<never>(() => {});
    setTimeout(() => controller.abort(new Error('caller aborted')), 15);
    await expect(
      resolvePinnedOutboundTarget(
        'https://provider.example/webhook',
        { allowedProtocols: ['https:'], allowInsecureHttp: false, allowPrivateHosts: false },
        hangingResolver,
        { signal: controller.signal, dnsTimeoutMs: 5_000 },
      ),
    ).rejects.toThrow();
  });

  it('times out hung DNS resolution at dnsTimeoutMs', async () => {
    const hangingResolver = () => new Promise<never>(() => {});
    await expect(
      resolvePinnedOutboundTarget(
        'https://provider.example/webhook',
        { allowedProtocols: ['https:'], allowInsecureHttp: false, allowPrivateHosts: false },
        hangingResolver,
        { dnsTimeoutMs: 25 },
      ),
    ).rejects.toThrow(/DNS lookup timed out/i);
  });

  it('produces identical output from async and sync status-list codecs', async () => {
    const entries = [
      { idx: 1, status: TOKEN_STATUS.INVALID },
      { idx: 42, status: TOKEN_STATUS.SUSPENDED },
    ];
    const syncLst = encodeTokenStatusList(entries, { bits: 2, size: 128 });
    const asyncLst = await encodeTokenStatusListAsync(entries, { bits: 2, size: 128 });
    expect(asyncLst).toBe(syncLst);

    const decoded = await decodeTokenStatusListAsync({ bits: 2, lst: asyncLst });
    expect(decoded.statusAt(0)).toBe(TOKEN_STATUS.VALID);
    expect(decoded.statusAt(1)).toBe(TOKEN_STATUS.INVALID);
    expect(decoded.statusAt(42)).toBe(TOKEN_STATUS.SUSPENDED);

    const syncBsl = encodeBitstringStatusList([3, 1024], ACCEPTANCE_LIST_CAPACITY);
    const asyncBsl = await encodeBitstringStatusListAsync([3, 1024], ACCEPTANCE_LIST_CAPACITY);
    expect(asyncBsl).toBe(syncBsl);

    const decodedBsl = await decodeBitstringStatusListAsync(asyncBsl);
    expect(decodedBsl.isSet(3)).toBe(true);
    expect(decodedBsl.isSet(4)).toBe(false);
    expect(decodedBsl.isSet(1024)).toBe(true);
  });
});
