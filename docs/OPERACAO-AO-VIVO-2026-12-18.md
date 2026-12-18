# Operação ao vivo — correção de cancelamento e replanejamento — 18/12/2026

**Commit de deploy:** `c3c54d5`  
**PR:** #562 — fix: liberar semana replanejada após cancelamento  
**Migração:** `0034_commitments_cancel_scope.sql` (índice parcial `weekly_commitments_scope_uq`)  
**Obras:** UBS 14 (`OB-5KJ2QO`) e Piazza 26 (`OB-ETCQCB`)  
**Ambiente:** produção, Chrome visível na 9222, sessão autenticada.

## Correção

O replanejamento depois de cancelar um compromisso recusava com `Já existe compromisso nesta semana para a mesma equipe/frente`. A causa era dupla: a consulta de conflito em `server/routers.ts` não excluía `cancelado`, e o índice único incluía cancelados. A correção exclui `cancelado` na consulta e faz o índice ser parcial (`WHERE status <> 'cancelado'`).

## Evidência ao vivo

| Obra | Ação | Resultado |
| --- | --- | --- |
| 14 — UBS | Replanejar 62 (1.3, 79.000, não cumprido) para 28/12 | Novo compromisso **70** planejado, 79.000, Equipe estrutura/Estrutura; 67 continua cancelado; auditoria 2436 |
| 26 — Piazza | Replanejar 65 (1.3.2.1.2, 250.000, não cumprido) para 28/12 | Novo compromisso **71** planejado, 250.000, Equipe de estrutura — Torre B/Torre B; 68 continua cancelado; auditoria 2438 |
| 14 — UBS | Registro de 1 m² de 1.3 | Produção **521**, confirmada; fechamento de 14/12 com ressalva, auditoria **2433** |
| 26 — Piazza | Registro de 1 m² de 1.3.2.1.1 | Produção **522**, confirmada; auditoria 2434; semana atual aberta |

- 67 e 68 seguem cancelados, mas não bloqueiam mais a semana 28/12.
- Não houve mudança de baseline, reabertura de avaliação ou fechamento da 26.
- O serviço ficou em `503 hibernate-wake-error` após as escritas; este commit foi publicado para reiniciar o Render. O teste ponta a ponta completo será executado após o wake.

## Verificação

- `pnpm check` OK.
- `server/registro-do-dia-router.test.ts`: 13/13, incluindo o caso de cancelamento.
- `drizzle/schema-contrato.test.ts`: 4/4.
- PR #562: `validate` 8m17s, `schema-audit`, `build-guard` e `homologacao` verdes.
- Deploy verify e `/healthz` = `c3c54d5`; `/readyz` 47 tabelas, sem warnings.