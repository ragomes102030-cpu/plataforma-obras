# Decisões de Arquitetura

## Decisão 28 — entrada guiada e previsão de prazo por serviços

- **Quando:** 26/11/2026.
- **Decisão:** o primeiro fluxo da Dashboard ensina a sequência EAP → duração → dependências → data inicial/CPM/baseline → relatos de campo. Preço, orçamento, pesos físicos e medição não bloqueiam a programação de prazo.
- **Previsão:** `planning.activityScheduleForecast` é uma consulta de leitura. Usa o CPM e calendário atuais, os relatos não substituídos da versão atual até a data de corte, e apresenta cobertura incompleta, execução fora de sequência, restrições inviáveis e bloqueios sem estimativa.
- **Integridade:** um serviço concluído fica ancorado no término real; um serviço em execução projeta o saldo a partir do próximo dia útil; tarefas sem relato mantêm a duração planejada com aviso. A consulta não altera atividades, CPM salvo, baseline, produção, medição ou custo.
- **Interface:** Dashboard identifica separadamente plano calculado e previsão pelos relatos. Controles de peso físico e cenário QA ficam em uma seção opcional na aba Atividades. O guia de primeira utilização define EAP, atividade, CPM, baseline e relato de prazo.
- **Referência operacional:** ver [Guia de planejamento de obra por serviços](GUIA-PLANEJAMENTO-POR-SERVICOS.md).
- **Motivo:** uma obra pode ser planejada e acompanhada pelo tempo e pelos serviços sem orçamento; custo e avanço físico permanecem eixos próprios, com seus requisitos de evidência.

> **Documento normativo.** Última atualização: 26/11/2026.

## Decisão 27 — EV QA e EV real são séries distintas

- **Quando:** 25/11/2026.
- **Decisão:** a produção real confirmada e a simulação QA nunca compartilham a mesma série, KPI ou prontidão. EV QA só considera registro confirmado com marca explícita de exemplo, unidade compatível, atividade vinculada à versão atual e quantidade válida até a data de referência.
- **Cálculo:** a quantidade sintética é acumulada por atividade e limitada ao quantitativo planejado; o valor é ponderado pelo custo orçado da atividade. Apontamentos incompatíveis, fora da versão ou sem custo/quantidade permanecem fora da simulação e são identificados.
- **Interface:** “EV real” continua sem dado quando não há produção real confirmada. “EV QA (simulação)” e sua série pontilhada aparecem separadamente, com nota de que não representam medição de campo nem valor agregado real.
- **Motivo:** permitir demonstrar o fluxo financeiro em uma obra de teste sem misturar premissas com execução real ou habilitar controle contratual.

> **Documento normativo.** Última atualização: 25/11/2026.

## Decisão 26 — prontidão independente por domínio

