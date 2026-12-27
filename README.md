# Garimpei pra Você

Robô de afiliados que automatiza as publicações no Telegram usando seus links da Shopee. A busca automática de produtos depende da liberação da Open API:

1. Busca na **Shopee** (Open API oficial de afiliados) os produtos mais vendidos e de maior comissão dos seus nichos.
2. Dá um **índice de 0 a 100** a cada produto (comissão, vendas, nota e desconto) e guarda os melhores.
3. Gera o **link de afiliado** da sua conta, com marcação para saber quais vendas vieram do robô.
4. Monta a **arte** (foto real do produto, preço, desconto) e a **legenda**.
5. **Posta no seu canal do Telegram**, dentro da janela de horário, com intervalo sorteado e limite diário.
6. Enquanto a Open API não é liberada, funciona em **modo manual**: você cola links de afiliado da Shopee no bot e ele cuida do resto.
7. Lê o **relatório de comissões** da Shopee e mostra tudo num **painel** que abre no celular e no computador.

Você só acompanha pelo painel e pelo resumo que o bot manda toda noite.

---

## Como funciona por dentro

| Peça | Onde fica | Custo |
| --- | --- | --- |
| Robô (roda a cada 5 min) | GitHub Actions do seu repositório | Grátis (repositório público) |
| Painel | GitHub Pages: `https://SEU-USUARIO.github.io/acha-tech/` | Grátis |
| Seus dados (comissões, pedidos, histórico) | Arquivo `data.enc.json`, **criptografado** com a senha do painel | Grátis |
| Senhas e chaves | "Secrets" do GitHub (ninguém vê, nem no código) | Grátis |

O código é público, mas os seus números não: sem a senha do painel, o arquivo de dados é ilegível.

---

## Instalação passo a passo

### 1. Telegram (no seu celular)
1. Instale o Telegram e crie sua conta com o seu número (chega um código por SMS).
2. Abra a conversa com **@BotFather** → mande `/newbot`.
3. Nome do bot: `Garimpei pra Você`. Usuário: mantenha o usuário que você já criou, `@Garimpvc_bot`.
4. O BotFather responde com um **token** (parece `123456789:AAH...`). Guarde — é o `TELEGRAM_BOT_TOKEN`.

### 2. Shopee (no computador ou celular)
1. Entre no portal de afiliados: `affiliate.shopee.com.br`.
2. Procure **Open API** e peça acesso. A Shopee libera um **AppID** e um **Secret** (pode levar até 2 semanas).
3. Enquanto não chega, o robô funciona em **modo manual**: copie o link de afiliado de um produto (app da Shopee → Compartilhar, ou portal → link personalizado) e cole no bot. Pode mandar vários de uma vez, um por linha, e opcionalmente `LINK | nome | 129,90`. O link é postado exatamente como você mandou, para a comissão cair na sua conta.

### 3. Segredos no GitHub
No repositório `acha-tech`: **Settings → Secrets and variables → Actions → New repository secret**. Crie:

| Nome | O que colocar | Obrigatório |
| --- | --- | --- |
| `DASHBOARD_PASSWORD` | Uma senha longa só sua (é ela que abre o painel) | Sim |
| `TELEGRAM_BOT_TOKEN` | O token do BotFather | Sim |
| `SHOPEE_APP_ID` | AppID da Open API | Quando chegar |
| `SHOPEE_SECRET` | Secret da Open API | Quando chegar |
| `ANTHROPIC_API_KEY` | Chave da Claude API para frases de abertura variadas | Opcional |

### 4. Primeira rodada
1. Aba **Actions** → se aparecer um aviso, clique em **"I understand my workflows, go ahead and enable them"**.
2. Clique em **Acha Tech — rodada do robô** → **Run workflow**.
3. Quando ficar verde (1–2 min): **Settings → Pages → Branch: `gh-pages` / `(root)` → Save**.
4. Em alguns minutos o painel abre em `https://SEU-USUARIO.github.io/acha-tech/`. No celular, use "Adicionar à tela de início".

### 5. Ligar o bot ao seu canal
1. No Telegram, mande `/start` para o seu bot. Na rodada seguinte (até 5 min), ele responde e passa a obedecer só você.
2. Use o canal que você já criou para o **Garimpei pra Você** e coloque a logo como foto.
3. No canal: **Administradores → Adicionar administrador → seu bot**, com permissão de **publicar mensagens**.
4. Pronto: o bot avisa que o canal foi conectado e começa a postar na janela de horário.

---

## Comandos do bot

| Comando | O que faz |
| --- | --- |
| `/status` | Como está o robô agora |
| `/relatorio` | Comissões de ontem, 7 e 30 dias |
| `/pausar` · `/retomar` | Para e volta a postar |
| `/agora` | Posta na próxima rodada, sem esperar o intervalo |
| *(colar links)* | Agenda links de afiliado da Shopee, um por linha (opcional: `LINK \| nome \| 129,90`) |
| `/fila` | Mostra seus links que ainda vão sair |
| `/limpar` | Esvazia a fila |

O robô lê os comandos a cada rodada, então a resposta chega em até ~5 minutos.

**Modo manual × automático:** sem a Open API, o robô não consegue descobrir produtos nem gerar links sozinho — por isso você escolhe os produtos e cola os links. Ele tenta ler nome e foto da página da Shopee; se não conseguir o preço, o post diz "confira o preço no link" (nunca inventa). Quando a Shopee liberar a Open API, cadastre `SHOPEE_APP_ID` e `SHOPEE_SECRET` e ele passa a achar, pontuar e postar produtos sozinho, além de mostrar as comissões no painel.

---

## Ajustes

Tudo fica em `config/acha-tech.json` (o painel tem um botão "Editar configurações"):

- **nichos** e **palavras-chave** que o robô pesquisa;
- **filtros**: nota mínima (4,6), preço entre R$ 15 e R$ 600, comissão mínima, vendas mínimas;
- **pesos do índice**;
- **disparo**: janela (08:00–22:00), intervalo sorteado (35–60 min), produtos por rodada, limite diário (15), dias sem repetir produto;
- hora do resumo diário.

Salve o arquivo e a próxima rodada já usa os novos valores. Se algo estiver inválido, a rodada falha com uma mensagem dizendo o que corrigir.

---

## Regras que o robô segue

- Usa **só dados reais** da Shopee ou que você informou — nunca inventa especificação, preço ou avaliação.
- **Confere o preço** na Shopee segundos antes de postar; se mudou ou saiu dos filtros, pula o produto.
- Marca todo post com **#publi · link de afiliado**.
- Limite diário e intervalo sorteado para não virar spam; **pausa sozinho** depois de 3 falhas seguidas e te avisa.
- Não posta em grupos de terceiros nem copia posts de outros canais.

O que o robô **não** garante: vendas. Ele faz o trabalho operacional; o resultado depende de quantas pessoas seguem o canal. Divulgue o canal para crescer a base.

---

## Para desenvolvedores

```bash
npm ci
npm test                  # suíte geral (sem o teste Cloudflare de runtime específico)
npm run test:ml-oauth-state # Durable Object SQLite no runtime Cloudflare
npm run demo              # uma rodada com Shopee e Telegram simulados
npx tsx scripts/demo-history.ts && npm run preview   # painel em http://localhost:4173 (senha: demo)
```

Fontes Inter (OFL) em `assets/fonts`.
