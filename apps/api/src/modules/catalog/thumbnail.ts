import sharp from 'sharp';

// A small server with 1 GB of RAM: keep libvips from caching and from using every core.
sharp.cache(false);
sharp.concurrency(1);

/** Twice the widest cover on screen. */
const MAX_WIDTH = 480;
const MAX_HEIGHT = 960;
const MAX_PIXELS = 50_000_000;

/** Catalog covers are often full-size scans of 1-2 MB, shown at the size of a stamp. Throws on broken images. */
export async function makeThumbnail(image: Uint8Array, format: 'webp' | 'jpeg'): Promise<Buffer> {
  const resized = sharp(image, { limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize({ width: MAX_WIDTH, height: MAX_HEIGHT, fit: 'inside', withoutEnlargement: true });
  return format === 'webp'
    ? resized.webp({ quality: 76 }).toBuffer()
    : resized.flatten({ background: '#fff' }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
}
