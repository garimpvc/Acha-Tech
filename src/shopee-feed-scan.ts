export interface ShopeeFeedScanState { feedId: string; nextOffset: number; complete: boolean; catalogKey?: string; }
export interface ShopeeFeedScanPlan { feedId: string; offsets: number[]; nextOffset: number; complete: boolean; reset: boolean; catalogKey: string; pageSize: number; totalRows: number | null; }
export function planShopeeFeedScan(previous: ShopeeFeedScanState | null, feedId: string, totalRows: number | null, options: { pageSize?: number; maxRowsPerRun?: number; catalogKey?: string } = {}): ShopeeFeedScanPlan {
  const pageSize=options.pageSize??500, maxRowsPerRun=options.maxRowsPerRun??5000;
  if(!feedId.trim()) throw new Error('feedId obrigatório');
  if(totalRows!==null&&(!Number.isInteger(totalRows)||totalRows<0)) throw new Error('totalRows inválido');
  if(!Number.isInteger(pageSize)||pageSize<1) throw new Error('pageSize inválido');
  if(!Number.isInteger(maxRowsPerRun)||maxRowsPerRun<pageSize) throw new Error('maxRowsPerRun deve ser pelo menos pageSize');
  const catalogKey=options.catalogKey??'';
  const reset=!previous||previous.feedId!==feedId||previous.complete||(previous.catalogKey??'')!==catalogKey;
  const start=reset?0:previous.nextOffset;
  if(!Number.isInteger(start)||start<0||(totalRows!==null&&start>totalRows)) throw new Error('nextOffset inválido para este feed');
  const end=totalRows===null?start+maxRowsPerRun:Math.min(totalRows,start+maxRowsPerRun);
  const offsets:number[]=[]; for(let offset=start;offset<end;offset+=pageSize) offsets.push(offset);
  return {feedId,offsets,nextOffset:end,complete:totalRows!==null&&end>=totalRows,reset,catalogKey,pageSize,totalRows};
}
export interface ShopeeFeedRow { columns:string; }
export interface ShopeeFeedItem { itemId:string; price:unknown; sale_price:unknown; discount_percentage:unknown; model_ids?:unknown; model_names?:unknown; shopId?:string|null; shop_name?:unknown; product_link?:unknown; scannedAt?:string; }

interface ShopeeProductIdentity { shopId: string; itemId: string | null; }

function extractShopeeProductIdentity(value: unknown): ShopeeProductIdentity | null {
  if(typeof value!=='string'||!value.trim()) return null;
  try {
    const url=new URL(value);
    if(url.protocol!=='https:'||!(url.hostname==='shopee.com.br'||url.hostname.endsWith('.shopee.com.br'))) return null;
    const pathMatch=url.pathname.match(/\/product\/(\d+)\/(\d+)(?:\/|$)/i)
      ??url.pathname.match(/-i\.(\d+)\.(\d+)(?:\/|$)/i);
    const pathShopId=pathMatch?.[1];
    if(pathShopId) return {shopId:pathShopId,itemId:pathMatch?.[2]??null};
    const params=new Map([...url.searchParams.entries()].map(([key,val])=>[key.toLowerCase(),val]));
    const shopId=params.get('shopid')??params.get('shop_id');
    const itemId=params.get('itemid')??params.get('item_id')??null;
    if(shopId&&/^\d+$/.test(shopId)&&(!itemId||/^\d+$/.test(itemId))) return {shopId,itemId};
    return null;
  } catch { return null; }
}

export function extractShopeeShopId(value:unknown):string|null {
  return extractShopeeProductIdentity(value)?.shopId??null;
}

export function parseShopeeFeedRow(row:ShopeeFeedRow):ShopeeFeedItem|null {
  if(typeof row.columns!=='string'||!row.columns.trim()) return null;
  try {
    const value:unknown=JSON.parse(row.columns);
    if(!value||typeof value!=='object'||Array.isArray(value)) return null;
    const item=value as Record<string,unknown>, itemId=item.itemid??item.item_id??item.itemId;
    if(itemId===null||itemId===undefined||String(itemId).trim()==='') return null;
    const normalizedItemId=String(itemId).trim();
    const identity=extractShopeeProductIdentity(item.product_link);
    // Não associe preço do Feed a um item diferente daquele codificado no link.
    if(identity?.itemId&&identity.itemId!==normalizedItemId) return null;
    return {itemId:normalizedItemId,price:item.price,sale_price:item.sale_price,discount_percentage:item.discount_percentage,model_ids:item.model_ids,model_names:item.model_names,shopId:identity?.shopId??null,shop_name:item.shop_name,product_link:item.product_link};
  } catch { return null; }
}
export function makeShopeeCatalogKey(itemIds:Iterable<string>):string { return [...new Set([...itemIds].map(id=>String(id).trim()).filter(Boolean))].sort().join(','); }
