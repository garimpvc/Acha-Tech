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
});