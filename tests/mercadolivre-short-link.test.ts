import { describe, expect, it } from 'vitest';
import { resolveMercadoLivreAffiliateShortLink } from '../src/mercadolivre-short-link.ts';
describe('resolvedor de link curto do Mercado Livre', () => {
 it('resolve por redirecionamento e preserva o link original', async () => {
  const fetcher=async(url:string,init?:RequestInit)=>{expect(init?.redirect).toBe('manual');if(url==='https://meli.la/abc')return new Response(null,{status:302,headers:{location:'https://www.mercadolivre.com.br/p/MLB123456'}});throw Error('unexpected');};
  expect(await resolveMercadoLivreAffiliateShortLink('https://meli.la/abc',fetcher)).toEqual({affiliateUrl:'https://meli.la/abc',productUrl:'https://www.mercadolivre.com.br/p/MLB123456'});
 });
 it('aceita link completo de afiliado sem rede',async()=>{const link='https://produto.mercadolivre.com.br/MLB-4250134760-relogio-infantil-_JM?matt_tool=1234567';expect(await resolveMercadoLivreAffiliateShortLink(link,async()=>{throw Error('unexpected')})).toEqual({affiliateUrl:link,productUrl:link});});
 it('não interpreta HTML de página social mesmo que contenha canonical e item_id',async()=>{
  const calls:string[]=[];const fetcher=async(url:string)=>{calls.push(url);if(url==='https://meli.la/abc')return new Response(null,{status:302,headers:{location:'https://www.mercadolivre.com.br/social/compartilhar'}});return new Response('<link rel="canonical" href="https://www.mercadolivre.com.br/p/MLB123456"><script>{"item_id":"123456"}</script>',{status:200,headers:{'content-type':'text/html'}});};
  await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc',fetcher)).rejects.toThrow('sem ID do anúncio na URL');expect(calls).toEqual(['https://meli.la/abc','https://www.mercadolivre.com.br/social/compartilhar']);
 });
 it('rejeita HTTP 403 sem contornar bloqueio',async()=>{await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc',async()=>new Response(null,{status:403}))).rejects.toThrow('HTTP 403');});
 it('bloqueia redirecionamento externo',async()=>{await expect(resolveMercadoLivreAffiliateShortLink('https://meli.la/abc',async()=>new Response(null,{status:302,headers:{location:'https://example.com/p/MLB123456'}}))).rejects.toThrow('domínio não autorizado');});
});