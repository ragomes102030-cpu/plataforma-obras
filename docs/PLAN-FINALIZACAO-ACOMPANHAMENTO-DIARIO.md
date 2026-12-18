# Plano de fechamento: acompanhamento diário confiável de uma obra

**Data:** 18/12/2026  
**Status:** implementado em produção; R1 publicado (fechamento semanal e replanejamento com aprovação).  
**Base:** branch `main` em `bb4d928`; produção `plataforma-obras-3.onrender.com` em `bb4d928` (`/healthz` 200).  
**Escopo:** fechar o fluxo de acompanhamento diário de **uma obra real em execução**, não uma plataforma multi-obra.

---

## 1. Objetivo

Fazer o sistema ser confiável para o cotidiano de uma obra: planejar a semana, registrar o que aconteceu de verdade, medir o que foi cumprido, entender por que não foi e reagir antes do atraso virar perda de prazo.

O objetivo não é “ter mais telas”. É ter um fluxo que use:

1. **Diário:** registrar produção e status com baixo esforço no celular, sem depender de uma única pessoa.
2. **Semanal:** comprometer, desbloquear, avaliar e aprender — com PPC e causas que tenham base.
3. **Replanejamento:** transformar não cumprimento em ação, previsão e impacto, sem mover o baseline silenciosamente.
4. **Mensal:** revisar forecast, baseline, causas e decisões, e comunicar.
5. **Confiabilidade:** dado não se perde em retry, falha de rede, migração ou erro humano; backup/restore testado; auditoria e permissões coerentes.

**Piloto:** uma obra real em execução (não o AURORA TESTE), 1 planejador/engenheiro e 1–2 usuários de campo (mestre/foremão). Duração sugerida: 4 semanas de uso real + uma revisão mensal ao final.

**Premissa de conectividade:** se a obra tem internet no canteiro, o registro offline é P1. Se não tem, o registro offline é P0 antes do piloto. Não assumir: perguntar antes de começar.

**Limite:** orçamento/EVM permanece camada opcional, não o núcleo. Não é o objetivo desta rodada construir ERP, BIM, app nativo ou clone do P6.

---

## 2. Definição de pronto

O sistema está “pronto para acompanhamento diário” quando, para a obra piloto:

- **Diário:** cada dia programado tem pelo menos um registro confirmado ou uma justificativa explícita (“não houve serviço”, “parado”, “sem dados” com motivo). O registro leva em média menos de 2 minutos no celular.
- **Semana:** os compromissos têm dono/equipe/frente e quantidade quando aplicável; no fechamento, ao menos 80% dos compromissos estão avaliados; o PPC mostra contagem e quantidade, pendentes e a base confiável. Uma semana sem avaliação aparece como “sem medição”, nunca como 0% inventado.
- **Não cumprimento:** 100% dos não cumprimentos têm motivo; cada um gera ou exige uma ação/responsável; o sistema mostra o impacto em previsão/prazo e permite replanejar com aprovação. O baseline original permanece para comparação.
- **Mensal:** existe uma revisão registrada com PPC/causas, forecast, baseline, decisões e ações; o relatório é exportável.
- **Confiabilidade:** retry duplicado não cria lançamento duplicado; falha de rede não perde o registro; backup foi restaurado em teste; migração aplicada sem perda; erros aparecem; suíte e build passam; `/healthz`/`/readyz` saudáveis.
- **Adoção:** 4 semanas consecutivas de uso pelos usuários reais, com pelo menos um ciclo de replanejamento e uma revisão mensal. Se o campo não usa, o problema é de fluxo/adoção e o plano não está pronto — independentemente das features.

**Métricas do piloto** (meta inicial, a calibrar com a obra):

