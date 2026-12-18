# Análise técnica — USE ERP / WMS

**Snapshot analisado:** `main` em `feb9c7a` — *Corrige atualização de quantidades na conferência WMS* (18/12/2026).  
**Escopo:** leitura estática do código, migrations, documentação e workflows; verificações locais limitadas, sem conexão ao Supabase/ambiente de produção.

## Parecer executivo

**Não recomendo usar o sistema como ERP/WMS de produção sem um piloto controlado e aceite por fluxo.** O repositório tem uma base de engenharia relevante — React/TypeScript, Supabase/Postgres, RLS, centenas de migrations, harness de banco e CI com verificações anti-falso-positivo — mas o volume de implementação não equivale à homologação operacional. Permanecem bloqueios objetivos em emissão fiscal e recuperação, além de jornadas que não provam o ciclo completo pela interface.

É adequado para **avaliação/piloto em ambiente isolado**, com dados de teste e escopo reduzido. Não trataria telas, quantidade de migrations ou resultados históricos como prova suficiente para substituir um ERP em operação.

## O que o projeto faz bem

- **Arquitetura identificável:** frontend React/Vite, hooks e serviços por domínio, Supabase/Postgres com RLS, Edge Functions e migrations versionadas.
- **Há esforço real de integridade:** ledger de estoque, RPCs transacionais/idempotentes em partes importantes e harness que reaplica migrations. Isso é uma fundação melhor do que CRUD exclusivamente no cliente.
- **Pipeline amplo:** workflows separados para tipos/lint/unitários, build, harness de banco, smoke público e E2E isolado/autenticado. O pipeline contém guardas para evitar declarar sucesso quando não há teste executado.
- **Postura de falha fechada em capacidades sensíveis:** por exemplo, `supabase/functions/nfe-emit/index.ts` retorna HTTP 503 com `fiscal_emission_not_homologated`, em vez de simular autorização fiscal.
- **Especialização funcional:** há módulos para WMS, lojas, financeiro e PCP têxtil, apoiados por testes de domínio.

## Achados prioritários

### P0 — bloqueios para produção

1. **Emissão fiscal está deliberadamente desativada.** A função de emissão NF-e responde 503. Até haver provedor/certificado, validação fiscal e homologação por operação/UF/regime, o produto não fecha o ciclo de faturamento legal. A existência de telas ou filas fiscais não muda esse estado.
2. **Recuperação de desastre não está comprovada.** `docs/BACKUP.md` classifica o processo como **NÃO HOMOLOGADO** e exige restauração isolada com validações de banco, Auth, Storage e login. Em contraste, `docs/operations/RECOVERY.md` afirma PITR automático sem registrar ensaio/RTO/RPO. É necessário reconciliar a documentação e executar um restore real antes de operar dados de cliente.
3. **E2E autenticado depende de ambiente e segredos dedicados.** `.github/workflows/e2e.yml` exige variáveis/contas de dois tenants, loja, gerente e tecelagem; sem elas o job falha explicitamente. Isso é um bom gate, mas significa que o CI só prova esses cenários quando o ambiente está realmente configurado. Os testes isolados de backend não substituem jornadas completas de usuário no navegador.

### P1 — risco operacional e de dados

4. **Conferência WMS: leitura seguida de gravação não é atômica.** Em `src/hooks/wms/useWMSConference.ts:150-176`, `scanBarcode` busca a quantidade atual e depois grava `quantidade + 1`. Dois leitores simultâneos podem ler o mesmo valor e sobrescrever um ao outro (lost update). Para contagem confiável, o incremento/validação precisa ser transacional no banco, idealmente por RPC com lock, limites e idempotência de leitura.
5. **Criação de conferência pode deixar registros parciais e a tela oculta falhas.** `createConference` primeiro insere o cabeçalho e depois os itens em chamadas distintas (`useWMSConference.ts:104-126`). Se a segunda etapa falha, o cabeçalho fica órfão. Além disso, `Conference.tsx:54-66` ignora o booleano de sucesso e fecha/reset a tela mesmo quando a operação falha. Recomendo RPC transacional e só fechar o diálogo após sucesso.
6. **Validação de quantidade insuficiente no caminho manual.** O campo numérico em `ConferenceDetailDialog.tsx:65-73` não define `min`, validação de valor ou feedback de erro; `checkItem` grava o valor recebido diretamente (`useWMSConference.ts:133-142`). Validar quantidade positiva/não negativa e regras de divergência tanto na UI quanto no banco.
7. **A guarda de referências fixas falha no snapshot.** `node scripts/check-hardcoded-project-refs.mjs` apontou referências de projeto legado em `supabase/functions/mcp/index.ts` e `.lovable/mcp/manifest.json`. Não são necessariamente segredos, mas violam o gate SEC-02 e podem causar vínculo/roteamento acidental para projeto antigo. Confirmar, remover ou documentar exceção explícita e fazer o gate passar.

### P2 — manutenção e governança

8. **Superfície grande e custo de mudança alto:** 506 migrations, cerca de 1.784 arquivos TS/TSX e 63 diretórios de Edge Functions no snapshot. Essa escala exige uma matriz de suporte/versionamento bem mantida, teste de upgrade e remoção controlada de caminhos legados.
9. **Dívida de tipos e arquivos extensos:** a busca estática encontrou 193 ocorrências de `as any` em `src/`; há também componentes/hooks grandes e concentração de lógica de persistência no frontend. Reduzir casts nos fluxos de estoque, fiscal e financeiro antes de novas expansões.
10. **Documentação não é uma única fonte de verdade.** Há parecer técnico de novembro com NO-GO e documentação operacional mais antiga com afirmações otimistas sobre PITR/LGPD/testes. Marcar datas, separar evidência histórica de status atual e registrar quem executou cada prova, em qual commit e ambiente.

