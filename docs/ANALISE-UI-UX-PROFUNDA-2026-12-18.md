# Análise profunda de UI/UX — USE ERP & WMS

**Data:** 18/12/2026  
**Base analisada:** `main`, commit `9db20b7`  
**Escopo:** identidade visual, cores/contraste, tipografia, layout, navegação, orientação, jornadas operacionais, estados de interface e fluidez.  
**Tipo de entrega:** diagnóstico e plano priorizado; **nenhum componente de produto foi alterado nesta análise**.

> Esta é uma inspeção de código, heurísticas de UX e observação local com Chromium num ambiente isolado e descartável. Não equivale a pesquisa com usuários reais, validação da publicação Lovable, leitor de tela físico ou aceite operacional.

## 1. Síntese executiva

O sistema tem uma **base visual reconhecível e consistente** — navy + laranja, superfícies claras, Inter, cabeçalho/título e cards compartilhados — e já oferece boas affordances para localizar tarefas: navegação adaptativa, busca lateral, paleta de comandos, breadcrumbs, alertas e ações rápidas.

A experiência, porém, ainda se parece mais com **um catálogo de módulos do ERP** do que com um assistente que conduz o usuário de um objetivo até um resultado. O operador precisa saber *em qual módulo entrar*, entender o vocabulário de cada área, interpretar seu contexto de empresa/unidade e descobrir qual é a próxima etapa. Os processos atravessam telas e módulos; o sistema não deixa suficientemente visível o **início, o meio, o fim, o responsável, o bloqueio e o próximo passo** de cada processo.

O principal ponto sistêmico a tratar é a **separação entre cores de marca/estado para fundos e cores acessíveis para texto**. Os tons atuais de laranja, verde, azul, vermelho e amarelo são atraentes como acento, ícone ou fundo com foreground próprio, mas vários têm contraste insuficiente se forem aplicados como texto sobre as superfícies claras. A existência do token `warning-text` mostra que o design system já reconheceu esse problema para o amarelo; o mesmo princípio precisa ser verificado para sucesso, informação, erro e laranja de marca.

**Veredito:** a interface é promissora e já evita algumas fricções importantes, mas ainda não oferece um percurso emocionalmente fluido e previsível de ponta a ponta. Recomendo priorizar **contraste semântico, orientação por jornada e próximo passo contextual** antes de investir em mais dashboards ou em refinamento cosmético.

### Avaliação heurística (não é nota de satisfação de usuários)

| Dimensão | Leitura | Confiança |
|---|---:|---|
| Coerência visual e identidade | **7/10** | Alta — tokens e componentes inspecionados |
| Hierarquia tipográfica | **6/10** | Média/alta — tokens e screenshots de desktop |
| Cor e legibilidade semântica | **5/10** | Alta para valores-base; média para uso de cada classe em tela |
| Navegação e descoberta | **6/10** | Alta no shell/busca; não foi concluído novo rastreio dos 100+ links |
| Continuidade entre etapas de negócio | **5/10** | Média — arquitetura visível; pesquisa com operadores pendente |
| Feedback e estados | **7/10** | Média/alta — observação da jornada WMS e código compartilhado |
| Acessibilidade operacional | **7/10** | Média — boas melhorias automatizadas, sem leitor de tela real |
| Adequação móvel/toque | **7/10** | Média — evidências automatizadas históricas, sem teste físico de campo |

## 2. O que foi observado

### Inspeção automatizada e visual

