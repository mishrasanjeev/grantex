import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setSafeFetchForTests } from '../src/lib/url-security.js';

// Unmock the real implementation
vi.unmock('../src/lib/email.js');

// Hoist mock config and fetch
const { mockConfig, mockFetch } = vi.hoisted(() => {
  const mockConfig = {
    emailApiKey: null as string | null,
    emailFrom: 'Grantex <sanjeev@orchestrum.in>',
  };
  const mockFetch = vi.fn();
  return { mockConfig, mockFetch };
});

vi.mock('../src/config.js', () => ({ config: mockConfig }));

import { sendEmail, verificationEmailHtml } from '../src/lib/email.js';

beforeEach(() => {
  mockConfig.emailApiKey = null;
  mockConfig.emailFrom = 'Grantex <sanjeev@orchestrum.in>';
  mockFetch.mockReset();
  setSafeFetchForTests(async (url, init) => mockFetch(url, init));
});

afterEach(() => {
  setSafeFetchForTests(null);
});

describe('sendEmail', () => {
  it('throws when RESEND_API_KEY not configured', async () => {
    mockConfig.emailApiKey = null;

    await expect(
      sendEmail({ to: 'user@example.com', subject: 'Test', html: '<p>Hi</p>' }),
    ).rejects.toThrow('Email not configured: RESEND_API_KEY is required');
  });

  it('calls safeFetch with correct params and timeout signal', async () => {
    mockConfig.emailApiKey = 'test-resend-key';
    mockFetch.mockResolvedValueOnce({ ok: true });

    await sendEmail({
      to: 'user@example.com',
      subject: 'Welcome',
      html: '<p>Hello</p>',
    });

    expect(mockFetch).toHaveBeenCalledWith('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer test-resend-key',
      },
      body: JSON.stringify({
        from: 'Grantex <sanjeev@orchestrum.in>',
        to: 'user@example.com',
        subject: 'Welcome',
        html: '<p>Hello</p>',
      }),
      signal: expect.any(AbortSignal),
    });
  });

  it('throws when response not ok and bounds error body length', async () => {
    mockConfig.emailApiKey = 'test-resend-key';
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 422,
      text: vi.fn().mockResolvedValue('x'.repeat(2048)),
    });

    let caught: Error | null = null;
    try {
      await sendEmail({ to: 'bad@', subject: 'Test', html: '<p>Hi</p>' });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).not.toBeNull();
    expect(caught!.message.startsWith('Email send failed (422): ')).toBe(true);
    expect(caught!.message.length).toBeLessThanOrEqual('Email send failed (422): '.length + 1024);
  });
});

describe('verificationEmailHtml', () => {
  it('generates correct URL and HTML structure', () => {
    const html = verificationEmailHtml('tok_abc123', 'https://grantex.dev');

    expect(html).toContain('https://grantex.dev/v1/signup/verify/tok_abc123');
    expect(html).toContain('Verify your email');
    expect(html).toContain('Verify Email');
    expect(html).toContain('This link expires in 24 hours');
  });

  it('includes the verify URL in both button and plaintext', () => {
    const html = verificationEmailHtml('tok_xyz', 'https://auth.example.com');
    const url = 'https://auth.example.com/v1/signup/verify/tok_xyz';

    // URL appears in href and in the "Or copy this link" text
    const occurrences = html.split(url).length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });
});
