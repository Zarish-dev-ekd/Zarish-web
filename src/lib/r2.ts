/**
 * ZARISH — Zero-Dependency Cloudflare R2 Storage Client (AWS Signature V4)
 *
 * Compresses uploaded images to lightweight WebP via `sharp` and uploads them
 * to Cloudflare R2 (`zarish-media`) with 1-year immutable CDN cache headers,
 * served publicly via https://media.zarishbynehalamufeed.com with $0 egress.
 */

import crypto from 'crypto';
import sharp from 'sharp';

export interface R2UploadResult {
  public_id: string;
  secure_url: string;
  width: number;
  height: number;
  format: string;
  sizeBytes: number;
}

function getR2Config() {
  const endpoint = (process.env.R2_ENDPOINT || '').trim().replace(/\/+$/, '');
  const bucket = (process.env.R2_BUCKET_NAME || 'zarish-media').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const publicUrl = (
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL ||
    process.env.R2_PUBLIC_URL ||
    'https://media.zarishbynehalamufeed.com'
  )
    .trim()
    .replace(/\/+$/, '');

  return { endpoint, bucket, accessKeyId, secretAccessKey, publicUrl };
}

export function isR2Configured(): boolean {
  const { endpoint, bucket, accessKeyId, secretAccessKey } = getR2Config();
  return Boolean(endpoint && bucket && accessKeyId && secretAccessKey);
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeS3Key(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Performs an AWS Signature V4 signed HTTP request against Cloudflare R2 S3 API.
 */
async function signedR2Request(params: {
  method: 'PUT' | 'DELETE' | 'HEAD' | 'GET';
  key: string;
  body?: Buffer;
  contentType?: string;
  cacheControl?: string;
}): Promise<Response> {
  const { endpoint, bucket, accessKeyId, secretAccessKey } = getR2Config();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('Cloudflare R2 environment variables are not configured.');
  }

  const region = 'auto';
  const service = 's3';
  const cleanKey = params.key.replace(/^\/+/, '');
  const endpointUrl = new URL(endpoint);
  const canonicalUri = `/${encodeURIComponent(bucket)}/${encodeS3Key(cleanKey)}`;
  const targetUrl = `${endpointUrl.origin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const payload = params.body ?? Buffer.alloc(0);
  const payloadHash = sha256Hex(payload);

  const headersToSign: Record<string, string> = {
    host: endpointUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };

  if (params.contentType) {
    headersToSign['content-type'] = params.contentType;
  }
  if (params.cacheControl) {
    headersToSign['cache-control'] = params.cacheControl;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${headersToSign[k].trim()}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const requestHeaders: Record<string, string> = {
    Authorization: authorization,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) requestHeaders['Content-Type'] = params.contentType;
  if (params.cacheControl) requestHeaders['Cache-Control'] = params.cacheControl;

  return fetch(targetUrl, {
    method: params.method,
    headers: requestHeaders,
    body: params.method === 'PUT' ? new Uint8Array(payload) : undefined,
  });
}

function sanitizeFolder(folder: string): string {
  const cleaned = (folder || 'zarish')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/');
  return cleaned || 'zarish';
}

/**
 * Optimizes an image buffer via Sharp (auto-orient, max dimension cap, crisp WebP)
 * and uploads it to Cloudflare R2 with 1-year immutable CDN cache headers.
 */
export async function uploadImageToR2(
  input: Buffer | string,
  folder: string = 'zarish',
  customKey?: string
): Promise<R2UploadResult> {
  const { publicUrl } = getR2Config();
  let rawBuffer: Buffer;

  if (typeof input === 'string') {
    if (input.startsWith('data:')) {
      const base64Part = input.split(',')[1] || '';
      rawBuffer = Buffer.from(base64Part, 'base64');
    } else if (/^https?:\/\//i.test(input)) {
      const dl = await fetch(input);
      if (!dl.ok) {
        throw new Error(`Failed to fetch remote image (${dl.status})`);
      }
      rawBuffer = Buffer.from(await dl.arrayBuffer());
    } else {
      rawBuffer = Buffer.from(input, 'base64');
    }
  } else {
    rawBuffer = input;
  }

  const safeFolder = sanitizeFolder(folder);
  const isHero = safeFolder.includes('hero') || safeFolder.includes('banner');
  const maxWidth = isHero ? 1920 : 1400;
  const maxHeight = isHero ? 1920 : 1800;

  // Compress & convert to WebP (preserves transparency, auto-rotates iPhone EXIF, shrinks ~80%)
  const processed = await sharp(rawBuffer)
    .rotate()
    .resize({
      width: maxWidth,
      height: maxHeight,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 82, effort: 4 })
    .toBuffer({ resolveWithObject: true });

  const key =
    customKey ||
    `${safeFolder}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.webp`;

  const res = await signedR2Request({
    method: 'PUT',
    key,
    body: processed.data,
    contentType: 'image/webp',
    cacheControl: 'public, max-age=31536000, immutable',
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Cloudflare R2 upload failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  return {
    public_id: key,
    secure_url: `${publicUrl}/${key}`,
    width: processed.info.width || 0,
    height: processed.info.height || 0,
    format: 'webp',
    sizeBytes: processed.data.length,
  };
}

/**
 * Deletes an object from Cloudflare R2 by its key (public_id).
 */
export async function deleteFromR2(key: string): Promise<boolean> {
  try {
    const cleanKey = key.replace(/^\/+/, '');
    if (!cleanKey) return false;
    const res = await signedR2Request({
      method: 'DELETE',
      key: cleanKey,
    });
    return res.ok || res.status === 404;
  } catch (err) {
    console.error('[R2 Delete Error]:', err);
    return false;
  }
}