- Revisão de `src/index.css`, `tailwind.config.ts`, `Sidebar`, `Topbar`, `MainLayout`, `PageContainer`, `PageHeader`, `TenantSelector`, navegação, telas do dashboard e componentes WMS.
- Navegação real com Chromium no ambiente isolado, no viewport de **1440 × 900**, login de teste e 12 rotas representativas: dashboard, pendências, pedidos, compras, contas a receber, recebimento, inventário, fiscal, manual e IA.
- Resultado da jornada: **12 rotas renderizaram conteúdo principal, sem 404 interno nem timeout**. Alias e rota canônica levaram ao mesmo destino esperado; a paleta abriu um único diálogo e o atalho no Manual focou a busca local.
- A execução passou pelo ambiente descartável; portanto, os `404/405` de Edge Functions/transportes não implementados, `404` de Realtime e alguns `403` observados **não são atribuídos automaticamente à produção**. O Chromium também registrou avisos React de atualização de estado durante renderização, descritos na seção 7.
- A autenticação levou **13,3 s nesta execução fria local**. Vite, hidratação e serviços de teste influenciam esse tempo; ele **não é SLA nem medição do deploy**. É um alerta para repetir a medição em ambiente representativo.
- O E2E visual WMS e a suíte isolada foram aprovados na rodada anterior: **39/39** no ambiente isolado. Isso prova o recorte local coberto, não a publicação, integrações reais ou todas as jornadas.

### Limites do levantamento

Não houve entrevista, observação de operador no chão de fábrica, teste moderado remoto, medição de satisfação, avaliação de acessibilidade com NVDA/VoiceOver, teste de toque em coletor físico nem jornada de dados reais. O rastreio de todos os links do menu (historicamente superior a 100 destinos) **não foi concluído nesta análise**; o audit sequencial foi interrompido por duração excessiva. As rodadas UX anteriores preservadas em `docs/AVALIACAO-UX-RODADA-*.md` contêm evidências históricas de links, teclado, responsividade e estados.

## 3. Identidade visual e paleta

### Pontos fortes

- **Navy escuro + laranja** cria uma assinatura facilmente reconhecível e adequada a um ERP industrial: o navy ancora navegação, o laranja destaca ações e seleção.
- Fundo cinza muito claro (`--background`), cards brancos, bordas suaves e sombras discretas ajudam a separar áreas sem parecer um sistema agressivo.
- Sucesso, atenção, erro e informação já têm famílias semânticas próprias; os componentes compartilham tokens em vez de depender exclusivamente de cores hard-coded.
- O item de navegação ativo usa mais de um sinal (fundo, borda/ícone e estado), o que é melhor do que depender só da cor.

### Risco de contraste nos tokens de texto

Cálculo WCAG relativo aos **valores-base sRGB** declarados em `src/index.css`, sobre card branco (`#FFFFFF`) e fundo do app (aprox. `#F3F4F7`). Não inclui opacidade de Tailwind, gradientes, estado hover nem composição de camadas; cada componente ainda precisa ser medido no browser.

| Token-base | Cor aproximada | Contraste em card branco | Contraste no fundo do app | Leitura para texto normal |
|---|---:|---:|---:|---|
| `primary` — laranja da marca | `#F2952C` | **2,30:1** | **2,10:1** | Insuficiente se usado como texto/link pequeno |
| `success` — verde | `#20B16D` | **2,77:1** | **2,52:1** | Insuficiente como texto normal |
| `info` — azul | `#2094F3` | **3,19:1** | **2,90:1** | Insuficiente para texto normal; abaixo de 3:1 no fundo |
| `destructive` — vermelho | `#F44034` | **3,73:1** | **3,39:1** | Insuficiente para texto normal |
| `warning` — amarelo | `#FFC105` | **1,63:1** | **1,48:1** | Insuficiente como texto; usar para fundo/ícone com cuidado |
| `warning-text` | `#9F6604` | **4,80:1** | **4,36:1** | Passa sobre branco; fica abaixo de 4,5:1 no fundo cinza |
| `muted-foreground` | `#566376` | **6,10:1** | **5,55:1** | Bom para texto secundário |

O critério usual é **4,5:1 para texto normal** e **3:1 para texto grande**; elementos gráficos/interativos também têm requisitos próprios. O valor acima não prova, por si só, que todas as ocorrências falham: ícones decorativos, texto sobre fundos coloridos e variantes de foreground devem ser separados. Mas a varredura encontrou muitas classes semânticas com potencial de texto: aproximadamente **185 usos de `text-success`, 44 de `text-info`, 517 de `text-destructive` e 739 de `text-primary`** no código TS/TSX. São ocorrências de classe, não contagem de rótulos únicos. O risco é sistêmico o bastante para exigir auditoria por componente.

