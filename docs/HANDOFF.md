# Handoff: estado em 2026-12-08 (fim do dia)

Leia junto com `CONTEXT.md` (glossário), `docs/adr/` (decisões) e `docs/HANDOFF-discovery.md` (histórico da Discovery até 2026-11). Este arquivo descreve como o Jobscope está agora; o caminho até aqui está no `git log`.

Produção: **https://www.jobscope.space**. O deploy é o push na `main` (GitHub Actions + CDK, uns 3 minutos).

## Contas, acesso e custo

- **Dono (`kaleu`):** tudo. Sem teto até ele definir um na própria linha da página de contas (`[budget]`; `ownerBudget` em `api/src/lib/access.ts`). Só ele vê `[accounts]` (`#/dev99`), a lista de empresas ATS e o mercado da Finlândia.
- **Testador:** tudo, até um teto em dólar (US$ 3 por padrão), somado em `USER#<ws> / USAGE`.
- **Demo (`user1` ou role `demo`):** só leitura; o servidor recusa tudo que não for GET. Dados fictícios do Sam Rivera, gravados por `api/scripts/seed-demo.ts` (já rodado em 2026-12-08). As vagas da Discovery da demo ficam em `USER#<demo> / DEMOJOB#` e só a demo as vê.
- **Teto determinístico.** `createMessage` em `api/src/lib/claude.ts` é a única forma de chamar o Claude. Cada worker diz para quem cobra (`chargeTo`). Toda chamada lê o gasto da conta antes, recusa no teto (`BudgetExhausted`, sem nova tentativa) e soma o custo assim que termina. Um laço ou um retry param no teto, no máximo uma chamada depois dele (`api/test/budget-guard.test.ts`). As mensagens da fila levam `username`.
- **Custo explicado uma vez, no onboarding.** Não há confirmação por clique. O último passo do onboarding diz que a IA custa e que há teto (sem o valor). Ele não dá para pular: é preciso clicar em "i understand and agree". O aceite fica no navegador (`jobscope.ai-agreed.<usuário>`). `web/src/cost.ts` só barra a demo.
- **O menu do nome** (cabeçalho) mostra o gasto da conta: "ai spent so far: US$ x of y". Também tem `[?] how to use`, `[accounts]` (só o dono) e `[sign out]`.
- **Chave vencida** (`api/src/lib/ai-key.ts`): na primeira recusa 401/403 aparece um aviso em todas as páginas, e as rotas de IA respondem 503. O dono não quer aviso antes de vencer.

## Perfil: currículo + About You

- O currículo sobe só no dashboard. Logo abaixo fica o `//about you` (recolhível): texto livre ou um `.md`, um por conta (`USER#<ws> / ABOUT`, `GET/PUT /profile/about`; salvar vazio apaga).
- A IA lê os dois juntos, montados na hora (`api/src/lib/about.ts`, `profileSource` em `cv-rules.ts`). Onde discordam, o About You vence. O dashboard mostra "what the ai reads about you".
- Não existe mais "detailed profile" por mercado nem perfil nos settings da Discovery.

## Discovery

- Coleta só pelo botão run (seis job boards, mais as empresas ATS do dono). Vagas compartilhadas (`DISC#`); nota, settings e runs por pessoa (ADR 0003). Uma coleta de menos de 30 minutos é reaproveitada.
- A nota compara a vaga com o resumo do currículo mais o About You. Só vagas de tecnologia.
- Na tela, `[settings]` fica ao lado de `[run]`. As abas jobs/review/runs ficam embaixo. Settings tem só "show from score" e "my years". O alerta por e-mail (SES) foi removido.

## Applications

- Colar um link: o Claude lê a página (`web_fetch`, no máximo 1 busca) e extrai empresa, cargo e skills. **O texto da página fica salvo na vaga** (`jdText`), e o CV Maker não busca de novo. Uma vaga vinda da Discovery já traz o texto e não busca nada.
- O modelo às vezes chama o `web_fetch` com `{"params":{"url":...}}`, e a ferramenta recusa (`invalid_tool_input`). `createWithServerTools` refaz o pedido inteiro uma vez, e os prompts dizem o formato exato. Cada busca é registrada no log (`web_fetch_request` / `web_fetch_result`).
- Uma leitura que falhou mostra "try again" (`POST /applications/{id}/analyze`).

## CV Maker

- Dois botões: `generate resume` ou `generate resume + cover letter` (`withLetter`; ausente = com carta). Um resultado sem carta tem `[add cover letter]`. `[regenerate]` mantém o modo escolhido.
- A geração leva de 1 a 3 minutos (a tela avisa). Usa 32k tokens de saída, esforço `low` e streaming: sem streaming, o SDK recusa a chamada acima de uns 21k tokens. **Currículo e textos não têm retry pela fila:** se falharem, o erro aparece na hora.
- Regras do currículo (`api/src/lib/cv-rules.ts`) sincronizadas com `~/dev/latam-cv-maker` (SKILL.md e ats-guidelines.md de 06/12, padrão americano): skills antes da experiência em vaga técnica, linha de cargo `EMPRESA | Cargo | Local`, "Technologies & Tools", ordem cronológica reversa estrita, resumo de 3 a 4 frases, bullets com número sem estimar, competências em vez de inventário, teste do perfil falso, projeto com link, fuso e telefone internacional em inglês. O que é só do dono (Record/Disney, contatos) fica no about you dele.
- PDF pelo diálogo de impressão, com margem de página zero: o navegador não imprime data, título nem endereço. DOCX gerado no navegador.
- **Mercado Finlândia só para o dono** (tela e servidor, `marketFor` em `applications.ts`). Testadores escrevem sempre para latam/remote.
- Textos (`api/src/lib/extras.ts`), cada um num bloco recolhível: LinkedIn curto (até 200 caracteres, conferido no servidor), LinkedIn médio, e-mail e perguntas de formulário.
  - As mensagens seguem https://preply.com/en/blog/message-recruiter-linkedin/. A nota curta vai com o pedido de conexão; a média vai depois do aceite. A IA não inventa conexão em comum, grupo, evento nem artigo.
  - **Voz humana, checada em código** (`api/src/lib/human-voice.ts`): travessão, meia-risca ou hífen entre espaços e uma lista de frases típicas de IA (inglês e português). O texto volta para reescrita com a lista exata (log `extra_rewrite`). Travessão que sobrar vira vírgula.

