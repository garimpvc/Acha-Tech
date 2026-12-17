# Mercado Livre — pesquisa de caminhos de automação
Data da pesquisa: 17/12/2026

## Objetivo
Encontrar produtos e promoções automaticamente, aplicar link de afiliado que registre a comissão do usuário e publicar em um canal próprio do Telegram, idealmente sem mensalidade.

## Fato oficial
A documentação do Mercado Livre, atualizada em 14/12/2026, diz que as APIs de gestão de compras e de afiliados não estão disponíveis publicamente. A criação de aplicação no DevCenter não libera API de afiliados; a aplicação fica pendente de validação.
Fonte: https://developers.mercadolivre.com.br/pt_br/publicacao-de-produtos/crie-uma-aplicacao-no-mercado-livre

O guia oficial de afiliados instrui a gerar links pelo Gerador de links ou pela barra de afiliados:
https://www.mercadolivre.com.br/l/afiliados-primeiros-passos

Os termos para desenvolvedores do Mercado Livre proíbem web crawling, spiders, scraping e outras tecnologias para obter conteúdo do site/serviços fora do que é fornecido pelo Programa de Desenvolvedores:
https://developers.mercadolivre.com.br/pt_br/termos-e-condicoes

## Caminhos pesquisados

### 1. RelayFlow Publisher — candidato gratuito para teste
Site: https://publisher.relayflow.com.br/
Conexão Mercado Livre: https://publisher.relayflow.com.br/docs/marketplaces/mercado-livre
Programações: https://publisher.relayflow.com.br/docs/automacao/programacoes
Planos: https://publisher.relayflow.com.br/docs/conta/planos-e-limites

A documentação anuncia:
- Plano grátis: 1 programação ativa, 1 canal Telegram, até 15 envios/dia e 2 lojas à escolha.
- Busca programada por categoria ou palavra-chave no Mercado Livre, com filtros de desconto e avaliação.
- Geração de link via sessão do painel de afiliado, capturada por extensão Chrome.
- Programação roda na nuvem; o computador pode ficar desligado.
- Intervalo mínimo entre execuções: 1 hora.
- Sessão pode expirar; os envios param até nova captura.
- Extensão funciona no Chrome de computador, não no celular.
- O plano grátis inclui rodapé “via RelayFlow”.

Riscos/limitações:
- Não é parceiro oficial do Mercado Livre; os termos do RelayFlow deixam a responsabilidade de conformidade e eventual bloqueio com o usuário.
- A extensão apareceu na Chrome Web Store com pouquíssimos usuários e sem avaliações na consulta; isso não prova insegurança, mas não fornece histórico público robusto.
- A captura da sessão é dado de autenticação sensível. Não enviar senha/cookies por chat nem armazenar em repositório.
- Não há como garantir que o Mercado Livre nunca questione/bloqueie esse método.

Documentação:
- https://publisher.relayflow.com.br/docs/ferramentas/extensao-chrome
- https://relayflow.com.br/termos-de-servico
- https://chromewebstore.google.com/detail/relayflow-publisher-conex/aoiaaialadhkkanmgdmipljgiohfncao

### 2. Oferteiro — opção paga mais barata encontrada
Página Mercado Livre: https://oferteiro.mgrservicosdigitais.com.br/afiliado-mercado-livre
Termos: https://oferteiro.mgrservicosdigitais.com.br/termos.html

A página anuncia:
- Busca por mais vendidos/categorias, subcategorias, catálogo e tendências, alegando usar API oficial de produtos.
- Geração de links de afiliado e publicação automática em Telegram.
- Modo simples de conexão: colar no painel um link que o próprio usuário gerou no portal de afiliados; a página diz que isso permite gerar links dos produtos sem login.
- Modo avançado usa sessão do portal, que pode expirar.
- Plano Iniciante anunciado a R$ 29,90/mês; não há teste grátis, mas há garantia de reembolso de 7 dias.
- Atenção: o plano Iniciante informa 1 loja e 1 grupo, sem canais; conferir com o fornecedor se o canal Telegram desejado está incluído nesse plano antes de pagar.
- Não informa comissão por produto; comissões precisam ser verificadas no painel do Mercado Livre.

Pontos a confirmar com suporte antes de contratar:
1. No modo simples, a sessão/cookie do Mercado Livre nunca é enviada nem armazenada?
2. O link é gerado usando um link de afiliado que o usuário criou no gerador oficial, sem inventar parâmetros?
3. O plano Iniciante realmente permite publicar em canal Telegram ou exige plano Pro?
4. Qual a frequência mínima de busca e publicação?

### 3. Afilix — teste grátis, depois assinatura
Ajuda: https://afilix.com.br/ajuda
Privacidade: https://afilix.com.br/privacidade
Termos: https://afilix.com.br/termos