**Direção recomendada:** manter o laranja luminoso para superfície/ação com texto escuro e criar variantes próprias para *texto* (`primary-text`, `success-text`, `info-text`, `danger-text`, `warning-text`) que passem no pior fundo real. Não escurecer a marca indiscriminadamente: separar **cor de marca**, **cor de fundo de status** e **cor de leitura**. Garantir que status também tragam rótulo/ícone, nunca só cor.

### Peso visual e densidade

A navegação combina um sidebar navy fixo de cerca de 256 px, topbar de 56 px e área de conteúdo clara. O resultado é organizado, mas o chrome permanente consome uma parte significativa da tela, especialmente em notebooks e dispositivos estreitos. O app usa cards, KPI cards, bordas, badges, gradientes e sombras em muitas telas; isso ajuda a agrupar, mas pode fazer dashboards parecerem **coleções de painéis**, não uma hierarquia de decisão.

Na captura local do Dashboard, o contraste entre o shell escuro e os cartões brancos é claro. Os painéis “O que precisa da sua atenção?”, “Ações rápidas” e “Primeiros passos” são um bom começo de orientação. Ao mesmo tempo, o onboarding “0 de 5” e os atalhos precisam se adaptar ao papel e ao estágio do usuário: um operador recorrente não deve carregar permanentemente uma lista de implantação inicial, e um gestor precisa ver tarefas com impacto/risco primeiro.

## 4. Tipografia e leitura

- O sistema usa **Inter** com `system-ui` como fallback — uma escolha familiar, eficiente para tabelas e interface empresarial.
- Há tipografia compartilhada e hierarquia razoável: títulos de página de 24 px, descrição de 14 px, corpo em tamanhos padrão, cards e tabelas.
- As seções da barra lateral usam texto de **10 px** com tracking amplo; busca e metadados têm usos de **12 px**, chips de unidade chegam a **9–10 px**. Em uma tela densa ou num monitor distante, esses itens ficam mais difíceis de ler e localizar.
- Inter chega por `@import` de `fonts.googleapis.com`. Se a rede corporativa, bloqueador, proxy ou offline impedir a fonte, haverá fallback; pode haver diferença de métrica e mudança de layout. A dependência externa também reduz controle de desempenho e privacidade.

**Direção recomendada:** formalizar uma escala com tokens (por exemplo, 12/14/16/20/24/32 px), reservar 10–11 px só para metadado realmente secundário, não para instruções ou estados, e testar zoom 200%/reflow. Considerar hospedar a fonte localmente ou adotar stack de sistema para evitar fonte externa como requisito visual.

## 5. Navegação e orientação espacial

### O que ajuda

- O sidebar divide o produto em áreas familiares (Comercial, Operacional/PCP, Rede, Logística/WMS, Financeiro, Gestão), e as opções se adaptam a empresa, unidade, papel e permissões.
- Busca lateral filtra itens por título/rota, expande grupos e aceita navegação por teclado.
- Busca global por `Ctrl/Cmd+K` apresenta ações expressas como verbos (“Receber mercadoria”, “Transferir mercadoria”, “Pedir reposição”) — abordagem mais próxima da intenção do usuário do que de uma lista de módulos.
- Breadcrumbs preservam a posição (“Início > WMS Avançado > …”), o título/descritivo e a posição da ação primária são relativamente consistentes via `PageHeader`.
- Há link de “Pular para o conteúdo”, gaveta móvel com foco controlado e os audits anteriores registram correção de rotas legadas e das duas paletas concorrentes.

### Atritos observados ou prováveis

