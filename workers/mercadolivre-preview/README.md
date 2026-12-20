# Prévia isolada do Mercado Livre — Cloudflare Workers

Este Worker substitui o polling temporário do GitHub Actions por um webhook do Telegram. É um ambiente de **teste de prévias**: não tem comandos de aprovação, cancelamento ou publicação e não acessa os canais.

## Segredos necessários

Configure em **Workers & Pages → garimpei-ml-preview → Settings → Variables and Secrets**:

- `TELEGRAM_BOT_TOKEN`: token do bot `@GarimpvcOfertas_bot` (Secret).
- `TELEGRAM_OWNER_ID`: ID numérico do dono do bot (Secret ou variável).
- `WEBHOOK_SECRET`: string aleatória de 32–64 caracteres, usando letras, números, hífen ou sublinhado (Secret).
- `SETUP_SECRET`: outra string aleatória forte, diferente de `WEBHOOK_SECRET` (Secret).

Nunca coloque esses valores no código, no GitHub ou em mensagens do Telegram.

## Publicação inicial

No terminal, na pasta do repositório:

```bash
npx wrangler login
npx wrangler deploy --config workers/mercadolivre-preview/wrangler.toml
```

O endereço `workers.dev` exibido pelo deploy é a URL pública do Worker. Depois de configurar os quatro segredos, configure o webhook uma única vez, substituindo a URL e o segredo:

```bash
curl -X POST "https://SEU-WORKER.workers.dev/setup" \
  -H "Authorization: Bearer SEU_SETUP_SECRET"
```

A resposta deve conter `{"ok":true,...}`. Confira também `https://SEU-WORKER.workers.dev/health`.

## Uso

No mesmo Telegram `@GarimpvcOfertas_bot`, envie somente o link curto:

```
https://meli.la/SEU-LINK
```

Se o encurtador retornar HTTP 403, envie o link curto e o endereço público do anúncio separados por `|`:

```
https://meli.la/SEU-LINK | https://www.mercadolivre.com.br/SEU-PRODUTO
```

O link de afiliada original permanece na legenda. O link público alternativo é usado apenas para consultar os dados do anúncio.

## Importante

- O Worker usa webhook; não execute ao mesmo tempo o workflow antigo de polling para este mesmo token. Polling e webhook são modos mutuamente exclusivos no Telegram.
- Este teste não grava prévias pendentes, não publica e não aprova ofertas.
- A leitura da página pública ainda pode falhar se o Mercado Livre ou o encurtador bloquear a requisição automatizada.
- O plano gratuito tem limites e não representa garantia contratual de disponibilidade 24/7.
- Para voltar temporariamente ao polling, remova o webhook com o método `deleteWebhook` da Bot API antes de executar o workflow antigo.
