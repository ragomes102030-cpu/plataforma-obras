# Projeto piloto — Arquimedes / Plataforma Obras

**Data:** 22/12/2026  
**Commit publicado:** `ca414a6` — `fix(lob): usar o início do CPM nas datas das parcelas (#576)`  
**URL:** https://plataforma-obras-3.onrender.com  
**Obra piloto:** 49 — `OB-D5PSF0` — “Validação Sênior - Muse”  
**Escopo:** planejamento: EAP, atividades, dependências, CPM, baseline, Gantt e Linha de Balanço.

## 1. Veredito

O sistema está **adequado para um piloto funcional de planejamento**, com restrições. Ele não deve ser publicado como ferramenta de orçamento, custo ou decisão contratual.

O piloto pode ser usado para validar o fluxo de:
- criar/editar EAP e atividades;
- ligar dependências e calcular CPM/caminho crítico;
- capturar e comparar baseline;
- acompanhar produção e fechar semana;
- gerar a Linha de Balanço a partir do planejamento.

## 2. O que foi verificado

| Camada | Resultado | Evidência |
|---|---|---|
| Build/typecheck | OK | `npm run check` e `npm run build` sem erro |
| Testes automatizados | OK | `npm test`: 269 arquivos, 2159 passaram, 8 ignorados |
| Produto | OK | `/healthz` e `/readyz` 200; commit `ca414a6`; banco OK, 47 tabelas, sem warnings |
| Abas no 49 | OK | 20 abas acessadas; sem erro de tela |
| Abas no 35 | OK | 20 abas acessadas; sem erro de tela |
| LOB no 49 | OK | 7 unidades e 7 parcelas; soma igual ao quantitativo de cada atividade |
| Idempotência da LOB | OK | nova execução: 0 criadas, 7 atualizadas, 0 ignoradas |
| Fechamento do 49 | OK | 21/12 fechado; auditoria `weekly_closing`; compromisso 98 concluído |
| Assumir semana | OK em simulação | 28/12 assumido com equipe/frente padrão; evento de auditoria |
| Auditoria | OK | eventos de LOB, compromisso, fechamento e pesos no `project_audit_events` |
| Dados de 14/26 | Não tocados | obras reais preservadas |

## 3. Estado do 49

- Versão de planejamento: 112, `approved`.
- Baseline: 41, `ativa`, “Baseline validação 07/12”.
- Atividades: 7, todas com quantitativo e CPM.
- LOB: 7 unidades, 7 parcelas, uma por atividade; sem pavimento inventado.
- Compromissos: 1 concluído na semana 21/12 e 1 planejado na semana 28/12.
- Produção: 2 lançamentos confirmados; 536 é marcado como teste (`exemplo=1`).
- Fechamento: 21/12 com auditoria `weekly_closing`.
- O 49 não tem orçamento, documentos, riscos, LOB por pavimento múltiplo nem requisições — isso é escopo do piloto, não falha de tela.

## 3.1 Criação do zero — teste 58

- Nova obra criada pela interface: **58 — `OB-YQHVA8` — “Teste Piloto 00 — Galpão 100 m²”**.
- Fluxo: descrição de escopo → proposta de EAP gerada → aplicação como rascunho.
- Resultado: EAP v1 com **8 nós e 7 pacotes**, 7 bloqueios estruturais por falta de dados técnicos (sistema, sondagem, acabamento, escopo contratual).
- A EAP ficou em elaboração; a aprovação foi bloqueada por esses bloqueios. Isso prova a criação e a proposta, não um planejamento completo.
- Obra 58 é teste fictício; não usar para decisões reais.

## 4. O que NÃO é do piloto

- Orçamento, EVM, curva S financeira, custos e pagamentos.
- Suprimentos, requisições, aprovações e recebimentos.
- Documentos/assinatura/contratos.
- Riscos com matriz e plano de resposta.
- Alocação de recursos/equipes e sobrecarga.
- Relatórios gerenciais exportáveis.
- Acesso multiusuário/permissões detalhadas.