1. **Truncamento de rótulos:** no screenshot de 1440 px, nomes na barra lateral aparecem como “Compras & Suprime…” e “Torre do Gestor de L…”. Na topbar, nome da empresa e do usuário também são truncados. O truncamento não deve esconder a distinção entre unidades/empresas parecidas; o texto completo precisa aparecer em tooltip acessível ou no menu de contexto.
2. **Modelo mental orientado a módulos:** o usuário precisa traduzir “quero concluir este recebimento” em “WMS > Recebimento”, e depois descobrir qual tela faz a conferência, o endereçamento e o lançamento. A paleta ajuda, mas não substitui o percurso visível.
3. **Vocabulário misto:** “Native Brain”, “WMS Avançado”, “Financeiro Core”, “MRP”, “Atacado/PDV”, “dashboard”, “workflow” e abreviações convivem com português. Parte é jargão necessário; parte parece nome interno. O usuário precisa de uma nomenclatura estável e descritiva, com glossário só onde a sigla é inevitável.
4. **Contexto de empresa/unidade:** a topbar expõe empresa e unidade/consolidação, o que é potente em grupo multiempresa. Ainda assim, duas seleções próximas podem ser confundidas; a visão consolidada, tipo de unidade e canal podem alterar quais dados aparecem. A troca deve reforçar claramente “você está operando em X / unidade Y / escopo Z” e o efeito da troca, sobretudo quando há rascunho ou ação em andamento.
5. **Busca por sinônimos:** busca lateral casa título e caminho; o usuário pode procurar por “entrada”, “nota”, “pagamento”, “separar” e não conhecer o nome oficial do módulo. A paleta já usa verbos; ampliar sinônimos e destinos frequentes reduz o custo de descoberta.

**Prioridade:** manter o menu modular, mas adicionar uma **camada de “trabalho a fazer”** acima dele. Não reorganizar todo o menu sem pesquisa: é fácil melhorar uma árvore no papel e quebrar favoritos, treinamento e perfis.

## 6. Fluxos: como dar início, meio e fim

Hoje há peças para cada parte, mas a experiência deve explicitar os fluxos completos. Para cada entidade que o usuário acompanha, deveria haver uma linha de progresso que responda: **o que começou, o que já foi concluído, o que falta, quem age agora, o que bloqueia, e qual é a próxima ação segura**.

### A. Compras até estoque e contas a pagar

`necessidade/MRP → aprovação → pedido de compra → agenda/recebimento → conferência WMS → endereçamento/ledger → título a pagar → pagamento/reconciliação`

A tela de compras, recebimento e financeiro precisam referenciar o mesmo número/fornecedor/itens e distinguir “pedido confirmado”, “recebimento parcial”, “divergência”, “saldo disponível” e “título gerado”. Ao encerrar uma etapa, o usuário deve ver o resultado e um CTA claro para a próxima, sem precisar memorizar três áreas da navegação.

### B. Pedido até entrega e recebimento

`cliente/cotação → pedido → aprovação → reserva/disponibilidade → separação → conferência/embalagem → fiscal → expedição/entrega → contas a receber → conciliação`

A tela de pedido deve ser a âncora da jornada: status agregado, itens e faltas, próximo ator, documentos gerados e links de ida/volta para estoque, fiscal e financeiro. Evitar confundir “pedido salvo”, “faturado”, “expedido” e “pago” como se fossem o mesmo fim.

### C. PCP e produção

`demanda → planejamento/OP → materiais/lotes → execução e apontamentos → qualidade → encerramento → lote produzido no estoque → consumo/atendimento do pedido`

A pessoa na máquina precisa de um modo de execução simples, com campos em ordem de TAB previsível, contexto da OP sempre visível, validação no campo e uma confirmação final que diga quantidade/ordem/lote resultante. O gestor precisa de bloqueios e exceções, não de repetir os controles de chão de fábrica.

### D. Recebimento WMS — exemplo de fluxo de tela

