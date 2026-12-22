
import type { FetchLike } from './shopee.ts';
export const brl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/[\s\u00a0\u202f]/g, ' ');

export const compact = (v: number) =>
  new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v).replace(/ /g, ' ');

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Chamada única e neutra: não presume público, uso, benefício ou característica do produto.
const STANDARD_HOOK = '🛍️ Olha só este achadinho!';

export function pickHook(_niche: string, _seed: number, _productName?: string): string {
  return STANDARD_HOOK;
}

export interface CaptionInput {
  hook: string;
  name: string;
  price: number | null;
  originalPrice?: number | null;
  discount?: number;
  rating?: number | null;
  sales?: number;
  link: string;
  coupon?: string | null;
  couponLink?: string | null;
}

export function buildCaption(i: CaptionInput): string {
  const name = i.name.length > 140
    ? i.name.slice(0, 137).trimEnd() + '…'
    : i.name;

  const lines = [
    `<b>${escapeHtml(i.hook)}</b>`,
    '',
    `😍 <b>${escapeHtml(name)}</b>`,
    ''
  ];

  if (i.price !== null) {
    if (i.originalPrice && i.originalPrice > i.price) {
      lines.push(`💰 De ${brl(i.originalPrice)} por ${brl(i.price)}`);
    } else {
      lines.push(`🔥 Agora: <b>${brl(i.price)}</b>`);
    }

    // O percentual vem da API oficial. Só calculamos outro percentual quando o preço anterior foi confirmado na página.
    const verifiedDiscount = i.originalPrice && i.originalPrice > i.price
      ? Math.round((1 - i.price / i.originalPrice) * 100)
      : i.discount ?? 0;
    if (verifiedDiscount >= 5) {
      lines.push(`🔥 ${verifiedDiscount}% de desconto`);
    }
  } else {
    lines.push('💰 Confira o preço atualizado no link');
  }

  const social: string[] = [];
  if (i.rating) social.push(`⭐ ${i.rating.toFixed(1).replace('.', ',')}`);
  if (i.sales && i.sales > 0) social.push(`${compact(i.sales)} vendidos`);
  if (social.length) lines.push(social.join(' · '));

  if (i.coupon) {
    lines.push(
      '',
      '🎟️ <b>TEM CUPOM EXTRA!</b>',
      `🎉 Use o cupom: <b>${escapeHtml(i.coupon)}</b>`
    );
  }

  lines.push(
    '',
    '🛒 <b>PEGUE O SEU AQUI 👇</b>',
    `🔗 ${escapeHtml(i.link)}`
  );

  if (i.couponLink) {
    lines.push(
      '',
      '🎁 <b>ATIVE SEU CUPOM AQUI:</b>',
      `🔗 ${escapeHtml(i.couponLink)}`
    );
  }

  lines.push(
    '',
    '🛍️ Garimpei pra Você',
    '',
    '#publi'
  );

  return lines.join('\n').slice(0, 1020);
}

export async function aiHook(
  apiKey: string | null,
  productName: string,
  fallback: string,
  fetcher: FetchLike = fetch,
): Promise<string> {
  if (!apiKey) return fallback;
  try {
    const res = await fetcher('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-haiku-5-5',
        max_tokens: 60,
        messages: [{
          role: 'user',
          content:
            'Escreva UMA frase curta (máximo 55 caracteres), em português do Brasil, para abrir um post de oferta deste produto. ' +
            'Não cite especificações, números, preços, avaliações nem promessas que não estejam no nome. Sem emojis, sem aspas, sem hashtags. ' +
            `Produto: ${productName}`,
        }],
      }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      content?: { type: string; text?: string }[]
    };
    const result = data.content?.find((c) => c.type === 'text')?.text
      ?.trim().replace(/^["“]|["”]$/g, '') ?? '';
    if (!result || result.length > 60 || /\d|R\$|%/.test(result)) return fallback;
    return result;
  } catch {
    return fallback;
  }
}