| Métrica | Meta |
| --- | --- |
| Dias programados com registro/justificativa | ≥ 90% |
| Compromissos avaliados no fechamento | ≥ 80% |
| Base do PPC | ≥ 10 avaliações; se menor, exibir confiança/“base curta” |
| Duplicatas de registro | 0 |
| Perda de dado em retry/offline | 0 |
| Tempo médio de registro | < 2 min |
| Tempo de fechamento semanal | < 30 min |
| Ciclos de replanejamento no piloto | ≥ 1 |
| Restore de backup | 1 teste com sucesso |

---

## 3. Estado atual (evidência)

| Área | O que existe | Limite que impede “confiável” |
| --- | --- | --- |
| Registro do dia | `registrarDia` grava produção e relato de prazo na mesma transação; valida data, unidade, previsão e motivo; aceita equipe; grava auditoria | Sem chave de idempotência/retry; sem fila offline; fluxo desenhado para um único registrando |
| Lookahead/PPC | 4 semanas, restrições, compromissos, PPC por contagem e quantidade, causas, tendência | Compromisso por atividade/semana (não por equipe/frente); sem quantidade padrão na criação; PPC mede, mas não puxa replanejamento; lookahead de 6 semanas ausente |
| Histórico | `activity_schedule_updates` append-only com `supersedesId`; produção com rascunho/confirmado/desconfirmar; eventos de auditoria em registro do dia/avaliação | Nem toda mutação de produção/relato tem auditoria; correções e reaberturas precisam de regra explícita |
| Backup | Dump diário cifrado com ensaio de restauração; RTO < 1 min medido | Sem PITR na configuração atual; janela de recuperação pode ser de até 24h |
| PWA | Cache do shell da aplicação | Sem fila offline de escrita; se a rede cai, a gravação falha em vez de enfileirar |
| Usuários/permissões | Login por GitHub; roles `user`/`admin` | Não há papel de campo explícito; a tela “Hoje” assume um único registrando |
| Testes | Suíte grande; última leitura registrada de ~1.700 testes | Rodar suíte completa e focados antes de cada fase; não tratar o número antigo como baseline atual |
| CPM/planejamento | CPM, baseline, lookahead, PPC, EVM opcional | CPM ignorou recursos (gap conhecido); em obra com equipe limitada, validar se o plano é irrealista ou incluir nível de recursos |

**O que já é bom e não deve ser refazido:** a transação de registro do dia, as validações de quantidade/unidade/data, o histórico append-only dos relatos, as regras do PPC (só avaliados, motivo obrigatório, semana em segunda) e o backup com ensaio de restauração. O plano é fechar as lacunas, não reescrever o núcleo.

---

## 4. Workstreams e tarefas

Prioridade: **P0** para o piloto, **P1** depois do piloto ou se a premissa exigir. Esforço: S = até 1 dia, M = 2–5 dias, L = 1–2 semanas (estimativa grosseira, 1 dev full-time).

### D — Diário

| ID | Tarefa | Aceite mínimo | Prioridade | Esforço |
| --- | --- | --- | --- | --- |
| D1 | Consolidar a tela “Hoje” como entrada diária | Uma tela com as atividades do dia, quantidade, status, previsão, motivo, observação e equipe; salvar em uma ação; mobile legível; erro explícito | P0 | S |
| D2 | Idempotência e retry | Cliente gera `operationId`; servidor aceita retry sem duplicar; retry devolve o resultado anterior; teste com falha simulada depois do commit | P0 | M |
| D3 | Fila offline (se a obra exigir) | Registrar offline, enfileirar, sincronizar na volta; banner de offline; regra de conflito explícita; teste offline→online com uma entrada | P0 se sem internet; senão P1 | L/M |
| D4 | Qualidade de dado e duplicidade | Aviso/impedir duplicata óbvia; não contar exemplo/QA; “sem dado” não vira 0; unidade/validação já existem e continuam valendo | P0 | S |
| D5 | Mobile, PWA e perfis mínimos | Testar Android/iOS; alvos grandes; instalar PWA; leitura offline pelo menos; papel de campo pode criar/atualizar lançamento, não planilha/baseline | P0 para uso; permissão P1 | S |

### W — Semanal

