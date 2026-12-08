# Handoff: estado em 2026-12-08

Leia junto com `CONTEXT.md` (glossário), `docs/adr/` (decisões) e `docs/HANDOFF-discovery.md` (histórico da descoberta até 2026-11). Este arquivo resume a sessão de 2026-12-08, que preparou o Jobscope para testadores.

## Depois, na mesma data (tarde)

- **Perfil único: currículo + About You, no dashboard.** O "detailed profile" do CV Maker (um .md por mercado, `MASTER#`) e o perfil dos settings da Discovery saíram. No lugar entrou o bloco `//about you`, logo abaixo do currículo: texto livre ou um .md carregado, um por conta (`USER#<ws> / ABOUT`, rotas `GET/PUT /profile/about`; salvar vazio apaga).
  - A IA lê os dois juntos, montados na hora, sem chamada extra (`api/src/lib/about.ts`, `profileSource` em `cv-rules.ts`). Onde discordam, o About You vence.
  - CV Maker e textos curtos: o PDF do currículo vai anexado e o About You vai no prompt. Basta um dos dois existir.
  - Discovery: a nota usa o resumo do currículo mais o About You.
  - O dashboard mostra "what the ai reads about you".
- **Alerta por e-mail removido.** Saíram `alerts.ts`, os campos de e-mail e limite dos settings, a permissão do SES na infra e a dependência `@aws-sdk/client-sesv2`. A identidade verificada no SES ficou na conta da AWS, sem uso. O script `put-settings.ts` saiu, porque o dashboard faz o que ele fazia.
- **Demo com vagas na Discovery.** São vagas fictícias em `USER#<demo> / DEMOJOB#`, gravadas pelo `seed-demo.ts`, que também grava um run, os settings e um About You. A listagem lê essas vagas só para a conta demo, então ninguém mais as vê e nenhum run as pontua. **O seed ainda precisa rodar** depois deste deploy.
- **Domínio: `https://www.jobscope.space`.** O domínio foi comprado na Spaceship, e o DNS também fica lá.
  - A Spaceship não tem ALIAS para o domínio raiz, então `www` é o endereço principal (CNAME para o CloudFront). `jobscope.space` vai para o www pelo "URL redirect" da Spaceship (301, sem subdomínios).
  - O certificado (ACM, us-east-1) foi pedido à mão e validado pelos dois CNAME `_…` na Spaceship. **Não apague esses CNAME**: a renovação automática depende deles.
  - Uma CloudFront Function redireciona qualquer outro host, inclusive o antigo `d1kvuqf3mt7qda.cloudfront.net`, para o www.
- **Custo da IA no onboarding, não a cada clique.** A confirmação por botão saiu. O onboarding ganhou um passo final que não dá para pular: a IA custa dinheiro e cada conta tem um teto (sem dizer o valor), e a pessoa clica em "i understand and agree". O aceite fica no navegador (`jobscope.ai-agreed.<usuário>`), e quem já tinha visto o tour vê só esse passo. A demo não tem esse passo. `web/src/cost.ts` só barra a demo.
- **Cover letter opcional.** O CV Maker tem dois botões: `generate resume` e `generate resume + cover letter`. É a mesma chamada, mas no modo "só currículo" o prompt não pede a carta e as checagens dela são puladas (`withLetter` no item `DOCS#` e na mensagem da fila; ausente = com carta). Um resultado sem carta ganha `[add cover letter]`.
- **Nota curta do LinkedIn: até 200 caracteres.** O prompt pede 190, e o servidor confere: acima de 200, pede uma versão mais curta uma vez (`LINKEDIN_SHORT_LIMIT` em `extras.ts`).
- **Mensagens ao recrutador** seguem o método de https://preply.com/en/blog/message-recruiter-linkedin/ (`SPECS` em `extras.ts`). A nota curta vai com o pedido de conexão: saudação, um gancho tirado da vaga, o cargo e um motivo. A média vai depois do aceite: sem "thanks for connecting", as prioridades do recrutador, o currículo em PDF e um pedido claro. A IA nunca inventa conexão em comum, grupo, evento ou artigo. A tela lembra o follow-up depois de 3 dias úteis.
- **Finlândia só para o dono.** O mercado `fin` some da tela dos testadores, e o servidor o recusa para eles (`marketFor` em `applications.ts`).
- **Login:** frase "discover, apply and track remote tech jobs."
- **Voz humana nos textos enviados** (`api/src/lib/human-voice.ts`). O código confere cada mensagem, e-mail e resposta: travessão (—), meia-risca ou hífen entre espaços, e frases típicas de IA (lista em inglês e português). Se achar algo, pede uma reescrita com a lista exata (log `extra_rewrite`); travessão que sobrar vira vírgula, então nunca chega ao texto final. A cover letter também é barrada por meia-risca ou hífen entre espaços.
- **Teto de gasto determinístico em toda chamada** (`createMessage` em `api/src/lib/claude.ts`, a única forma de chamar o Claude).
  - Cada worker diz para quem cobra (`chargeTo`). Toda chamada lê o gasto da conta antes e recusa no teto (`BudgetExhausted`, sem nova tentativa). Depois, soma o custo na hora.
  - Um laço ou uma nova tentativa da fila param no teto, no máximo uma chamada depois dele (teste em `budget-guard.test.ts`).
  - As mensagens da fila levam `username`. As antigas, sem ele, usam o teto padrão.
  - O dono não tem teto até definir um na página de contas (`[budget]` na linha dele; `ownerBudget` em `access.ts`).
