export interface ShopeeFeedPriceInput {price:unknown;sale_price:unknown;discount_percentage:unknown;model_ids?:unknown;model_names?:unknown;}
export interface ShopeeLivePriceInput {priceMin:unknown;priceMax:unknown;priceDiscountRate:unknown;}
export interface VerifiedShopeePrices {currentPrice:number;originalPrice:number|null;discount:number;verified:boolean;reason:'verified'|'no-discount'|'multiple-models'|'invalid-price'|'live-price-mismatch'|'discount-mismatch'|'discount-math-mismatch';}
export interface ShopeeDisplayPrices { originalPrice: number | null; discount: number; }

/**
 * Sem linha correspondente no Feed, não há vínculo confiável entre o percentual
 * da API e os preços/modelos específicos anunciados: oculta preço anterior e desconto.
 * Com linha no Feed, só exibe valores após validação conjunta com a oferta ao vivo.
 */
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
