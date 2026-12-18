import {
  foreignKey,
  boolean,
  customType,
  check,
  date,
  integer,
  pgEnum,
  pgTable,
  AnyPgColumn,
  numeric,
  index,
  jsonb,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { sql as drizzleSql } from "drizzle-orm";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/* ------------------------------------------------------------------ enums */

/*
 * No PostgreSQL um enum e um TIPO nomeado que vive no schema. Por isso cada
 * coluna abaixo e a segunda chamada a um tipo declarado aqui em cima: a
 * primeira cria o tipo, a segunda cria a coluna. O nome do tipo e global, entao
 * ele carrega o nome da tabela — sem isso, os 14 campos `status` das 14
 * tabelas seriam 14 tipos de mesmo nome, e o banco recusaria o segundo.
 *
 * Os valores sao os mesmos do MySQL, caractere a caractere, com os acentos. Um
 * enum e contrato de dado, nao rotulo de tela.
 */

/** `users_role` — o enum de `users.role`. */
const enumUsersRole = pgEnum("users_role", ["user", "admin"]);

/** `projects_status` — o enum de `projects.status`. */
const enumProjectsStatus = pgEnum("projects_status", ["Em execução",
    "Planejamento",
    "Concluída",
    "Em risco",]);

/** `projects_baseReferencia` — o enum de `projects.baseReferencia`. */
const enumProjectsBaseReferencia = pgEnum("projects_baseReferencia", ["SEINFRA", "SINAPI", "PROPRIA"]);

/** `project_mcp_integrations_provider` — o enum de `project_mcp_integrations.provider`. */
const enumProjectMcpIntegrationsProvider = pgEnum("project_mcp_integrations_provider", ["eap",
      "cronograma",
      "ganttLob",]);

/** `project_mcp_integrations_syncState` — o enum de `project_mcp_integrations.syncState`. */
const enumProjectMcpIntegrationsSyncState = pgEnum("project_mcp_integrations_syncState", ["unconfigured",
      "ready",
      "pending",
      "error",]);

/** `agent_decisions_decision` — o enum de `agent_decisions.decision`. */
const enumAgentDecisionsDecision = pgEnum("agent_decisions_decision", ["approved",
      "partially_approved",
      "rejected",
      "reopen",]);

/** `project_plan_versions_status` — o enum de `project_plan_versions.status`. */
const enumProjectPlanVersionsStatus = pgEnum("project_plan_versions_status", ["draft", "proposed", "approved", "superseded"]);

/** `mcp_mutation_operations_provider` — o enum de `mcp_mutation_operations.provider`. */
const enumMcpMutationOperationsProvider = pgEnum("mcp_mutation_operations_provider", ["eap",
      "cronograma",
      "ganttLob",]);

/** `mcp_mutation_operations_status` — o enum de `mcp_mutation_operations.status`. */
const enumMcpMutationOperationsStatus = pgEnum("mcp_mutation_operations_status", ["preview",
      "confirmed",
      "executing",
      "succeeded",
      "failed",
      "cancelled",]);

/** `mcp_homologation_runs_status` — o enum de `mcp_homologation_runs.status`. */
const enumMcpHomologationRunsStatus = pgEnum("mcp_homologation_runs_status", ["planned",
      "read_only_running",
      "read_only_passed",
      "read_only_degraded",
      "reconciled",
      "failed",]);

/** `schedule_activities_status` — o enum de `schedule_activities.status`. */
const enumScheduleActivitiesStatus = pgEnum("schedule_activities_status", ["Não iniciado",
      "Em andamento",
      "Concluído",
      "Em risco",]);

/** `wbs_nodes_nodeType` — o enum de `wbs_nodes.nodeType`. */
const enumWbsNodesNodeType = pgEnum("wbs_nodes_nodeType", ["grupo", "pacote", "entrega"]);

/** `schedule_dependencies_type` — o enum de `schedule_dependencies.type`. */
const enumScheduleDependenciesType = pgEnum("schedule_dependencies_type", ["FS", "SS", "FF", "SF"]);

/** `planning_resources_resourceType` — o enum de `planning_resources.resourceType`. */
const enumPlanningResourcesResourceType = pgEnum("planning_resources_resourceType", ["mao_de_obra", "equipamento", "material"]);

/** `schedule_baselines_status` — o enum de `schedule_baselines.status`. */
const enumScheduleBaselinesStatus = pgEnum("schedule_baselines_status", ["rascunho", "ativa", "arquivada"]);

/** `production_fronts_status` — o enum de `production_fronts.status`. */
const enumProductionFrontsStatus = pgEnum("production_fronts_status", ["ativa", "pausada", "concluida"]);

/** `production_entries_status` — o enum de `production_entries.status`. */
const enumProductionEntriesStatus = pgEnum("production_entries_status", ["rascunho", "confirmada"]);

/*
 * Custo REAL (o "AC" do Valor Ganho).
 *
 * `production_entries` mede QUANTIDADE; não mede dinheiro. Até aqui o AC era
 * deduzido do orçamento (`quantidade executada x preço unitário`), o que faz
 * `AC = EV` por construção e trava o CPI em 1,000: o índice nunca podia acusar
 * nada porque numerador e denominador eram o mesmo número.
 *
 * Esta tabela existe para o AC ser o que foi efetivamente gasto.
 *
 * `competenceDate` é o fato gerador (emissão da nota, medição do fornecedor),
 * não a data de pagamento: o EVM compara custo com avanço físico, e o avanço
 * acontece quando o serviço é feito. `asOf` corta por esta data.
 *
 * `status`: só `confirmado` entra no AC. `rascunho` é o que a pessoa digitou e
 * ainda vai conferir; `cancelado` é o estorno. Sem isso, corrigir um lançamento
 * exigiria apagar a linha e perder o rastro.
 */
const enumCostEntriesCategory = pgEnum("cost_entries_category", [
  "material",
  "mao_de_obra",
  "equipamento",
  "servico",
  "administrativo",
  "outro",
]);
const enumCostEntriesStatus = pgEnum("cost_entries_status", [
  "rascunho",
  "confirmado",
  "cancelado",
]);

/** `budget_versions_status` — o enum de `budget_versions.status`. */
const enumBudgetVersionsStatus = pgEnum("budget_versions_status", ["rascunho", "em_revisao", "aprovado", "arquivado"]);

/** `price_catalogs_sourceType` — o enum de `price_catalogs.sourceType`. */
const enumPriceCatalogsSourceType = pgEnum("price_catalogs_sourceType", ["propria", "SINAPI", "SEINFRA", "SICRO", "fornecedor"]);

/** `price_catalogs_status` — o enum de `price_catalogs.status`. */
const enumPriceCatalogsStatus = pgEnum("price_catalogs_status", ["ativo", "arquivado"]);

/** `price_items_itemType` — o enum de `price_items.itemType`. */
const enumPriceItemsItemType = pgEnum("price_items_itemType", ["material", "mao_de_obra", "equipamento", "servico"]);

/** `service_compositions_status` — o enum de `service_compositions.status`. */
const enumServiceCompositionsStatus = pgEnum("service_compositions_status", ["rascunho", "validada", "arquivada"]);

/** `composition_components_componentType` — o enum de `composition_components.componentType`. */
const enumCompositionComponentsComponentType = pgEnum("composition_components_componentType", ["material", "mao_de_obra", "equipamento", "servico"]);

/** `agent_project_states_stage` — o enum de `agent_project_states.stage`. */
const enumAgentProjectStatesStage = pgEnum("agent_project_states_stage", ["DESCRITIVO",
      "EAP_PROPOSTA",
      "EAP_REVISAO",
      "ATIVIDADES_PROPOSTA",
      "DEPENDENCIAS_PROPOSTA",
      "CPM_VALIDADO",
      "CRONOGRAMA_PROPOSTO",
      "BASELINE_PROPOSTA",
      "GANTT_LOB_PROPOSTO",
      "CONTROLE",]);

/** `agent_findings_classification` — o enum de `agent_findings.classification`. */
const enumAgentFindingsClassification = pgEnum("agent_findings_classification", ["blocker",
      "alert",
      "recommendation",]);

/** `agent_findings_confidence` — o enum de `agent_findings.confidence`. */
const enumAgentFindingsConfidence = pgEnum("agent_findings_confidence", ["high", "medium", "low"]);

/** `agent_findings_status` — o enum de `agent_findings.status`. */
const enumAgentFindingsStatus = pgEnum("agent_findings_status", ["open",
      "confirmed",
      "rejected",
      "resolved",
      "obsolete",]);

/** `agent_memories_scope` — o enum de `agent_memories.scope`. */
const enumAgentMemoriesScope = pgEnum("agent_memories_scope", ["project", "client", "library"]);

/** `agent_memories_confidence` — o enum de `agent_memories.confidence`. */
const enumAgentMemoriesConfidence = pgEnum("agent_memories_confidence", ["high", "medium", "low"]);

/** `agent_memories_status` — o enum de `agent_memories.status`. */
const enumAgentMemoriesStatus = pgEnum("agent_memories_status", ["proposed",
      "approved",
      "rejected",
      "obsolete",]);

/** `agent_runs_status` — o enum de `agent_runs.status`. */
const enumAgentRunsStatus = pgEnum("agent_runs_status", ["executando",
      "respondido",
      "falhou",
      "timeout",
      "aguardando_confirmacao",
      "dados_incompletos",]);

/** `calendar_exceptions_type` — o enum de `calendar_exceptions.type`. */
const enumCalendarExceptionsType = pgEnum("calendar_exceptions_type", ["working",
      "national_holiday",
      "facultative",
      "observance",]);

export const users = pgTable("users", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: enumUsersRole("role").default("user").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn", { withTimezone: true }).defaultNow().notNull(),
});

