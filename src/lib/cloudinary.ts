import { v2 as cloudinary } from 'cloudinary';
import { deleteFromR2, isR2Configured, uploadImageToR2 } from './r2';

cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || 'sjo0iipf',
  api_key: process.env.CLOUDINARY_API_KEY || '',
  api_secret: process.env.CLOUDINARY_API_SECRET || '',
  secure: true,
});

/**
 * Primary image upload entrypoint for Admin API (/api/upload).
 * Uses Cloudflare R2 (zero-egress CDN at media.zarishbynehalamufeed.com) whenever
 * R2 credentials are configured, with Sharp WebP compression built in.
 */
export async function uploadImage(
  fileBuffer: Buffer | string,
  folder: string = 'zarish'
): Promise<{
  public_id: string;
  secure_url: string;
  width: number;
  height: number;
  format: string;
}> {
  if (isR2Configured()) {
    const r2Result = await uploadImageToR2(fileBuffer, folder);
    return {
      public_id: r2Result.public_id,
      secure_url: r2Result.secure_url,
      width: r2Result.width,
      height: r2Result.height,
      format: r2Result.format,
    };
  }

  return new Promise((resolve, reject) => {
    const uploadOptions = {
      folder,
      resource_type: 'image' as const,
      transformation: [{ quality: 'auto:best' }, { fetch_format: 'auto' }],
    };

    if (typeof fileBuffer === 'string') {
      cloudinary.uploader.upload(fileBuffer, uploadOptions, (error, result) => {
        if (error || !result) {
          return reject(error || new Error('Upload failed with no result'));
        }
        resolve({
          public_id: result.public_id,
          secure_url: result.secure_url,
          width: result.width,
          height: result.height,
          format: result.format,
        });
      });
    } else {
      const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
        if (error || !result) {
          return reject(error || new Error('Upload stream failed'));
        }
        resolve({
          public_id: result.public_id,
          secure_url: result.secure_url,
          width: result.width,
          height: result.height,
          format: result.format,
        });
      });
      stream.end(fileBuffer);
    }
  });
}

export async function deleteImage(publicId: string): Promise<boolean> {
  if (!publicId) return false;

  if (isR2Configured() && (publicId.endsWith('.webp') || publicId.includes('.'))) {
    const deleted = await deleteFromR2(publicId);
    if (deleted) return true;
  }

  try {
    const result = await cloudinary.uploader.destroy(publicId);
    return result.result === 'ok';
  } catch (err) {
    console.error('Image delete error:', err);
    return false;
  }
}

export default cloudinary;