## Verificações realizadas nesta análise

- Inventário de estrutura, migrations, funções, testes, CI e estado do Git; snapshot limpo na leitura.
- O guard `scripts/check-hardcoded-project-refs.mjs` **falhou** pelos dois caminhos indicados acima.
- Execução de `node --test scripts/test-rls-live.test.mjs scripts/rls-static-check.test.mjs`: 4/6 verificações passaram. As duas restantes falharam porque o processo filho saiu com código 1 em vez de 2; neste checkout não havia `node_modules` (incluindo `@supabase/supabase-js`). Portanto, o resultado não prova falha de RLS em banco, mas também não permite declarar o gate todo verde.
- **Não executei** build, typecheck, Vitest, harness completo, migrações em Postgres ou Playwright: `bun` não está instalado e não há dependências instaladas; também não há credenciais/ambiente Supabase disponibilizados. Não afirmo que essas suítes passem ou falhem.

## Plano recomendado antes de qualquer go-live

1. Corrigir e testar atomicidade/idempotência da conferência WMS (incluindo duas leituras simultâneas, retry e falha parcial) e impedir transições inválidas no servidor.
2. Fazer passar os gates estáticos; configurar CI isolado com fixtures por tenant e provar RLS para tabelas e RPCs críticas.
3. Executar jornadas de navegador por papel para recebimento → conferência → ledger, venda → separação → expedição, compra → recebimento → contas a pagar e PCP → lote → estoque. Registrar limites não cobertos.
4. Homologar fiscal e pagamentos com integrações reais de teste, ou deixar explicitamente esses módulos fora do escopo contratado.
5. Ensaiar instalação/upgrade e restauração completa em ambiente isolado; medir RTO/RPO e validar saldos versus ledger, Auth, Storage e acesso cruzado entre tenants.
6. Só então conduzir piloto assistido, com dados controlados, critérios de aceite, plano de rollback e responsáveis identificados.

## Limites do parecer

Esta é uma revisão técnica estática do snapshot indicado, não auditoria certificada, pentest, parecer contábil/fiscal/jurídico, validação de ambiente hospedado nem confirmação do estado do banco de qualquer cliente. O parecer deve ser atualizado após execução dos gates e homologações em ambiente representativo.

---

## Atualização — aplicação local do plano (18/12/2026)

Nenhuma publicação, migration remota, modificação de banco de cliente ou integração fiscal/financeira externa foi realizada.

### Aplicado

- **WMS transacional:** nova migration `20261218100000_wms_conference_atomic_operations.sql` adiciona RPCs server-side para criação atômica, scan serializado/idempotente, ajuste de quantidade não negativa e conclusão que bloqueia itens pendentes. O cliente foi migrado para essas RPCs; diálogo só fecha após criação confirmada.
- **Teste real com tenant A/B:** `tests/e2e/isolated-tenant-isolation.spec.ts` agora cobre rejeição de criação inválida sem cabeçalho órfão, dois scans concorrentes, replay idempotente, quantidade negativa, negação cross-tenant, conclusão e bloqueio de leitura após concluir.
- **Gate SEC-02:** issuer MCP agora é derivado do `SUPABASE_URL` em runtime e o manifest usa `project-ref-unset` como template. O scan de 2.772 arquivos passou sem referências fixas.
- **Gate anti-vacuidade do replay:** o total esperado em `isolated-related-reads.spec.ts` foi atualizado para 507 migrations, mantendo comparação exata.
- **Jornada de navegador adicionada:** `tests/e2e/wms-conference-ui.spec.ts` cobre login, criação, início, leitura de código e conclusão usando o app. Foi adicionada ao conjunto capturado pelo config Playwright existente, mas **não foi executada** por falta de ambiente/credenciais Supabase de teste.

### Evidência executada

- Harness local de Postgres: **507 migrations reaplicadas, 336 PASS / 0 FAIL**.
- Playwright isolado (API real do harness, dois tenants): **38/38 testes passaram**, `skip=0`; inclui o novo cenário WMS. Em uma primeira execução o teste de quantidade falhou porque sua contagem fixa estava desatualizada (esperava 505); corrigimos para o total do snapshot e repetimos toda a suíte com sucesso.
- TypeScript focalizado nos arquivos alterados e ESLint focalizado: **passaram**.
- `scripts/check-hardcoded-project-refs.mjs`: **passou**, 0 referências fixas.
- Guardas Node de RLS: **6/6 passaram**.

### Ainda bloqueado / não comprovado

- **Build completo:** tentou com heap Node de 4 GB, mas o processo foi encerrado por falta de memória do ambiente (SIGKILL). Build não está certificado por esta execução.
- **Vitest completo e typecheck completo:** as tentativas excederam o limite de execução deste ambiente; não declarei sucesso. O typecheck focalizado dos arquivos modificados passou.
- **RLS global e operações privilegiadas:** a prova A/B adicionada é específica às conferências WMS, não cobre todas as tabelas/RPCs. Não há banco Supabase externo configurado para ensaio global.
- **E2E visual do WMS:** spec criado, não executado, pois requer contas e frontend conectado a um ambiente Supabase isolado.
- **Fiscal/PSP, restore real, upgrade de instalação, RTO/RPO e piloto:** exigem provedores/credenciais, ambiente separado, responsáveis e aceite do cliente. Permanecem sem homologação; NF-e continua falhando fechado (503).

**Decisão após a rodada:** houve avanço verificável no escopo WMS e nos gates locais, mas o parecer permanece **NO-GO para produção** até fechar os itens acima e obter aceite/piloto.
