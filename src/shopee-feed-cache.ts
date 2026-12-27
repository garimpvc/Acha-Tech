import {parseShopeeFeedRow,type ShopeeFeedItem,type ShopeeFeedRow,type ShopeeFeedScanPlan,type ShopeeFeedScanState} from './shopee-feed-scan.ts';
export interface ShopeeFeedPage {offset:number;rows:ShopeeFeedRow[];}
export interface ShopeeFeedCache {feedId:string;updatedAt:string;byItemShopKey:Record<string,ShopeeFeedItem>;scannedRows:number;acceptedRows:number;invalidRows:number;duplicateItemIds:number;}
export interface ShopeeFeedCacheCommit {cache:ShopeeFeedCache;checkpoint:ShopeeFeedScanState;receivedRows:number;acceptedRows:number;invalidRows:number;duplicateItemIds:number;}
export function makeShopeeItemShopKey(itemId:string,shopId:string):string{return `${itemId.trim()}:${shopId.trim()}`;}
export function getShopeeFeedItem(cache:ShopeeFeedCache|null,itemId:string,shopId:string):ShopeeFeedItem|null {
 if(!cache||!itemId.trim()||!shopId.trim()) return null;
 return cache.byItemShopKey[makeShopeeItemShopKey(itemId,shopId)]??null;
}
export function commitShopeeFeedBatch(previous:ShopeeFeedCache|null,plan:ShopeeFeedScanPlan,pages:ShopeeFeedPage[],updatedAt:string,allowedItemIds:ReadonlySet<string>):ShopeeFeedCacheCommit {
 if(!updatedAt||!Number.isFinite(Date.parse(updatedAt))) throw new Error('updatedAt inválido');
 if(pages.length===0&&plan.offsets.length>0) throw new Error('nenhuma página recebida; checkpoint não confirmado');
 if(pages.length>plan.offsets.length) throw new Error('páginas excedem o plano');
 for(let i=0;i<pages.length;i++){if(pages[i].offset!==plan.offsets[i]) throw new Error('páginas ausentes ou fora de ordem; checkpoint não confirmado');if(!Array.isArray(pages[i].rows)) throw new Error('resposta de página inválida');if(i<pages.length-1&&pages[i].rows.length!==plan.pageSize) throw new Error('página curta antes do fim; checkpoint não confirmado');}
 const last=pages[pages.length-1],terminal=Boolean(last&&last.rows.length<plan.pageSize);
 if(terminal&&plan.totalRows!==null&&pages.length<plan.offsets.length) throw new Error('página curta antes do total informado; checkpoint não confirmado');
 if(pages.length!==plan.offsets.length&&!terminal) throw new Error('quantidade de páginas não corresponde ao plano');
 const base:Record<string,ShopeeFeedItem>=plan.reset||!previous||previous.feedId!==plan.feedId?{}:{...previous.byItemShopKey};
 let received=0,accepted=0,invalid=0,duplicates=0;
 for(const page of pages){received+=page.rows.length;for(const row of page.rows){const item=parseShopeeFeedRow(row);if(!item){invalid++;continue;}if(!allowedItemIds.has(item.itemId)) continue;if(!item.shopId){invalid++;continue;}const key=makeShopeeItemShopKey(item.itemId,item.shopId);if(Object.prototype.hasOwnProperty.call(base,key))duplicates++;base[key]={...item,scannedAt:updatedAt};accepted++;}}
 const reset=plan.reset||!previous||previous.feedId!==plan.feedId;
 const cache:ShopeeFeedCache={feedId:plan.feedId,updatedAt,byItemShopKey:base,scannedRows:(reset?0:previous.scannedRows)+received,acceptedRows:(reset?0:previous.acceptedRows)+accepted,invalidRows:(reset?0:previous.invalidRows)+invalid,duplicateItemIds:(reset?0:previous.duplicateItemIds)+duplicates};
 const checkpoint:ShopeeFeedScanState={feedId:plan.feedId,nextOffset:terminal?last.offset+last.rows.length:plan.nextOffset,complete:plan.complete||(plan.totalRows===null&&terminal),catalogKey:plan.catalogKey};
 return {cache,checkpoint,receivedRows:received,acceptedRows:accepted,invalidRows:invalid,duplicateItemIds:duplicates};
}
