# Prévia isolada do Mercado Livre — Cloudflare Workers

Este Worker é um ambiente de **teste privado de prévias**. Não tem comandos de aprovação, cancelamento ou publicação e não acessa os canais. A autorização OAuth serve somente para consultar dados pela API oficial do Mercado Livre.

## 1. Armazenamento KV isolado

O binding `ML_OAUTH_KV` usa namespaces KV separados para o Worker principal e para os Previews de branch:

| Ambiente | Identificação | ID |
| --- | --- | --- |
| Worker principal `garimpei-ml-preview` (Production), em `[[kv_namespaces]]` | KV isolado do Worker dedicado | `17579d301f1f4f86bb15ab69c507e7a6` |
| Preview da branch `feature/ml-oauth-integration`, em `[previews.kv_namespaces]` | KV exclusivo de Preview | `25d71a72943e476d8b5140ebcd155ae2` |

Os IDs são diferentes: o binding principal e o binding de Previews **não** apontam para o mesmo namespace. O namespace principal `garimpei-ml-oauth` (`bd9cd612ad0f4e6ea1f481a1bffaec6f`) não é referenciado pela configuração deste Worker.

O Worker grava o Access Token e Refresh Token nesse KV **cifrados com AES-GCM**. A chave de cifragem é derivada do Client Secret por HKDF-SHA-256 e nunca é armazenada no KV. O parâmetro `state` do OAuth fica em um Durable Object com SQLite por até 10 minutos. A validação do proprietário, do PKCE e a exclusão do `state` ocorrem em uma única transação síncrona, impedindo que callbacks concorrentes reutilizem o mesmo estado. O binding `ML_OAUTH_STATE` é provisionado separadamente para cada Preview.

## 2. Configurar variáveis e Secrets

Em **Workers & Pages → garimpei-ml-preview → Settings → Variables and Secrets**, configure:

| Nome | Tipo | Valor |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Secret | Token do `@GarimpvcOfertas_bot` |
| `TELEGRAM_OWNER_ID` | Secret ou variável | ID numérico do dono do bot |
| `WEBHOOK_SECRET` | Secret | Segredo aleatório de 32–64 caracteres |
| `SETUP_SECRET` | Secret | Outro segredo forte, diferente do anterior |
| `MERCADOLIVRE_CLIENT_ID` | Secret | Client ID do aplicativo no DevCenter |
| `MERCADOLIVRE_CLIENT_SECRET` | Secret | Client Secret do aplicativo no DevCenter |
| `MERCADOLIVRE_REDIRECT_URI` | Variable | URL HTTPS exata do Worker terminando em `/oauth/callback` |
| `MERCADOLIVRE_PKCE_ENABLED` | Variable (opcional) | `true` somente se PKCE estiver habilitado no DevCenter; caso contrário, deixe ausente ou use `false` |

Nunca coloque tokens, Client Secret ou segredos do Telegram no código, no GitHub ou em mensagens. Não altere o Client Secret depois da autorização sem planejar uma nova autorização: ele também deriva a chave usada para decifrar os tokens salvos.

## 3. Registrar a URL de retorno no DevCenter

Na configuração de permissões/scopes do aplicativo no DevCenter, habilite `offline_access` (necessário para receber e renovar Refresh Tokens) e a permissão de leitura `read`. Se PKCE estiver habilitado no aplicativo, configure `MERCADOLIVRE_PKCE_ENABLED=true`; o Worker gera `code_challenge` S256 e envia `code_verifier` na troca do código. Se PKCE estiver desabilitado, não defina essa variável como `true`.

A URL de retorno depende do ambiente:

- **Production:** `https://garimpei-ml-preview.marinagp2012.workers.dev/oauth/callback`
- **Preview da branch `feature/ml-oauth-integration`:** `https://feature-ml-oauth-integration-garimpei-ml-preview.marinagp2012.workers.dev/oauth/callback`

A variável `MERCADOLIVRE_REDIRECT_URI` deve corresponder exatamente à URL cadastrada no DevCenter para o ambiente que será autorizado. A URL do Preview é declarada em `[previews.vars]` no `wrangler.toml`; a URL canônica de Production permanece separada. Use HTTPS e não acrescente barra final, parâmetros ou espaços.

O aplicativo Mercado Livre desta integração está configurado com PKCE S256. Por isso, o Preview define `MERCADOLIVRE_PKCE_ENABLED = "true"` em `[previews.vars]`. Não remova essa configuração sem alterar também a configuração do aplicativo e os testes OAuth.

Os secrets de Preview não são herdados retroativamente de Previews Base já existentes. Para aplicar os dois secrets OAuth ao Preview da branch, crie localmente um arquivo temporário `ml-preview-secrets.env` (não o envie ao GitHub e não compartilhe seu conteúdo) contendo somente:

```dotenv
MERCADOLIVRE_CLIENT_ID=SEU_CLIENT_ID
MERCADOLIVRE_CLIENT_SECRET=SEU_CLIENT_SECRET
```

Depois, na raiz do repositório, execute:

```bash
npx wrangler preview secret bulk ./ml-preview-secrets.env --name feature/ml-oauth-integration --config workers/mercadolivre-preview/wrangler.toml
```

Esse comando aplica os secrets ao Preview nomeado e cria uma nova implantação de Preview; não executa deploy de Production. Apague o arquivo local ao terminar. Não inclua `TELEGRAM_BOT_TOKEN`, `SETUP_SECRET` ou `WEBHOOK_SECRET` nesse arquivo.

## 4. Deploy e webhook do Telegram

