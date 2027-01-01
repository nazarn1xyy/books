import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { unzipSync } from 'fflate';
import { makeThumbnail } from './thumbnail';

const gzipAsync = promisify(gzip);
/** Unpacked size the API can process within its memory limit; bigger books are served as they are. */
const MAX_XML_BYTES = 24 * 1024 * 1024;
const BINARY = /<binary[\s>][\s\S]*?<\/binary>/g;

const attribute = (tag: string, name: string): string => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] ?? '';

/** Id of the image the book declares as its cover. */
function coverId(xml: string): string {
  for (const [block] of xml.matchAll(/<coverpage[\s>][\s\S]*?<\/coverpage>/g)) {
    const image = block.match(/<image\s[^>]*>/)?.[0];
    if (image) return (image.match(/\s(?:[\w-]+:)?href\s*=\s*["']([^"']*)["']/)?.[1] ?? '').replace(/^#/, '');
  }
  return '';
}

function unpack(file: Uint8Array): Uint8Array | null {
  const isZip = file[0] === 0x50 && file[1] === 0x4b && file[2] === 0x03 && file[3] === 0x04;
  if (!isZip) return file.length <= MAX_XML_BYTES ? file : null;
  let found = false;
  const entries = unzipSync(file, {
    filter: ({ name, originalSize }) => {
      if (found || !name.endsWith('.fb2') || originalSize > MAX_XML_BYTES) return false;
      return (found = true);
    },
  });
  return Object.values(entries)[0] ?? null;
}

export interface SlimBook {
  /** Gzipped FB2 document. */
  document: Buffer;
  /** The embedded cover as a thumbnail. */
  cover: Buffer | null;
}

/**
 * The reader shows text and a small cover, yet embedded pictures are most of a book file. Returns
 * the gzipped FB2 document without them (cover reduced to a thumbnail), on average 5 times smaller,
 * or null when the file is not something we can safely rewrite. The text is not touched: the
 * document is handled as raw bytes (latin1), so its own encoding stays intact.
 */
export async function slimFb2(file: Uint8Array): Promise<SlimBook | null> {
  const bytes = unpack(file);
  // FB2 in UTF-16 would not survive byte-wise matching.
  if (!bytes || bytes[0] === 0 || bytes[1] === 0 || bytes[0] === 0xff || bytes[0] === 0xfe) return null;
  const xml = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  if (!xml.slice(0, 4096).includes('<FictionBook')) return null;

  const binaries = [...xml.matchAll(BINARY)].map(([block]) => {
    const tag = block.slice(0, block.indexOf('>') + 1);
    return { block, tag, id: attribute(tag, 'id'), type: attribute(tag, 'content-type') };
  });
  // The same choice as the reader's parser makes (apps/web fb2Parser), on the full list of images.
  const wanted = coverId(xml);
  const cover =
    (wanted && binaries.find((b) => b.id.replace(/^#/, '') === wanted)) ||
    binaries.find((b) => b.id.toLowerCase().includes('cover') || b.type.toLowerCase().startsWith('image/')) ||
    binaries[0];
  const thumbnail = cover ? await thumbnailOf(cover.block) : null;
  const coverBlock =
    cover && thumbnail
      ? `<binary id="${cover.id}" content-type="image/jpeg">${thumbnail.toString('base64')}</binary>`
      : (cover?.block ?? ''); // an image we cannot read: the reader decides

  let kept = false;
  const slim = xml.replace(BINARY, (block) => {
    if (kept || block !== cover?.block) return '';
    kept = true;
    return coverBlock;
  });
  return { document: await gzipAsync(Buffer.from(slim, 'latin1'), { level: 6 }), cover: thumbnail };
}

async function thumbnailOf(block: string): Promise<Buffer | null> {
  const base64 = block.slice(block.indexOf('>') + 1, block.lastIndexOf('</'));
  return makeThumbnail(Buffer.from(base64, 'base64'), 'jpeg').catch(() => null);
}
