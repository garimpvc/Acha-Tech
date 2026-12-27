import { describe, expect, it } from 'vitest';
import { prepareMercadoLivrePreview, prepareMercadoLivreLinkPreview, parseMercadoLivrePreviewCommand } from '../src/mercadolivre-preview.ts';

describe('prévia manual do Mercado Livre', () => {
  it('interpreta o comando privado com os dados da oferta', () => {
    const input = parseMercadoLivrePreviewCommand('/mlprevia https://meli.la/abc | Patinete Infantil | 52,90 | 78,99 | 4,6 | 50.000 | infantil');
    expect(input).toMatchObject({
      affiliateUrl: 'https://meli.la/abc',
      name: 'Patinete Infantil',
      price: 52.9,
      originalPrice: 78.99,
      rating: 4.6,
      sales: 50000,
      niche: 'infantil',
    });
  });

  it('prepara a legenda e preserva o link de afiliado no texto e no botão', async () => {
    const fetcher = async (url: string) => {
      if (url === 'https://meli.la/2VdgeQr') {
        return new Response(null, { status: 302, headers: { location: 'https://www.mercadolivre.com.br/patinete/p/MLB123456' } });
      }
      return new Response(null, { status: 200 });
    };

    const preview = await prepareMercadoLivrePreview({
      affiliateUrl: 'https://meli.la/2VdgeQr',
      name: 'Patinete Infantil 3 Rodas Dobrável LED ATENTU Scooter',
      price: 52.9,
      originalPrice: 78.99,
      rating: 4.6,
      sales: 50000,
      niche: 'infantil',
    }, fetcher);

    expect(preview.affiliateUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.buttonUrl).toBe('https://meli.la/2VdgeQr');
    expect(preview.productUrl).toContain('mercadolivre.com.br');
    expect(preview.caption).toContain('https://meli.la/2VdgeQr');
    expect(preview.caption).toContain('R$ 52,90');
    expect(preview.caption).toContain('R$ 78,99');
  });

  it('rejeita preço anterior menor ou igual ao atual', async () => {
    await expect(prepareMercadoLivrePreview({
      affiliateUrl: 'https://meli.la/x',
      name: 'Produto',
      price: 50,
      originalPrice: 50,
    }, async () => new Response(null, { status: 200 }))).rejects.toThrow('maior que o preço atual');
  });

  it('não aceita nome vazio', async () => {
    await expect(prepareMercadoLivrePreview({
      affiliateUrl: 'https://meli.la/x',
      name: ' ',
    }, async () => new Response(null, { status: 200 }))).rejects.toThrow('nome do produto');
  });
});

describe('prévia automática pelo link do Mercado Livre', () => {
 const productUrl='https://www.mercadolivre.com.br/patinete/p/MLB123456', apiUrl='https://api.mercadolibre.com/items/MLB123456';
 const makeFetcher=(body:unknown,status=200)=>(async(url:string)=>{if(url==='https://meli.la/2VdgeQr')return new Response(null,{status:302,headers:{location:productUrl}});if(url===apiUrl)return new Response(status===200?JSON.stringify(body):null,{status,headers:{'content-type':'application/json'}});throw Error('Não deve consultar HTML: '+url);});
 it('usa API oficial e preserva o link afiliado',async()=>{const link='https://meli.la/2VdgeQr';const preview=await prepareMercadoLivreLinkPreview(link,makeFetcher({id:'MLB123456',title:'Patinete Infantil LED',price:52.9,original_price:78.99,thumbnail:'https://http2.mlstatic.com/patinete.webp'}));expect(preview).toMatchObject({name:'Patinete Infantil LED',price:52.9,originalPrice:78.99,image:'https://http2.mlstatic.com/patinete.webp',affiliateUrl:link,buttonUrl:link});expect(preview.caption).toContain(link);});
 it('não inventa preço anterior ausente',async()=>{const x=await prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr',makeFetcher({id:'MLB123456',title:'Patinete LED',price:52.9}));expect(x.originalPrice).toBeNull();expect(x.caption).not.toContain('Era:');});
 it('não solicita segundo link após HTTP 403 do encurtador',async()=>{const calls:string[]=[];await expect(prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr',async(url:string)=>{calls.push(url);return new Response(null,{status:403});})).rejects.toThrow('usando somente esse link');expect(calls).toEqual(['https://meli.la/2VdgeQr']);});
 it('não gera prévia quando API retorna 403',async()=>{await expect(prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr',makeFetcher(null,403))).rejects.toThrow('HTTP 403');});
 it('exige título e preço atual da API',async()=>{await expect(prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr',makeFetcher({id:'MLB123456',price:52.9}))).rejects.toThrow('não trouxe os campos esperados do anúncio');await expect(prepareMercadoLivreLinkPreview('https://meli.la/2VdgeQr',makeFetcher({id:'MLB123456',title:'Sem preço'}))).rejects.toThrow('preço atual válido');});
 it('gera prévia de página social sem ID MLB usando apenas HTML público e mantém o link afiliado',async()=>{
   const link='https://meli.la/1S67PwD';
   const html=`<meta property="og:title" content="Patinete Infantil 3 Rodas Com Led Dobrável"><meta property="product:price:amount" content="56.90"><meta property="og:image" content="https://http2.mlstatic.com/meli-plus-campaign.webp"><img src="https://http2.mlstatic.com/patinete.webp" alt="Patinete Infantil 3 Rodas Com Led Dobrável"><div>"original_price":78.99</div><div>"sold_quantity":50000</div><div>4.6</div>`;
   const calls:string[]=[];
   const fetcher=async(url:string,init?:RequestInit)=>{
     calls.push(url);
     expect(init?.method).toBe('GET');
     expect(init?.redirect).toBe('manual');
     if(url===link)return new Response(null,{status:301,headers:{location:'https://www.mercadolivre.com.br/social/gg20261217125951384'}});
     if(url==='https://www.mercadolivre.com.br/social/gg20261217125951384')return new Response(html,{status:200,headers:{'content-type':'text/html; charset=utf-8'}});
     throw new Error('URL inesperada: '+url);
   };
   const preview=await prepareMercadoLivreLinkPreview(link,fetcher);
   expect(preview).toMatchObject({name:'Patinete Infantil 3 Rodas Com Led Dobrável',price:56.9,originalPrice:78.99,sales:50000,niche:'infantil',image:'https://http2.mlstatic.com/patinete.webp',affiliateUrl:link,buttonUrl:link});
   expect(preview.caption).toContain(link);
   expect(preview.diagnostics?.join(' ')).toContain('sem ID MLB');
   expect(calls).toEqual([link,'https://www.mercadolivre.com.br/social/gg20261217125951384',link,'https://www.mercadolivre.com.br/social/gg20261217125951384']);
 });
 it('recusa redirecionamento social para domínio externo',async()=>{
   const link='https://meli.la/1S67PwD';
   const fetcher=async(url:string)=>url===link
     ?new Response(null,{status:301,headers:{location:'https://example.com/steal'}})
     :new Response(null,{status:200});
   await expect(prepareMercadoLivreLinkPreview(link,fetcher)).rejects.toThrow('domínio não autorizado');
 });
});