export const projects = pgTable("projects", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  ownerUserId: integer("ownerUserId").references(() => users.id),
  code: varchar("code", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 180 }).notNull(),
  location: varchar("location", { length: 180 }).notNull(),
  status: enumProjectsStatus("status")
    .default("Planejamento")
    .notNull(),
  progress: integer("progress").default(0).notNull(),
  // Descrição livre da obra. É o insumo para a IA conversar sobre o que está
  // sendo construído; a EAP em si vem do catálogo de preços, não daqui.
  descricao: text("descricao"),
  tipoDeObra: varchar("tipoDeObra", { length: 32 }),
  plannedStart: timestamp("plannedStart", { withTimezone: true }),
  /** Término calculado pelo CPM; nulo até existir âncora e programação válida. */
  plannedFinish: timestamp("plannedFinish", { withTimezone: true }),
  baseReferencia: enumProjectsBaseReferencia("baseReferencia"),
  baseReferenciaRef: varchar("baseReferenciaRef", { length: 20 }),
  // CUB declarado da obra (R$/m2), com UF e mes de referencia (AAAA-MM).
  // R6-02: e parametro de custo DECLARADO pelo engenheiro — o sistema nao
  // inventa referencia. Os tres campos juntos SAO a declaracao: valor sem
  // UF/mes nao e referencia (nao da para dizer de onde o numero veio).
  // Sempre nullable: a obra pode nao declarar, e a ausencia e um estado valido
  // (a regra 6 nao roda e a cobertura nomeia o motivo).
  cubValor: numeric("cubValor", { precision: 12, scale: 2 }),
  cubUf: varchar("cubUf", { length: 2 }),
  cubMes: varchar("cubMes", { length: 7 }),
  // BDI declarado da obra, como fracao (0.25 = 25%). Null = nao declarado.
  // R6-02: com BDI declarado, o achado de preco da regra 4 vira ERROR
  // (verificacao); sem, segue warning (conferencia).
  bdiDeclarado: numeric("bdiDeclarado", { precision: 8, scale: 6 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deletedAt", { withTimezone: true }),
  deletedAtBy: integer("deletedAtBy").references(() => users.id),
});

export const projectRisks = pgTable("project_risks", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  projectId: integer("projectId").notNull().references(() => projects.id),
  title: varchar("title", { length: 180 }).notNull(),
  description: text("description").notNull(),
  probability: integer("probability").notNull(),
  impact: integer("impact").notNull(),
  responsePlan: text("responsePlan"),
  responsible: varchar("responsible", { length: 160 }),
  status: varchar("status", { length: 32 }).notNull().default("aberto"),
  createdBy: integer("createdBy").references(() => users.id),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  projectIdx: index("project_risks_project_idx").on(table.projectId),
}));

export const projectDocuments = pgTable(
  "project_documents",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    ownerUserId: integer("ownerUserId").references(() => users.id),
    fileName: varchar("fileName", { length: 255 }).notNull(),
    mimeType: varchar("mimeType", { length: 120 }).notNull(),
    sizeBytes: integer("sizeBytes").notNull(),
    content: bytea("content").notNull(),
    extractedText: text("extractedText"),
    analysisStatus: varchar("analysisStatus", { length: 32 }).default("pending").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("project_documents_project_idx").on(table.projectId),
    index("project_documents_project_status_idx").on(table.projectId, table.analysisStatus),
  ]
);

export const projectMcpIntegrations = pgTable(
  "project_mcp_integrations",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    provider: enumProjectMcpIntegrationsProvider("provider").notNull(),
    externalProjectId: varchar("externalProjectId", { length: 180 }),
    endpointUrl: varchar("endpointUrl", { length: 500 }).notNull(),
    syncState: enumProjectMcpIntegrationsSyncState("syncState")
      .default("unconfigured")
      .notNull(),
    lastSyncedAt: timestamp("lastSyncedAt", { withTimezone: true }),
    lastError: text("lastError"),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("project_mcp_integrations_project_provider_idx").on(
      table.projectId,
      table.provider
    ),
    index("project_mcp_integrations_project_idx").on(table.projectId),
  ]
);

export const agentDecisions = pgTable(
  "agent_decisions",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    userId: integer("userId")
      .notNull()
      .references(() => users.id),
    stage: varchar("stage", { length: 50 }).notNull(),
    decision: enumAgentDecisionsDecision("decision").notNull(),
    scopeJson: text("scopeJson").notNull(),
    reason: text("reason"),
    impactJson: text("impactJson"),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("agent_decisions_project_idx").on(table.projectId),
    index("agent_decisions_project_stage_idx").on(
      table.projectId,
      table.stage
    ),
  ]
);

export const projectPlanVersions = pgTable(
  "project_plan_versions",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    versionNumber: integer("versionNumber").notNull(),
    status: enumProjectPlanVersionsStatus("status")
      .default("draft")
      .notNull(),
    baseVersionId: integer("baseVersionId").references(
      (): AnyPgColumn => projectPlanVersions.id
    ),
    decisionId: integer("decisionId").references(() => agentDecisions.id),
    approvedAt: timestamp("approvedAt", { withTimezone: true }),
    notes: text("notes"),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("project_plan_versions_project_version_idx").on(
      table.projectId,
      table.versionNumber
    ),
    index("project_plan_versions_project_idx").on(table.projectId),
  ]
);

export const mcpMutationOperations = pgTable(
  "mcp_mutation_operations",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    userId: integer("userId")
      .notNull()
      .references(() => users.id),
    provider: enumMcpMutationOperationsProvider("provider").notNull(),
    toolName: varchar("toolName", { length: 100 }).notNull(),
    externalProjectId: varchar("externalProjectId", { length: 180 }).notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    confirmationToken: varchar("confirmationToken", { length: 64 }).notNull(),
    argsJson: text("argsJson").notNull(),
    resultJson: text("resultJson"),
    error: text("error"),
    status: enumMcpMutationOperationsStatus("status")
      .default("preview")
      .notNull(),
    confirmedAt: timestamp("confirmedAt", { withTimezone: true }),
    executedAt: timestamp("executedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("mcp_mutation_operations_idempotency_idx").on(
      table.idempotencyKey
    ),
    index("mcp_mutation_operations_project_idx").on(table.projectId),
    index("mcp_mutation_operations_user_idx").on(table.userId),
  ]
);