| ID | Tarefa | Aceite mínimo | Prioridade | Esforço |
| --- | --- | --- | --- | --- |
| W1 | Compromisso por equipe/frente e quantidade | Novo modelo/composto que permita atividade+equipe/frente+semana; migrar dados existentes; índice único sem dois votos; PPC conta cada compromisso | P0 | M |
| W2 | Criar/editar/avaliar no fluxo | Criar compromisso com quantidade/responsável; avaliar com motivo e executado; bloquear reabertura sem registro/auditoria; histórico preservado | P0 | S |
| W3 | PPC com base confiável | Contagem e quantidade; pendentes; base curta/“sem medição”; Pareto de causas; cálculo testado com fixture | P0 | S |
| W4 | Fechamento semanal guiado | Checklist: pendentes, restrições, causas, ações; “fechar semana” com resumo; lembrete; < 30 min | P0 | S |

### R — Replanejamento

| ID | Tarefa | Aceite mínimo | Prioridade | Esforço |
| --- | --- | --- | --- | --- |
| R1 | Gatilho e ação de replanejamento | Não cumprimento/restrição abre sugestão de ação (nova previsão, duração, quantidade, restrição, reordenação); aprovar e aplicar; auditar; atualizar lookahead/previsão | P1 | L |

**R1 — estado da implementação (18/12/2026):**
- Servidor: `sugerirReplanejamento` (append-only em `projectAuditEvents`, idempotente por `proposalId`), `aplicarReplanejamento` (transação, auditada, recusa reaplicar, recusa reabrir avaliado, `conflict` em quantidade que mudou) e `replanejamentos` (lista derivada dos eventos, estados `sugerida/aplicada/rejeitada`).
- Tipos aceitos: `nova_previsao` (semana + quantidade), `quantidade` (só compromisso `planejado`), `restricao` (tipo/descrição/responsável/prazo), `duracao` e `reordenacao` (alteram atividade e marcam CPM desatualizado).
- UI: botão “Replanejar” em cada compromisso; modal com os cinco tipos, impacto proposto e aprovação explícita; histórico de ações por obra. Não reabre avaliação nem move baseline.
- Testes em `server/registro-do-dia-router.test.ts`: nova previsão aplicada + idempotência, restrição aplicada + não duplicação, quantidade em avaliado recusada. **12/12** no arquivo; `pnpm check` verde.
- E2E ao vivo em 18/12/2026 na obra de teste `OB-RLQSU8` (`/obra/56`), janela visível, sessão autenticada: semana 14/12 fechada com 2 compromissos não cumpridos (Material). Clicou “Replanejar” em Equipe E2E B (200 planejado / 10 executado), escolheu “Nova previsão” para 28/12 com 280, viu o impacto “compromissos 0 → 1 · pendentes 0 → 1”, aprovou e aplicou. O histórico mostra a aplicação com impacto e data 18/12; após reload, a semana 28/12 mostra Equipe E2E B, 280, 1/1 prontas para executar e 1 pendente. O histórico tem 3 linhas por tentativas anteriores de teste (uma aplicada e uma sugestão antigas); a aplicação validada é a de 28/12. A auditoria é append-only, então não houve exclusão. Esse teste é histórico: a partir de 18/12/2026 o 56 não é mais usado para validação.
- Execução em obra real 18/12/2026, autorizada pelo usuário, após retirar a obra de teste: UBS 14 e Piazza 26. Em cada uma criou-se um compromisso atual com equipe/frente, avaliou-se não cumprimento e aplica-se uma nova previsão para 21/12. UBS 14: id 62 (14/12, 79.000 m², Equipe estrutura/Estrutura, não cumprido por Equipamento) e id 63 (21/12, 79.000 m², mesma equipe/frente, planejado). Piazza 26: id 64 foi cancelado com auditoria porque tinha Equipe/frente Torre A em atividade de Torre B; id 65 (14/12, 250.000 m², Equipe de estrutura — Torre B/Torre B, não cumprido) e id 66 (21/12, 250.000 m², mesma equipe/frente, planejado). O histórico mostra a aplicação em 18/12 e o impacto “compromissos 0 → 1 · pendentes 0 → 1”. Nenhuma baseline foi movida e a avaliação não foi reaberta. Limitações encontradas: a aba 21/12 muda a classe ativa mas não troca o conteúdo da tabela (bug de UI), então a previsão foi validada no banco/histórico; no Piazza o motivo gravado ficou “material” mesmo com “Frente” selecionado; no UBS há um evento “Quantidade” anterior sem efeito (79.000 → 79.000) e uma sugestão antiga, além da nova “Nova previsão” aplicada.
- Publicação: PR #556 (`e4b0cc2`), correção de histórico #557 (`68a370c`) e formatação de data #558 (`bb4d928`); produção em `bb4d928`, `/healthz` 200. `pnpm check` verde; suíte focada 12/12; suíte completa 269 arquivos / 2157 passed / 8 skipped. M1 (revisão mensal/rolling wave) continua pendente.