- **Vagas lidas pela URL guardam o texto da página** (`pageText` em `JobInfo`, salvo em `jdText`): o CV Maker e os textos não buscam a página de novo.
- **Busca de página malformada:** o modelo às vezes manda `{"params":{"url":...}}` ao `web_fetch`, que recusa com `invalid_tool_input`. `createWithServerTools` refaz o pedido inteiro uma vez quando isso acontece.
- **Currículo:** a geração esgotou 16k tokens de saída duas vezes. Agora tem 32k e esforço `low`.
- **Regras do currículo sincronizadas com `~/dev/latam-cv-maker`** (SKILL.md e ats-guidelines.md de 06/12, padrão americano). Entraram: skills antes da experiência em vaga técnica, linha de cargo Harvard (`EMPRESA | Cargo | Local`), linha "Technologies & Tools", ordem cronológica reversa estrita, resumo de 3 a 4 frases, fórmula e quantidade de bullets, competências em vez de inventário, teste do perfil falso, projeto com link, fuso e telefone internacional no currículo em inglês, idiomas por palavra. O que é só do dono (Record/Disney, dados de contato) ficou de fora: vai no about you dele.
- **Interface.**
  - O nome no cabeçalho abre um menu com `[?] how to use`, `[accounts]` (só o dono) e `[sign out]`. O link do github foi para o rodapé.
  - O dashboard ganhou a descrição recolhível, e o About You é recolhível e tem `[delete]`.
  - Cabeçalho: o gato (48px) e "jobscope" ficam à esquerda, e a Discovery é a segunda página (também no onboarding).
  - O dono tem o link `[accounts]` ao lado do nome.
  - Na Discovery, `[settings]` fica ao lado de `[run]`.
  - O rodapé diz "Kaleu.dev".

## O que mudou nesta sessão (manhã)

**LLM: Gemini saiu, Claude Haiku entrou.**
- Todo LLM passa por `api/src/lib/claude.ts`. O modelo é `claude-haiku-5-5` (troca pela env `ANTHROPIC_MODEL`).
- Cada chamada imprime no CloudWatch uma linha `llm_usage` com tokens e custo em dólar.
- Páginas de vaga são lidas com a ferramenta `web_fetch` (no máximo 1 busca). Currículo em PDF vai como documento; DOCX é convertido em texto com `mammoth`.
- A nota da descoberta usa saída estruturada (`api/src/discovery/llm.ts`, `judge.ts`).
- Secret no GitHub: `ANTHROPIC_API_KEY`. O `GEMINI_API_KEY` foi apagado.

**Chave vencida (`api/src/lib/ai-key.ts`).**
- Não há data de validade configurada.
- Na primeira vez que o Claude recusa a chave (401 ou 403), o worker grava `SYSTEM#AI / KEY_REJECTED` com um hash da chave.
- A partir daí, todas as páginas mostram "the claude api key expired. contact the developer for a new key." e as rotas de IA respondem 503.
- Publicar uma chave nova limpa sozinho, porque o hash muda.
- O dono pediu explicitamente: **nenhum aviso antes de vencer**.

**Coleta só pelo botão run.** Os agendamentos das 07:00 e 13:00 saíram da infra. As janelas hoje/24h/48h/7d viraram o filtro "published" no painel.

**Nova fonte: Y Combinator** (`api/src/discovery/sources/ycombinator.ts`).
- Não há API. O código lê o JSON embutido (`data-page`) de 6 listagens públicas e a página de cada vaga, e o `robots.txt` permite.
- Descarta vagas "US citizen/visa only", a menos que a localização cite o Brasil (o campo vem errado às vezes).
- Expande códigos de país ("IN" vira "India"); "CA" em "San Francisco, CA, US" fica como Califórnia.
- O volume é baixo: a maioria das vagas do YC é só para os EUA.

