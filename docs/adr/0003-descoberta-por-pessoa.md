# 0003: descoberta por pessoa

Em 2026-12-08 o dono decidiu abrir o Jobscope para testadores. A descoberta é o coração do produto, então cada pessoa precisa da sua: nota calculada a partir do próprio currículo, e o run cobrado do Teto de IA de quem apertou. Até aqui a descoberta era a Área do Dono (ADR 0001): vaga, nota, descarte e configurações eram um item só, global.

A descoberta passou a ter duas camadas:

- **Compartilhada** (`DISC#`): a Coleta e os filtros que valem para qualquer um (área técnica, Balde LATAM pela regra, empresa bloqueada, Mercado Local, Agência). Coletar não gasta token, então há um só acervo de vagas, e uma coleta de menos de 30 minutos é reaproveitada pelo run seguinte, de qualquer pessoa.
- **Por pessoa** (`USER#<workspace>`): a Avaliação de cada vaga (`DEVAL#`), com a Barreira de Experiência pelos anos da pessoa e a nota pelo Perfil de Aderência dela, além de descartes, promoções, configurações (`DSETTINGS`) e o histórico de runs (`DRUN#`).

## Consequências

- O mesmo texto de vaga é pontuado uma vez por pessoa, não uma vez no total. Com o Haiku, um lote de 8 vagas custa por volta de US$ 0,003, e cada um paga o seu.
- Descartar uma vaga, ou ela ficar abaixo da Nota Mínima de alguém, só a esconde para aquela pessoa: os outros continuam vendo. A vaga só é apagada para todos quando um filtro compartilhado a tira.
- Uma vaga que alguém promoveu fica fixada (`pinned`) e não expira, para a Candidatura dessa pessoa continuar com o texto.
- Na virada, o banco de produção foi zerado (menos contas, a demo e a lista de empresas ATS), em vez de migrar a avaliação antiga do dono: todos começam do mesmo ponto. `sharedPart` ainda ignora campos pessoais num item de vaga antigo, por segurança.
- A descoberta continua só para vagas de tecnologia (software, dados, IA): o filtro de área é compartilhado e as fontes são quase todas de tecnologia. Abrir para outras áreas exigiria um filtro de área pessoal e fontes novas.
- Continua na Área do Dono a lista de empresas ATS, que alimenta a coleta de todos. O Alerta de Vaga por e-mail (SES) saiu em 2026-12-08: com a coleta só pelo botão run, o dono já está na tela quando o resultado chega.
- A nota é dada contra o Perfil (resumo do currículo mais o About You do dashboard). O campo de perfil nos settings da Discovery saiu em 2026-12-08.
