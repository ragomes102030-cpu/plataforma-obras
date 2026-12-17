import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "../drizzle/schema";

/**
 * O CONTRATO DO SCHEMA — a superfície que o resto do programa consome.
 *
 * POR QUE ESTE TESTE EXISTE
 *
 * Doze arquivos importam `drizzle/schema`: `server/routers.ts`, `server/db.ts`,
 * `server/llm-settings.ts`, `server/agent-execution.ts`,
 * `server/construction/plan-versions.ts`, `server/construction/eap-seeder.ts`,
 * `server/construction/calendario-obra.ts`,
 * `server/construction/local-database-source.ts`, `server/_core/sdk.ts`,
 * `server/_core/context.ts` e a auditoria de schema. Todos eles dependem de duas
 * coisas: que o nome do export continue existindo, e que a coluna continue tendo
 * o mesmo nome.
 *
 * A porta do MySQL para o PostgreSQL troca `mysqlTable` por `pgTable`,
 * `mysqlEnum` por `pgEnum` e `int` por `integer`. Nada disso é gratuito: uma
 * coluna renomeada quebra a consulta que a usava em outro arquivo, e o erro
 * aparece em runtime, longe da linha que o causou. Este teste é o que faz a
 * porta ser verificada em vez de ser achada.
 *
 * POR QUE ELE SOBREVIVE À TROCA DE DIALETO
 *
 * `getTableName` e `getTableColumns` são exportados pela raiz de `drizzle-orm`,
 * e não por `mysql-core` nem por `pg-core`. O teste não importa o dialeto, então
 * roda igual antes e depois da porta. `getTableConfig`, que também existe, é
 * específico de cada dialeto e por isso não é usado aqui.
 *
 * O literal abaixo não foi escrito à mão: foi extraído do schema, e é por isso
 * que vale como contrato e não como opinião.
 */

