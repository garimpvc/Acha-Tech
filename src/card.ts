import sharp from 'sharp';
import { resolve } from 'node:path';
import { brl, compact } from './copy.ts';
import type { FetchLike } from './shopee.ts';

const FONT_DIR = resolve(import.meta.dirname, '../assets/fonts');
const W = 1080;
const H = 1350;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function textImage(markup: string, font: string, fontfile: string, width: number, align: 'left' | 'centre' = 'left') {
  return sharp({
    text: { text: markup, font, fontfile: resolve(FONT_DIR, fontfile), width, rgba: true, align, wrap: 'word' },
  })
    .png()
    .toBuffer();
}

export interface CardInput {
  brand: string;
  brandColor: string;
  name: string;
  price: number | null;
  originalPrice?: number | null;
  discount?: number;
  rating?: number | null;
  sales?: number;
  image: Buffer | null;
}

/** Arte 1080x1350 (4:5): foto real do produto em quadrado arredondado, nome, preço e selo. */
export async function renderCard(i: CardInput): Promise<Buffer> {
  const layers: sharp.OverlayOptions[] = [];
  const pad = 72;

  // Marca no topo
  const brandText = await textImage(`<span foreground="${i.brandColor}">${esc(i.brand)}</span>`, 'Inter Bold 34', 'Inter-Bold.otf', 700);
  layers.push({ input: brandText, top: 64, left: pad });
  const mk = await textImage(
    `<span foreground="#6B7280">Shopee</span>`,
    'Inter SemiBold 26',
    'Inter-SemiBold.otf',
    300,
  );
  const mkMeta = await sharp(mk).metadata();
  layers.push({ input: mk, top: 70, left: W - pad - (mkMeta.width ?? 0) });

  // Foto do produto
  const box = 800;
  const boxTop = 140;
  const boxLeft = (W - box) / 2;
  const mask = Buffer.from(`<svg width="${box}" height="${box}"><rect width="${box}" height="${box}" rx="56" ry="56" fill="#fff"/></svg>`);
  let photo: Buffer;
  if (i.image) {
    photo = await sharp(i.image)
      .resize(box, box, { fit: 'contain', background: '#F3F4F6' })
      .flatten({ background: '#F3F4F6' })
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
  } else {
    photo = await sharp({ create: { width: box, height: box, channels: 4, background: '#F3F4F6' } })
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
  }
  layers.push({ input: photo, top: boxTop, left: boxLeft });

  // Selo de desconto
  if (i.price !== null && i.discount && i.discount >= 5) {
    const pill = Buffer.from(
      `<svg width="190" height="76"><rect width="190" height="76" rx="38" fill="${i.brandColor}"/></svg>`,
    );
    const label = await textImage(`<span foreground="#FFFFFF">-${i.discount}%</span>`, 'Inter ExtraBold 34', 'Inter-ExtraBold.otf', 190, 'centre');
    const lm = await sharp(label).metadata();
    const pillImg = await sharp(pill)
      .composite([{ input: label, top: Math.round((76 - (lm.height ?? 40)) / 2), left: Math.round((190 - (lm.width ?? 190)) / 2) }])
      .png()
      .toBuffer();
    layers.push({ input: pillImg, top: boxTop + 28, left: boxLeft + 28 });
  }

  // Nome (até 2 linhas)
  const shortName = i.name.length > 70 ? i.name.slice(0, 67).trimEnd() + '…' : i.name;
  const nameImg = await textImage(`<span foreground="#111827">${esc(shortName)}</span>`, 'Inter SemiBold 36', 'Inter-SemiBold.otf', W - pad * 2);
  const nameH = Math.min((await sharp(nameImg).metadata()).height ?? 90, 100);
  const nameCropped = await sharp(nameImg)
    .extract({ left: 0, top: 0, width: (await sharp(nameImg).metadata()).width ?? W - pad * 2, height: nameH })
    .toBuffer();
  layers.push({ input: nameCropped, top: boxTop + box + 36, left: pad });

  // Preço anterior riscado apenas quando confirmado; preço atual permanece em destaque.
  if (i.originalPrice && i.price !== null && i.originalPrice > i.price) {
    const range = await textImage(
      `<span foreground="#6B7280" strikethrough="true">De ${esc(brl(i.originalPrice))}</span><span foreground="#6B7280"> por</span>`,
      'Inter SemiBold 30',
      'Inter-SemiBold.otf',
      W - pad * 2,
    );
    layers.push({ input: range, top: H - 238, left: pad });
  }
  const priceText = i.price !== null ? brl(i.price) : 'Veja o preço no link';
  const priceImg = await textImage(
    `<span foreground="#111827">${esc(priceText)}</span>`,
    i.price !== null ? 'Inter ExtraBold 72' : 'Inter Bold 48',
    i.price !== null ? 'Inter-ExtraBold.otf' : 'Inter-Bold.otf',
    W - pad * 2,
  );
  layers.push({ input: priceImg, top: H - 190, left: pad });
  const social: string[] = [];
  if (i.rating) social.push(`★ ${i.rating.toFixed(1).replace('.', ',')}`);
  if (i.sales && i.sales > 0) social.push(`${compact(i.sales)} vendidos`);
  if (social.length) {
    const s = await textImage(`<span foreground="#6B7280">${esc(social.join('  ·  '))}</span>`, 'Inter SemiBold 30', 'Inter-SemiBold.otf', W - pad * 2);
    layers.push({ input: s, top: H - 92, left: pad });
  }

  return sharp({ create: { width: W, height: H, channels: 4, background: '#FFFFFF' } })
    .composite(layers)
    .jpeg({ quality: 88 })
    .toBuffer();
}

export async function downloadImage(url: string | null, fetcher: FetchLike = fetch): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const res = await fetcher(url, { headers: { 'User-Agent': 'Mozilla/5.0 AchaTech' } });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    await sharp(buf).metadata(); // valida que é imagem
    return buf;
  } catch {
    return null;
  }
}