## Interface

- Cabeçalho: gato (48px) + "jobscope" à esquerda; ordem dashboard, discovery, applications, cv-maker. O github fica no rodapé ("developed by Kaleu.dev ® 2026 · github").
- Toda página tem no topo uma descrição curta recolhível (`PageIntro`). O login tem a frase "discover, apply and track remote tech jobs."
- Hierarquia por negrito: item ativo do menu e título da página, títulos de seção (`.block-label`), nome de cada item recolhível. Notas e estados ficam normais e cinza.
- **Verde-limão (`--lime`, #c5f82a) é o único destaque:** `//` do menu ativo, cursor e mensagens de sucesso, notas 80+ e `[wishlist]` na Discovery, rótulo do onboarding, frase do login (peso 300) e o gasto no menu do nome. Usar com parcimônia.

## Domínio e infra

- `www.jobscope.space` é o endereço principal (CNAME na Spaceship para o CloudFront). `jobscope.space` vai para o www pelo "URL redirect" da Spaceship (301, sem subdomínios). A Spaceship não tem ALIAS. Uma CloudFront Function manda qualquer outro host (inclusive `d1kvuqf3mt7qda.cloudfront.net`) para o www.
- Certificado ACM (us-east-1) pedido à mão e validado pelos dois CNAME `_…` na Spaceship. **Não apague esses CNAME**: a renovação depende deles. O ARN está fixo em `infra/lib/jobscope-stack.ts`.
- A página de contas lê o scan inteiro, com paginação. Um scan sem paginação escondia contas novas.
- Segredos só nos GitHub Secrets (`ANTHROPIC_API_KEY`, `HIMALAYAS_API_KEY`, `REBASE_API_TOKEN`, `TOKEN_SECRET`). O histórico do repo foi varrido em 2026-12-08: nenhuma chave.

## Custos medidos (Haiku, pelos `llm_usage` no CloudWatch)

- Ler vaga pela URL: cerca de US$ 0,0025. Pelo texto (vinda da Discovery): cerca de US$ 0,0005.
- Ler currículo: cerca de US$ 0,0009.
- Nota da Discovery: cerca de US$ 0,003 por lote de 8 (teto de 30 lotes por run, `DISCOVERY_MAX_LLM_CALLS`).
- Texto curto: de US$ 0,005 a 0,017. O valor alto era de quando a página ainda era buscada a cada texto (até 150k tokens de entrada). Com o texto salvo, deve cair.
- Currículo: ainda não medido depois das correções. As tentativas que falharam custaram US$ 0,016 cada.

## Pendências

1. **Ver um currículo gerado de ponta a ponta** com as regras novas (streaming, 32k, só currículo e com carta). Conferir a duração, o custo no log e se cabe em uma página. O último PDF do dono saiu com 2 páginas ("1/2"), com um bloco empurrado para a página 2.
2. **Decisão do dono, em aberto:** a pesquisa dele (`~/dev/latam-cv-maker/docs/abordagem-recrutadores.txt`) diz para **não anexar o currículo** no primeiro contato (mandar o link do portfólio) e fazer o follow-up depois de **uma semana**. As mensagens atuais seguem o artigo da Preply: anexar o PDF e follow-up depois de 3 dias úteis. Perguntar qual vale.
3. Medir o custo de cada ação depois das correções.
4. Abrir a Discovery para outras áreas (filtro de área pessoal e fontes novas): depois.
5. PDF com download direto exigiria um Chromium no Lambda: não foi feito de propósito.

## Comandos úteis

```bash
npm run typecheck && npm test && npm run build --workspace web   # o mesmo que o CI roda
# tabela: JobscopeStack-ApplicationsE04DA868-1JBXPOI0KFG2Q (saída TableName da stack)
TABLE_NAME=<tabela> AWS_REGION=us-east-1 npx tsx api/scripts/seed-demo.ts [--dry-run]
# logs: /aws/lambda/JobscopeStack-AnalyzeFn..., ...-ApiFn..., ...-DiscoveryFn... (filtre por llm_usage, web_fetch, ERROR)
```

## Notas para o agente

- A ferramenta Bash desta máquina decodifica escapes como `̀` e `\b` dentro dos comandos, inclusive em heredoc e em `sed`, e a ferramenta Edit também decodifica `\u`. Para código com barras invertidas, grave um script `.py` com a ferramenta Write (que preserva o texto) e use strings cruas, ou reescreva o arquivo inteiro com a Write.
- No Git Bash, comandos `aws logs` com caminho `/aws/...` precisam de `MSYS_NO_PATHCONV=1`.
- O modo automático bloqueia escrita no banco de produção (por exemplo, o `seed-demo.ts`): peça ao dono para rodar com `!`.
- O dono pede deploy depois de cada leva e testa em produção. Ele prefere textos de interface curtos, em inglês minúsculo, e explicações em português.