export const mcpHomologationRuns = pgTable(
  "mcp_homologation_runs",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    userId: integer("userId")
      .notNull()
      .references(() => users.id),
    requestId: varchar("requestId", { length: 128 }).notNull(),
    status: enumMcpHomologationRunsStatus("status")
      .default("planned")
      .notNull(),
    planJson: text("planJson").notNull(),
    readOnlyResultJson: text("readOnlyResultJson"),
    reconciliationJson: text("reconciliationJson"),
    error: text("error"),
    startedAt: timestamp("startedAt", { withTimezone: true }),
    finishedAt: timestamp("finishedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("mcp_homologation_runs_project_idx").on(table.projectId),
    index("mcp_homologation_runs_user_idx").on(table.userId),
  ]
);

export const scheduleActivities = pgTable(
  "schedule_activities",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    wbsNodeId: integer("wbsNodeId")
      .notNull()
      .references(() => wbsNodes.id, { onDelete: "restrict" }),
    externalId: varchar("externalId", { length: 180 }),
    eapRef: varchar("eapRef", { length: 180 }),
    wbsCode: varchar("wbsCode", { length: 32 }).notNull(),
    name: varchar("name", { length: 220 }).notNull(),
    phase: varchar("phase", { length: 80 }).notNull(),
    /**
     * Onde a atividade acontece dentro da frente: pavimento, bloco, setor,
     * trecho. É a dimensão de LOCAL, e é ela que permite repetir o mesmo
     * serviço em andares diferentes como linhas distintas do cronograma. Sem
     * ela, "concreto do pavimento 3" e "concreto do pavimento 4" são a mesma
     * linha, e a Linha de Balanço perde a repetição que existe em obra de
     * vários pavimentos.
     */
    pavimento: varchar("pavimento", { length: 80 }),
    /**
     * Marco: atividade de data única — entrega de projeto, aprovação, virada de
     * fase, cura concluída. Não ocupa dias no cronograma: é um ponto.
     *
     * A duração continua sendo >= 1 no banco (`schedule_activities_duration_positive`
     * e o CPM trabalham em dias úteis). Quem traduz "marco" em ponto sem barra é
     * a leitura — Gantt (losango), planilha e Linha de Balanço —, para não mexer
     * na conta de datas nem nos caminhos.
     */
    isMilestone: boolean("is_milestone").default(false).notNull(),
    startOffset: integer("startOffset").notNull(),
    durationDays: integer("durationDays").notNull(),
    /**
     * Piso e teto da duração, declarados pelo planejador.
     *
     * `durationDays` é o mais provável — é o que o CPM usa e o que aparece no
     * Gantt. Estas duas colunas são o intervalo que o Monte Carlo sorteia: sem
     * elas a simulação aplica a mesma incerteza percentual a toda atividade,
     * tratando "assentar alvenaria" e "mobilizar canteiro" como se tivessem o
     * mesmo risco.
     *
     * Nulo é "não declarado", não zero: significa que a atividade cai no
     * percentual geral do painel. Quem sabe que a atividade é de baixo risco
     * declara uma faixa estreita em vez de deixar o sistema adivinhar.
     */
    durationOptimisticDays: integer("durationOptimisticDays"),
    durationPessimisticDays: integer("durationPessimisticDays"),
    plannedQuantity: numeric("plannedQuantity", { precision: 14, scale: 3 }),
    /** Peso percentual aprovado para consolidar avanço físico entre unidades distintas. */
    physicalWeight: numeric("physicalWeight", { precision: 9, scale: 6 }),
    /** Memória rastreável que justifica o peso físico, a quantidade e o critério de medição. */
    physicalWeightEvidence: text("physicalWeightEvidence"),
    /**
     * Base do peso: `hh` (quantidade × hh por unidade) ou `duracao`.
     *
     * Uma por obra. Somar as duas no mesmo 100% fecha a conta e não mede nada —
     * foi o que aconteceu na obra 49 (3 pesos por esforço, 4 por duração). A
     * aprovação recusa a mistura.
     */
    physicalWeightBasis: varchar("physicalWeightBasis", { length: 16 }),
    physicalWeightApprovedAt: timestamp("physicalWeightApprovedAt", { withTimezone: true }),
    /**
     * Unidade de medida do quantitativo, herdada da folha da EAP. Fica na
     * atividade porque é ela que o % Real divide: "128 /dia" não significa
     * nada sem saber se a unidade é m3, m2 ou un.
     */
    unit: varchar("unit", { length: 16 }),
    productivity: numeric("productivity", { precision: 14, scale: 3 }),
    budgetItemId: integer("budgetItemId"),
    progress: integer("progress").default(0).notNull(),
    /**
     * Marcado como dado de EXEMPLO, não medido.
     *
     * Serve para avaliar a forma do sistema — ver o painel ponderado, a curva,
     * o status colorido — sem confundir número de tela com quantitativo real.
     * A carga de exemplo só escreve onde esta marca está zerada, e a limpeza
     * apaga exatamente o que tem marca, o que torna as duas operações
     * reversíveis e idempotentes.
     */
    exemplo: integer("exemplo").default(0).notNull(),
    status: enumScheduleActivitiesStatus("status")
      .default("Não iniciado")
      .notNull(),
    critical: integer("critical").default(0).notNull(),
    earlyStart: integer("earlyStart"),
    earlyFinish: integer("earlyFinish"),
    lateStart: integer("lateStart"),
    lateFinish: integer("lateFinish"),
    totalFloat: integer("totalFloat"),
    freeFloat: integer("freeFloat"),
    mustStartOn: timestamp("mustStartOn", { withTimezone: true }),
    finishNoLaterThan: timestamp("finishNoLaterThan", { withTimezone: true }),
    cpmCalculatedAt: timestamp("cpmCalculatedAt", { withTimezone: true }),
    versionId: integer("versionId").references(() => projectPlanVersions.id),
    sortOrder: integer("sortOrder").default(0).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("schedule_activities_project_external_idx").on(
      table.projectId,
      table.versionId,
      table.externalId
    ),
    check("schedule_activities_duration_positive", drizzleSql`"durationDays" > 0`),
    check("schedule_activities_physical_weight_positive", drizzleSql`"physicalWeight" is null or "physicalWeight" > 0`),
    check(
      "schedule_activities_three_point_positive",
      drizzleSql`("durationOptimisticDays" is null or "durationOptimisticDays" >= 1) and ("durationPessimisticDays" is null or "durationPessimisticDays" >= 1)`
    ),
    check(
      "schedule_activities_three_point_window",
      drizzleSql`"durationOptimisticDays" is null or "durationPessimisticDays" is null or ("durationOptimisticDays" <= "durationDays" and "durationDays" <= "durationPessimisticDays")`
    ),
    index("schedule_activities_project_idx").on(table.projectId),
    index("schedule_activities_plan_version_idx").on(table.versionId),
    index("schedule_activities_wbs_node_idx").on(table.wbsNodeId),
  ]
);

