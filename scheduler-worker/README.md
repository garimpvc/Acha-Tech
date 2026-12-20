# Acionador externo — Garimpei pra Você

Este Worker serve apenas para acionar o workflow existente do GitHub Actions.
Ele **não acessa a Shopee, não publica no Telegram e não altera o estado do bot**.
A publicação continua protegida pelo intervalo interno de 15 minutos por canal,
pelos filtros existentes e pelo histórico persistido em `gh-pages`.

## Configuração no Cloudflare

1. Crie um Worker separado, com o nome `garimpei-scheduler`.
   Não substitua nem edite o Worker já usado pelo projeto/Mercado Livre.
2. Cole o conteúdo de `worker.js` no editor do novo Worker.
3. Em **Settings → Variables and Secrets**, crie o secret:
   - Nome: `GITHUB_TOKEN`
   - Valor: um fine-grained personal access token limitado ao repositório
     `garimpvc/Acha-Tech`, com permissão **Actions: Read and write**.
4. Em **Settings → Triggers → Cron Triggers**, adicione:
   - `*/5 * * * *` (a cada cinco minutos).
5. Salve e implante o Worker.

## Validação segura

Depois da implantação, confira os logs do Worker e a aba Actions do GitHub.
Cada acionamento deve gerar uma execução com evento `workflow_dispatch`.
O Worker não faz publicação diretamente; o workflow existente decide se já
passaram os 15 minutos e se há produto elegível.

**Importante:** mantenha o agendamento nativo do GitHub ativo até confirmar que
o Worker externo está acionando corretamente. Só depois de validar a nova
origem deve-se remover o bloco `schedule` do workflow para evitar execuções
duplicadas. Não faça execução manual do workflow para testar, pois ele pode
publicar ofertas reais.