| ID | Tarefa | Aceite mínimo | Prioridade | Esforço |
| --- | --- | --- | --- | --- |
| R2 | “O que muda” antes de salvar | Mostrar impacto em prazo/folga/caminho crítico/atividades afetadas/baseline; comparar com original; não mover baseline sem aprovação | P1 | M |
| R3 | Validação e auditoria de mudanças | Rejeitar mudança inválida com mensagem; preservar histórico; nenhuma edição silenciosa | P1 | M |

### M — Mensal

| ID | Tarefa | Aceite mínimo | Prioridade | Esforço |
| --- | --- | --- | --- | --- |
| M1 | Revisão mensal/rolling wave | Registro de revisão: PPC/causas, forecast, baseline, decisões, ações; próximo mês com mais/less detail; não refazer tudo | P1 | M |
| M2 | Relatório/export | Uma página ou PDF/Excel com plano, produção, PPC, causas, forecast e decisões; export confere com a tela | P1 | S |

### O — Operação/confiabilidade

| ID | Tarefa | Aceite mínimo | Prioridade | Esforço |
| --- | --- | --- | --- | --- |
| O1 | Backup/restore/PITR | Ensaio de restore em banco descartável; documentar; se custo permitir, habilitar PITR; exportação periódica | P0 | S |
| O2 | Observabilidade/erros | Request ID, log de falha, alerta para mutação errada; “salvo?” explícito; retry sem duplicar | P0 | M |
| O3 | Perfis/permissões | Campo, planejador, admin; campo não altera baseline/dependências; auditoria | P1 | S |
| O4 | Performance/escala | Índices/paginação/caching; teste com obra grande; tela diária responsiva | P1 | M |
| O5 | Deploy/rollback/feature flags | Migração aplicada com guarda; deploy verificado; rollback testado; flag para mudança grande | P0 | S |

### P — Piloto

| ID | Tarefa | Aceite mínimo | Prioridade | Esforço |
| --- | --- | --- | --- | --- |
| P1 | Piloto real 4–6 semanas | Obra real; usuários treinados; uso diário/semanal; ao menos um replanejamento; revisão mensal; scorecard; correções; handover | P0 | 4–6 semanas |

---

## 5. Sequência e estimativas

1. **Fase 0 — contrato (3–5 dias):** escolher obra real, usuários, cadência (diário/semanal/mensal), baseline, definição de pronto, métricas e cobertura de internet. Não começar build sem isso.
2. **Fase 1 — diário (D1–D5, 1–2 semanas):** começar por D1, D2, D4 e D5. Offline (D3) entra antes do piloto se a obra não tiver internet; caso contrário, P1.
3. **Fase 2 — semanal (W1–W4, 1–2 semanas):** pode começar em paralelo com D2/D3. W1 é a migração mais delicada; testar com dados reais e legados.
4. **Fase 3 — replanejamento (R1–R3, 2–3 semanas):** depois de PPC/confiança e base de compromissos estáveis. Não automatizar tudo; começar por sugestão + aprovação.
5. **Fase 4 — mensal (M1–M2, 1 semana):** rolling wave simples; não refazer o cronograma todo mês.
6. **Fase 5 — operação (O1–O5, paralelo):** backup/restore e observabilidade não podem esperar o fim.
7. **Fase 6 — piloto (P1, 4–6 semanas):** uso real, acompanhamento semanal, correções, handover.

