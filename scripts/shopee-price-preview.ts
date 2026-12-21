import { enrichShopee } from '../src/shopeelink.ts';

// Teste somente de leitura: acessa a página da Shopee e não chama Telegram,
// não cria link de afiliado e não publica nada.
const productUrl = 'https://s.shopee.com.br/AUwOY6Z7X1';
const referenceCurrentPrice = 15.50;
const referenceOriginalPrice = 34.90;
const referenceDiscount = 56;

console.log('Teste técnico de preço Shopee (sem publicação)');
console.log('Produto:', productUrl);
console.log('Referência anterior conhecida: R$ 34,90');
console.log('Referência atual conhecida: R$ 15,50');

const result = await enrichShopee(productUrl, fetch, referenceCurrentPrice, referenceDiscount);

console.log('Resultado da leitura:', JSON.stringify({
  title: result.title,
  currentPriceFromPage: result.price,
  originalPriceFromPage: result.originalPrice,
  itemId: result.itemId,
}, null, 2));

if (result.originalPrice === null) {
  throw new Error('A página não forneceu um preço anterior verificável para este produto.');
}
if (result.originalPrice <= referenceCurrentPrice) {
  throw new Error('O preço anterior extraído não é maior que o preço atual de referência.');
}

const discount = Math.round((1 - referenceCurrentPrice / result.originalPrice) * 100);
console.log(`Prévia: ~~De R$ ${result.originalPrice.toFixed(2)}~~ por R$ ${referenceCurrentPrice.toFixed(2)} (${discount}% OFF)`);

if (Math.abs(result.originalPrice - referenceOriginalPrice) > 0.02) {
  console.warn(`ATENÇÃO: o preço anterior extraído (R$ ${result.originalPrice.toFixed(2)}) difere da referência histórica (R$ ${referenceOriginalPrice.toFixed(2)}). Não publicar sem conferência.`);
}
