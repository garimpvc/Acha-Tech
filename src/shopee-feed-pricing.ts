export interface ShopeeFeedPriceInput {price:unknown;sale_price:unknown;discount_percentage:unknown;model_ids?:unknown;model_names?:unknown;}
export interface ShopeeLivePriceInput {priceMin:unknown;priceMax:unknown;priceDiscountRate:unknown;}
export interface VerifiedShopeePrices {currentPrice:number;originalPrice:number|null;discount:number;verified:boolean;reason:'verified'|'verified-live-api'|'verified-live-api-rate'|'verified-product-page'|'no-discount'|'multiple-models'|'invalid-price'|'live-price-mismatch'|'discount-mismatch'|'discount-math-mismatch';}
export interface ShopeeDisplayPrices { originalPrice: number | null; discount: number; }

/** Limpa qualquer preço promocional até que Feed e API confirmem a mesma oferta. */
export function resetShopeeDisplayPrices<T extends { originalPrice?: number | null; discount: number }>(product: T): void {
 product.originalPrice = null;
 product.discount = 0;
}

/** Validação concluída (com ou sem desconto) é informação, não aviso. */
export function shopeeAuditLogLevel(verified: boolean | undefined): 'info' | 'aviso' {
 return verified ? 'info' : 'aviso';
}
const amount=(v:unknown):number|null=>{if(v===null||v===undefined||(typeof v==='string'&&v.trim()===''))return null;const n=typeof v==='number'?v:Number(String(v).trim().replace(',','.'));return Number.isFinite(n)&&n>=0?Math.round(n*100)/100:null;};
const percentage=(v:unknown):number|null=>{if(v===null||v===undefined||(typeof v==='string'&&v.trim()===''))return null;let n=typeof v==='number'?v:Number(String(v).trim().replace(',','.'));if(!Number.isFinite(n))return null;if(n>0&&n<1)n*=100;return n>=0&&n<=100?n:null;};
const modelCount=(v:unknown):number=>{if(v===null||v===undefined||v==='')return 0;if(Array.isArray(v))return v.filter(x=>x!==null&&x!==undefined&&String(x).trim()!=='').length;const s=String(v).trim();if(!s)return 0;if(s.startsWith('[')){try{const a:unknown=JSON.parse(s);if(Array.isArray(a))return a.filter(x=>x!==null&&x!==undefined&&String(x).trim()!=='').length;}catch{/* parse delimiters below */}}return s.replace(/^\[|\]$/g,'').replace(/["']/g,'').split(/[,;|]/).map(x=>x.trim()).filter(Boolean).length;};
const sameMoney=(a:number,b:number)=>Math.abs(a-b)<=0.01;
/** A Shopee pode arredondar o percentual; aceitamos até 1 ponto percentual de diferença. */
const sameRate=(a:number,b:number)=>Math.abs(a-b)<=1;

/** Cache fora da janela de atualização não pode validar preço anterior. */
export function isShopeeFeedCacheFresh(savedAt: string | null | undefined, now: Date, maxAgeHours: number): boolean {
 if (!savedAt || !Number.isFinite(Date.parse(savedAt)) || !Number.isFinite(maxAgeHours) || maxAgeHours <= 0) return false;
 const ageMs = now.getTime() - Date.parse(savedAt);
 return ageMs >= 0 && ageMs < maxAgeHours * 60 * 60 * 1000;
}

/**
 * O fallback HTML só pode preencher preço anterior quando não há linha de Feed
 * para confrontar. Se existe uma linha, qualquer divergência explícita bloqueia
 * a página como fonte alternativa. Também exigimos uma oferta exata ao vivo.
 */
export function shouldAttemptShopeeProductPagePriceFallback(input: {
  feedPresent: boolean;
  liveOfferPresent: boolean;
  liveOfferVerified: boolean;
  auditStatus: string;
}): boolean {
  // A página nunca pode "resgatar" uma oferta cuja própria API não foi validada.
  // Sem Feed, o único status admissível é o da oferta exata validada ao vivo.
  return !input.feedPresent
    && input.liveOfferPresent
    && input.liveOfferVerified
    && input.auditStatus === 'verified-live-api-rate';
}

/**
 * Valida a taxa oficial da oferta exata retornada pela API de afiliados.
 * Sem Feed não há preço anterior confiável, então valida apenas preço atual/faixa
 * e a taxa oficial; nunca inventa nem exibe preço anterior.
 */
export function verifyShopeeLiveOfferDiscount(live: ShopeeLivePriceInput): VerifiedShopeePrices {
 const current=amount(live.priceMin),maximum=amount(live.priceMax),rate=percentage(live.priceDiscountRate);
 if(current===null||maximum===null||rate===null||current<=0||maximum<current){
  return {currentPrice:current??0,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 }
 if(rate<5)return {currentPrice:current,originalPrice:null,discount:0,verified:true,reason:'no-discount'};
 return {currentPrice:current,originalPrice:null,discount:Math.round(rate*10)/10,verified:true,reason:'verified-live-api-rate'};
}

/** O preço anterior exige Feed ou página oficial; a taxa oficial da API pode existir sem ele. */
export function resolveShopeeDisplayPrices(_liveDiscount: number, feed: VerifiedShopeePrices | null): ShopeeDisplayPrices {
 if (!feed) return { originalPrice: null, discount: 0 };
 return {
  originalPrice: feed.verified ? feed.originalPrice : null,
  discount: feed.verified ? feed.discount : 0,
 };
}

export function verifyShopeeFeedPrices(feed:ShopeeFeedPriceInput,live:ShopeeLivePriceInput):VerifiedShopeePrices {
 const fc=amount(feed.sale_price),prev=amount(feed.price),fd=percentage(feed.discount_percentage),lm=amount(live.priceMin),lx=amount(live.priceMax),ld=percentage(live.priceDiscountRate),current=lm??fc??0;
 if(fc===null||prev===null||fd===null||lm===null||lx===null||ld===null)return {currentPrice:current,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 if(fc<=0||lm<=0||lx<=0||lx<lm)return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 // A API retorna uma faixa quando há variações. O menor preço precisa coincidir
 // com o sale_price do Feed; exigir que o maior preço também seja igual bloqueava
 // descontos válidos de produtos com tamanhos/cores diferentes.
 const hasVariants=modelCount(feed.model_ids)>1||modelCount(feed.model_names)>1||!sameMoney(lm,lx);
 const verifyLiveAgainstFeedOriginal=():VerifiedShopeePrices|null=>{
  // O Feed pode ficar defasado em relação à oferta ao vivo. Só aceitamos a API
  // como preço atual quando o preço anterior do Feed, o preço ao vivo e a taxa
  // da API fecham matematicamente; também exigimos que o preço ao vivo não seja
  // maior que o sale_price antigo do Feed.
  if(prev+0.01<fc||prev<=lm||ld<5)return null;
  const calculated=((prev-lm)/prev)*100;
  if(calculated<5||!sameRate(calculated,ld))return null;
  return {currentPrice:lm,originalPrice:hasVariants?null:prev,discount:Math.round(ld*10)/10,verified:true,reason:'verified-live-api'};
 };
 if(!sameMoney(fc,lm)){
  const liveVerified=verifyLiveAgainstFeedOriginal();
  if(liveVerified)return liveVerified;
  return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'live-price-mismatch'};
 }
 if(!sameRate(fd,ld)){
  const liveVerified=verifyLiveAgainstFeedOriginal();
  if(liveVerified)return liveVerified;
  return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'discount-mismatch'};
 }
 if(prev<=0)return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 if(prev<=fc){
  if(fd<=1&&ld<=1)return {currentPrice:lm,originalPrice:null,discount:0,verified:true,reason:'no-discount'};
  return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'discount-math-mismatch'};
 }
 const calculated=((prev-fc)/prev)*100;
 if(!sameRate(calculated,fd)||!sameRate(calculated,ld)){
  const liveVerified=verifyLiveAgainstFeedOriginal();
  if(liveVerified)return liveVerified;
  return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'discount-math-mismatch'};
 }
 if(calculated<5||fd<5||ld<5)return {currentPrice:lm,originalPrice:null,discount:0,verified:true,reason:'no-discount'};
 // O percentual pode ser confiável para o menor preço mesmo com variações.
 // O preço anterior individual, porém, fica oculto quando não há um único preço.
 return {currentPrice:lm,originalPrice:hasVariants?null:prev,discount:Math.round(ld*10)/10,verified:true,reason:'verified'};
}
/**
 * Valida preço anterior extraído da página oficial contra preço e taxa da API ao vivo.
 * Só aceita desconto >=5% quando a matemática fecha dentro da tolerância de arredondamento.
 */
export function verifyShopeeProductPagePrice(
 currentPriceInput: unknown,
 originalPriceInput: unknown,
 liveDiscountInput: unknown,
 hasVariants = false,
): VerifiedShopeePrices {
 const currentPrice=amount(currentPriceInput),originalPrice=amount(originalPriceInput),discountRate=percentage(liveDiscountInput);
 if(currentPrice===null||originalPrice===null||discountRate===null||currentPrice<=0||originalPrice<=0){
  return {currentPrice:currentPrice??0,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 }
 if(originalPrice<=currentPrice||discountRate<5){
  return {currentPrice,originalPrice:null,discount:0,verified:false,reason:'discount-math-mismatch'};
 }
 const calculated=((originalPrice-currentPrice)/originalPrice)*100;
 if(calculated<5||!sameRate(calculated,discountRate)){
  return {currentPrice,originalPrice:null,discount:0,verified:false,reason:'discount-math-mismatch'};
 }
 return {currentPrice,originalPrice:hasVariants?null:originalPrice,discount:Math.round(discountRate*10)/10,verified:true,reason:'verified-product-page'};
}

/**
 * Cada lote lido com sucesso atualiza a validade das linhas já presentes no cache.
 * A varredura pode levar várias rodadas; exigir conclusão total inutiliza todas as
 * linhas parciais e impede a auditoria de ofertas que já foram encontradas.
 * Itens ainda não lidos continuam sem correspondência e, portanto, sem desconto.
 */
export function resolveShopeeFeedSavedAt(_scanComplete: boolean, nowIso: string): string | null {
 return Number.isFinite(Date.parse(nowIso)) ? nowIso : null;
}

// Mantém a validação isolada de preço/desconto coberta pelo CI da Shopee.