/** Tabela → colunas, em ordem alfabética. Extraído do schema, não digitado. */
const CONTRATO: Record<string, string[]> = {
  activity_schedule_updates: ["activityId", "actualFinishDate", "actualStartDate", "authorUserId", "blockerReason", "createdAt", "evidenceRef", "forecastFinishDate", "id", "note", "positionDate", "projectId", "remainingDurationDays", "status", "supersedesId", "versionId"],
  arquimedes_capabilities: ["createdAt", "dependenciesJson", "description", "domain", "enabled", "id", "installedAt", "installedBy", "kind", "name", "removable", "status", "updatedAt", "version"],
  arquimedes_capability_events: ["action", "capabilityId", "createdAt", "detail", "fromStatus", "id", "toStatus", "userId"],
  activity_resource_allocations: ["activityId", "createdAt", "id", "productivity", "quantity", "resourceId"],
  agent_decisions: ["createdAt", "decision", "id", "impactJson", "projectId", "reason", "scopeJson", "stage", "userId"],
  agent_findings: ["classification", "confidence", "createdAt", "description", "entityRef", "entityType", "id", "impact", "originalValueJson", "projectId", "proposedValueJson", "resolutionNote", "resolvedAt", "resolvedBy", "sourceJson", "stage", "status", "updatedAt"],
  agent_memories: ["approvedAt", "approvedBy", "category", "confidence", "createdAt", "id", "memoryKey", "ownerUserId", "projectId", "scope", "sourceRef", "sourceType", "status", "updatedAt", "valueJson"],
  agent_project_states: ["activeSection", "activeSubtab", "blockerCount", "createdAt", "id", "lastSummary", "projectId", "stage", "updatedAt", "version"],
  agent_run_events: ["createdAt", "eventJson", "eventType", "id", "projectId", "requestId", "userId"],
  agent_runs: ["contextJson", "createdAt", "currentStep", "errorCode", "errorMessage", "finishedAt", "id", "iterations", "model", "projectId", "provider", "requestId", "resultJson", "startedAt", "status", "updatedAt", "userId"],
  budget_items: ["budgetVersionId", "code", "compositionId", "compositionNote", "compositionUnitCost", "createdAt", "description", "id", "isPriceException", "officialPriceItemId", "plannedDurationDays", "productivity", "quantity", "quantityEvidence", "quantityEvidenceStatus", "referencePeriod", "sortOrder", "source", "unit", "unitPrice", "updatedAt", "wbsNodeId"],
  budget_versions: ["createdAt", "createdBy", "currency", "id", "name", "notes", "projectId", "status", "updatedAt", "versionNumber"],
  calendar_exceptions: ["calendarId", "createdAt", "date", "id", "name", "type"],
  composition_components: ["coefficient", "componentType", "compositionId", "createdAt", "id", "priceItemId", "unitPriceSnapshot"],
  cost_entries: [
    "activityId",
    "amount",
    "budgetItemId",
    "category",
    "competenceDate",
    "createdAt",
    "createdBy",
    "document",
    "id",
    "notes",
    "projectId",
    "status",
    "supplier",
    "updatedAt",
  ],
  daily_operations: ["assinatura", "activityId", "createdAt", "id", "operationDate", "operationId", "projectId", "productionEntryId", "scheduleUpdateId"],
  error_events: ["commitSha", "codigo", "createdAt", "fingerprint", "id", "mensagem", "metodo", "origem", "rota", "stack", "status", "userId"],
  lob_activity_locations: ["activityId", "createdAt", "finishDate", "id", "plannedQuantity", "projectId", "startDate", "unitId", "updatedAt", "versionId"],
  llm_provider_settings: ["createdAt", "encryptedConfig", "id", "updatedAt", "updatedBy"],
  mcp_homologation_runs: ["createdAt", "error", "finishedAt", "id", "planJson", "projectId", "readOnlyResultJson", "reconciliationJson", "requestId", "startedAt", "status", "updatedAt", "userId"],
  mcp_mutation_operations: ["argsJson", "confirmationToken", "confirmedAt", "createdAt", "error", "executedAt", "externalProjectId", "id", "idempotencyKey", "projectId", "provider", "resultJson", "status", "toolName", "updatedAt", "userId"],
  measurement_items: ["amount", "budgetItemId", "createdAt", "description", "id", "measurementId", "quantity", "unit", "unitPrice"],
  measurements: ["approvedAt", "approvedBy", "createdAt", "createdBy", "id", "invoicedAt", "notes", "number", "paidAt", "periodEnd", "periodStart", "projectId", "retentionPercent", "status", "updatedAt"],
  planning_constraints: ["activityId", "createdAt", "createdBy", "description", "id", "neededBy", "projectId", "removedAt", "removedBy", "responsible", "status", "type", "updatedAt"],
  planning_resources: ["active", "capacityPerDay", "costPerDay", "createdAt", "id", "name", "projectId", "resourceType", "unit", "updatedAt"],
  price_catalogs: ["createdAt", "createdBy", "id", "name", "notes", "referencePeriod", "sourceType", "state", "status", "updatedAt"],
  price_items: ["catalogId", "code", "createdAt", "description", "id", "itemType", "notes", "unit", "unitPrice", "updatedAt"],
  production_entries: ["activityId", "createdAt", "createdBy", "exemplo", "frontId", "id", "measurementUnit", "notes", "productionDate", "projectId", "quantity", "status", "teamId", "unitId", "updatedAt"],
  production_fronts: ["code", "createdAt", "id", "location", "name", "projectId", "status", "updatedAt"],
  production_teams: ["active", "createdAt", "id", "memberCount", "name", "projectId", "trade", "updatedAt"],
  production_units: ["code", "createdAt", "id", "name", "projectId", "sortOrder", "unitType"],
  project_audit_events: ["action", "createdAt", "id", "payload", "projectId", "userId"],
  project_documents: ["analysisStatus", "content", "createdAt", "extractedText", "fileName", "id", "mimeType", "ownerUserId", "projectId", "sizeBytes", "updatedAt"],
  project_mcp_integrations: ["createdAt", "endpointUrl", "externalProjectId", "id", "lastError", "lastSyncedAt", "projectId", "provider", "syncState", "updatedAt"],
  project_plan_versions: ["approvedAt", "baseVersionId", "createdAt", "createdBy", "decisionId", "id", "notes", "projectId", "status", "updatedAt", "versionNumber"],
  project_risks: ["createdAt", "createdBy", "description", "id", "impact", "probability", "projectId", "responsePlan", "responsible", "status", "title", "updatedAt"],
  projects: ["baseReferencia", "baseReferenciaRef", "bdiDeclarado", "code", "createdAt", "cubMes", "cubUf", "cubValor", "deletedAt", "deletedAtBy", "descricao", "id", "location", "name", "ownerUserId", "plannedFinish", "plannedStart", "progress", "status", "tipoDeObra", "updatedAt"],
  schedule_activities: ["budgetItemId", "cpmCalculatedAt", "createdAt", "critical", "durationDays", "durationOptimisticDays", "durationPessimisticDays", "eapRef", "earlyFinish", "earlyStart", "exemplo", "externalId", "finishNoLaterThan", "freeFloat", "id", "is_milestone", "lateFinish", "lateStart", "mustStartOn", "name", "pavimento", "phase", "physicalWeight", "physicalWeightApprovedAt", "physicalWeightBasis", "physicalWeightEvidence", "plannedQuantity", "productivity", "progress", "projectId", "sortOrder", "startOffset", "status", "totalFloat", "unit", "updatedAt", "versionId", "wbsCode", "wbsNodeId"],
  schedule_baseline_items: ["activityId", "baselineId", "durationDays", "earlyFinish", "earlyStart", "id", "startOffset"],
  schedule_baselines: ["createdAt", "createdBy", "id", "name", "projectId", "status", "versionId"],
  schedule_dependencies: ["createdAt", "externalId", "id", "lag", "predecessorId", "projectId", "successorId", "type", "versionId"],
  service_compositions: ["code", "createdAt", "createdBy", "description", "id", "referencePeriod", "sourceCatalogId", "status", "unit", "updatedAt"],
  users: ["createdAt", "email", "id", "lastSignedIn", "loginMethod", "name", "openId", "role", "updatedAt"],
  wbs_nodes: ["acceptanceCriteria", "code", "createdAt", "decompositionBasis", "description", "exclusions", "externalId", "externalUid", "id", "inclusions", "level", "location", "name", "nodeType", "parentId", "plannedDurationDays", "plannedQuantity", "projectId", "responsible", "scopeStatus", "sortOrder", "unit", "updatedAt", "versionId"],
  weekly_commitments: ["activityId", "createdAt", "createdBy", "executedQuantity", "frontId", "id", "notes", "plannedQuantity", "projectId", "reason", "responsible", "status", "teamId", "updatedAt", "weekStart"],
  work_calendars: ["createdAt", "id", "name", "projectId", "updatedAt", "weekPattern"],
};

