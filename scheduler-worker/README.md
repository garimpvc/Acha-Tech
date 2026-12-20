# Acionador externo — Garimpei pra Você

Este Worker apenas aciona o workflow existente do GitHub Actions.
Ele **não acessa a Shopee, não publica diretamente no Telegram e não altera o estado do bot**.
As regras de publicação continuam no workflow atual, incluindo o intervalo interno de 15 minutos por canal, os filtros e o histórico persistido.

## Arquivos

- `worker.js`: chama `workflow_dispatch` do workflow `acha-tech.yml`.
- `wrangler.jsonc`: define o nome do Worker, o arquivo de entrada e o Cron Trigger `*/5 * * * *`.

## Implantação pelo GitHub (sem editar código no celular)

1. Revise e mescle o PR que contém esta pasta. **Não conecte uma branch de rascunho como branch de produção**, pois Workers Builds pode implantá-la no Worker ativo.
2. No Cloudflare, abra o Worker separado `garimpei-scheduler` e vá a **Settings → Builds → Connect**.
3. Conecte a conta GitHub `garimpvc` e o repositório `Acha-Tech`.
4. Configure:
   - Production branch: `main`
   - Build command: vazio
   - Deploy command: `npx wrangler deploy`
   - Preview command: deixe desativado/vazio
   - Advanced settings → Path: `scheduler-worker`
5. Salve a conexão. O Cloudflare executará o deploy quando houver um commit na branch de produção; por isso, só faça esta etapa depois de o PR estar mesclado e revisado.

A configuração `wrangler.jsonc` define o Cron Trigger de cinco em cinco minutos durante o deploy.

## Segredo de execução

Depois da implantação, no Worker `garimpei-scheduler`, abra **Settings → Variables and Secrets** e crie um **Secret**:

- Nome: `GITHUB_TOKEN`
- Valor: fine-grained personal access token limitado ao repositório `garimpvc/Acha-Tech`, com permissão **Actions: Read and write**.

Não coloque esse token em variáveis de build, no código, no README ou em mensagens de chat. O segredo precisa estar disponível ao Worker em tempo de execução.

## Validação segura

Depois de autorizado o deploy e configurado o segredo, confira os logs do Worker e a aba Actions do GitHub para verificar acionamentos com evento `workflow_dispatch`.

O acionador externo chama o workflow a cada cinco minutos; o workflow existente decide se já passaram os 15 minutos por canal e se há produto elegível. Isso reduz a dependência do agendamento nativo do GitHub, mas não garante horário exato de publicação: a fila do GitHub e a disponibilidade de produtos ainda podem causar atrasos.

Mantenha o agendamento nativo do GitHub ativo durante a validação. Só remova o cron nativo depois de confirmar o funcionamento e com autorização explícita. **Não execute o workflow manualmente para testar**, pois ele pode publicar ofertas reais.