Esses módulos podem existir na interface, mas não são prometidos como operacionais nesta versão. O 49 foi montado sem orçamento de propósito.

## 5. Riscos e limitações

1. **Sem staging/rollback testado.** O rollback de aplicação é voltar ao commit anterior (`b62ff5b`) e forçar deploy no Render; não há ambiente de homologação independente.
2. **Instância free do Render** hiberna; a primeira visita após ociosidade pode demorar. Não é falha, mas afeta uso diário.
3. **MCPs externos não configurados** no ambiente atual. O fluxo local funciona; a bateria `e2e:fictitious` ficou sem MCP ao vivo. Se o piloto depender dos MCPs, é preciso configurar `MCP_EAP_URL`, `MCP_CRONOGRAMA_URL` e `MCP_GANTT_LOB_URL`.
4. **Script auxiliar `phase1:battery` desatualizado** — falha por export removido de `server/orchestrator`. Não é usado no fluxo do piloto; corrigir em separado.
5. **Criação do zero testada em 58.** A obra nasce, a EAP propõe 8 nós/7 pacotes, mas fica bloqueada para aprovação por 7 bloqueios técnicos (sistema, sondagem, acabamento, escopo). O fluxo de criação funciona; o planejamento completo ainda exige dados do engenheiro.
6. **Escala não testada.** O 49 tem 7 atividades; obras grandes com centenas de atividades/parcelas podem ter desempenho e UI distintos.
7. **Acesso:** usuários 3/4/5 existem no banco, mas as 7 obras pertencem ao usuário 1. Para um piloto com mais gente, é preciso definir convite/membership.
8. **Documentação de infra atualizada** em 22/12/2026 (46 domínio + migration, 35 migrações); conferida contra `/readyz`.

## 6. Protocolo do piloto

1. Usar apenas o 49 como obra de referência.
2. Não usar 35 (em risco), 56/57 (testes automatizados/sintéticos) nem 14/26/25 (reais/outros) para validar o fluxo.
3. Registrar o dia pelo HOJE, confirmar a medição e fechar a semana somente após conferir o resumo.
4. Ao gerar a LOB, conferir que cada atividade tem a unidade e o período esperados; a geração usa o CPM e não altera datas oficiais.
5. Tudo o que for simulação deve ficar marcado como teste/QA (`exemplo=1` ou nota explícita).
6. Não usar avanço, LOB ou produção para decidir preço, contrato ou medição formal.

## 7. Rollback

- Aplicação: voltar ao commit anterior `b62ff5b` no Render e validar `/healthz`.
- Banco: não há `DELETE`/migração destrutiva nesta rodada. Alterações do piloto ficam em 49 e têm auditoria.
- Se houver erro em 28/12/LOB, cancelar/complementar o compromisso e registrar justificativa; não apagar histórico.
- Backup: não há evidência de restore testado; fazer dump/snapshot antes de qualquer mudança estrutural.

## 8. Critérios para “liberado para pilotar”

- [x] Build, typecheck e suíte verde.
- [x] `/healthz` e `/readyz` verdes no commit publicado.
- [x] 20 abas do 49 e do 35 carregando sem erro.
- [x] LOB gerada a partir do planejamento e idempotente.
- [x] Fechamento de semana e auditoria no 49.
- [x] Assumir semana com equipe/frente padrão.
- [ ] Staging/rollback testado.
- [x] Criação de obra do zero (58), com proposta de EAP; aprovação fica bloqueada até dados técnicos.
- [ ] MCPs configurados ou desativados explicitamente no escopo.
- [ ] Limpeza/arquivamento de 56/57.
- [x] Documentação de infra atualizada.

**Decisão:** liberar como **piloto funcional de planejamento**, com as restrições da seção 5. Não liberar como sistema de custos, contrato ou produção industrial.