**Descoberta por pessoa (ADR 0003).**
- As vagas são compartilhadas (`DISC#`). A avaliação, as configurações e os runs são de cada pessoa (`USER#<ws>`: `DEVAL#`, `DSETTINGS`, `DRUN#`).
- A barreira de experiência e a nota são pessoais. A nota usa o perfil escrito em settings ou, se vazio, o resumo do currículo (`Profile.adherence`, gerado no upload).
- O run é cobrado do teto de quem apertou, conferido antes de cada lote de 8 vagas.
- Uma coleta de menos de 30 minutos é reaproveitada pelo run seguinte, de qualquer pessoa.
- Continuam só do dono: a lista de empresas ATS e o alerta por e-mail.
- Continua só para vagas de tecnologia: o filtro de área é compartilhado.

**Contas e permissões (`api/src/lib/access.ts`).**
- Dono (`kaleu`): tudo, sem limite.
- Testador: tudo, até um teto de US$ 3 em gasto real, somado em `USER#<ws> / USAGE`.
- Demo (`user1`, ou role `demo`): só leitura. O servidor recusa qualquer rota que não seja GET, e o front avisa.
- A página de contas fica em `#/dev99`, só para o dono: lá se cria testador ou demo, se vê o gasto e se muda o teto.

**CV Maker.**
- Organizado por vaga, com o botão `[cv-maker]` em cada application.
- Currículo e cover letter só com download: o PDF sai pelo diálogo de impressão do navegador, com texto real que o ATS lê; o DOCX é gerado no navegador (`web/src/docx-export.ts`, carregado só ao clicar).
- Textos curtos (`api/src/lib/extras.ts`, assíncronos pela fila SQS): LinkedIn curto e médio, e-mail, e respostas a perguntas do formulário. Ficam em `EXTRA#<appId>#...`.
- A cover letter pode ser copiada ou baixada em `.txt`.

**Confirmação de custo.** (Substituída na tarde de 2026-12-08: veja acima.)

**Interface.**
- O onboarding tem 4 cards: dashboard, applications, cv-maker, discovery.
- Cada página, menos o dashboard, tem no topo uma explicação curta que dá para recolher (`PageIntro` em `web/src/common.tsx`).
- O dashboard ficou com o logo centralizado e o subtítulo `//job application tool`.
- O currículo tem um lugar só de upload, o dashboard. O markdown opcional do CV Maker agora se chama "detailed profile".

## Estado da produção

- Em 2026-12-08 o banco foi zerado, menos as contas (`kaleu`, `user1`), a demo e a lista de empresas ATS (contadores zerados). O bucket de currículos foi esvaziado.
- O dono precisa subir o currículo de novo, e o perfil que ele tinha em settings da Discovery foi apagado junto.
- A demo tem dados fictícios do candidato Sam Rivera: `api/scripts/seed-demo.ts`, que pode rodar de novo a qualquer momento e só troca os itens da demo.

## Custos medidos (Haiku)

- **Adicionar vaga por URL:** US$ 0,003, medido com 2 buscas da página, antes do limite de 1.
- **Nota da descoberta:** US$ 0,00014 por uma vaga; um lote de 8 deve ficar perto de US$ 0,003. O teto por run é de 30 lotes (`DISCOVERY_MAX_LLM_CALLS`).
- **Upload de currículo, geração de currículo e cover letter, e textos curtos:** ainda não medidos. Medir pelos `llm_usage` no CloudWatch e preencher `estimate` em `web/src/cost.ts`.

## Pendências e ideias

1. **Testar o fluxo completo em produção depois do deploy.** Nada foi visto no navegador nesta sessão. Pontos para conferir:
   - upload de currículo (gera o resumo);
   - run da Discovery como dono e como testador;
   - wishlist, CV Maker (gerar, baixar PDF e DOCX, textos curtos);
   - a conta demo bloqueada;
   - o teto acabando.
2. **Rodar o `seed-demo.ts`** para a demo ganhar as vagas da Discovery e o About You. O código já está pronto.
3. **Medir o custo** de cada ação pelos `llm_usage` no CloudWatch. Não há mais estimativa na tela.
4. **Abrir a descoberta para outras áreas** (o exemplo foi um advogado) exige um filtro de área pessoal e fontes novas. Ficou para depois.
5. **PDF com download direto**, em vez do diálogo de impressão, exigiria um Chromium no Lambda. Não foi feito de propósito.

## Comandos úteis

```bash
npm run typecheck && npm test && npm run build --workspace web   # o mesmo que o CI roda
# a tabela: aws cloudformation describe-stacks --stack-name JobscopeStack --region us-east-1 (saída TableName)
TABLE_NAME=<tabela> AWS_REGION=us-east-1 npx tsx api/scripts/seed-demo.ts [--dry-run]
```

O deploy é o push na `main` (GitHub Actions + CDK).

## Nota para o agente

A ferramenta Bash desta máquina decodifica escapes como `\u0300` e `\b` dentro dos comandos, inclusive em heredoc e em `sed`, e a ferramenta Edit também decodifica `\u`. Para escrever código com barras invertidas, grave um script `.py` com a ferramenta Write (que preserva o texto) e monte a barra com `chr(92)`, ou reescreva o arquivo inteiro com a Write.
