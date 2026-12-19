# Mercado Livre — descoberta de anúncios

## Estado desta integração

Este módulo é **protótipo isolado**. Ele não publica no Telegram, não gera links de afiliado e não foi validado com uma conta real.

A documentação oficial atualizada em 14/12/2026 informa que as APIs de gestão de compras e de afiliados não estão disponíveis publicamente. Criar uma aplicação no DevCenter não libera uma API de afiliados; novas aplicações ficam pendentes de validação.

A rota usada no protótipo (`/sites/MLB/search?q=...`) ainda precisa ser confirmada para o caso de busca geral por palavras-chave e para as permissões da aplicação. Não tratar o protótipo como integração de produção.

Fontes oficiais:
- https://developers.mercadolivre.com.br/pt_br/publicacao-de-produtos/crie-uma-aplicacao-no-mercado-livre
- https://developers.mercadolivre.com.br/pt_br/escolha-tipo-de-servico/itens-e-buscas

## Variável de ambiente do protótipo

- `MERCADOLIVRE_ACCESS_TOKEN`: token OAuth de uma aplicação do Mercado Livre, somente se o endpoint usado exigir e a aplicação tiver autorização.

Nunca colocar token, client secret, refresh token, cookies ou dados de sessão no código, em arquivos versionados, em issues ou em mensagens. Não pedir esses dados ao usuário por chat.

## Escopo atual

- Protótipo de pesquisa por palavra-chave no site brasileiro (MLB).
- Normalização de título, preço, preço original, desconto calculado apenas quando a API fornece preço original, permalink, imagem, vendedor, quantidade vendida e frete grátis.
- Limite de 50 resultados por consulta.
- Rejeita URLs fora do domínio oficial mercadolivre.com.br.
- Não inventa comissão, taxa de afiliado ou link especial.

## Bloqueios antes de produção

1. Validar a rota de descoberta e suas permissões com documentação/teste autorizado.
2. Definir um método de geração de link de afiliado que use a conta do usuário e seja compatível com as regras do programa.
3. Confirmar com o Programa de Afiliados quais automações são permitidas.
4. Testar o rastreamento com uma compra/clique de teste permitido e conferir a etiqueta no painel.
5. Só então integrar filtros, deduplicação, fila e Telegram.

Não implementar scraping/crawling do site, automação de login com senha, coleta de cookies/sessões em código próprio, nem fabricação manual de parâmetros de afiliado. Não acoplar este protótipo ao agendador da Shopee.

Até a conclusão dessas etapas, manter o módulo isolado do fluxo de produção da Shopee.