**Estimativa global:** 8–12 semanas de trabalho concentrado com 1 dev full-time, mais 4–6 semanas de piloto. É estimativa grosseira; depende de número de usuários, obras, migrações e qualidade de dados. Não é promessa de prazo comercial.

---

## 6. Riscos e mitigações

- **Adoção fraca:** o campo não atualiza. Mitigação: tela curta, treinamento, papel de campo, métrica de uso; se não usar, corrigir fluxo antes de ampliar.
- **Dado incompleto:** gente informa pouco ou inventa. Mitigação: permitir “não informado”, motivo obrigatório para exceção, não converter ausência em 0, separar exemplo/QA.
- **Offline/migração:** rede cai ou schema muda. Mitigação: idempotência, fila offline (se exigida), backup/restore ensaiado, migração com replay/rollback.
- **Baseline:** mover datas sem decisão. Mitigação: baseline congelado, aprovação, histórico, “o que muda”.
- **Escopo:** empurrar P6/ERP/BIM/multi-obra. Mitigação: escopo travado para uma obra; P1 depois do piloto.
- **Concentração:** depender de uma pessoa. Mitigação: 2–3 usuários, permissões, auditoria, procedimento de contingência.
- **Recursos no CPM:** plano irrealista se falta equipe/equipamento. Mitigação: validar premissa; se houver restrição, incluir nível de recursos ou declarar CPM irrestrito explicitamente.
- **Custo/PITR:** Supabase sem PITR tem janela de até 24h. Mitigação: decidir se o valor da recuperação justifica o plano; senão, rotina de export e restore trimestral.

---

## 7. Validação

- **Testes unitários/integração:** idempotência/retry; fila offline e conflito; PPC com base curta; migração de compromissos; permissões; validação de quantidade/unidade/data; exemplo/QA.
- **E2E:** registrar dia; fechar semana; avaliar compromisso; não cumprir; replanejar; comparar baseline; revisão mensal; exportar.
- **Piloto:** usar a obra real, com o usuário real; medir métricas; reunião semanal; registro de problemas; correção.
- **Deploy:** `pnpm check`, `pnpm build`, testes focados e suíte; migração; smoke; `/healthz`/`/readyz`; rollback testado. Nunca declarar concluído só porque o build passou.
- **Aceite:** todos os itens da definição de pronto; restore testado; zero duplicata/perda no teste; usuário consegue operar sem o desenvolvedor.

---

## 8. Fora de escopo desta rodada

- Multi-obra, multi-sede e rollout comercial.
- ERP/orçamento/EVM como núcleo; orçamento continua opcional.
- BIM, modelagem 3D, interoperabilidade com P6/Primavera.
- App nativo; PWA é suficiente para o piloto.
- Leveling de recursos completo, a menos que a obra exija; então vira P1 com escopo próprio.
- Inteligência artificial para extrair planos/plantas: pode existir, mas não substitui a confiabilidade do registro.

---

## 9. Próximo passo

Uma pergunta curta: **o piloto é uma obra real em execução, com 1 planejador + 1–2 foremãos e internet no canteiro?** Se não houver internet, o registro offline vira P0 antes do piloto; se houver, D3 vira P1.

Se confirmado, o próximo passo é transformar os IDs em tarefas e começar por D1/D2/D4 (com teste antes de implementar), mantendo W1 como bloqueio da base do PPC.

---

## 10. Execução desta rodada (17/12/2026)

**Entregue:**

