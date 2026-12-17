# Mercado Livre — descoberta de anúncios

## Estado desta integração

Este módulo é uma etapa de descoberta/consulta. Ele **não publica** no Telegram e **não gera links de afiliado**.

O Mercado Livre documenta APIs para consultar anúncios e produtos, mas informa que as APIs de gestão de compras e de afiliados não estão disponíveis publicamente. Criar uma aplicação no DevCenter não concede acesso a uma API de afiliados; aplicações novas ficam pendentes de validação.

Fontes oficiais:
- https://developers.mercadolivre.com.br/pt_br/publicacao-de-produtos/crie-uma-aplicacao-no-mercado-livre
- https://developers.mercadolivre.com.br/pt_br/escolha-tipo-de-servico/itens-e-buscas

## Variável de ambiente

A consulta usa:

- `MERCADOLIVRE_ACCESS_TOKEN`: token OAuth de uma aplicação do Mercado Livre, com acesso aprovado para o endpoint usado.

Nunca coloque token, client secret ou refresh token no código, em arquivos versionados, em issues ou em mensagens. Quando houver autorização, cadastrar o token como secret no GitHub Actions.

## Escopo atual

- Pesquisa por palavra-chave no site brasileiro (MLB).
- Normalização de título, preço, preço original, desconto calculado apenas quando a API fornece preço original, permalink, imagem, vendedor, quantidade vendida e frete grátis.
- Limite de 50 resultados por consulta.
- Rejeita URLs fora do domínio oficial mercadolivre.com.br.
- Não inventa comissão, taxa de afiliado ou link especial.

## Próximas etapas bloqueadas por validação

1. Confirmar no DevCenter se a aplicação e o endpoint de busca foram aprovados para uso.
2. Testar a busca com token autorizado, respeitando limites e permissões.
3. Confirmar por escrito com o Programa de Afiliados quais automações de descoberta e publicação são permitidas.
4. Usar exclusivamente links especiais gerados pelas ferramentas oficiais do programa. Não adicionar parâmetros manualmente, encurtar, editar ou redirecionar links.
5. Somente depois disso implementar filtros e publicação automática.

Até a conclusão dessas etapas, este módulo deve permanecer isolado do fluxo de produção da Shopee e não deve ser acionado pelo agendador principal.
