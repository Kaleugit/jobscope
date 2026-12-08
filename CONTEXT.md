# Jobscope

Rastreador de candidaturas com descoberta de vagas: coleta vagas remotas internacionais
abertas a candidatos do Brasil/LATAM e as ordena, para cada pessoa, pelo quanto pagam por
julgamento de engenharia e pelo quanto combinam com o currículo dela.

## Language

### Descoberta

**Vaga Descoberta**:
Uma vaga coletada de uma Fonte numa Coleta, ainda não transformada em Candidatura. A vaga é compartilhada entre todas as Contas; a Avaliação dela é de cada pessoa.

**Avaliação**:
O que uma pessoa concluiu de uma Vaga Descoberta: a Barreira de Experiência com os anos dela, a nota contra o perfil dela, se descartou ou promoveu. Cada Conta tem a sua; a vaga em si não muda.
_Avoid_: score da vaga, triagem global
_Avoid_: job, posting, oportunidade

**Candidatura**:
Uma vaga que o dono decidiu acompanhar; pode nascer de uma URL colada ou de uma Vaga Descoberta.
_Avoid_: application (fora do código), vaga salva

**Coleta**:
Uma passada por todas as Fontes, compartilhada e sem custo de token, seguida da nota pelo LLM das vagas que a pessoa ainda não avaliou, cobrada do Teto de IA de quem apertou "run". Nada roda sozinho. Uma coleta de menos de 30 minutos atrás é reaproveitada. As vagas se acumulam com a idade delas, e o painel filtra por idade (12h, 24h, 48h, 7 dias).
_Avoid_: busca automática, agendamento, sincronização

**Fonte**:
Origem de onde uma Vaga Descoberta foi coletada (um agregador ou o ATS de uma empresa). Uma vaga pode ter várias Fontes.
_Avoid_: provider, site, feed

**Conta**:
Um login com dados próprios, inclusive a própria descoberta. Três níveis: o dono (tudo, sem limite, Área do Dono), testador (tudo menos a Área do Dono, até um Teto de IA) e demo (só olha dados de exemplo; nada grava e nada gasta, porque a senha dela é pública no portfólio).
_Avoid_: usuário, perfil, role

**Teto de IA**:
Quanto um testador pode gastar em chamadas ao Claude, em dólar (US$ 3 por padrão, o dono muda na página de contas). O gasto é o custo real de cada chamada somado. Esgotado, as ações de IA são recusadas com o pedido de falar com o desenvolvedor.
_Avoid_: cota, crédito, limite diário

**Área do Dono**:
O que só a conta mestre enxerga e decide: a página de contas (link `[accounts]` ao lado do nome) e a lista de empresas ATS, que alimenta a coleta de todos.
_Avoid_: admin, painel admin

### Filtros

**Balde LATAM**:
A conclusão sobre se a vaga aceita candidato morando no Brasil: confirmado, provável ou descartado.
_Avoid_: status LATAM, elegível

**Mercado Local**:
Vaga remota de empresa brasileira paga em reais. Aparece no painel com essa marca e passa pelos mesmos filtros. O alvo principal é a vaga internacional.
_Avoid_: vaga nacional, vaga BR

**Barreira de Experiência**:
O que a vaga exige de experiência acima do que a pessoa tem: anos mínimos maiores que os dela, ou qualquer nível sênior (Senior, Staff, Principal, Lead). É pessoal: entra na Avaliação de cada um. A vaga sai do jogo para aquela pessoa por mais aderente que seja; não se aplica mentindo.
_Avoid_: senioridade, nível

**Exigência de Fuso**:
Janela de horário que a vaga pede. É só informação: o dono aceita qualquer fuso, então ela nunca descarta uma vaga. Não confundir com onde a empresa contrata, que é o que decide o Balde LATAM.
_Avoid_: timezone, overlap

