# Prévia isolada do Mercado Livre — Cloudflare Workers

Este Worker é um ambiente de **teste privado de prévias**. Não tem comandos de aprovação, cancelamento ou publicação e não acessa os canais. A autorização OAuth serve somente para consultar dados pela API oficial do Mercado Livre.

## 1. Criar o armazenamento KV

No Cloudflare, abra **Workers & Pages → KV → Create namespace** e crie um namespace chamado, por exemplo, `garimpei-ml-oauth`.

Copie o ID do namespace e substitua `SUBSTITUA_PELO_ID_DO_NAMESPACE_KV` em `workers/mercadolivre-preview/wrangler.toml`. O binding deve permanecer com o nome exato `ML_OAUTH_KV`.

O Worker grava o Access Token e Refresh Token nesse KV **cifrados com AES-GCM**. A chave de cifragem é derivada do Client Secret por HKDF-SHA-256 e nunca é armazenada no KV. O parâmetro `state` do OAuth também fica no KV por até 10 minutos e é apagado após o uso.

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
| `ML_TOKEN_ENCRYPTION_KEY` | Secret | Chave aleatória Base64 de exatamente 32 bytes |
| `MERCADOLIVRE_PKCE_ENABLED` | Variable (opcional) | `true` somente se PKCE estiver habilitado no DevCenter; caso contrário, deixe ausente ou use `false` |

Gere a chave de cifragem uma única vez, por exemplo, com `openssl rand -base64 32`. Guarde-a em local seguro: **não a regenere depois da autorização**, pois isso impediria a leitura dos tokens já cifrados.

Nunca coloque tokens, Client Secret ou segredos do Telegram no código, no GitHub ou em mensagens. Não altere o Client Secret depois da autorização sem planejar uma nova autorização: ele também deriva a chave usada para decifrar os tokens salvos.

## 3. Registrar a URL de retorno no DevCenter

Na configuração de permissões/scopes do aplicativo no DevCenter, habilite `offline_access` (necessário para receber e renovar Refresh Tokens) e a permissão de leitura `read`. Se PKCE estiver habilitado no aplicativo, configure `MERCADOLIVRE_PKCE_ENABLED=true`; o Worker gera `code_challenge` S256 e envia `code_verifier` na troca do código. Se PKCE estiver desabilitado, não defina essa variável como `true`.

Depois de saber o domínio `workers.dev` do Worker, cadastre no aplicativo do Mercado Livre a URL de retorno exatamente igual a:

```
https://SEU-WORKER.workers.dev/oauth/callback
```

Configure a mesma URL, sem diferenças, na variável `MERCADOLIVRE_REDIRECT_URI`. Use HTTPS. Não acrescente barra final, parâmetros ou espaços.

## 4. Deploy e webhook do Telegram

No terminal, na pasta do repositório, depois de substituir o ID do KV:

```bash
npx wrangler login
npx wrangler deploy --config workers/mercadolivre-preview/wrangler.toml
```

O endereço `workers.dev` exibido pelo deploy é a URL pública do Worker. Confira:

```
https://SEU-WORKER.workers.dev/health
```

Depois de configurar os segredos do Telegram, configure o webhook uma única vez:

```bash
curl -X POST "https://SEU-WORKER.workers.dev/setup" \
  -H "Authorization: Bearer SEU_SETUP_SECRET"
```

A resposta deve conter `{"ok":true,...}`.

## 5. Autorizar a conta Mercado Livre

No privado do bot `@GarimpvcOfertas_bot`:

1. Envie `/mlautorizar`.
2. Abra o link enviado pelo bot e entre na conta do Mercado Livre que deseja conectar.
3. Autorize o aplicativo.
4. O Mercado Livre retornará ao Worker e o bot confirmará a conexão.

O link de autorização expira em 10 minutos e o `state` é de uso único. O callback troca o código por Access Token e Refresh Token. Os dois são cifrados antes de serem gravados no KV. O Worker renova o Access Token automaticamente quando estiver perto de expirar.

Use `/mlstatus` no privado para verificar a conexão e a validade registrada do token.

## 6. Consultar uma prévia

Envie somente o link curto:

```
https://meli.la/SEU-LINK
```

Se o encurtador retornar HTTP 403, envie o link curto e o endereço público do anúncio separados por `|`:

```
https://meli.la/SEU-LINK | https://www.mercadolivre.com.br/SEU-PRODUTO
```

O link de afiliada original permanece na legenda. O link público alternativo é usado apenas para consultar os dados do anúncio.

## Segurança e limites

- O Worker só responde ao proprietário configurado e somente em conversa privada.
- A autorização OAuth não publica ofertas, não acessa canais e não aprova produtos.
- O Client Secret e os tokens não são devolvidos ao navegador nem enviados pelo Telegram.
- Se o Client Secret for alterado, os tokens armazenados não poderão mais ser decifrados; será necessário autorizar novamente.
- O Worker usa webhook; não execute ao mesmo tempo o workflow antigo de polling para este mesmo token. Polling e webhook são modos mutuamente exclusivos no Telegram.
- Para voltar temporariamente ao polling, remova o webhook com o método `deleteWebhook` da Bot API antes de executar o workflow antigo.
