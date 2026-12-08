import { ConfigService } from '@nestjs/config';
import { BUCKETS, StorageService } from './storage.service';

/**
 * Presigned URLs for the private `documents` bucket.
 *
 * S3v4 presigning is a local HMAC, so none of this touches the network. What is
 * pinned here is everything a caller relies on without seeing it: the URL
 * points at the browser-facing host, it expires on the clamped TTL, it forces a
 * download unless asked otherwise, and an unsafe ref or key never reaches S3.
 */
function storage(extra: Record<string, string> = {}) {
  return new StorageService(
    new ConfigService({
      S3_ENDPOINT: 'http://minio:9000',
      S3_PUBLIC_URL: 'http://localhost:9000/',
      S3_ACCESS_KEY: 'test-access',
      S3_SECRET_KEY: 'test-secret',
      ...extra,
    }),
  );
}

describe('StorageService.signedUrl', () => {
  it('signs against the public host, not the in-network endpoint', async () => {
    const url = new URL(
      await storage().signedUrl(BUCKETS.DOCUMENTS, 'uploads/a.pdf'),
    );

    // An S3v4 signature covers the host: a URL signed for minio:9000 would be
    // unreachable from a browser.
    expect(url.host).toBe('localhost:9000');
    expect(url.pathname).toBe('/documents/uploads/a.pdf');
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });

  it('forces a download by default, and goes inline only when asked', async () => {
    const s = storage();
    const download = new URL(
      await s.signedUrl(BUCKETS.DOCUMENTS, 'k.pdf', {
        downloadName: 'notes.pdf',
      }),
    );
    const inline = new URL(
      await s.signedUrl(BUCKETS.DOCUMENTS, 'k.pdf', { inline: true }),
    );

    expect(download.searchParams.get('response-content-disposition')).toMatch(
      /^attachment/,
    );
    expect(download.searchParams.get('response-content-disposition')).toMatch(
      /notes\.pdf/,
    );
    expect(inline.searchParams.get('response-content-disposition')).toMatch(
      /^inline/,
    );
  });

  it.each([
    [undefined, 120],
    ['300', 300],
    ['30', 30],
    ['600', 600],
    ['5', 120],
    ['3600', 120],
    ['abc', 120],
  ])(
    'S3_SIGNED_URL_TTL_SECONDS=%p expires after %ps',
    async (raw, expected) => {
      const s = storage(
        raw === undefined ? {} : { S3_SIGNED_URL_TTL_SECONDS: raw },
      );
      const url = new URL(await s.signedUrl(BUCKETS.DOCUMENTS, 'k.pdf'));

      expect(s.signedUrlTtl).toBe(expected);
      expect(url.searchParams.get('X-Amz-Expires')).toBe(String(expected));
    },
  );
});

describe('StorageService refusals', () => {
  it.each([
    'documents/../user-avatar/x.png',
    '/documents/x',
    'documents/a\\b',
    '',
  ])('signs nothing for the unsafe ref %p', async (ref) => {
    await expect(storage().signedUrlForRef(ref)).resolves.toBeNull();
  });

  it('signs a well-formed ref', async () => {
    const url = await storage().signedUrlForRef('documents/uploads/a.pdf');
    expect(url).toContain('/documents/uploads/a.pdf');
  });

  it('refuses to write an unsafe key before any request is made', async () => {
    await expect(
      storage().upload(
        BUCKETS.DOCUMENTS,
        '../escape.pdf',
        Buffer.from('x'),
        'application/pdf',
      ),
    ).rejects.toThrow('Refusing to write an unsafe storage key');
  });
});