/** Relato temporal append-only por atividade; nunca representa medição física. */
export const activityScheduleUpdates = pgTable(
  "activity_schedule_updates",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId").notNull().references(() => projects.id),
    activityId: integer("activityId").notNull().references(() => scheduleActivities.id),
    versionId: integer("versionId").references(() => projectPlanVersions.id),
    positionDate: date("positionDate", { mode: "string" }).notNull(),
    status: varchar("status", { length: 24 }).notNull(),
    actualStartDate: date("actualStartDate", { mode: "string" }),
    actualFinishDate: date("actualFinishDate", { mode: "string" }),
    remainingDurationDays: integer("remainingDurationDays"),
    forecastFinishDate: date("forecastFinishDate", { mode: "string" }),
    note: text("note"),
    blockerReason: text("blockerReason"),
    evidenceRef: varchar("evidenceRef", { length: 500 }),
    supersedesId: integer("supersedesId").references(
      (): AnyPgColumn => activityScheduleUpdates.id
    ),
    authorUserId: integer("authorUserId").notNull().references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    check(
      "activity_schedule_updates_status_valid",
      drizzleSql`${table.status} in ('nao_iniciada', 'em_andamento', 'concluida', 'bloqueada', 'relato_invalidado')`
    ),
    check(
      "activity_schedule_updates_remaining_positive",
      drizzleSql`${table.remainingDurationDays} is null or ${table.remainingDurationDays} > 0`
    ),
    uniqueIndex("activity_schedule_updates_single_correction_idx")
      .on(table.supersedesId)
      .where(drizzleSql`${table.supersedesId} is not null`),
    index("activity_schedule_updates_project_activity_idx").on(
      table.projectId,
      table.activityId,
      table.positionDate
    ),
    index("activity_schedule_updates_version_idx").on(table.versionId),
  ]
);

export const dailyOperations = pgTable(
  "daily_operations",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    /** Chave gerada no cliente; impede retry/duplo toque de criar dois dias. */
    operationId: varchar("operationId", { length: 128 }).notNull(),
    projectId: integer("projectId").notNull().references(() => projects.id),
    activityId: integer("activityId").notNull().references(() => scheduleActivities.id),
    operationDate: date("operationDate", { mode: "string" }).notNull(),
    /** Assinatura do conteúdo; o mesmo operationId com outra data é erro, não nova entrada. */
    assinatura: varchar("assinatura", { length: 512 }).notNull(),
    productionEntryId: integer("productionEntryId").references(() => productionEntries.id),
    scheduleUpdateId: integer("scheduleUpdateId").references(() => activityScheduleUpdates.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("daily_operations_operation_id_uq").on(table.operationId),
    index("daily_operations_project_date_idx").on(table.projectId, table.operationDate),
  ]
);

export const wbsNodes = pgTable(
  "wbs_nodes",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    externalId: varchar("externalId", { length: 180 }),
    externalUid: varchar("externalUid", { length: 180 }),
    parentId: integer("parentId").references((): AnyPgColumn => wbsNodes.id, {
      onDelete: "restrict",
    }),
    code: varchar("code", { length: 32 }).notNull(),
    name: varchar("name", { length: 220 }).notNull(),
    description: text("description"),
    inclusions: text("inclusions"),
    exclusions: text("exclusions"),
    location: varchar("location", { length: 180 }),
    responsible: varchar("responsible", { length: 180 }),
    acceptanceCriteria: text("acceptanceCriteria"),
    decompositionBasis: varchar("decompositionBasis", { length: 32 }),
    scopeStatus: varchar("scopeStatus", { length: 24 }).default("rascunho").notNull(),
    level: integer("level").default(1).notNull(),
    nodeType: enumWbsNodesNodeType("nodeType")
      .default("pacote")
      .notNull(),
    unit: varchar("unit", { length: 32 }),
    plannedQuantity: numeric("plannedQuantity", { precision: 14, scale: 3 }),
    /**
     * Prazo lido no documento da obra (planilha, memorial, cronograma anexado).
     *
     * A EAP guarda unidade e quantidade; a duração pertence à atividade. Só que
     * o prazo já existe no documento que originou o pacote — e, sem um campo, ele
     * morria na extração e o engenheiro redigitava. Quando presente, a proposta
     * de atividades usa ESTE número, e não o índice provisório de produtividade.
     */
    plannedDurationDays: integer("plannedDurationDays"),
    versionId: integer("versionId").references(() => projectPlanVersions.id),
    sortOrder: integer("sortOrder").default(0).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("wbs_nodes_project_external_idx").on(
      table.projectId,
      table.versionId,
      table.externalId
    ),
    uniqueIndex("wbs_nodes_project_code_unique_idx").on(
      table.projectId,
      table.versionId,
      table.code
    ),
    index("wbs_nodes_project_idx").on(table.projectId),
    index("wbs_nodes_plan_version_idx").on(table.versionId),
  ]
);

export const scheduleDependencies = pgTable(
  "schedule_dependencies",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    externalId: varchar("externalId", { length: 180 }),
    predecessorId: integer("predecessorId")
      .notNull()
      .references(() => scheduleActivities.id),
    successorId: integer("successorId")
      .notNull()
      .references(() => scheduleActivities.id),
    type: enumScheduleDependenciesType("type").default("FS").notNull(),
    lag: integer("lag").default(0).notNull(),
    versionId: integer("versionId").references(() => projectPlanVersions.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("schedule_dependencies_project_external_idx").on(
      table.projectId,
      table.versionId,
      table.externalId
    ),
    index("schedule_dependencies_plan_version_idx").on(table.versionId),
  ]
);

export const planningResources = pgTable("planning_resources", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id),
  name: varchar("name", { length: 180 }).notNull(),
  resourceType: enumPlanningResourcesResourceType("resourceType").notNull(),
  unit: varchar("unit", { length: 32 }).notNull(),
  capacityPerDay: numeric("capacityPerDay", { precision: 14, scale: 3 }),
  costPerDay: numeric("costPerDay", { precision: 14, scale: 2 }),
  active: integer("active").default(1).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
});

export const activityResourceAllocations = pgTable(
  "activity_resource_allocations",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    activityId: integer("activityId").notNull(),
    resourceId: integer("resourceId").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).default("1").notNull(),
    productivity: numeric("productivity", { precision: 14, scale: 3 }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    // Nome explícito: o automático passa de 64 caracteres, e tanto o MySQL
    // quanto o PostgreSQL recusam um identificador longo. O limite é do SQL
    // padronizado, não do motor.
    foreignKey({ name: "act_res_alloc_activity_fk", columns: [table.activityId], foreignColumns: [scheduleActivities.id] }),
    foreignKey({ name: "act_res_alloc_resource_fk", columns: [table.resourceId], foreignColumns: [planningResources.id] }),
    uniqueIndex("activity_resource_unique_idx").on(table.activityId, table.resourceId),
    index("activity_resource_activity_idx").on(table.activityId),
  ]
);

export const scheduleBaselines = pgTable("schedule_baselines", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id),
  versionId: integer("versionId").references(() => projectPlanVersions.id),
  name: varchar("name", { length: 160 }).notNull(),
  status: enumScheduleBaselinesStatus("status").default("ativa").notNull(),
  createdBy: integer("createdBy").references(() => users.id),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("schedule_baselines_uma_ativa_por_obra_idx")
    .on(table.projectId).where(drizzleSql`${table.status} = 'ativa'`),
]);

export const scheduleBaselineItems = pgTable(
  "schedule_baseline_items",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    baselineId: integer("baselineId").notNull().references(() => scheduleBaselines.id),
    activityId: integer("activityId").notNull().references(() => scheduleActivities.id),
    startOffset: integer("startOffset").notNull(),
    durationDays: integer("durationDays").notNull(),
    earlyStart: integer("earlyStart"),
    earlyFinish: integer("earlyFinish"),
  },
  table => [
    uniqueIndex("schedule_baseline_activity_idx").on(table.baselineId, table.activityId),
    index("schedule_baseline_items_baseline_idx").on(table.baselineId),
  ]
);

export const productionFronts = pgTable("production_fronts", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  projectId: integer("projectId")
    .notNull()
    .references(() => projects.id),
  code: varchar("code", { length: 32 }).notNull(),
  name: varchar("name", { length: 180 }).notNull(),
  location: varchar("location", { length: 180 }),
  status: enumProductionFrontsStatus("status")
    .default("ativa")
    .notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
});