- **D2 — idempotência/retry:** cliente gera `operationId` antes de enviar e guarda a chave na `sessionStorage` por obra/atividade/data; servidor grava `daily_operations` (migration 0032) e, no retry, devolve os mesmos IDs sem criar segundo lançamento/relato. A assinatura recusa reutilizar a chave com outro conteúdo. Testes de retry e de conflito passam.
- **D4 — qualidade/dup:** aviso de duplicata óbvia (mesmo serviço, dia, equipe e quantidade) sem travar o registro legítimo; exemplo/QA continua marcado e excluído da contagem; ausência não é convertida em 0.
- **W1 — compromisso por equipe/frente:** migration 0033 adiciona `teamId`/`frontId` e troca a chave única por `atividade + semana + equipe + frente`; o PPC conta cada linha. Testes criam duas equipes na mesma atividade/semana e confirmam 2 votos/50%; editar o mesmo escopo atualiza a linha.
- **W2 — criar/editar/avaliar:** o mesmo fluxo de salvar atualiza compromisso planejado; avaliação exige motivo em não cumprimento; reabrir avaliado para `planejado` é bloqueado, mantendo auditoria `from → to`.
- **W3 — base do PPC:** KPI “Avaliados” acende base curta (<10); contagem e quantidade já existiam; semana sem avaliação permanece “sem medição”, não 0%.
- **Migração/verificador:** 0033 aplica do zero; o verificador de DDL reconhece `DROP INDEX` e não cobra índice substituído por migration posterior. Testes de migração e de banco vazio passam.

**Validação desta rodada:** `pnpm check` OK; `pnpm build` OK; suíte completa 269 arquivos / 2.154 testes aprovados / 8 ignorados. E2E autenticado em produção executado em 17–18/12/2026 (seção abaixo).

**Pendente:** R1/R2/R3 (replanejamento e “o que muda”), M1/M2 (revisão mensal/export), fila offline se a obra não tiver internet e papel de campo explícito.

### E2E ao vivo (17–18/12/2026, produção f1a97ab; fix 7dbed45)

- **Diário:** 3 apontamentos confirmados em 17/12 (1.1 10 m² sem equipe, 1.2 50 m², 1.1 10 m² Equipe E2E A). O aviso de duplicata apareceu antes de salvar (“Já existe um lançamento confirmado do mesmo serviço, dia e equipe com a mesma quantidade”); o lote repetido foi desfeito para rascunho e ficou fora do avanço.
- **W1:** dois compromissos na mesma atividade/semana por equipes diferentes (1.1 Equipe E2E A 100 e 1.1 Equipe E2E B 200); PPC de contagem 0,0% com 2 avaliações.
- **W2:** avaliação com motivo “Material” persistiu; reabrir o compromisso avaliado para `planejado` retornou 409 CONFLICT com a mensagem de bloqueio.
- **W3:** com o fix #552, a avaliação rápida passou a gravar o executado calculado da produção; PPC em quantidade ficou 10,0% e as linhas mostraram 20/100 e 10/200.
- **W4:** fechamento guiado ao vivo em 18/12/2026 na obra E2E: “Semana fechada”, resumo 2 compromissos / 0 cumpridos / 2 não cumpridos / 0 pendentes, PPC 0,0% e 10,0% em quantidade, causas Material 2 (100%) e 2 ações. O fechamento foi feito sem confirmação porque não havia pendentes/bloqueios; recarregou-se a página e o resumo permaneceu (persistido no log de auditoria). O caminho com pendente/bloqueio foi coberto por teste: recusa sem confirmação e fecha com `confirmarPendentes`.
- **Fix #552 (7dbed45):** `avaliarCompromisso` calcula o executado da produção quando o envio não traz o número e recusa `concluido` abaixo do planejado. Suíte 2.154 passou; deploy em produção com commit 7dbed45.
- **Pendente:** R1/R2/R3 (replanejamento e “o que muda”), M1/M2 (revisão mensal/export), fila offline se a obra não tiver internet, papel de campo explícito e piloto real de 4–6 semanas.