A jornada visual WMS validada localmente prova que a interface consegue conduzir `criar → iniciar → escanear → conferir quantidades → concluir`. O próximo passo de produto é fazer cada transição declarar: **estado atual**, **efeito da ação**, **resultado persistido** e **para onde segue**. “Conferência concluída” não deve ser confundida com “recebimento lançado no ledger” quando há uma ação posterior distinta.

### Padrão de fluxo recomendado em todas as telas

- **Início:** intenção em linguagem do usuário, objeto/identificador, dados mínimos e origem clara.
- **Meio:** passos em ordem, progresso (ex. `2 de 5`), salvamento/rascunho, validação no campo, responsabilidades e recuperação sem perder dados.
- **Fim:** confirmação com resultado real, número gerado e impactos (estoque/financeiro/fiscal); “próxima ação” e link para acompanhar o mesmo registro.
- **Bloqueio:** mensagem em português simples que diga o que falta, por que, quem pode resolver e um caminho para chegar à tela/ator correto. Não usar toast técnico como único feedback.

## 7. Estados, fluidez e sensação de confiança

### Feedback consistente

O banner global de loading/retry já dá linguagem clara quando dados demoram, e o banner de erro informa que dados existentes permanecem disponíveis e oferece retry seletivo. Isso reduz ansiedade e é um bom padrão transversal. Em ambiente isolado, algumas rotas mostraram a limitação do próprio harness; a interface não deve apresentar esses erros técnicos como verdade para usuário final.

O E2E visual encontrou um caso concreto de colisão: o toast de sucesso **“Conferência iniciada!”** pode ficar sobre a área do botão de ações da linha; no browser, o overlay do toast interceptou o clique subsequente até ser retirado do hover. O teste foi ajustado para mover o ponteiro, mas **isso não corrige a experiência de produto**. Em telas com ações perto da borda inferior, o toast não deve esconder o próximo controle.

**Ação:** posicionar notificações fora da região de trabalho, mantê-las breves, permitir fechar e respeitar a localização do CTA; em operações encadeadas, preferir feedback inline junto ao objeto/etapa ao invés de depender de toast.

### Aviso de estabilidade React

A jornada local registrou avisos `Cannot update a component while rendering a different component`, com referências a `CustomEntitiesNav`, `NotificationsMenu` e `BrainButton`. O aviso aponta a `BackendErrorBanner` como estado atualizado durante o render de outro componente, provavelmente acionado por mudanças de QueryCache enquanto componentes montam consultas. Não foi observado crash de página e os limites do harness geraram outros erros de rede; ainda assim, o aviso é de código React real e merece investigação separada para evitar renders repetidos/estados intermitentes.

### Percepção de rapidez

O site tem skeletons, estados de loading, feedback de retry e `PageLoading`; isso é bom quando o usuário entende o que está acontecendo. Para sensação de fluidez, além de reduzir latência, é essencial:

- preservar conteúdo e contexto ao navegar para próxima etapa;
- evitar tela inteira bloqueada quando só um cartão/lista está atualizando;
- mostrar atualização em andamento com informação do objeto, não só spinner genérico;
- impedir que autosave/retry gere mensagens repetidas ou toast em cima da tarefa;
- dar resposta visual imediata a ação, mas só afirmar sucesso quando o servidor confirmou.

## 8. Prioridades recomendadas

### P0 — legibilidade e confiança (próxima rodada)

1. Fazer um audit real de contraste das combinações renderizadas e mapear todos os usos de `text-primary/success/info/destructive/warning`. Criar variantes de texto acessíveis sem perder o laranja/verde/azul da marca como acento.
2. Resolver o overlay de toast sobre botões de linha no WMS; reaproveitar esse teste de regressão em tabelas próximas ao limite inferior.
3. Reproduzir os avisos React em ambiente instrumentado e decidir se vêm da inscrição global do `BackendErrorBanner` ou do mount de queries. Corrigir sem mascarar erros/sem alterar retry silenciosamente.

### P1 — orientação por objetivo (maior retorno de produto)