export const productionTeams = pgTable("production_teams", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  projectId: integer("projectId")
    .notNull()
    .references(() => projects.id),
  name: varchar("name", { length: 180 }).notNull(),
  trade: varchar("trade", { length: 120 }).notNull(),
  memberCount: integer("memberCount").default(0).notNull(),
  active: integer("active").default(1).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
});

export const productionUnits = pgTable("production_units", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  projectId: integer("projectId")
    .notNull()
    .references(() => projects.id),
  code: varchar("code", { length: 32 }).notNull(),
  name: varchar("name", { length: 180 }).notNull(),
  unitType: varchar("unitType", { length: 80 }).notNull(),
  sortOrder: integer("sortOrder").default(0).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Distribuição da ATIVIDADE por várias unidades físicas (LOB).
 * Cada parcela tem quantidade e datas próprias, sem duplicar o total da EAP.
 * Nunca altera o CPM nem a baseline. O registro fica preso à versão do plano.
 */
export const lobActivityLocations = pgTable("lob_activity_locations", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id),
  versionId: integer("versionId").notNull().references(() => projectPlanVersions.id),
  activityId: integer("activityId").notNull().references(() => scheduleActivities.id),
  unitId: integer("unitId").notNull().references(() => productionUnits.id),
  plannedQuantity: numeric("plannedQuantity", {precision:18,scale:3}).notNull(),
  startDate: varchar("startDate",{length:10}).notNull(),
  finishDate: varchar("finishDate",{length:10}).notNull(),
  createdAt: timestamp("createdAt",{withTimezone:true}).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt",{withTimezone:true}).defaultNow().notNull(),
}, table => [
  uniqueIndex("lob_activity_locations_unique_idx").on(table.activityId,table.unitId),
  index("lob_activity_locations_project_version_idx").on(table.projectId,table.versionId),
  index("lob_activity_locations_unit_idx").on(table.unitId),
  check("lob_locations_quantity_positive",drizzleSql`"plannedQuantity" > 0`),
  check("lob_locations_dates_ordered",drizzleSql`"startDate" <= "finishDate"`),
]);

export const productionEntries = pgTable("production_entries", {
  id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
  projectId: integer("projectId")
    .notNull()
    .references(() => projects.id),
  /**
   * Frente, equipe e unidade de produção, todas OPCIONAIS.
   *
   * Apontavam para `production_fronts`, `production_teams` e
   * `production_units`, e eram NOT NULL. Essas três tabelas são o organograma
   * de campo — frente de serviço, equipe nominal, unidade de produção — e
   * nenhuma obra gerada a partir do catálogo as tem: o catálogo gera EAP e
   * preço, não gente.
   *
   * O efeito era um sistema em que a obra não conseguia registrar produção. O
   * `% Real` da aba CRONOGRAMA é a soma de `production_entries` dividida pela
   * quantidade planejada, e sem lançamento o avanço real era zero por
   * construção — sem erro, sem aviso, só a coluna em 0%.
   *
   * A frente não se perde: ela é `schedule_activities.phase`, a coluna que a
   * grade do cronograma já mostra e que agrupa por etapa. Criar uma segunda
   * dimensão de frente seria duplicar o mesmo dado com dois nomes.
   *
   * Equipe e unidade continuam aqui, opcionais, para quando a Linha de Balanço
   * precisar balancear ritmo entre equipes.
   */
  frontId: integer("frontId").references(() => productionFronts.id),
  teamId: integer("teamId").references(() => productionTeams.id),
  unitId: integer("unitId").references(() => productionUnits.id),
  activityId: integer("activityId")
    .notNull()
    .references(() => scheduleActivities.id),
  productionDate: timestamp("productionDate", { withTimezone: true }).notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  measurementUnit: varchar("measurementUnit", { length: 32 }).notNull(),
  notes: text("notes"),
  status: enumProductionEntriesStatus("status")
    .default("rascunho")
    .notNull(),
  /**
   * Marcado como dado de EXEMPLO, não medido. Ver `schedule_activities.exemplo`.
   */
  exemplo: integer("exemplo").default(0).notNull(),
  createdBy: integer("createdBy").references(() => users.id),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
});

export const budgetVersions = pgTable(
  "budget_versions",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    name: varchar("name", { length: 160 }).notNull(),
    versionNumber: integer("versionNumber").notNull(),
    status: enumBudgetVersionsStatus("status")
      .default("rascunho")
      .notNull(),
    currency: varchar("currency", { length: 3 }).default("BRL").notNull(),
    notes: text("notes"),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("budget_versions_project_version_idx").on(
      table.projectId,
      table.versionNumber
    ),
    index("budget_versions_project_idx").on(table.projectId),
  ]
);

export const budgetItems = pgTable(
  "budget_items",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    budgetVersionId: integer("budgetVersionId")
      .notNull()
      .references(() => budgetVersions.id),
    wbsNodeId: integer("wbsNodeId").references(() => wbsNodes.id),
    code: varchar("code", { length: 48 }).notNull(),
    description: varchar("description", { length: 240 }).notNull(),
    unit: varchar("unit", { length: 32 }).notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unitPrice", { precision: 14, scale: 2 }).notNull(),
    /** Linha de serviço oficial de catálogo quando o import não fornece composição analítica. */
    officialPriceItemId: integer("officialPriceItemId").references(() => priceItems.id),
    compositionId: integer("compositionId"),
    compositionUnitCost: numeric("compositionUnitCost", { precision: 14, scale: 2 }),
    productivity: numeric("productivity", { precision: 14, scale: 3 }),
    plannedDurationDays: integer("plannedDurationDays"),
    source: varchar("source", { length: 80 }),
    quantityEvidence: text("quantityEvidence"),
    quantityEvidenceStatus: varchar("quantityEvidenceStatus", { length: 16 }).default("pendente").notNull(),
    referencePeriod: varchar("referencePeriod", { length: 20 }),
    compositionNote: text("compositionNote"),
    isPriceException: boolean("isPriceException").default(false).notNull(),
    sortOrder: integer("sortOrder").default(0).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("budget_items_version_code_idx").on(
      table.budgetVersionId,
      table.code
    ),
    index("budget_items_version_idx").on(table.budgetVersionId),
    index("budget_items_official_price_item_idx").on(table.officialPriceItemId),
  ]
);

/**
 * Custo real lançado na obra — a fonte do AC do Valor Ganho.
 *
 * O vínculo é OPCIONAL em cada ponta, e isso é decisão, não descuido:
 *
 *   - `activityId` preenchido: custo daquela atividade (o caso ideal, porque
 *     permite comparar custo com avanço físico);
 *   - `budgetItemId` preenchido: custo do item, típico de nota fiscal de
 *     material que atende várias atividades;
 *   - ambos nulos: custo da obra que não pertence a nenhum item (mobilização,
 *     canteiro). O EVM **não** joga isso no CPI — reporta em `acNaoAlocado`,
 *     senão um gasto administrativo grande "melhoraria" o índice sem que
 *     ninguém tivesse produzido nada.
 *
 * Quando as duas pontas estão preenchidas, o valor conta UMA vez, na atividade.
 */
export const costEntries = pgTable(
  "cost_entries",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    activityId: integer("activityId").references(() => scheduleActivities.id),
    budgetItemId: integer("budgetItemId").references(() => budgetItems.id),
    /** Fato gerador (nota, medição). `asOf` corta o AC por esta data. */
    competenceDate: timestamp("competenceDate", { withTimezone: true }).notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    category: enumCostEntriesCategory("category").default("material").notNull(),
    supplier: varchar("supplier", { length: 160 }),
    /** Nota fiscal, contrato, medição. Texto livre: não é chave. */
    document: varchar("document", { length: 64 }),
    notes: text("notes"),
    status: enumCostEntriesStatus("status").default("confirmado").notNull(),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("cost_entries_project_competence_idx").on(
      table.projectId,
      table.competenceDate
    ),
    index("cost_entries_activity_idx").on(table.activityId),
    index("cost_entries_item_idx").on(table.budgetItemId),
    // Custo zero ou negativo não é custo: é lançamento incompleto. Estorno se
    // faz com `status = 'cancelado'`, que preserva a linha e o motivo.
    check("cost_entries_amount_positive", drizzleSql`${table.amount} > 0`),
  ]
);