**Descartada**:
Vaga Descoberta que saiu do jogo. Para todos, quando um filtro compartilhado a tira (área, Balde LATAM pela regra, empresa bloqueada): é apagada na hora e dela só fica a Impressão Digital. Para uma pessoa, pela Barreira de Experiência dela, por nota abaixo da Nota Mínima dela ou porque ela descartou: some só do painel dela, e os outros continuam vendo a vaga.
_Avoid_: rejeitada, excluída, ignorada

**Impressão Digital**:
Registro mínimo e invisível de uma Descartada para todos, sem título nem descrição, que só impede a coleta de julgá-la de novo enquanto ela seguir listada na Fonte. Some sozinha 30 dias depois.
_Avoid_: tombstone, cache

### Nota

**Perfil de Aderência**:
Retrato de uma pessoa, sem dados de contato nem detalhes confidenciais de empregadores, usado só para pontuar vagas para ela. É o texto que ela escreveu nas configurações ou, se vazio, um resumo tirado do currículo dela no upload.
_Avoid_: job profile, perfil de vaga

**Natureza do Trabalho**:
O quanto a vaga remunera julgamento de engenharia (decidir onde usar IA e onde usar código determinístico, arquitetura, regra de negócio, custo) em vez de execução numa stack específica. É o critério de ordenação.
_Avoid_: match de skills, aderência técnica

**Nota Mínima**:
A menor Natureza do Trabalho que uma vaga precisa ter para aparecer no painel de uma pessoa (60, cada um muda a sua). Abaixo dela, a vaga é Descartada para aquela pessoa.
_Avoid_: corte, threshold

**Promover**:
Transformar uma Vaga Descoberta em Candidatura com status wishlist ("quero aplicar"). Não é aplicar: aplicar é mudar a Candidatura para applied. Só vagas promovidas ficam guardadas para sempre; as não decididas somem 30 dias após a publicação.
_Avoid_: salvar, aplicar

**Agência**:
Empresa de staff augmentation ou nearshore que contrata o dono e o aloca num cliente. Quando a vaga não descreve o trabalho no cliente, a Natureza do Trabalho fica neutra em vez de punida, e a vaga leva essa marca.
_Avoid_: body shop, consultoria, outsourcing

### Geração de currículo

**Currículo**:
O arquivo (pdf, docx ou txt) que a pessoa sobe no dashboard. É o único lugar de upload: o skill gap, a Discovery e o CV Maker leem o mesmo arquivo.
_Avoid_: master resume, perfil

**About You**:
Texto opcional da pessoa, no dashboard, logo abaixo do Currículo: o que o currículo não diz (modelo de contrato, fuso, projetos, o que não pode ser afirmado). Escrito ali ou carregado de um .md, um só por conta. Toda função de IA lê o Currículo e o About You juntos, montados na hora (`api/src/lib/about.ts`), e o About You vence onde os dois discordam. Substituiu o Perfil Detalhado do CV Maker (por mercado) e o perfil dos settings da Discovery em 2026-12-08.
_Avoid_: perfil detalhado, master profile, perfil-mestre

**Perfil**:
O que a IA lê sobre a pessoa: o Currículo mais o About You. Na Discovery, o resumo do Currículo (gerado no upload) mais o About You; no CV Maker, o arquivo do Currículo anexado mais o About You. O dashboard mostra esse texto em "what the ai reads about you".
_Avoid_: perfil de aderência

**Texto Curto**:
Mensagem de LinkedIn (curta ou média), e-mail de candidatura ou resposta a uma pergunta do formulário, escrita no CV Maker para uma Candidatura, a pedido, com a mesma fonte e a mesma voz do currículo.
_Avoid_: extra, mensagem gerada

**Worker de Currículo**:
Processo no computador do dono que atende Pedidos de Currículo rodando o Claude Code da assinatura dele dentro do LATAM CV Maker. A plataforma nunca o chama; ele busca trabalho.
_Avoid_: agente, bot, integração Claude

**Pedido de Currículo**:
Conversa entre o dono e o Worker de Currículo, aberta a partir de uma Candidatura, que termina em currículo e cover letter novos para aquela vaga. Nunca altera o Perfil e nunca sobrescreve um entregável anterior.
_Avoid_: job, tarefa, geração