4. Criar três “workspaces” de fluxo como primeira classe: **Comprar/Receber**, **Vender/Entregar** e **Produzir**. Um fluxo deve acompanhar a entidade e mostrar etapa, progresso, responsável, bloqueio e CTA seguinte.
5. Adaptar dashboard por papel: operador vê fila de trabalho “faça agora”; gestor vê exceções, atrasos e aprovações; administrador vê setup/saúde do ambiente. Relegar “Primeiros passos” ao modo implantação ou permitir dispensá-lo.
6. Melhorar busca: sinônimos de negócio, verbos e entidades; resultados separados por **Ações**, **Registros** e **Módulos**; manter atalhos e aliases compatíveis.
7. Revisar nomenclatura de módulos/estados com operadores reais; trocar títulos internos e siglas sem contexto por verbos e descrições curtas.
8. Mostrar contexto ativo como rótulo legível persistente: empresa, unidade/escopo e canal, com feedback ao trocar e proteção contra perder rascunho.

### P2 — refinamento e ergonomia

9. Definir escala de texto e revisar as etiquetas de 9–10 px; testar em laptop 1366×768, 200% de zoom e coletor/touch.
10. Considerar fonte local/fallback e medir Cumulative Layout Shift/font load em cold start.
11. Em formulários extensos, usar agrupamento por etapa, foco inicial adequado, ordem de TAB comprovada e resumo final antes de enviar.
12. Conferir alvos de toque de **44×44 px** em ações usadas com luva/tablet; as evidências existentes verificam piso de 24 px em alguns recortes, não ergonomia de uso fabril.

## 9. Como validar que a experiência realmente melhorou

Antes de redesign amplo, fazer uma rodada moderada com **5–8 pessoas**: 2 operadores, 2 pessoas de compras/estoque, 2 gestores e 1 pessoa financeira (ou perfis equivalentes). Usar dados sintéticos e tarefas reais, sem treinar o usuário antes.

Métricas por tarefa:

| Indicador | O que medir |
|---|---|
| Sucesso sem ajuda | Consegue chegar ao estado final correto? |
| Tempo até primeiro sucesso | Do início da intenção até confirmação do resultado, não só abrir a tela |
| Erros/voltas | Quantos passos em falso, reaberturas, telas repetidas ou campos refeitos? |
| Descoberta | Encontra a ação via menu, busca ou fluxo; qual mecanismo realmente ajuda? |
| Confiança | Após a confirmação, consegue explicar o que mudou e o que falta? (escala 1–5) |

Metas iniciais a calibrar com os usuários: ≥80% de sucesso sem ajuda nas tarefas principais; 0 perda silenciosa de rascunho; 0 ação duplicada; usuário consegue dizer quem age agora e qual é o próximo passo; nenhum status importante comunicado só por cor. Não converter essas metas em critérios definitivos sem baseline e perfil dos pilotos.

## 10. Conclusão

O produto já tem identidade, componentes reutilizáveis e boa infraestrutura de navegação. Para que a pessoa **se sinta bem ao navegar**, o próximo salto não é adicionar mais cor ou mais cards: é remover dúvida. A interface deve responder a cada momento **“onde estou?”, “o que posso fazer aqui?”, “o que acontece ao confirmar?”, “o que mudou?” e “qual é o próximo passo?”**.

A prioridade recomendada é: **(1) contraste e feedback que não bloqueia; (2) jornada guiada e continuidade da entidade entre módulos; (3) simplificação do vocabulário/contexto; (4) pesquisa com usuários para validar o redesenho**. Até essa validação, a nota heurística é apenas um mapa de risco, não prova de satisfação.

### Evidências locais relacionadas

Capturas/JSON da jornada foram salvos fora do Git em `/home/user/ux-evidence/`:

- `analise-profunda-dashboard.png`
- `analise-profunda-wms-recebimento.png`
- `analise-profunda-journey.json`

O audit de links sequencial foi interrompido por duração excessiva e não é citado como aprovado. O ambiente isolado e o Vite foram encerrados, e o banco temporário foi descartado.