const enumPlanningConstraintsType = pgEnum("planning_constraints_type", [
  "material",
  "mao_de_obra",
  "equipamento",
  "projeto",
  "permissao",
  "frente_trabalho",
  "seguranca",
  "outro",
]);

const enumPlanningConstraintsStatus = pgEnum("planning_constraints_status", [
  "aberta",
  "em_andamento",
  "removida",
  "cancelada",
]);

const enumWeeklyCommitmentsStatus = pgEnum("weekly_commitments_status", [
  "planejado",
  "concluido",
  "nao_concluido",
  "cancelado",
]);

/**
 * Por que o compromisso NÃO foi cumprido.
 *
 * A lista é a do Last Planner, não uma taxonomia genérica: cada motivo aponta
 * para um setor que pode agir. "Outro" existe, mas é o último recurso — um PPC
 * em que quase tudo é "outro" não ensina nada e não muda nada.
 */
const enumWeeklyCommitmentsReason = pgEnum("weekly_commitments_reason", [
  "material",
  "mao_de_obra",
  "equipamento",
  "projeto",
  "permissao",
  "clima",
  "cliente",
  "fornecedor",
  "retrabalho",
  "frente_trabalho",
  "seguranca",
  "outro",
]);

/**
 * Restrição que impede uma atividade de ser executada.
 *
 * É a peça que separa "está no cronograma" de "está pronto para começar". Um
 * lookahead que só repete as barras do Gantt não serve para nada: a pergunta da
 * obra é *o que ainda trava esta frente*. Restrição aberta bloqueia; removida e
 * cancelada não.
 *
 * `neededBy` é o prazo de remoção — a data em que a restrição precisa estar
 * resolvida para a atividade não atrasar. Não é data de início da atividade.
 */
export const planningConstraints = pgTable(
  "planning_constraints",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    activityId: integer("activityId")
      .notNull()
      .references(() => scheduleActivities.id),
    type: enumPlanningConstraintsType("type").default("material").notNull(),
    description: varchar("description", { length: 400 }).notNull(),
    /** Quem tem de resolver — pessoa ou setor. Texto livre, não é FK. */
    responsible: varchar("responsible", { length: 160 }),
    neededBy: timestamp("neededBy", { withTimezone: true }),
    status: enumPlanningConstraintsStatus("status").default("aberta").notNull(),
    removedAt: timestamp("removedAt", { withTimezone: true }),
    removedBy: integer("removedBy").references(() => users.id),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("planning_constraints_project_status_idx").on(table.projectId, table.status),
    index("planning_constraints_activity_idx").on(table.activityId),
    // Restrição sem descrição é um botão apertado sem motivo. Não entra.
    check(
      "planning_constraints_description_not_blank",
      drizzleSql`length(btrim(${table.description})) > 0`
    ),
  ]
);

/**
 * Compromisso semanal — a unidade do PPC.
 *
 * "Comprometido" é diferente de "planejado": é aquilo que alguém da obra
 * assumiu entregar naquela semana. O PPC é a razão entre o que foi assumido e o
 * que foi cumprido, e só pode ser medido sobre os compromissos JÁ AVALIADOS
 * (`concluido` ou `nao_concluido`) — daí `pendentes` existir no relatório. Uma
 * semana em andamento com 10 compromissos e 2 avaliados tem PPC de 2, não de
 * 20%: zero por não ter acontecido ainda seria mentira, e 100% por enquanto
 * também.
 *
 * `weekStart` é sempre segunda-feira, garantido por CHECK: sem isso a mesma
 * semana entraria duas vezes no relatório com dois nomes.
 */
export const weeklyCommitments = pgTable(
  "weekly_commitments",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    activityId: integer("activityId")
      .notNull()
      .references(() => scheduleActivities.id),
    /** Equipe que assumiu o compromisso. Opcional para compatibilidade com lotes antigos. */
    teamId: integer("teamId").references(() => productionTeams.id),
    /** Frente que assumiu o compromisso. Opcional, para o mesmo motivo. */
    frontId: integer("frontId").references(() => productionFronts.id),
    weekStart: timestamp("weekStart", { withTimezone: true }).notNull(),
    /** Quanto se comprometeu entregar, na unidade da atividade. Opcional. */
    plannedQuantity: numeric("plannedQuantity", { precision: 14, scale: 3 }),
    /** Quanto foi entregue. Preenchido na avaliação da semana. */
    executedQuantity: numeric("executedQuantity", { precision: 14, scale: 3 }),
    responsible: varchar("responsible", { length: 160 }),
    status: enumWeeklyCommitmentsStatus("status").default("planejado").notNull(),
    reason: enumWeeklyCommitmentsReason("reason"),
    notes: text("notes"),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("weekly_commitments_project_week_idx").on(table.projectId, table.weekStart),
    index("weekly_commitments_activity_idx").on(table.activityId),
    // A mesma atividade/equipe/frente é comprometida uma vez por semana.
    // Sem equipe/frente, a chave usa 0 e não gera dois votos no PPC.
    uniqueIndex("weekly_commitments_scope_uq")
      .on(
        table.activityId,
        table.weekStart,
        drizzleSql`coalesce(${table.teamId}, 0)`,
        drizzleSql`coalesce(${table.frontId}, 0)`
      )
      .where(drizzleSql`${table.status} <> 'cancelado'`),
    check(
      "weekly_commitments_week_starts_monday",
      // `at time zone 'UTC'` é obrigatório: `extract` sobre `timestamptz` usa o
      // fuso da sessão, e uma segunda-feira 00:00 UTC vira domingo 21:00 em
      // São Paulo. Com o fuso fixado, a chave da semana é a mesma em qualquer
      // servidor.
      drizzleSql`extract(isodow from (${table.weekStart} at time zone 'UTC')) = 1`
    ),
    // Não cumprir sem dizer o motivo é justamente o que faz o indicador não
    // mudar nada. O banco recusa.
    check(
      "weekly_commitments_reason_required",
      drizzleSql`${table.status} <> 'nao_concluido' or ${table.reason} is not null`
    ),
    check(
      "weekly_commitments_executed_not_negative",
      drizzleSql`${table.executedQuantity} is null or ${table.executedQuantity} >= 0`
    ),
  ]
);

const enumMeasurementsStatus = pgEnum("measurements_status", [
  "rascunho",
  "em_aprovacao",
  "aprovada",
  "faturada",
  "paga",
  "cancelada",
]);

/**
 * Medição — o documento comercial que transforma serviço executado em receita.
 *
 * É o outro lado do Valor Ganho. O EVM diz quanto a obra *valeu* (EV); a
 * medição diz quanto a obra **cobra**. Os dois números não são iguais e não
 * devem ser: existe serviço executado que ainda não foi medido, existe medição
 * retida e existe medição aprovada que o cliente não pagou.
 *
 * Decisões que estão no modelo:
 *
 *   - `periodStart`/`periodEnd` são o PERÍODO medido, não a data do documento.
 *     Medição é acumulada por período; sem período não há como saber o que já
 *     foi cobrado.
 *   - `retentionPercent` fica na medição, não no item: retenção técnica é
 *     contratual e vale para o documento inteiro.
 *   - Os itens guardam **cópia** de descrição, unidade e preço unitário. Se o
 *     orçamento mudar depois, a medição já emitida não pode mudar junto — isso
 *     é documento assinado, não relatório.
 *   - `number` é sequencial por obra (índice único com `projectId`). Duas
 *     medições com o mesmo número é erro de digitação que quebra a conciliação
 *     com o financeiro.
 */
