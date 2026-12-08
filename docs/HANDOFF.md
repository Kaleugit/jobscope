# Handoff: estado em 2026-12-08

Leia junto com `CONTEXT.md` (glossário), `docs/adr/` (decisões) e `docs/HANDOFF-discovery.md` (histórico da descoberta até 2026-11). Este arquivo resume a sessão de 2026-12-08, que preparou o Jobscope para testadores.

## O que mudou nesta sessão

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

**Confirmação de custo.** Todo botão que gasta token pede confirmação (`web/src/cost.ts`) e mostra quanto resta do teto.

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
2. **A demo não tem vagas de exemplo na Discovery** (a tela aparece vazia). Pode entrar no `seed-demo.ts`, com avaliações para vagas fictícias.
3. **Preencher as estimativas de custo** em `web/src/cost.ts` depois de medir.
4. **Abrir a descoberta para outras áreas** (o exemplo foi um advogado) exige um filtro de área pessoal e fontes novas. Ficou para depois.
5. **PDF com download direto**, em vez do diálogo de impressão, exigiria um Chromium no Lambda. Não foi feito de propósito.

## Comandos úteis

```bash
npm run typecheck && npm test && npm run build --workspace web   # o mesmo que o CI roda
# a tabela: aws cloudformation describe-stacks --stack-name JobscopeStack --region us-east-1 (saída TableName)
TABLE_NAME=<tabela> AWS_REGION=us-east-1 npx tsx api/scripts/seed-demo.ts [--dry-run]
TABLE_NAME=<tabela> npx tsx api/scripts/put-settings.ts --workspace default --profile <arquivo>
```

O deploy é o push na `main` (GitHub Actions + CDK).

## Nota para o agente

A ferramenta Bash desta máquina decodifica escapes como `\u0300` e `\b` dentro dos comandos, inclusive em heredoc e em `sed`, e a ferramenta Edit também decodifica `\u`. Para escrever código com barras invertidas, grave um script `.py` com a ferramenta Write (que preserva o texto) e monte a barra com `chr(92)`, ou reescreva o arquivo inteiro com a Write.