Anuncia:
- Teste grátis de 7 dias; depois plano Inicial R$ 39,90/mês.
- Piloto automático e Telegram.
- Para Mercado Livre, extensão envia a sessão ao servidor a cada 30 minutos e o sistema gera link com a etiqueta da conta.
- Os próprios termos alertam que Mercado Livre não oferece oficialmente esse método e que a rede pode pedir novo login ou bloquear a conta.
- A página diz que, sem sessão, é possível colar link gerado oficialmente, mas o piloto automático não aprova sozinho ofertas do Mercado Livre.

### 4. AffiMetrics — teste de 4 dias, depois assinatura
Site: https://www.affimetrics.com/
Conexão Mercado Livre: https://www.affimetrics.com/support/conectar-mercado-livre
Feed de produtos: https://www.affimetrics.com/support/feed-de-produtos
Planos: https://www.affimetrics.com/pricing

Anuncia:
- Feed de ofertas, busca/garimpo, bots de publicação, Telegram e conversão.
- Mercado Livre conectado por sessão do painel de afiliado.
- Preços publicados: R$ 39,99/mês (Iniciante), R$ 59,99 (Experiente), R$ 89,99 (Profissional); teste grátis de 4 dias.
- Requer conta de afiliado aprovada e conexão da sessão.
- Não há API pública de afiliados do Mercado Livre.

### 5. Manda Boa — alternativa paga com documentação de privacidade detalhada
Página: https://mandaboa.com/lojas/mercado-livre/
Privacidade: https://mandaboa.com/privacidade
Preços: https://mandaboa.com/

Anuncia:
- Busca e publicação automática em Telegram.
- R$ 69,90/mês no plano Turma, que inclui 1 canal Telegram.
- A extensão observa a chamada do Gerador de links do Mercado Livre apenas após consentimento; os dados ficam na memória do navegador por até 5 minutos e o usuário copia/cola no painel.
- A política diz que a sessão/cookie fica cifrada no servidor e expira após 7 dias sem uso.
- Não é zero intervenção para reconectar quando a sessão expira.
- Não há teste grátis; há garantia de 7 dias.

### 6. AfiliTools — opção mais cara
Página: https://afilitools.com.br/mercadolivre
Anuncia R$ 99/mês, 7 dias grátis, conexão por extensão e geração de links pelo endpoint de afiliados usando sessão capturada. Não há API pública de afiliados.

### 7. Bot do Afiliado — API de terceiros para integração própria
Preços: https://botdoafiliado.com/pricing/
API: https://botdoafiliado.com/modulos/api-de-links/

Anuncia:
- Plano base R$ 99/mês.
- Módulo API +R$ 99/mês.
- Conversão de links do Mercado Livre, entre outras lojas, usando plugins configurados na conta.
- Seria possível integrar a API ao bot próprio/Telegram, mas o custo combinado começa em R$ 198/mês, além de qualquer módulo extra.
- Não atende ao requisito de custo zero.

## Código aberto pesquisado
Há repositórios GitHub que dizem automatizar links do Mercado Livre com Selenium, scraping ou anexando tags/valores matt_tool e matt_word. Não foram adotados porque:
- scraping/crawling pode contrariar os termos de desenvolvedor;
- anexar parâmetros manualmente não equivale a gerar um link validado pelo gerador oficial;
- repositórios pessoais não garantem rastreamento, manutenção nem segurança;
- automação com cookies/sessões em GitHub Actions expõe credenciais sensíveis e não é recomendada.

## Recomendação técnica atual
1. Não mesclar o protótipo atual do Mercado Livre na branch main nem conectá-lo ao agendador Shopee.
2. Se a prioridade absoluta for custo zero, RelayFlow é o único candidato encontrado com plano grátis e busca programada no ML + Telegram, mas precisa ser testado com cautela por usar sessão de afiliado e ter pouca avaliação pública da extensão.
3. Se a prioridade for reduzir compartilhamento de sessão, avaliar primeiro o modo simples do Oferteiro, com link oficial de afiliado como referência. Antes de pagar, confirmar com suporte se o plano de R$ 29,90 inclui canal Telegram e como o link é formado. Há garantia de 7 dias, mas não teste grátis.
4. Se o objetivo for manter o bot próprio no GitHub, a API de terceiros do Bot do Afiliado permite conversão, mas custa a partir de R$ 198/mês. Não vale para o orçamento atual.
5. Fazer um teste controlado com um único canal privado no Telegram e poucas publicações. Conferir se cada link abre o destino certo e se a etiqueta aparece no painel de afiliados. Não publicar em canal público nem escalar antes dessa validação.

## Limites do que foi possível validar
Esta pesquisa avaliou documentação pública e páginas de fornecedores. Não foram criadas contas, aceitos termos, conectadas sessões, instaladas extensões, contratadas assinaturas nem feitas publicações na conta do usuário. Portanto, as promessas comerciais ainda precisam ser confirmadas num teste real, sem compartilhar senha ou cookies com o assistente.