export const measurements = pgTable(
  "measurements",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    number: integer("number").notNull(),
    periodStart: timestamp("periodStart", { withTimezone: true }).notNull(),
    periodEnd: timestamp("periodEnd", { withTimezone: true }).notNull(),
    status: enumMeasurementsStatus("status").default("rascunho").notNull(),
    /** Retenção técnica, em %. 5 = 5% do valor bruto fica retido. */
    retentionPercent: numeric("retentionPercent", { precision: 5, scale: 2 })
      .default("0")
      .notNull(),
    notes: text("notes"),
    approvedAt: timestamp("approvedAt", { withTimezone: true }),
    invoicedAt: timestamp("invoicedAt", { withTimezone: true }),
    paidAt: timestamp("paidAt", { withTimezone: true }),
    approvedBy: integer("approvedBy").references(() => users.id),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("measurements_project_number_uq").on(table.projectId, table.number),
    index("measurements_project_period_idx").on(table.projectId, table.periodEnd),
    check(
      "measurements_period_ordered",
      drizzleSql`${table.periodEnd} > ${table.periodStart}`
    ),
    check(
      "measurements_retention_range",
      drizzleSql`${table.retentionPercent} >= 0 and ${table.retentionPercent} <= 100`
    ),
  ]
);

export const measurementItems = pgTable(
  "measurement_items",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    measurementId: integer("measurementId")
      .notNull()
      .references(() => measurements.id),
    budgetItemId: integer("budgetItemId")
      .notNull()
      .references(() => budgetItems.id),
    /** Cópia do item no momento da emissão (o orçamento pode mudar depois). */
    description: varchar("description", { length: 240 }).notNull(),
    unit: varchar("unit", { length: 32 }).notNull(),
    /** Quantidade medida NO PERÍODO, não acumulada. */
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unitPrice", { precision: 14, scale: 2 }).notNull(),
    /** `quantity * unitPrice`, gravado para o documento não depender de cálculo. */
    amount: numeric("amount", { precision: 16, scale: 2 }).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    // O mesmo item não aparece duas vezes na mesma medição: seria medir duas
    // vezes o mesmo serviço dentro do mesmo documento.
    uniqueIndex("measurement_items_measurement_item_uq").on(
      table.measurementId,
      table.budgetItemId
    ),
    index("measurement_items_measurement_idx").on(table.measurementId),
    check("measurement_items_quantity_positive", drizzleSql`${table.quantity} > 0`),
    check("measurement_items_amount_not_negative", drizzleSql`${table.amount} >= 0`),
  ]
);

export const priceCatalogs = pgTable(
  "price_catalogs",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    name: varchar("name", { length: 160 }).notNull(),
    sourceType: enumPriceCatalogsSourceType("sourceType")
      .notNull(),
    state: varchar("state", { length: 2 }),
    referencePeriod: varchar("referencePeriod", { length: 20 }).notNull(),
    status: enumPriceCatalogsStatus("status").default("ativo").notNull(),
    notes: text("notes"),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [index("price_catalogs_reference_idx").on(table.referencePeriod)]
);

export const priceItems = pgTable(
  "price_items",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    catalogId: integer("catalogId")
      .notNull()
      .references(() => priceCatalogs.id),
    code: varchar("code", { length: 64 }).notNull(),
    description: varchar("description", { length: 240 }).notNull(),
    unit: varchar("unit", { length: 32 }).notNull(),
    itemType: enumPriceItemsItemType("itemType")
      .notNull(),
    unitPrice: numeric("unitPrice", { precision: 14, scale: 2 }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("price_items_catalog_code_idx").on(table.catalogId, table.code),
    index("price_items_catalog_idx").on(table.catalogId),
  ]
);

export const serviceCompositions = pgTable(
  "service_compositions",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    code: varchar("code", { length: 64 }).notNull(),
    description: varchar("description", { length: 240 }).notNull(),
    unit: varchar("unit", { length: 32 }).notNull(),
    sourceCatalogId: integer("sourceCatalogId").references(() => priceCatalogs.id),
    referencePeriod: varchar("referencePeriod", { length: 20 }),
    status: enumServiceCompositionsStatus("status")
      .default("rascunho")
      .notNull(),
    createdBy: integer("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("service_compositions_code_idx").on(table.code),
    index("service_compositions_source_idx").on(table.sourceCatalogId),
  ]
);

export const compositionComponents = pgTable(
  "composition_components",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    compositionId: integer("compositionId")
      .notNull()
      .references(() => serviceCompositions.id),
    priceItemId: integer("priceItemId")
      .notNull()
      .references(() => priceItems.id),
    componentType: enumCompositionComponentsComponentType("componentType")
      .notNull(),
    coefficient: numeric("coefficient", { precision: 14, scale: 6 }).notNull(),
    unitPriceSnapshot: numeric("unitPriceSnapshot", { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("composition_components_unique_idx").on(
      table.compositionId,
      table.priceItemId
    ),
    index("composition_components_composition_idx").on(table.compositionId),
  ]
);

export const llmProviderSettings = pgTable("llm_provider_settings", {
  id: integer("id").primaryKey(),
  encryptedConfig: text("encryptedConfig").notNull(),
  updatedBy: integer("updatedBy").references(() => users.id),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
});

export const agentProjectStates = pgTable(
  "agent_project_states",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    stage: enumAgentProjectStatesStage("stage")
      .default("DESCRITIVO")
      .notNull(),
    activeSection: varchar("activeSection", { length: 40 })
      .default("portfolio")
      .notNull(),
    activeSubtab: varchar("activeSubtab", { length: 40 }),
    blockerCount: integer("blockerCount").default(0).notNull(),
    lastSummary: text("lastSummary"),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    uniqueIndex("agent_project_states_project_idx").on(table.projectId),
    index("agent_project_states_stage_idx").on(table.stage),
  ]
);

export const agentFindings = pgTable(
  "agent_findings",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    stage: varchar("stage", { length: 50 }).notNull(),
    classification: enumAgentFindingsClassification("classification").notNull(),
    entityType: varchar("entityType", { length: 50 }).notNull(),
    entityRef: varchar("entityRef", { length: 180 }),
    sourceJson: text("sourceJson").notNull(),
    originalValueJson: text("originalValueJson"),
    proposedValueJson: text("proposedValueJson"),
    description: text("description").notNull(),
    impact: text("impact"),
    confidence: enumAgentFindingsConfidence("confidence")
      .default("medium")
      .notNull(),
    status: enumAgentFindingsStatus("status")
      .default("open")
      .notNull(),
    resolvedAt: timestamp("resolvedAt", { withTimezone: true }),
    resolvedBy: integer("resolvedBy").references(() => users.id),
    resolutionNote: text("resolutionNote"),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("agent_findings_project_idx").on(table.projectId),
    index("agent_findings_project_status_idx").on(
      table.projectId,
      table.status
    ),
  ]
);

export const agentMemories = pgTable(
  "agent_memories",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId").references(() => projects.id),
    ownerUserId: integer("ownerUserId")
      .notNull()
      .references(() => users.id),
    scope: enumAgentMemoriesScope("scope").notNull(),
    category: varchar("category", { length: 80 }).notNull(),
    memoryKey: varchar("memoryKey", { length: 180 }).notNull(),
    valueJson: text("valueJson").notNull(),
    sourceType: varchar("sourceType", { length: 80 }).notNull(),
    sourceRef: varchar("sourceRef", { length: 180 }),
    confidence: enumAgentMemoriesConfidence("confidence")
      .default("medium")
      .notNull(),
    status: enumAgentMemoriesStatus("status")
      .default("proposed")
      .notNull(),
    approvedBy: integer("approvedBy").references(() => users.id),
    approvedAt: timestamp("approvedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("agent_memories_project_idx").on(table.projectId),
    index("agent_memories_owner_scope_idx").on(table.ownerUserId, table.scope),
    index("agent_memories_status_idx").on(table.status),
  ]
);

