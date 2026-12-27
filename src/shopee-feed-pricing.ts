export interface ShopeeFeedPriceInput {price:unknown;sale_price:unknown;discount_percentage:unknown;model_ids?:unknown;model_names?:unknown;}
export interface ShopeeLivePriceInput {priceMin:unknown;priceMax:unknown;priceDiscountRate:unknown;}
export interface VerifiedShopeePrices {currentPrice:number;originalPrice:number|null;discount:number;verified:boolean;reason:'verified'|'no-discount'|'multiple-models'|'invalid-price'|'live-price-mismatch'|'discount-mismatch'|'discount-math-mismatch';}
export interface ShopeeDisplayPrices { originalPrice: number | null; discount: number; }

/** Captura o desconto atual da API antes de limpar os campos não verificados do produto. */
export function resetShopeeDisplayPrices<T extends { originalPrice?: number | null; discount: number }>(product: T): number {
 const liveDiscount = product.discount;
 product.originalPrice = null;
 product.discount = 0;
 return liveDiscount;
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
 * Sem linha correspondente no Feed, permite somente o percentual positivo informado
 * pela API ao vivo da Shopee. O preço anterior continua oculto. Com linha no Feed,
 * divergências explícitas continuam bloqueando o percentual.
 */
export function resolveShopeeDisplayPrices(liveDiscount: number, feed: VerifiedShopeePrices | null): ShopeeDisplayPrices {
 if (!feed) {
  const apiRate = percentage(liveDiscount);
  return { originalPrice: null, discount: apiRate !== null && apiRate >= 5 ? Math.round(apiRate * 10) / 10 : 0 };
 }
 return {
  originalPrice: feed.verified ? feed.originalPrice : null,
  discount: feed.verified ? feed.discount : 0,
 };
}

export function verifyShopeeFeedPrices(feed:ShopeeFeedPriceInput,live:ShopeeLivePriceInput):VerifiedShopeePrices {
 const fc=amount(feed.sale_price),prev=amount(feed.price),fd=percentage(feed.discount_percentage),lm=amount(live.priceMin),lx=amount(live.priceMax),ld=percentage(live.priceDiscountRate),current=lm??fc??0;
 if(fc===null||prev===null||fd===null||lm===null||lx===null||ld===null)return {currentPrice:current,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 if(fc<=0||lm<=0||lx<=0)return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 if(!sameMoney(fc,lm)||!sameMoney(fc,lx))return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'live-price-mismatch'};
 if(Math.max(modelCount(feed.model_ids),modelCount(feed.model_names))>1)return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'multiple-models'};
 if(!sameRate(fd,ld))return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'discount-mismatch'};
 if(prev<=0)return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'invalid-price'};
 if(prev<=fc){
  if(fd<=1&&ld<=1)return {currentPrice:lm,originalPrice:null,discount:0,verified:true,reason:'no-discount'};
  return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'discount-math-mismatch'};
 }
 const calculated=((prev-fc)/prev)*100;
 if(!sameRate(calculated,fd)||!sameRate(calculated,ld))return {currentPrice:lm,originalPrice:null,discount:0,verified:false,reason:'discount-math-mismatch'};
 if(calculated<5||fd<5||ld<5)return {currentPrice:lm,originalPrice:null,discount:0,verified:true,reason:'no-discount'};
 return {currentPrice:lm,originalPrice:prev,discount:ld,verified:true,reason:'verified'};
}

/** A validade só existe após uma varredura completa do Feed. */
export function resolveShopeeFeedSavedAt(scanComplete: boolean, nowIso: string): string | null {
 return scanComplete ? nowIso : null;
}

// Mantém a validação isolada de preço/desconto coberta pelo CI da Shopee.
