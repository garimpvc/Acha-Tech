# Prévia isolada do Mercado Livre — Cloudflare Workers

Este Worker é um ambiente de **teste privado de prévias**. Não tem comandos de aprovação, cancelamento ou publicação e não acessa os canais. A autorização OAuth serve somente para consultar dados pela API oficial do Mercado Livre.

## 1. Armazenamento KV isolado

O binding `ML_OAUTH_KV` usa namespaces separados para evitar que os testes do Preview compartilhem tokens OAuth com a configuração de produção:

| Ambiente | Namespace | ID |
| --- | --- | --- |
| Preview deste Worker | `garimpei-ml-preview-oauth` | `17579d301f1f4f86bb15ab69c507e7a6` |
| Produção / configuração principal | `garimpei-ml-oauth` | `bd9cd612ad0f4e6ea1f481a1bffaec6f` |

O arquivo `wrangler.toml` vincula o namespace exclusivo de Preview em `[previews.kv_namespaces]` e mantém o namespace principal em `[[kv_namespaces]]`. **Não reutilize o ID de produção na vinculação de Preview.**

O Worker grava o Access Token e Refresh Token nesse KV **cifrados com AES-GCM**. A chave de cifragem é derivada do Client Secret por HKDF-SHA-256 e nunca é armazenada no KV. O parâmetro `state` do OAuth também fica no KV por até 10 minutos e é apagado após o uso.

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
| `MERCADOLIVRE_PKCE_ENABLED` | Variable (opcional) | `true` somente se PKCE estiver habilitado no DevCenter; caso contrário, deixe ausente ou use `false` |


Nunca coloque tokens, Client Secret ou segredos do Telegram no código, no GitHub ou em mensagens. Não altere o Client Secret depois da autorização sem planejar uma nova autorização: ele também deriva a chave usada para decifrar os tokens salvos.

## 3. Registrar a URL de retorno no DevCenter

Na configuração de permissões/scopes do aplicativo no DevCenter, habilite `offline_access` (necessário para receber e renovar Refresh Tokens) e a permissão de leitura `read`. Se PKCE estiver habilitado no aplicativo, configure `MERCADOLIVRE_PKCE_ENABLED=true`; o Worker gera `code_challenge` S256 e envia `code_verifier` na troca do código. Se PKCE estiver desabilitado, não defina essa variável como `true`.

A URL de retorno deste Worker já está definida. No aplicativo do Mercado Livre e na variável `MERCADOLIVRE_REDIRECT_URI`, use exatamente:

```
https://garimpei-ml-preview.marinagp2012.workers.dev/oauth/callback
```

Os dois valores precisam ser idênticos. Use HTTPS e não acrescente barra final, parâmetros ou espaços.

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