export const arquimedesCapabilities = pgTable(
  "arquimedes_capabilities",
  {
    id: varchar("id", { length: 120 }).primaryKey(),
    kind: varchar("kind", { length: 32 }).notNull(),
    name: varchar("name", { length: 180 }).notNull(),
    version: varchar("version", { length: 40 }).notNull(),
    domain: varchar("domain", { length: 120 }).notNull(),
    description: text("description").notNull(),
    status: varchar("status", { length: 24 }).default("available").notNull(),
    enabled: boolean("enabled").default(false).notNull(),
    removable: boolean("removable").default(true).notNull(),
    dependenciesJson: text("dependenciesJson").notNull().default("[]"),
    installedBy: integer("installedBy").references(() => users.id),
    installedAt: timestamp("installedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("arquimedes_capabilities_status_idx").on(table.status),
    index("arquimedes_capabilities_kind_idx").on(table.kind),
  ]
);

export const arquimedesCapabilityEvents = pgTable(
  "arquimedes_capability_events",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    capabilityId: varchar("capabilityId", { length: 120 })
      .notNull()
      .references(() => arquimedesCapabilities.id, { onDelete: "cascade" }),
    userId: integer("userId").references(() => users.id),
    action: varchar("action", { length: 40 }).notNull(),
    fromStatus: varchar("fromStatus", { length: 40 }),
    toStatus: varchar("toStatus", { length: 40 }),
    detail: text("detail"),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("arquimedes_capability_events_capability_idx").on(table.capabilityId, table.createdAt),
    index("arquimedes_capability_events_user_idx").on(table.userId, table.createdAt),
  ]
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    requestId: varchar("requestId", { length: 128 }).notNull().unique(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    userId: integer("userId")
      .notNull()
      .references(() => users.id),
    status: enumAgentRunsStatus("status")
      .default("executando")
      .notNull(),
    currentStep: varchar("currentStep", { length: 120 }),
    provider: varchar("provider", { length: 80 }),
    model: varchar("model", { length: 160 }),
    contextJson: text("contextJson").notNull(),
    resultJson: text("resultJson"),
    errorCode: varchar("errorCode", { length: 100 }),
    errorMessage: text("errorMessage"),
    iterations: integer("iterations").default(0).notNull(),
    startedAt: timestamp("startedAt", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finishedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("agent_runs_project_idx").on(table.projectId),
    index("agent_runs_user_idx").on(table.userId),
    index("agent_runs_status_idx").on(table.status),
  ]
);

export const agentRunEvents = pgTable(
  "agent_run_events",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    requestId: varchar("requestId", { length: 128 }).notNull(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    userId: integer("userId")
      .notNull()
      .references(() => users.id),
    eventType: varchar("eventType", { length: 80 }).notNull(),
    eventJson: text("eventJson").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("agent_run_events_request_idx").on(table.requestId),
    index("agent_run_events_project_idx").on(table.projectId),
    index("agent_run_events_user_idx").on(table.userId),
  ]
);

export const projectAuditEvents = pgTable(
  "project_audit_events",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    userId: integer("userId").references(() => users.id),
    action: varchar("action", { length: 64 }).notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("project_audit_events_project_idx").on(table.projectId, table.action),
  ]
);

export const workCalendars = pgTable(
  "work_calendars",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    name: varchar("name", { length: 180 }).notNull(),
    weekPattern: jsonb("weekPattern").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("work_calendars_projectId_idx").on(table.projectId),
    uniqueIndex("work_calendars_projectId_unique").on(table.projectId),
  ]
);

export const calendarExceptions = pgTable(
  "calendar_exceptions",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    calendarId: integer("calendarId")
      .notNull()
      .references(() => workCalendars.id),
    date: varchar("date", { length: 10 }).notNull(),
    type: enumCalendarExceptionsType("type").notNull(),
    name: varchar("name", { length: 180 }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("calendar_exceptions_calendarId_idx").on(table.calendarId),
    index("calendar_exceptions_date_idx").on(table.date),
  ]
);

/**
 * Registro de erros de servidor (5xx) para observabilidade minima.
 *
 * Nao substitui um Sentry: nao tem source map, breadcrumb nem agrupamento
 * sofisticado. Existe para responder tres perguntas que hoje ninguem responde
 * sem abrir o painel do Render: (1) o que quebrou, (2) onde quebrou e
 * (3) desde quando. O `fingerprint` agrupa ocorrencias iguais e e o que
 * permite alertar uma vez por janela em vez de uma vez por requisicao.
 */
export const errorEvents = pgTable(
  "error_events",
  {
    id: integer("id").generatedByDefaultAsIdentity().primaryKey(),
    fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
    origem: varchar("origem", { length: 16 }).notNull(),
    rota: varchar("rota", { length: 300 }).notNull(),
    metodo: varchar("metodo", { length: 10 }),
    status: integer("status").notNull(),
    codigo: varchar("codigo", { length: 80 }),
    mensagem: text("mensagem").notNull(),
    stack: text("stack"),
    userId: integer("userId"),
    commitSha: varchar("commitSha", { length: 40 }),
    createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    index("error_events_createdAt_idx").on(table.createdAt),
    index("error_events_fingerprint_createdAt_idx").on(
      table.fingerprint,
      table.createdAt
    ),
  ]
);

export type ErrorEvent = typeof errorEvents.$inferSelect;

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Project = typeof projects.$inferSelect;
export type ProjectDocument = typeof projectDocuments.$inferSelect;
export type InsertProjectDocument = typeof projectDocuments.$inferInsert;
export type InsertProject = typeof projects.$inferInsert;
export type ProjectMcpIntegration = typeof projectMcpIntegrations.$inferSelect;
export type InsertProjectMcpIntegration =
  typeof projectMcpIntegrations.$inferInsert;
export type McpMutationOperation = typeof mcpMutationOperations.$inferSelect;
export type InsertMcpMutationOperation =
  typeof mcpMutationOperations.$inferInsert;
export type McpHomologationRun = typeof mcpHomologationRuns.$inferSelect;
export type InsertMcpHomologationRun = typeof mcpHomologationRuns.$inferInsert;
export type ScheduleActivity = typeof scheduleActivities.$inferSelect;
export type WbsNode = typeof wbsNodes.$inferSelect;
export type ScheduleDependency = typeof scheduleDependencies.$inferSelect;
export type ProductionFront = typeof productionFronts.$inferSelect;
export type ProductionTeam = typeof productionTeams.$inferSelect;
export type ProductionUnit = typeof productionUnits.$inferSelect;
export type ProductionEntry = typeof productionEntries.$inferSelect;
export type LlmProviderSettings = typeof llmProviderSettings.$inferSelect;
export type AgentProjectState = typeof agentProjectStates.$inferSelect;
export type InsertAgentProjectState = typeof agentProjectStates.$inferInsert;
export type AgentDecision = typeof agentDecisions.$inferSelect;
export type InsertAgentDecision = typeof agentDecisions.$inferInsert;
export type AgentFinding = typeof agentFindings.$inferSelect;
export type InsertAgentFinding = typeof agentFindings.$inferInsert;
export type AgentMemory = typeof agentMemories.$inferSelect;
export type InsertAgentMemory = typeof agentMemories.$inferInsert;
export type ArquimedesCapability = typeof arquimedesCapabilities.$inferSelect;
export type ArquimedesCapabilityEvent = typeof arquimedesCapabilityEvents.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type InsertAgentRun = typeof agentRuns.$inferInsert;
export type AgentRunEvent = typeof agentRunEvents.$inferSelect;
export type InsertAgentRunEvent = typeof agentRunEvents.$inferInsert;
export type WorkCalendar = typeof workCalendars.$inferSelect;
export type InsertWorkCalendar = typeof workCalendars.$inferInsert;
export type CalendarException = typeof calendarExceptions.$inferSelect;
export type InsertCalendarException = typeof calendarExceptions.$inferInsert;
