import { gunzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { slimFb2 } from '../src/modules/catalog/book-slimmer';

const image = async (width: number) =>
  (await sharp({ create: { width, height: width * 1.5, channels: 3, background: '#a33' } }).png({ compressionLevel: 0 }).toBuffer()).toString('base64');
const big = await image(900);
const TEXT = '<body><section><p>Текст книги &amp; ещё</p></section></body>';
const fb2 = (binaries: string, cover = '') =>
  `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns:l="x"><description>${cover}</description>${TEXT}${binaries}</FictionBook>`;
const slim = async (xml: string) => gunzipSync((await slimFb2(zipSync({ 'b.fb2': strToU8(xml) })))!.document).toString('utf8');

describe('slimFb2', () => {
  it('drops pictures, keeps the text and a small version of the declared cover', async () => {
    const xml = await slim(
      fb2(`<binary id="p.png" content-type="image/png">${big}</binary><binary id="c.png" content-type="image/png">${big}</binary>`, '<coverpage><image l:href="#c.png"/></coverpage>'),
    );
    expect(xml).toContain(TEXT);
    const binaries = xml.match(/<binary[\s\S]*?<\/binary>/g)!;
    expect(binaries).toHaveLength(1);
    expect(binaries[0]).toMatch(/^<binary id="c.png" content-type="image\/jpeg">/);
    const meta = await sharp(Buffer.from(binaries[0]!.replace(/<[^>]*>/g, ''), 'base64')).metadata();
    expect(meta.width).toBe(480);
  });

  it('keeps an unreadable cover as it is', async () => {
    expect(await slim(fb2('<binary id="cover.jpg">AAAA</binary>'))).toContain('<binary id="cover.jpg">AAAA</binary>');
  });

  it('keeps the bytes of other encodings', async () => {
    const xml = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="windows-1251"?><FictionBook><p>'), Buffer.from([0xcf, 0xf0]), Buffer.from('</p></FictionBook>')]);
    expect(gunzipSync((await slimFb2(xml))!.document)).toEqual(xml);
  });

  it('does not touch what is not an FB2 text', async () => {
    expect(await slimFb2(Buffer.from('BOOK'))).toBeNull();
    expect(await slimFb2(Buffer.from('\uFEFF<FictionBook/>', 'utf16le'))).toBeNull();
    expect(await slimFb2(zipSync({ 'a.txt': strToU8('x') }))).toBeNull();
  });
});
