import { prepareMercadoLivreLinkPreview } from '../src/mercadolivre-preview.ts';

const affiliateUrl = process.env.ML_AFFILIATE_URL || 'https://meli.la/2VdgeQr';

console.log('Diagnóstico técnico do link curto do Mercado Livre.');
console.log('Somente leitura: nenhuma chamada ao Telegram e nenhuma publicação.');
console.log('Link de afiliada:', affiliateUrl);

try {
  const preview = await prepareMercadoLivreLinkPreview(affiliateUrl, fetch);
  console.log(JSON.stringify({
    resolved: true,
    productHost: new URL(preview.productUrl).hostname,
    productPath: new URL(preview.productUrl).pathname,
    name: preview.name,
    currentPrice: preview.price,
    originalPrice: preview.originalPrice,
    rating: preview.rating,
    sales: preview.sales,
    imageFound: Boolean(preview.image),
    diagnostics: preview.diagnostics ?? [],
  }, null, 2));
} catch (error) {
  console.error('Falha ao resolver/consultar o link curto:');
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