O deploy deste arquivo atualiza somente o Worker dedicado `garimpei-ml-preview`, que usa o KV isolado acima. Não use a configuração principal de outro Worker e não execute deploy da Shopee.

Depois de revisar a configuração e autorizar explicitamente o deploy, o comando é:

```bash
npx wrangler login
npx wrangler deploy --config workers/mercadolivre-preview/wrangler.toml
```

O endereço `workers.dev` exibido pelo deploy é a URL pública do Worker. Confira:

```
https://garimpei-ml-preview.marinagp2012.workers.dev/health
```

Depois de configurar os segredos do Telegram, configure o webhook uma única vez:

```bash
curl -X POST "https://garimpei-ml-preview.marinagp2012.workers.dev/setup" \
  -H "Authorization: Bearer SEU_SETUP_SECRET"
```

A resposta deve conter `{"ok":true,...}`.

## 5. Autorizar a conta Mercado Livre

No privado do bot `@GarimpvcOfertas_bot`:

1. Envie `/mlautorizar`.
2. Abra o link enviado pelo bot e entre na conta do Mercado Livre que deseja conectar.
3. Autorize o aplicativo.
4. O Mercado Livre retornará ao Worker e o bot confirmará a conexão.

O link de autorização expira em 10 minutos e o `state` é de uso único, consumido atomicamente pelo Durable Object SQLite. O callback troca o código por Access Token e Refresh Token. Os dois são cifrados antes de serem gravados no KV. O Worker renova o Access Token automaticamente quando estiver perto de expirar.

Use `/mlstatus` no privado para verificar a conexão e a validade registrada do token.

## 6. Consultar uma prévia

Envie somente um link de afiliada:

- **Link curto** `https://meli.la/SEU-LINK`: o Worker tenta resolver o redirecionamento automaticamente. Se o Mercado Livre retornar HTTP 403 ou uma página intermediária sem ID do anúncio na URL, a prévia não poderá ser gerada com esse link; o bot informará a limitação. Não envie um segundo link.
- **Link completo**: precisa conter o ID MLB no caminho ou nos parâmetros e os parâmetros de identificação de afiliado (`matt_tool` ou `matt_word`). Nesse formato, o Worker consulta diretamente a API oficial do Mercado Livre.

O link de afiliada recebido é preservado na legenda e no botão da prévia. O fluxo não lê HTML de páginas nem inventa dados ausentes.

## Segurança e limites

- O Worker só responde ao proprietário configurado e somente em conversa privada.
- A autorização OAuth não publica ofertas, não acessa canais e não aprova produtos.
- O Client Secret e os tokens não são devolvidos ao navegador nem enviados pelo Telegram.
- Se o Client Secret for alterado, os tokens armazenados não poderão mais ser decifrados; será necessário autorizar novamente.
- O Worker usa webhook; não execute ao mesmo tempo o workflow antigo de polling para este mesmo token. Polling e webhook são modos mutuamente exclusivos no Telegram.
- Para voltar temporariamente ao polling, remova o webhook com o método `deleteWebhook` da Bot API antes de executar o workflow antigo.


## 7. Testes de integração do Durable Object SQLite

Os testes de `MercadoLivreOAuthStateStore` usam o binding `ML_OAUTH_STATE` provisionado pelo Wrangler e executam a classe no runtime local Cloudflare (`workerd`), com SQLite real do Durable Object. Não usam o `MemoryOAuthStateStore` dos testes unitários.

Para instalar a integração de testes Cloudflare na cópia local e executar somente essa suíte:

```bash
npm install --no-save --no-package-lock @cloudflare/vitest-plugin@1.13.2
npm run test:ml-oauth-state
```

A suíte verifica persistência, consumo único, expiração, validação de proprietário, PKCE, concorrência de callbacks e aquisição/liberação/expiração da trava de renovação. Os bindings são locais; a configuração desativa conexões remotas e não realiza deploy, autorização OAuth, chamadas à API do Mercado Livre ou publicação.

## 8. Validação OAuth e auditoria de dependências

As respostas de token são validadas antes de qualquer gravação: Access Token e Refresh Token precisam ser strings não vazias, `expires_in` precisa ser inteiro positivo e os campos opcionais precisam ter tipos válidos. Respostas não JSON, falhas de rede, timeout, HTTP 429 e 5xx são tratadas sem sobrescrever o token anterior; não há retry automático de renovação, para evitar reutilizar um Refresh Token rotacionado. Quando a API retorna `invalid_grant` durante a renovação, o bot orienta uma nova autorização com `/mlautorizar`.

A avaliação do produto é consultada pelo endpoint oficial `/reviews/item/{ITEM_ID}`; se a avaliação estiver indisponível, a prévia segue sem nota e informa o diagnóstico.

A auditoria executada na CI desta branch identificou uma vulnerabilidade **high** já presente na dependência direta `sharp` do projeto compartilhado: a faixa instalada é afetada até `0.35.5-rc.1`, com correção indicada em `0.35.6`. O mesmo achado aparece antes e depois da instalação da integração Cloudflare; portanto, não foi introduzido por esta PR. A atualização de `sharp` foi mantida fora desta alteração para não modificar a dependência compartilhada da Shopee. Esse achado deve ser tratado em uma mudança própria de dependências antes da liberação geral do projeto.

Na CI da branch Mercado Livre, o job de validação geral permanece `skipped` para não executar a suíte compartilhada da Shopee. O job `validar-oauth` executa typecheck, testes isolados do Mercado Livre e a suíte SQLite local do Durable Object; sucesso nesse job não equivale à aprovação da suíte completa do repositório.