- **Quando:** 25/11/2026.
- **Decisão:** cronograma, custo, medição e Linha de Balanço mantêm prontidões próprias. Escopo/EAP, atividades, durações, dependências, CPM e baseline de prazo podem avançar sem orçamento. Valor agregado e controles financeiros exigem orçamento rastreável e cobertura de custo; avanço físico realizado exige pesos e produção confirmados; a Linha de Balanço exige unidades repetitivas válidas.
- **Interface:** cada pendência informa seu domínio e abre o módulo responsável. Pendência de unidade ou medição não deve aparecer como problema financeiro nem enviar a pessoa de volta ao Escopo. O avanço físico é ponderado pelo peso físico; a Curva S financeira é ponderada pelo custo do orçamento. A tela identifica essas bases e não sugere que os percentuais tenham que coincidir.
- **Base de produto:** Primavera P6 documenta WBS, atividades, relações e durações na área de Activities e trata custos/valor agregado separadamente ([guia de atividades](https://docs.oracle.com/cd/G18294_01/p6help/en/89935.htm), [guia P6 Professional](https://docs.oracle.com/cd/F25600_01/English/User_Guides/p6_pro_user/p6_pro_user.pdf)). Autodesk separa Schedule/Workplan de Forecast e informa que seus fluxos financeiros compartilham dados, mas podem ser usados independentemente ([Schedule e Workplan](https://help.autodesk.com/cloudhelp/ENG/Build-Schedule/files/About_Schedule.html), [Forecast](https://help.autodesk.com/cloudhelp/ENU/Build-Cost/files/Cost_Forecast.html)).
- **Motivo:** uma única barreira geral que mistura esses domínios faz o usuário corrigir o mesmo item por caminhos diferentes e impede uma obra de continuar sendo planejada quando só um indicador downstream está sem dados.
- **Aplicação nesta correção:** corrigir os destinos e rótulos da primeira barreira e manter o orçamento e a LOB fora dos gates de CPM e baseline de prazo.

> **Documento normativo.** Última atualização: 25/11/2026.

## Decisão 25 — Liberar pesos sintéticos em um cenário QA auditado

- **Quando:** 25/11/2026.
- **Decisão:** uma versão de planejamento aprovada pode receber pesos físicos uniformes pelo fluxo específico de QA quando o orçamento aprovado já classifica todos os quantitativos como cenário e cada atividade tem quantidade positiva. A ação usa a versão existente, preserva o orçamento e não cria versão de planejamento.
- **Rastreabilidade:** cada atividade recebe evidência `Premissa QA:` e aprovação QA; um evento de auditoria registra a distribuição, a versão do plano/orçamento, locais vinculados por correspondência exata e atividades sem unidade operacional.
- **Locais e LOB:** uma localização textual da EAP só é ligada quando coincide exatamente com uma unidade física cadastrada. Atividades sem correspondência nem parcela LOB existente são classificadas fora da LOB para este cenário sintético, com justificativa QA; nenhuma unidade física fictícia é criada.
- **Indicadores:** Dashboard, valor agregado e Curva S identificam visualmente o cenário. A aprovação normal continua recusando a evidência QA como memória de medição real.
- **Motivo:** a obra demonstrativa não tem documentação de medição. Um cenário explicitamente sintético permite validar o sistema sem converter estimativas em fatos de execução.
- **Limite:** o cenário QA não atesta quantidade executada, peso real, localização física nem orçamento executivo.

> **Documento normativo.** Última atualização: 25/11/2026.

## Decisão 24 — Baseline de prazo e estados verificáveis do planejamento

- **Quando:** 05/11/2026.
- **Decisão:** a captura de `schedule_baselines` congela prazo; pendências de orçamento são retornadas e auditadas, sem bloquear a referência do cronograma. Isso não aprova preços, quantitativos nem uma baseline de custos.
- **Motivo:** os itens fotografados contêm duração e posições CPM, sem custo. Exigir orçamento real completo nesta operação impedia fechar o planejamento da Escola sem que esses dados participassem da fotografia.
- **Histórico:** novas capturas registram também as datas civis por atividade em evento transacional `schedule_baseline_captured`. A leitura histórica usa essas datas, nunca o calendário ou início atuais. Sem contexto histórico (legado), a sobreposição visual deve declarar indisponibilidade.
- **Interface:** o próximo passo reflete EAP, rede, CPM e baseline persistidos; mutações revalidam as consultas de todas essas etapas. O estágio conversacional do agente não substitui essas evidências.
- **Indicadores:** ausência de medição confirmada não representa produção zero; fonte de custo didática não habilita EV real. Alertas lexicais de escopo são evidências para revisão, inclusive quando mencionam códigos existentes.

> **Documento normativo.** Última atualização: 24/10/2026 (commit `caa66f5`).

> Decisões 1 e 2 estão **substituídas** pelas decisões 16 e 17 (abaixo). Elas ficam
> registradas porque explicam o caminho, não porque valem hoje. A stack em vigor
> está em [STACK-ATUAL.md](STACK-ATUAL.md).

---

## Decisão 1: Vercel vs Render — **SUBSTITUÍDA pela Decisão 17**

- **Decisão:** Vercel para frontend
- **Quando:** Setembro 2026
- **Por quê:**
  - Edge Network → melhor performance para SPA
  - Sem cold start do Render free tier (gantt/LOB travaram)
  - Integração nativa com GitHub (auto-deploy)
  - Build Vite nativo, sem adaptação
- **Impacto:** Frontend 4x mais rápido, deploy automático via git push

### Alternativas consideradas
- Render: free tier tava com problemas de linha de balanço e gantt
- Netlify: similar ao Vercel mas já investido no Vercel

---

## Decisão 2: Aiven para banco de dados — **SUBSTITUÍDA pela Decisão 16**

- **Decisão:** MySQL 8 em Aiven
- **Quando:** Setembro 2026
- **Por quê:**
  - Plano gratuito disponível (grátis para validação)
  - SSL obrigatório (produção segura desde o início)
  - MySQL compatível com Drizzle ORM
  - PostGIS disponível se precisar de GIS no futuro
- **Impacto:** Banco cloud sem custo inicial

### Alternativas consideradas
- PostgreSQL no Aiven: também disponível, mas MySQL já funcionando
- Railway: similar mas já investido no Aiven

---

## Decisão 3: pnpm workspace monorepo

- **Decisão:** Manter estrutura monorepo existente
- **Quando:** Setembro 2026
- **Por quê:**
  - Já estava funcionando
  - pnpm economiza espaço (content-addressable store)
  - build script já configurado corretamente
- **Impacto:** Sem mudança, manutenção da estrutura existente

### Alternativas consideradas
- Separar em repositórios: mais complexidade de CI/CD sem benefício claro

---

## Decisão 4: tRPC para API

- **Decisão:** tRPC (já existente no projeto)
- **Quando:** Já estava no projeto quando iniciado
- **Por quê:**
  - Type-safe entre frontend e backend
  - Sem necessity de OpenAPI/Swagger
  - Integração natural com React Query
- **Impacto:** Desenvolvimento mais rápido, menos bugs de tipo

---

## Decisão 5: MCP servers mistos (stdio + SSE + HTTP)

- **Decisão:** Manter misto conforme necessidade
- **Quando:** Setembro 2026
- **Por quê:**
  - stdio para MCPs locais (excel, whatsapp, lean-planning)
  - SSE/HTTP para MCPs remotos (cronograma, eap, gantt via Vercel)
  - Compatibilidade com AionUi e plataforma-obra existente
- **Impacto:** Flexibilidade para integrar diferentes tipos de serviço

---

## Decisão 6: Vite + React para frontend

- **Decisão:** Manter Vite + React (já existente)
- **Quando:** Já estava no projeto
- **Por quê:**
  - SPA performática
  - Componentes Radix UI + TailwindCSS já configurados
  - Build rápido
- **Impacto:** Frontend moderno e performático

### Alternativas consideradas
- Next.js: não necessário para SPA simples, Vercel suporta Vite nativamente

---

## Decisão 7: Composio para integrações externas

- **Decisão:** Usar Composio MCP para 1500+ integrações
- **Quando:** Setembro 2026
- **Por quê:**
  - Acesso a Slack, Google, Notion, HubSpot, etc.
  - Base de conhecimento e automação externa
  - A chave da Composio nunca pertenceu a este arquivo. Ela estava aqui em texto
    puro desde o commit `ecc1a05`, e o repositório passou a ser público. Um
    segredo em commit não some de longe: some do arquivo e fica no histórico.
    O token que estava aqui foi revogado — a Composio responde 410 —, o que
    encerra o risco, mas não justifica o que ele fazia num repositório. Chave em
    variável de ambiente, sempre.
- **Impacto:** Agentes podem interagir com ferramentas externas

---

## Decisão 8: Hermes Agent + AionUi como orquestrador

- **Decisão:** Hermes Agent via ACP
- **Quando:** Já configurado
- **Por quê:**
  - Multi-agente: vários agentes podem usar as mesmas ferramentas
  - Skills instalados no ecossistema (270 skills)
  - MCP servers centralizados no SQLite
- **Modelo:** upstage/solar-pro4:free via provider nous
- **Impacto:** Sistema multi-agente com acesso a todo o ecossistema

---

## Decisão 9: Base de conhecimento no projeto

- **Decisão:** Criar /docs/ no projeto para documentação
- **Quando:** Setembro 2026
- **Por quê:**
  - Versionada no Git
  - Sem necessidade de ferramenta externa
  - Acessível para qualquer agente que clone o projeto
- **Impacto:** Agentes que abrem o projeto sabem como ele funciona

### Alternativas consideradas
- Notion: também possível via Composio, mas Git já cobre

---

## Ações pendentes (decisões esperadas)

| Decisão | Quando |
|---|---|
| Escolher ferramentas para autodesk/linear/clickup | Quando tokens disponíveis |
| Configurar CI/CD automatizado com GitHub Actions | Próxima semana |
| Integrar Notion via Composio para base de conhecimento | Quando necessário |


## Decisão 10: Contrato único do MCP EAP para o Arquimedes
- **Decisão:** O catálogo do Arquimedes deve refletir o contrato real publicado pelo MCP EAP, sem lista paralela incompleta.
- **Regra:** toda ferramenta publicada deve ser classificada como somente leitura ou mutação; mutações seguem confirmação explícita antes da execução.
- **Validação:** mudanças no contrato exigem comparação 1:1 com o servidor e teste de regressão no orquestrador.
- **Escopo:** a EAP deve fechar o ciclo escopo → proposta → estrutura → dicionário → cobertura 100% → aprovação → aplicação → revalidação.
- **Data:** 03/10/2026.


## Decisão 11: Persistir e reidratar a conversa do Arquimedes sem aplicar propostas

- **Decisão:** Recuperar a conversa do agente a partir das execuções persistidas, separada do estado estrutural aprovado da obra.
- **Quando:** Outubro de 2026
- **Motivo:** A janela do Arquimedes mantinha o histórico apenas em memória do navegador; ao reabrir, a conversa desaparecia.
- **Regra:** recuperar conversa/proposta nunca aplica EAP, cronograma ou outra mutação. A proposta continua sujeita a revisão e confirmação explícita.
- **Segurança:** a recuperação valida usuário e obra antes de retornar o histórico.
- **Regressão:** fechar e reabrir o agente deve preservar o contexto necessário para continuar a revisão da proposta.

## Decisão 12: Reconsultar o histórico ao reabrir o Arquimedes

- **Decisão:** A UI do Arquimedes deve reconsultar `agent.history` sempre que a janela for aberta/reaberta e após uma execução terminar.
- **Motivo:** Persistir a conversa no banco não é suficiente quando o componente permanece montado e apenas sua visibilidade muda.
- **Regra:** fechar/reabrir a janela não pode iniciar uma nova conversa vazia; deve reidratar o contexto persistido da obra/usuário.
- **Segurança:** a recuperação continua somente leitura e separada das mutações da obra.
- **Regressão:** o fluxo obrigatório é enviar uma mensagem, receber a resposta, fechar a janela, reabrir e verificar a reapresentação da conversa.
- **Data:** 03/10/2026.



## Decisão 13: O backend é a última barreira do contexto conversacional

- **Decisão:** O próximo `agent.chat` deve recuperar o histórico persistido da obra/usuário no backend antes de chamar o orquestrador.
- **Motivo:** estado React, reidratação visual e persistência em `agent_runs` não podem ser tratados como garantia de que o LLM receberá o contexto anterior.
- **Regra:** mensagens persistidas e mensagens recebidas da UI são mescladas por sobreposição; mensagens duplicadas não são reenviadas; o contexto final respeita o limite de 20 mensagens.
- **Segurança:** esta recuperação é somente leitura e não aplica nenhuma proposta ou mutação na obra.
- **Regressão:** deve existir cobertura para UI sem histórico e UI já reidratada.
- **Data:** 04/10/2026.


## Decisão 14 — Contrato único entre UI, AppRouter e fluxo seguro da EAP
- Componentes antigos não devem criar aliases silenciosos nem executar mutações implícitas.
- Nova obra nasce em `EAP_PROPOSTA`, com versão de planejamento `draft`; estrutura-base só é criada por ação explícita.
- Propostas EAP permanecem artefatos revisáveis e sua aplicação exige confirmação explícita.
- Mudanças no contrato MCP/AppRouter devem incluir teste de regressão e validação do CI antes do deploy.
- O fechamento desta rodada é considerado válido para avançar para a próxima etapa de teste, mas não altera a Aurora durante o teste integral.


## Decisão 15 — Escopo de versão obrigatório na EAP e no planejamento

- **Decisão:** nenhuma validação ou leitura operacional de EAP pode misturar versões históricas.
- **Motivo:** na homologação da AURORA TESTE, duas versões de 69 nós foram lidas juntas e produziram 138 nós, 106 folhas e 69 falsos erros de código duplicado.
- **Regra:** resolver primeiro a versão aplicável e filtrar todas as entidades versionadas por projectId + versionId. Nunca validar wbs_nodes de um projeto inteiro quando há histórico.
- **Regra adicional:** antes de corrigir dados diante de uma duplicidade inesperada, verificar se a duplicidade veio da consulta.
- **Gate:** EAP → Atividades somente com versão aprovada, zero bloqueios, regressão automatizada e coerência entre backend e UI.
- **Aprendizado:** cada incidente deve gerar documentação, teste de regressão e barreira no código.
- **Data:** 05/10/2026.

## Decisão 16 — PostgreSQL no Supabase (substitui a Decisão 2)

- **Decisão:** banco é PostgreSQL gerenciado no Supabase; MySQL/Aiven não fazem mais parte do sistema.
- **Quando:** outubro de 2026.
- **Motivo:** a Aiven cobrava por um MySQL que o próprio Render não conseguia alcançar de forma estável; o Supabase dá Postgres, auth e painel de SQL num lugar só, e o Postgres resolve modelagem de hierarquia (EAP) e séries temporais de medição sem gambiarra.
- **Consequências:** `drizzle-orm/pg-core` + driver `pg`; 36 tabelas de domínio e 13 migrações; `mysql2` e `mysql-core` saíram do projeto.
- **Barreira:** `scripts/audit-schema-pg.mjs` compara `_journal.json` com `__drizzle_migrations` **por timestamp** e derruba o boot se houver migração no repo que o banco não registrou. Foi a resposta ao incidente de 12/10, em que migrações novas nunca eram aplicadas em silêncio porque o app conecta como usuário somente-leitura.

## Decisão 17 — DockHosting com Nixpacks (substitui a Decisão 1)

- **Decisão:** build e runtime no DockHosting, a partir do repositório; nada de Vercel.
- **Quando:** outubro de 2026.
- **Motivo:** o sistema é um servidor Express que serve o SPA e fala com o banco — não é site estático nem função serverless. Na Vercel isso exigia contorno atrás de contorno; no DockHosting é uma imagem só.
- **Como:** o DockHosting constrói com **Nixpacks** (não com o `Dockerfile`), lendo `nixpacks.toml`: Node 22, `pnpm install --frozen-lockfile`, `pnpm run build`, start `npm start`.
- **Consequências:** `vercel.json` e `render.yaml` não existem mais; o `Dockerfile` fica como recurso de desenvolvimento local.
- **Barreira:** `server/build-plan.test.ts` trava as decisões do `nixpacks.toml` (nome canônico de pacote do nixpkgs, pnpm na versão do `packageManager`, sem `corepack`, `[start] cmd = npm start`) e `deploy-verify.yml` falha se o commit publicado não for o da `main`.
- **Erro que motivou a barreira:** um `nixPkgs = ["pnpm-10_x"]` inexistente derrubava o build no setup com um erro que não apontava para o arquivo.

## Decisão 18 — Render com Docker, um único serviço (substitui a Decisão 17)

- **Decisão:** produção é **um** serviço no Render, `plataforma-obras-3` (`srv-dbcd0gon74is7384ufag`), branch `main`, build pelo `./Dockerfile`, health check em `/readyz`, auto-deploy por commit. Um alvo, um URL, um lugar para olhar.
- **Quando:** outubro de 2026.
- **Motivo:** o projeto ficou com mais de uma "produção" ao mesmo tempo. Em 21/10 havia **quatro** serviços no Render apontando para o mesmo repositório e commit, e o DockHosting continuava no ar servindo um commit **dois commits atrás** (`62ca1ba`), contra o **mesmo banco Supabase**. Ou seja: dois endereços públicos, o mesmo banco, um com validação velha. Ninguém sabe qual dos dois um usuário está abrindo.
- **O que foi feito:**
  - três serviços Render redundantes apagados (`srv-db8cq2on74is73ekdmgg`, `srv-db8crk689jmc73d2cchg`, `srv-db8cta0m7kps73dujt2g`);
  - health check trocado de `/healthz` (não toca no banco) para `/readyz` (consulta o banco e responde 503 quando ele cai);
  - `autoDeployTrigger` fixado em `commit` (estava em `yes` sem gatilho, o que explicava o push que não disparava build);
  - `deploy-verify.yml` reescrito para o Render: pergunta se já existe deploy do SHA, dispara um se não existir, e vigia `/healthz` até o commit publicado bater;
  - `deploy-dockhosting.yml` apagado (era um **segundo** CI completo no mesmo commit, sem publicar nada);
  - `ci.yml` deixou de rodar em `develop` e `production-stable-20261005`: como o `sync-develop.yml` empurra cada commit de `main` para `develop`, todo merge gerava três execuções completas do mesmo CI.
- **Consequências:** docs e defaults de código que citavam DockHosting foram corrigidos (`docs/STACK-ATUAL.md`, `docs/DEPLOY.md`, `server/_core/env.ts`, `playwright.config.ts`, scripts de QA). `develop` continua existindo como espelho automático de `main`, mas não é branch de trabalho e não tem CI próprio. `nixpacks.toml` fica como plano B de build.
- **Barreira:** `deploy-verify.yml` falha quando o `/healthz` não serve o SHA do push. A regra prática é: **se o `commit` do `/healthz` não for o último de `main`, o deploy não aconteceu — não importa o que o painel diga.**
- **Pendência conhecida:** o DockHosting (`plataforma-obras.dockhosting.dev`) ainda pode estar no ar servindo `62ca1ba`. Desligar aquela instância é ação de painel (só o dono da conta consegue); enquanto estiver de pé, ela acessa o mesmo banco com código velho.
- **Resolvido em 21/10/2026:** o dono parou a instância. `/readyz` e `/` passaram a responder 503 e `/healthz` responde 200 com corpo vazio (antes devolvia `{"commit":"62ca1ba","commitSource":"SOURCE_COMMIT"}`). O endereço público de produção é só `https://plataforma-obras-3.onrender.com`.

## Decisão 19 — dependência de produção sem aviso conhecido (pnpm 10.34.5 + overrides)

- **Decisão:** `pnpm audit --prod` tem que sair **limpo**. Versão vulnerável de dependência transitiva é fixada em `pnpm-workspace.yaml` → `overrides`, e o pnpm é **10.34.5** em todos os lugares (`packageManager`, `Dockerfile`, `nixpacks.toml`, workflows).
- **Quando:** 21/10/2026.
- **Motivo:** `pnpm audit --prod` acusava **1 critical e 24 high**, quase todos alcançáveis por requisição HTTP: `path-to-regexp@0.1.12` (ReDoS no roteamento do Express), `fast-xml-parser@5.2.5` (poluição de protótipo no parse de XML, via `@aws-sdk/client-s3` — dependência que o código não usava), `xlsx@0.18.5`, `lodash`, `form-data`, `axios`, `nanoid` e `drizzle-orm` (SQL injection por identificador não escapado).
- **Por que subir o pnpm:** o pnpm **10.4.1 não aplica `overrides` vindos do `pnpm-workspace.yaml`**, e o campo `pnpm.overrides` do `package.json` foi descontinuado pelo próprio pnpm 10 (ele avisa que ignora a chave). Sem override, `express@4` continua preso em `path-to-regexp@0.1.12` e `recharts` em `lodash@4.17.21`. Com 10.34.5 os overrides passam a ser gravados no `pnpm-lock.yaml` — e aí o `--frozen-lockfile` do CI/Render falha se alguém tentar instalar com pnpm velho, que é exatamente a barreira que se quer.
- **Overrides fixados:** `path-to-regexp` 0.1.13, `lodash`/`lodash-es` 4.18.1, `form-data` 4.0.6, `mysql2` 3.24.6, `rollup` 4.59.0, `source-map-js` 1.2.2.
- **Dependências diretas atualizadas:** `axios` 1.20, `express` 4.22.3, `drizzle-orm` 0.45.4, `nanoid` 5.1.11, `vite` 7.3.7, `postcss` 8.5.31.
- **`xlsx` — caso especial:** a versão publicada no npm parou na **0.18.5**, com poluição de protótipo e ReDoS, e **não existe correção no npm** — o SheetJS passou a publicar em `cdn.sheetjs.com`. A dependência agora aponta para o tarball oficial `xlsx-0.20.3`. Ela **não podia virar devDependency**: `shared/price-sources/seinfra.ts` a importa em runtime para ler planilha **enviada pelo usuário** no importador SINAPI/SEINFRA — ou seja, era o vetor mais real de todos.
- **Limpeza:** `drizzle-kit`, `playwright` e `@types/pg` saíram de `dependencies` para `devDependencies` (nenhum é usado no boot — `scripts/migrate-pg.mjs` usa só `pg` + `drizzle-orm/migrator`); `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` foram **removidos** (nenhum módulo os importa — `server/storage.ts` sobe arquivo com `fetch` na URL pré-assinada devolvida pelo Forge, então eles eram só peso morto e traziam o `fast-xml-parser` junto); o pacote `add` (nunca importado, provável sobra de `pnpm add` sem argumento) e o `streamdown` (não importado em lugar nenhum, e origem dos avisos de mermaid/katex/dompurify/uuid/mdast) também saíram.
- **Consequências:** `pnpm audit --prod` = **0 vulnerabilidades**. O audit completo (com dev) ainda lista itens do **vitest 2** (`tinypool`, `vite@5.4.21`, `esbuild@0.21.5`), do loader antigo do `drizzle-kit` e do `postcss-selector-parser` do `@tailwindcss/typography` — nada disso entra na imagem de produção; a correção real é migrar para o vitest 4, que muda configuração e fica para um bloco próprio.
- **Barreira:** passo “Auditoria de dependências de produção” no `ci.yml` roda `pnpm audit --prod --audit-level=high` e emite `::warning::` — **não bloqueia**: um advisory publicado hoje não pode travar o deploy de uma correção amanhã, mas também não pode passar em silêncio.

## Decisão 20 — Lookahead de 4 semanas e PPC (Last Planner)

- **Decisão:** o planejamento de curto prazo passa a ter modelo próprio — `planning_constraints` (o que trava) e `weekly_commitments` (o que foi assumido e o que aconteceu) —, com PPC calculado sobre compromissos **avaliados** e só isso. Migração `0016_lookahead_ppc`.
- **Quando:** 21/10/2026.
- **Motivo:** até aqui o sistema sabia medir progresso (EVM) mas não sabia dizer *o que fazer segunda-feira* nem *quem prometeu o que*. O `% do Gantt` responde “quanto andou”, não “por que não andou”. Sem PPC e sem causa, toda reunião de obra vira discussão de percepção.
- **Por que duas tabelas e não uma:** restrição e compromisso têm ciclos de vida diferentes. Restrição nasce antes da semana e morre quando alguém resolve; compromisso nasce na semana e é avaliado no fim dela. Juntar as duas obrigaria a inventar um compromisso para registrar uma restrição — e aí o PPC contaria mentira.
- **Regras que ficaram no banco (não só no código):**
  - `week_start` tem de ser **segunda-feira** (CHECK com `at time zone 'UTC'`, porque `extract` sobre `timestamptz` usa o fuso da sessão e transformaria segunda 00:00 UTC em domingo 21:00 em São Paulo);
  - **não cumprir exige motivo** (CHECK `status <> 'nao_concluido' or reason is not null`);
  - **uma atividade por semana** (índice único `activity_id + week_start`), senão a mesma atividade valeria dois votos no PPC.
- **Regras que ficaram na conta:** PPC só sobre `concluido`+`nao_concluido` (nunca sobre `planejado`); semana sem avaliação devolve `null`, não 0%; `cancelado` sai da base; restrição `em_andamento` **ainda bloqueia** (só `removida`/`cancelada` liberam); tendência só quando a diferença passa de 5 pontos percentuais.
- **Datas:** `weekStart` trafega como `YYYY-MM-DD`, é gravado como meia-noite **UTC** e lido por comparação de instantes + `toISOString` — `localIso` deslocaria a semana em um dia em qualquer servidor a oeste de Greenwich. As datas das atividades vêm do offset em **dias úteis** sobre o calendário da obra, não de dias corridos.
- **Aplicação:** a `0016` foi aplicada pela Management API e **registrada** em `__drizzle_migrations` com o hash do arquivo — sem esse registro o boot tentaria criar tabelas existentes e derrubaria o start.
- **Verificação:** 22 testes novos (14 de conta pura em `lookahead.test.ts`, 8 de banco em `lookahead-dados.test.ts`, incluindo CHECK de segunda-feira, motivo obrigatório e unicidade). Suíte: **92 arquivos / 887 testes**.
- Detalhes de uso na obra: `docs/LOOKAHEAD-PPC.md`.

## Decisão 21 — medição, faturamento e curva de desembolso

- **Decisão:** o sistema passa a fechar o ciclo **planeja → executa → mede → recebe**. Duas tabelas novas — `measurements` (a nota) e `measurement_items` (o que está sendo cobrado) — e duas contas novas: medição (receita contratual) e desembolso (caixa). Migração `0017_medicoes`.
- **Quando:** 21/10/2026.
- **Motivo:** até aqui o EVM dizia "andou 42% e gastou 38%", mas não dizia **quanto disso pode ser faturado neste mês** nem **quando o caixa vai apertar**. Sem isso, a obra decide quantas notas emitir por conversa, e a curva de desembolso existe só na planilha de quem assinou o contrato.
- **Por que medição não usa peso nem curva S:** peso é instrumento de *previsão*; medição é instrumento de *cobrança*. O contrato fala em quantidade executada, não em "avanço ponderado". Por isso a conta é `produzido acumulado confirmado − já medido`, e o único dado humano da nota é o período e a retenção. Se o engenheiro digitasse o valor, em três semanas ninguém saberia se está errado o valor ou a produção.
- **Por que a nota nasce em rascunho e tem máquina de estados:** `rascunho → em_aprovacao → aprovada → faturada → paga`, com `cancelada` antes de faturar. `paga` é terminal (dinheiro que entrou não se "descancela") e `faturada` não volta para `aprovada` (nota fiscal emitida tem número). `rascunho → aprovada` direto é permitido: obra pequena não tem dupla aprovação, e obrigar a inventar um aprovador faz o usuário abandonar o recurso.
- **Regras que ficaram no banco:** período com `end > start`; retenção entre 0 e 100; quantidade medida positiva; valor não negativo; **um item por medição** (índice único `measurement_id + budget_item_id` — o mesmo item duas vezes na mesma nota é double count); **número sequencial único por obra** (índice único `project_id + number`).
- **Período sobreposto é bloqueado na criação, não avisado depois:** cobrar duas vezes a mesma produção é o erro mais fácil de cometer e o mais caro de descobrir. Medições canceladas saem da checagem — cancelar não pode travar a obra.
- **Curva de desembolso:** o planejado da atividade é rateado pelos seus **dias úteis** (`dateAt` sobre o calendário da obra), não pelo mês do início. Atividade que começa dia 26 cai 2/5 no mês velho e 3/5 no novo — é o que faz a curva ter degrau no lugar certo. O realizado vem de `cost_entries` confirmados, agrupados por `competenceDate.toISOString().slice(0, 7)` (competência é meia-noite UTC; usar fuso local jogaria todo lançamento do dia 1º para o mês anterior).
- **Projeção pelo CPI é divisão, não multiplicação:** CPI = EV/AC. CPI 0,80 significa que cada R$ 1,00 entregue custou R$ 1,25 — logo o que falta gastar custa `planejado ÷ 0,80`, não `× 0,80`. Multiplicar inverteria o sinal do alerta e mostraria obra estourada como economia. O CPI usado é `ev / ac` **sem arredondar** (o `cpi` exibido tem 2 casas; usar o exibido espalharia erro por todo o futuro), e há piso de 0,20 no fator: CPI de 0,05 projetaria 20× o orçamento, o que é dado quebrado, não tendência.
- **Honestidade do dado:** atividade sem item de orçamento não vira custo zero — entra em `atividadesSemItem` e o painel avisa que a curva planejada está subestimada. Sem CPI, o futuro é o próprio planejado **com aviso explícito**, porque projeção sem correção é melhor que projeção inventada, desde que dita.
- **Aplicação:** a `0017` foi aplicada pela Management API e **registrada** em `public."__drizzle_migrations"` com o hash sha256 do arquivo (mesmo método do migrador, validado contra o hash da `0016` antes de aplicar). Nota operacional: a tabela de controle fica em `public`, **não** em `drizzle` — conferir sempre por `information_schema`, não pela memória.
- **Verificação:** 71 testes novos (24 de conta pura em `medicao.test.ts`, 19 em `desembolso.test.ts`, 16 de banco em `medicao-dados.test.ts` e 12 em `desembolso-dados.test.ts`). Suíte: **96 arquivos / 959 testes**. O CI do PGlite aplica a `0017` do zero e confere 42 tabelas / 39 enums / 29 triggers.
- Detalhes de uso na obra: `docs/MEDICAO-FATURAMENTO.md`.

## Decisão 22 — backup diário cifrado com restauração verificada

- **Decisão:** todo dia às 03:00 de Brasília o GitHub Actions tira um dump lógico do schema `public`, confere que ele tem as 42+ tabelas, **restaura** esse dump num Postgres 17 descartável comparando a contagem de linhas com a origem, cifra (GPG AES256) e publica como artifact por 90 dias. Workflow `.github/workflows/backup-diario.yml`.
- **Quando:** 22/10/2026.
- **Motivo:** até aqui **não existia backup nenhum**. A API `GET /v1/projects/{ref}/database/backups` respondia `[]` e o PITR estava desligado, porque o plano gratuito do Supabase não tem backup automático. O risco não era "perder o servidor" (o Render reconstrói a partir do Git): era **perder o dado** — orçamento, EAP, medições, apontamentos — com um `DELETE` errado ou um bug. Código se recupera; obra medida não.
- **Por que fora do banco, e não "ligar o backup do Supabase":** o backup nativo (diário + PITR) exige o plano **Pro, ~US$ 25/mês**. O workflow resolve perda total hoje, de graça, e a decisão continua aberta para o PITR quando houver caixa — a janela de recuperação atual é a do último dump (até 24 h), não "qualquer minuto dos últimos 7 dias".
- **Por que o dump usa o usuário de leitura:** `pg_dump` não precisa de superusuário nem de DDL. Usar a credencial `arquimedes_app` — a mesma do runtime — evita mais uma senha de administrador circulando. Verificado: 43 tabelas e dados completos saem por ela.
- **Por que "restaurar antes de publicar":** um dump que ninguém restaurou é uma esperança, não um backup. O job restaura de verdade, compara contagem por tabela e falha se divergir. Também falha se o dump vier com menos de 40 tabelas ou menos de 40 blocos de dados — o caso "arquivo com tamanho plausível e conteúdo truncado".
- **Por que cifrado:** o repositório é **público**. O dump contém nome de cliente, valor de contrato e preço de insumo. Sem a senha (`BACKUP_GPG_PASSPHRASE`, guardada também no gerenciador de senhas do dono), o artifact é ruído.
- **Ensaio medido (22/10/2026, na estação do dono, PostgreSQL 17.11 portátil):** banco 31 MB → dump 2,14 MB em 22 s → restauração em 1,5 s → 43 tabelas com contagem de linhas idêntica e checksum md5 idêntico em 12 tabelas de amostra (com `TimeZone=UTC`; a diferença inicial era só fuso na renderização de `timestamptz`, não dado). **RTO real abaixo de 1 minuto** no volume atual.
- **O que o dump não cobre:** o schema `auth` do Supabase. O login do sistema é por GitHub, então o que reconstrói o negócio está inteiro no `public`.
- **Consequências:** artifact diário de ~2 MB, 90 dias de retenção, minutos gratuitos (repositório público). Procedimento de restauração em `docs/BACKUP-RESTORE.md`.

## Decisão 23 — o boot não faz trabalho de banco

- **Decisão:** `pnpm start` é `NODE_ENV=production node dist/index.js`. Migração e auditoria de schema saíram do caminho de boot; a imagem de runtime deixou de carregar `drizzle/` e os scripts de migração. A guarda de schema passou para o CI (job `schema-audit`, `pnpm db:audit` contra produção em todo PR). A conferência de sequences de identidade — que era um `setval` a cada start — foi para dentro do `audit-schema-pg.mjs`.
- **Quando:** 22/10/2026 (Bloco 3 do roadmap).
- **O que era antes:** `"start": "node scripts/migrate-pg.mjs && node scripts/audit-schema-pg.mjs && NODE_ENV=production node dist/index.js"`, com `CMD ["sh","-c","pnpm start"]` no Dockerfile. Todo start de container abria conexão de escrita, tentava aplicar DDL, sincronizava sequences e auditava o schema — e **qualquer falha dessas etapas impedia o servidor de subir**.
- **Por que saiu:** o runtime conecta com `arquimedes_app`, que **não tem permissão de DDL**. Ou seja, o `migrate` no boot não aplicava migração nenhuma em produção: ele só sincronizava sequences e imprimia aviso. A migração de verdade é aplicada pela Management API do Supabase, fora do container, com a credencial de administrador. Manter um passo de DDL que não pode fazer DDL era risco sem contrapartida — e o custo aparecia no pior momento: um deploy novo caía por causa de um script, não por causa da aplicação.
- **Por que não pre-deploy command do Render:** o plano gratuito não oferece `preDeployCommand`. A alternativa "migrar no GitHub Actions após o merge" colocaria a migração **depois** do deploy começar, invertendo a ordem que interessa (schema antes do código).
- **Como a segurança não foi embora:** o job `schema-audit` do `ci.yml` roda `pnpm db:audit` contra o banco de produção em **todo PR e todo push na main**, com `SUPABASE_DB_URL` real. Divergência entre código e banco fica vermelha no PR, antes do merge — em vez de derrubar o deploy depois dele.
- **Sequences:** o `setval` que rodava no boot virou parte da auditoria. `audit-schema-pg.mjs` agora lista as 40 colunas de identidade, compara `last_value` com `max(id)` e acusa: *"N sequence(s) de identidade atrasada(s) … o proximo INSERT com DEFAULT vai colidir"*. O risco real é carga com id explícito, que não avança a sequence. Verificado em produção em 22/10/2026: nenhuma atrasada.
- **Custo da mudança:** um deploy que falhe por schema divergente agora falha **no CI**, não no Render; e a imagem ficou menor (sem `drizzle/`, sem três scripts).
- **Consequências:** `pnpm db:migrate` e `pnpm db:audit` continuam existindo como comandos explícitos — tirar do boot não é perder a ferramenta, é parar de escondê-la no start. Guardas em `server/migrations.test.ts` e `server/migration-guard.test.ts` passaram a exigir o contrário do que exigiam: que o `start` **não** contenha passo de banco.

## Decisão 24 — cronograma operacional por atividade e prontidões independentes

- **Decisão:** `activityId` é a identidade operacional entre grade, Gantt, produção, baseline e inspetor; código EAP continua sendo classificação, não chave. A navegação principal de prazo é “Cronograma”, com Gantt, Fluxo e Rede como modos e atalhos técnicos preservados.
- **Indicadores:** avanço físico exige pesos físicos aprovados e produção confirmada. EV exige também orçamento aprovado, rastreável e com cobertura. A falta de um eixo não transforma os demais em zero.
- **Bloqueios:** todo gate deve apresentar o que ocorreu, por que impede o próximo passo, passos ordenados, módulo responsável e evidência que confirma a resolução.
- **Visual:** hoje e início são linhas sólidas rotuladas; baseline é hachurada; crítico possui texto/marcador; seleção realça somente relações diretas. Cor nunca é a única evidência.
- **Escala e compatibilidade:** filtros trabalham sem mutar as fontes e a lista usa renderização progressiva acima de 50 linhas. Gantt e Linha de Balanço antigos permanecem acessíveis durante o piloto.

## Decisão 25 — planejamento e atualização por prazo sem dependência de orçamento

- **Decisão:** uma obra pode nascer como rascunho sem orçamento e sem datas civis. `plannedStart` é opcional; `plannedFinish` só é derivado após CPM válido. Durações e posições relativas D+ continuam disponíveis enquanto não há âncora civil.
- **Quando:** 26/11/2026.
- **Motivo:** o acompanhamento de atividades e prazo não pode ser bloqueado por preço, medição contratual, pesos físicos ou Linha de Balanço. Data presumida e duração transcorrida não são medição nem avanço.
- **Atualizações de campo:** `activity_schedule_updates` conserva posição, estado, início/término reais, previsão, motivo de bloqueio, observação, evidência e autor. Correções são eventos novos que apontam o registro corrigido. A gravação não escreve em produção, custo, medição, CPM ou baseline.
- **Linha de Balanço:** aplicabilidade é independente do cronograma. Serviço sem repetição pode ser classificado fora da LOB com justificativa; a decisão é auditada por projeto, atividade e versão. Sem justificativa, o aviso permanece no domínio de LOB.
- **Migração:** `0028_planning_schedule_updates_and_nullable_dates` remove `NOT NULL` das datas sem reescrever valores existentes e cria a tabela temporal. A consulta PGlite confirmou preservação das datas legadas e aceitação de rascunhos sem datas.
- **Indicadores:** Dashboard destaca término, comparação com baseline quando disponível, estado temporal declarado, previsões vencidas explícitas e cobertura de atualização. Curva S financeira continua dependente de orçamento aprovado e produção; ausência de orçamento não vira avanço zero.
- **Validação local:** `pnpm check`; 16 arquivos / 96 testes focados; `pnpm db:verify:scratch` (5 testes); `pnpm build`. Build concluído com avisos de Node 24.21.0 fora do requisito Node 22.x, analytics sem configuração e bundle acima de 500 kB.
- **Limite de validação:** sem publicação, alteração da obra 26 ou conferência ao vivo da Dashboard. O fluxo completo em navegador isolado permanece pendente.

## Decisão 26 — invalidar relato temporal sem inventar estado de execução

- **Decisão:** um relato de prazo lançado por engano pode ser invalidado por evento append-only, com justificativa e vínculo ao relato original. A invalidação o retira da projeção vigente e preserva a auditoria.
- **Motivo:** “corrigir” um relato exige escolher um estado real (`não iniciada`, `em andamento`, `concluída` ou `bloqueada`). Quando não existe evidência de campo, nenhum desses estados descreve a ausência de dado; registrar “não iniciada” seria uma afirmação sem prova.
- **Efeitos:** invalidar não apaga histórico, não cria produção, não modifica datas planejadas, CPM, baseline, quantidades ou custos. A atividade volta a aparecer como sem relato até existir uma nova posição válida.
- **Controle:** somente o relato vigente da versão operacional pode ser invalidado; a justificativa e o autor são auditados. A linha de invalidação não entra na previsão nem na contagem de atividade atualizada.
- **Migração:** `0029_activity_schedule_update_invalidation_event` amplia a restrição de status da tabela temporal; não altera registros existentes.

## Decisão 29 — uma versão só na Leitura A

- **Quando:** 05/12/2026.
- **Decisão:** a obra tem uma única versão de plano vigente por vez (Leitura A, escolhida pelo Ramon). A versão aprovada é a referência congelada; a versão de trabalho é o rascunho da próxima versão. A decisão sobre onde editar é centralizada em `decidirEdicaoDaAtividade` (`server/construction/edicao-em-vigor.ts`); nenhum router chama `ensureWritablePlanVersion()` diretamente.


- **Aprovação:** a versão aprovada é um estado persistente. A prontidão (`planning.readiness`) lê a versão aprovada que existe — como o prazo lê a baseline ativa — e o cartão "EAP aguardando aprovação"some quando há uma versão aprovada.
- **Aviso:** toda criação de versão devolve motivo e resumo, e a tela avisa "Nova versão vN criada por <ação>", com o diff quando há produção confirmada.
- **Motivo:** sem uma única leitura vigente, aprovar a EAP e continuar editando reabria o bloqueio de aprovação no Dashboard e deixava o cartão "EAP aguardando aprovação" preso na tela.
- **Status:** substituída pela Decisão 30 (07/12/2026). A ideia de "versão aprovada + versão de trabalho" caiu: passar a edição para uma geração nova a cada correção era justamente o que o Ramon recusou. Mantém-se desta decisão só o que continua verdadeiro — a prontidão lê a versão aprovada e o cartão "EAP aguardando aprovação" não volta com versão nova aberta.
- **Esclarecimento (06/12/2026, teste ao vivo 4, obra 48):** editar o escopo depois de aprovar a EAP abre uma nova versão em rascunho (no teste, a v2) e exige nova aprovação antes de capturar a baseline. É o comportamento esperado: a versão aprovada continua congelada como referência e a edição nunca a reescreve.
- **Aviso prévio:** `avisarAntesDeAbrirVersao` (`decidirEdicaoDaAtividade`, `server/construction/edicao-em-vigor.ts`) só é verdadeiro quando a edição abre versão de trabalho **com** produção confirmada. Sem produção confirmada, a versão de trabalho abre em rascunho sem aviso prévio; o aviso de criação ("Nova versão vN criada por <ação>") continua valendo.

## Decisão 30 — UMA VERSÃO SÓ (regra definitiva)

- **Quando:** 07/12/2026, por decisão do Ramon.
- **Regra:** "Quero uma versão em vigor, e se estiver errado, continuar corrigindo essa mesma versão, com registro do que mudou, sem criar v2, v3, v4 por cada correção. Versão nova só quando eu aprovar uma baseline nova, explicitamente."
- **Implementação:**
  - `resolveWritablePlanVersion` (`server/construction/plan-versions.ts`) só cria versão quando a obra **não tem nenhuma**. Qualquer correção, em qualquer estado, grava na versão em vigor (a aprovada, se existir; a existente, caso ainda não aprovada).
  - `decidirEdicaoDaAtividade` (`server/construction/edicao-em-vigor.ts`) nunca devolve "abrir versão": todo campo — unidade, quantidade, duração, produtividade, peso, início declarado, marco — cai em `em_vigor`. O único desvio é `versao_vigente`, que reencontra pelo **código da EAP** a linha da versão em vigor quando a tela mostra uma linha de geração histórica. Nenhum dos dois cria versão.
  - Produção confirmada deixou de ser motivo para duplicar o plano: a medição é ligada ao código da EAP e continua válida atravessando a correção. A resposta avisa `avisoDeProducaoConfirmada` e o avanço medido passa a ser lido sobre a nova base.
  - `approveCurrentPlanVersion` ficou **idempotente**: aprovar de novo devolve a mesma versão com `jaEstavaEmAprovada`; antes estourava "Versão de trabalho indisponível para aprovação" — erro que empurrava o sistema a criar versão nova a cada ciclo.
  - Abertura de versão nova existe apenas como ato explícito (`abrirVersaoNovaExplicita`), fora de qualquer fluxo de edição. É o caminho previsto para "versão nova só quando eu aprovar uma baseline nova" e é o que os testes de fork exercitam.
- **Registro do que mudou:** cada edição de atividade grava `project_audit_events` com campo, valor anterior, valor novo, `versaoEmVigor`, motivo e resumo; a resposta da API e a tela dizem "Alterado na versão vN" com o resumo da mudança. A baseline (`schedule_baselines`) permanece a fotografia congelada — correção não a altera, só aparece na comparação.
- **Nada surge silenciosamente:** nenhuma versão nasce de edição, de aprovação, de dependência ou de peso. Se algum dia nascer, é porque o engenheiro pediu.
- **Testes:** `server/construction/plan-versions.test.ts` (nenhuma combinação de status cria versão), `server/construction/edicao-em-vigor.test.ts` e `server/edicao-em-vigor-router.test.ts` (unidade, quantidade, duração, início e dependência sem versão nova; produção ligada pelo código), `server/construction/plan-versions-pg.test.ts` (aprovação idempotente e correção no lugar).

> **Documento normativo.** Última atualização: 07/12/2026.




