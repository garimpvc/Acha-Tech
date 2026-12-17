# Migração do Garimpei pra Você para Cloudflare

## Estado desta branch

Preparação isolada. A branch `main` e o agendamento atual do GitHub Actions permanecem intactos. Nenhum Worker foi publicado e nenhum post de teste foi enviado ao Telegram.

## Por que não basta trocar o cron

A execução atual depende de:
- `node:fs` e `node:path` para carregar configuração e persistir `publish/data.enc.json`;
- `sharp` e fontes locais para montar as imagens;
- `node:crypto` para a assinatura Shopee;
- um arquivo de estado criptografado que contém fila, offset do Telegram, catálogo, posts, agenda, pausas, relatórios e histórico.

Workers não oferecem o mesmo sistema de arquivos persistente de um runner Node. O estado precisa ir para D1, e a camada de imagem/criptografia precisa ser adaptada e testada para o runtime Workers.

## Arquitetura-alvo

- Cloudflare Worker com Cron Trigger a cada 5 minutos (cron em UTC).
- D1 como armazenamento durável, inicialmente preservando o envelope criptografado AES-256-GCM existente.
- Lock/lease no D1 para impedir duas execuções simultâneas e publicação duplicada.
- Secrets do Worker: `SHOPEE_APP_ID`, `SHOPEE_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID`, `DASHBOARD_PASSWORD` e, se usado, `ANTHROPIC_API_KEY`.
- Mesmo fuso `America/Sao_Paulo`, janela 08:00–22:00, intervalo interno de 15 minutos e teto de 67 posts/dia.
- Logs estruturados e sinalização de saúde sem registrar tokens, senhas ou dados sensíveis.

## Etapas obrigatórias

1. Criar D1 e validar leitura/gravação de um estado de teste, sem tocar no estado real.
2. Implementar uma camada de armazenamento compatível com D1 e testar ida/volta do envelope criptografado.
3. Adaptar o runtime: substituir dependências incompatíveis com Workers (especialmente `node:fs`, `sharp` e caminhos locais de fontes). A primeira versão pode enviar a foto original da Shopee ou texto com link, sem gerar a arte local.
4. Separar a execução em modo `DRY_RUN`: consultar e validar Shopee, calcular candidatos e registrar o que faria, sem chamar métodos de publicação do Telegram.
5. Testar cron, persistência, lock, retomada após falha, comandos/offset do Telegram e ausência de duplicatas.
6. Fazer uma migração única e conferida do estado atual, com backup imutável e contagem dos dados antes/depois.
7. Só após validação e autorização explícita, fazer o corte do agendamento. Nunca deixar GitHub e Cloudflare publicarem simultaneamente.

## Critérios de aceite antes do corte

- Estado importado e descriptografado com a mesma senha; fila, posts, catálogo, relatórios, offset, agendamento e pausa preservados.
- Execuções sobrepostas bloqueadas.
- Dry-run em múltiplos ciclos sem mensagens no canal.
- Testes automatizados e typecheck aprovados no runtime de destino.
- Secrets configurados sem serem enviados pelo chat.
- Procedimento de rollback documentado e testado.

## Limites conhecidos

Cloudflare pode tornar o disparo agendado mais previsível que GitHub Actions, mas não elimina falhas de rede ou indisponibilidade da Shopee/Telegram. O Cron Trigger usa UTC e pode ter atraso de propagação/execução. A mudança de plataforma não deve ser apresentada como garantia de menor latência externa.