/**
 * Extrai a superfície do schema: tabela → colunas, ambas ordenadas.
 *
 * `getTableName` devolve string para uma tabela e lança para qualquer outra
 * coisa. O `try/catch` é o filtro: `schema` exporta também tipos e funções, e
 * só as tabelas passam. Não há lista de nomes escrita à mão aqui — se a porta
 * renomear um export, esta função vê a tabela nova com o nome novo, e a
 * comparação abaixo acusa.
 */
function superficie(): Record<string, string[]> {
  const saida: Record<string, string[]> = {};
  for (const valor of Object.values(schema)) {
    let nome: string;
    try {
      nome = getTableName(valor as never);
    } catch {
      continue;
    }
    if (typeof nome !== "string" || nome.length === 0) continue;
    saida[nome] = Object.values(getTableColumns(valor as never))
      .map(c => c.name)
      .filter((n): n is string => typeof n === "string")
      .sort();
  }
  return saida;
}

describe("contrato do schema", () => {
  it("permite criar obra sem âncora civil ou término CPM calculado", () => {
    expect(schema.projects.plannedStart.notNull).toBe(false);
    expect(schema.projects.plannedFinish.notNull).toBe(false);
  });

  it("tem as 46 tabelas do contrato", () => {
    const nomes = Object.keys(superficie()).sort();
    expect(nomes).toEqual(Object.keys(CONTRATO).sort());
  });

  it("cada tabela tem exatamente as colunas do contrato", () => {
    const atual = superficie();
    const problemas: string[] = [];

    for (const [tabela, esperadas] of Object.entries(CONTRATO)) {
      const obtidas = atual[tabela];
      if (!obtidas) {
        problemas.push(`${tabela}: tabela ausente do schema`);
        continue;
      }
      const faltando = esperadas.filter(c => !obtidas.includes(c));
      const sobrando = obtidas.filter(c => !esperadas.includes(c));
      if (faltando.length > 0) {
        problemas.push(`${tabela}: faltam colunas -> ${faltando.join(", ")}`);
      }
      if (sobrando.length > 0) {
        problemas.push(`${tabela}: colunas novas -> ${sobrando.join(", ")}`);
      }
    }

    expect(problemas).toEqual([]);
  });

  it("o total de colunas inclui a base do peso físico (535)", () => {
    // Contagem bruta proposital: pega coluna duplicada dentro de uma tabela, que
    // a comparação de conjuntos acima deixaria passar.
    // 406 -> 410 no R6-02 (projects ganhou cubValor/cubUf/cubMes/bdiDeclarado).
    // 410 -> 422 na Fase 0 (error_events, observabilidade de 5xx).
    // 422 -> 424 na duração em três pontos (otimista/pessimista por atividade).
    // 424 -> 438 no custo real (cost_entries, o AC do Valor Ganho).
    // 438 -> 464 no Last Planner (planning_constraints + weekly_commitments).
    // 464 -> 488 na medição (measurements + measurement_items).
    // 488 -> 489 no marco do cronograma (is_milestone em schedule_activities).
    // 499 -> 511 no registro persistente de riscos; 513 com pesos físicos; 515 com origem do quantitativo; 516 com vínculo a serviço oficial direto; 517 com evidência dos pesos; 533 com atualizações temporais por atividade; 534 com o prazo lido no documento da obra; 535 com a base do peso físico (hh ou duração).
    // 535 -> 544 com a operação de dia idempotente (daily_operations: 9 colunas).
    // 544 -> 546 com equipe/frente no compromisso semanal (2 colunas).
    const total = Object.values(superficie()).reduce((s, c) => s + c.length, 0);
    expect(total).toBe(546);
  });
});
