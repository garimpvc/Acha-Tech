# Cloudflare — primeira validação

Este arquivo existe apenas para iniciar o primeiro build do Git integration após a conexão do Worker.

O comando configurado no painel deve permanecer `npx wrangler deploy --dry-run`. Esse comando valida/empacota o Worker sem publicar uma versão ativa.

Não adicionar secrets, não ativar `ENABLE_AUTOMATION` e não remover o agendamento atual do GitHub nesta etapa.
