# Teste automatizado de acompanhamento diário — 18/12/2026

**Data:** 18/12/2026  
**Commit verificado:** `5414be4` (Render `/healthz`)  
**Obras:** UBS 14 (`OB-5KJ2QO`) e Piazza 26 (`OB-ETCQCB`)  
**Ambiente:** Chrome visível na 9222, perfil de usuário, sessão autenticada.  
**Escopo:** replanejamento de não cumprimento para a semana de 28/12, aplicação com auditoria, leitura da aba 21/12/28/12 e validação do formulário de registro do dia. **Não** foi feito fechamento de semana real, não foi gravado produção em obra real e não se moveu baseline.

## Resultado

| Obra | Ação | Evidência | Resultado |
| --- | --- | --- | --- |
| 14 — UBS | Replanejar compromisso 62 (1.3, 79.000 m², não cumprido por Equipamento) para 28/12 | Proposta “Semana 2026-12-28: compromissos 0 → 1 · pendentes 0 → 1”; aplicação “Replanejamento aplicado e registrado na auditoria”; novo compromisso 67 (planejado, 79.000, Equipe estrutura/Estrutura) | Passou |
| 14 — UBS | Aba 21/12 | Mostrou compromisso 63 (79.000, planejado, sem avaliação) | Passou |
| 14 — UBS | Aba 28/12 | Mostrou compromisso 67 antes da limpeza | Passou |
| 26 — Piazza | Replanejar compromisso 65 (1.3.2.1.2, 250.000 m², não cumprido) para 28/12 | Proposta e aplicação com impacto 0 → 1; novo compromisso 68 (planejado, 250.000, Equipe de estrutura — Torre B/Torre B) | Passou |
| 26 — Piazza | Aba 21/12 | Mostrou compromisso 66 (250.000, planejado, sem avaliação) | Passou |
| 26 — Piazza | Aba 28/12 | Mostrou compromisso 68 antes da limpeza | Passou |
| 26 — Piazza | HOJE / registro do dia | 3 serviços na janela, 0 registrados hoje, 87 de 93 atividades sem relato, PPC 60,7% / semana corrente 0,0% | Passou (leitura) |
| 26 — Piazza | Validação do formulário | Data futura (19/12) + quantidade 999.999 m² deixaram “Registrar o dia” desabilitado; produção do dia não mudou (15 lances antes e depois) | Passou (bloqueado antes de gravar) |

## O que foi gravado e limpo

- Criados apenas os compromissos de teste **67** (obra 14, 28/12) e **68** (obra 26, 28/12) pelo replanejamento.
- Ambos foram cancelados após a prova, com eventos de auditoria `weekly_commitment_cancelled` **2427** e **2428**, motivo “Teste automatizado eliminado após E2E”.
- Depois da limpeza: 28/12 sem compromissos ativos em 14/26; 62/63 e 65/66 intactos; produção 14 = 9 lances, 26 = 15 lances.
- Não houve mudança de baseline, não houve reabertura de avaliação e não houve fechamento de semana.
- O compromisso 65 continua com motivo `material` (o selector de “Frente” não persistiu na execução anterior). Isso é uma limitação aberta do fluxo de avaliação, não algo corrigido neste teste.

## Suíte e deploy

- `pnpm check` OK.
- `pnpm build` OK.
- Suíte completa: 269 arquivos, **2157 passed / 8 skipped** (478 s).
- `/healthz` = `5414be4`; `/readyz` = 47 tabelas, banco OK, sem warnings.
- Backup diário recente com sucesso; ensaio de restore de 22/10. Sem PITR (janela até 24 h).

## Limitações para o piloto

1. O teste não gravou produção em obra real. O registro diário válido está coberto pelos 12 testes de integração de `registroDia` (inclusive retry/idempotência, duplicata, PPC, fechamento e replanejamento), não por um lançamento sintético no campo.
2. Não há fila de gravação offline nem papel de campo explícito (schema só `user`/`admin`). Se o canteiro não tem internet ou forem foremãos digitando, isso bloqueia o piloto.
3. Não há revisão mensal/rolling wave/export (M1/M2). Não atrapalha o diário, mas o piloto de 4–6 semanas e a definição de “pronto” exigem.
4. O R2 “o que muda” antes de salvar não está implementado; o R1 mostra impacto/auditoria depois.
5. Os compromissos 62/65 são artefatos de testes anteriores; para um piloto limpo, cancelá-los com auditoria ou escolher obra sem eles.

## Conclusão

O loop compreensível de acompanhamento diário — verificar a semana corrente, identificar não cumprimento, replanejar para uma semana futura, aplicar com auditoria e ler a semana futura na aba — passou nas duas obras existentes. O formulário de registro bloqueia data futura/quantidade acima do saldo antes de gravar. Ainda **não** é piloto completo: faltam offline (se necessário), papel de campo (se houver campo), M1/M2 e correção da persistência do motivo. O próximo passo é um teste de 1–2 semanas online, com um planejador e um foremão, em obra limpa (ou depois de cancelar 62/65), sem fechar semana real e sem produção de teste.