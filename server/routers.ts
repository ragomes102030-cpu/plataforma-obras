import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createHash, randomUUID } from "node:crypto";
import { indexarAtividadesPorCodigo, mapearIdsPorCodigo, resolverAtividadeDaProducao } from "../shared/producao-vinculo";
import { isClearlyQaExampleNote } from "../shared/production-entries";
import { ACTIVITY_SCHEDULE_STATUSES, validarAtualizacaoDePrazo } from "../shared/activity-schedule-update";
import { calcularPrevisaoDePrazo } from "../shared/activity-schedule-forecast";
import { selectOperationalPlanning } from "../shared/operational-planning";
import { isPhysicalWeightQaEvidence, physicalWeightQaEvidence } from "../shared/physical-weight-qa";
import { z } from "zod";
import type { ArquimedesEapProposal, ArquimedesProjectContext } from "./agent/core/types";
import { parseEapProposal, proposeEapWithArquimedes } from "./agent/core/arquimedes";
import { GatewayArquimedesProvider } from "./agent/providers/gateway-provider";
import {
  projects,
  projectRisks,
  productionEntries,
  productionFronts,
  productionTeams,
  productionUnits,
  lobActivityLocations,
  mcpMutationOperations,
  mcpHomologationRuns,
  projectMcpIntegrations,
  projectAuditEvents,
  projectDocuments,
  agentProjectStates,
  agentDecisions,
  agentFindings,
  agentMemories,
  scheduleActivities,
  activityScheduleUpdates,
  dailyOperations,
  scheduleDependencies,
  wbsNodes,
  budgetVersions,
  budgetItems,
  costEntries,
  planningConstraints,
  weeklyCommitments,
  measurements,
  measurementItems,
  projectPlanVersions,
  priceCatalogs,
  priceItems,
  serviceCompositions,
  compositionComponents,
  planningResources,
  activityResourceAllocations,
  scheduleBaselines,
  scheduleBaselineItems,
  workCalendars,
  calendarExceptions,
  agentRuns,
  arquimedesCapabilities,
  users,
} from "../drizzle/schema";
import { COOKIE_NAME } from "@shared/const";
import { seinfraAdapter, lerPrimeiraAba, reconhecerPlanilhaSeinfra, consolidarRegistrosSeinfra } from "@shared/price-sources/seinfra";
import {
  exceedsPriceThreshold,
  findCandidates,
  normalizeForMatch,
  priceVariation,
  type ComparableRecord,
} from "@shared/price-sources/matching";
import { unitsCompatible } from "@shared/price-sources/reconciliation";
import { findBudgetApprovalBlockers } from "@shared/budget-readiness";
import { avaliarProntidaoObra } from "@shared/obra-readiness";
import { badRequest, conflict, forbidden, notFound } from "./_core/errors";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import {
  adminProcedure,
  isAdminUser,
  protectedProcedure,
  publicProcedure,
  router,
} from "./_core/trpc";
import { getDb } from "./db";
import { ENV } from "./_core/env";
import { McpClient } from "./integrations/mcp-client";
import { auditApprovedSnapshot, type ApprovedSnapshot } from "./integrations/approved-plan-audit";
import { buildAgentProjectContext } from "./agent/context-builder";
import {
  filterAgentRunsByConversation,
  LEGACY_AGENT_CONVERSATION_ID,
  mergeAgentConversations,
  mergePersistedWithIncoming,
} from "./agent-history";
import { localDatabaseEvidenceSource } from "./construction/local-database-source";
import { EvidenceSourceRouter } from "./construction/evidence-router";
import { ConstructionMcpEvidenceSource } from "./construction/mcp-evidence-source";
import { validateEap, validateWbsCostCoverage, validateAndNormalizeEapProposal, eapNodeCanHaveChildren } from "./construction/eap-validator";
import {
  getEapApprovalBlockers,
  getEapBaselineBlockers,
  normalizeEapDictionaryFields,
  validateEapForApproval,
  validateEapForBaseline,
} from "./construction/eap-approval-validator";
import { validateDependencies } from "./construction/dependency-validator";
import { validarCoerenciaEngenharia, RESUMO_COERENCIA_VAZIO } from "./construction/coerencia-engenharia";
import type {
  ScheduleEvidenceActivity,
  ScheduleEvidenceDependency,
} from "./construction/domain-types";
import { isTerminalEapNode, nomeDaFasePai, normalizePlanningDecimal, resolveActivityDuration } from "./construction/activity-planning";
import { sameEapContent } from "./construction/eap-content";
import { buildInitialEapProposal, preencherQuantidadesDaProposta } from "./construction/eap-proposal";
import { semearEapDoCatalogo } from "./construction/eap-seeder";
import { applyEapProposalToDraft, eapProposalInput } from "./construction/eap-proposal-apply";
import { planejarRegistroDoDia, registrarDiaInput, assinaturaRegistroDoDia } from "./construction/registro-do-dia";
import { validarQuantidadeDoDia } from "../shared/registro-quantidade";
import { validarUnidadeDoPlano } from "../shared/unidade-do-plano";
import { analisarRitmoDaEquipe } from "../shared/lob-ritmo";
import { auditarIntegridadeDoPlano as avaliarIntegridade } from "../shared/integridade-do-plano";
import { avaliarCpmGantt } from "../shared/gantt-cpm-validade";
import { ehRecusa, extrairDeDocumento } from "./construction/extrator-documento";
import { propostaDaExtracao } from "../shared/extracao-planta";
import { duracaoProvisoria, produtividadeProvisoriaDoServico } from "../shared/produtividade-provisoria";
import { esforcoProvisorioDoServico, esforcoPorDuracao, memoriaDoPeso, memoriaDoPesoPorDuracao, pesosProporcionaisAoEsforco, HH_POR_DIA_PESO_POR_DURACAO } from "../shared/peso-fisico-provisorio";
import { validarBaseDoPeso } from "../shared/base-do-peso";
import { buildEapResolutionPlan } from "./construction/eap-resolution-engine";
import { resolveWbsNodeInVersion } from "./construction/versioned-wbs";

/**
 * Extensões aceitas em Documentos da obra.
 *
 * O arquivo vai para dentro do banco (`project_documents.content` é bytea), então
 * a lista é curta de propósito. Não é lista de "tudo que a obra tem": é lista do
 * que a obra precisa anexar para o Arquimedes ler depois.
 */
const EXTENSOES_DE_DOCUMENTO = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "txt",
  "md",
  "csv",
  "png",
  "jpg",
  // Desenho do CAD: o DXF é lido de verdade (camadas, blocos, áreas). O DWG é
  // aceito para arquivo, mas a extração pede o DXF exportado.
  "dxf",
  "dwg",
]);

function validarUnidadeDaProducao(unidadeRegistrada: string, unidadePlanejada: string | null | undefined) {
  const planejada = unidadePlanejada?.trim();
  if (!planejada) throw badRequest("Defina a unidade planejada da atividade antes de lançar ou confirmar produção.");
  if (!unitsCompatible(unidadeRegistrada, planejada)) {
    throw badRequest(`A unidade registrada (${unidadeRegistrada}) deve corresponder à unidade planejada da atividade (${planejada}).`);
  }
}

async function obterUnidadePlanejadaAtualDaProducao(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  activityId: number,
) {
  const [origem] = await db
    .select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId, wbsCode: scheduleActivities.wbsCode, unit: scheduleActivities.unit })
    .from(scheduleActivities)
    .where(and(eq(scheduleActivities.projectId, projectId), eq(scheduleActivities.id, activityId)))
    .limit(1);
  if (!origem) throw badRequest("A atividade do lançamento não pertence a esta obra.");
  const versaoAtual = await getCurrentPlanVersion(projectId);
  if (ehDaVersaoAtual(origem, versaoAtual?.id ?? null)) return origem.unit;
  const escopoAtual = versaoAtual ? eq(scheduleActivities.versionId, versaoAtual.id) : isNull(scheduleActivities.versionId);
  const atuais = await db
    .select({ id: scheduleActivities.id, unit: scheduleActivities.unit })
    .from(scheduleActivities)
    .where(and(
      eq(scheduleActivities.projectId, projectId),
      eq(scheduleActivities.wbsCode, origem.wbsCode),
      escopoAtual,
    ));
  if (atuais.length !== 1) throw badRequest("Não foi possível identificar uma única atividade atual para este lançamento.");
  return atuais[0]?.unit;
}

async function requireApprovedEapVersion(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
) {
  const [approved] = await db
    .select({ id: projectPlanVersions.id, versionNumber: projectPlanVersions.versionNumber })
    .from(projectPlanVersions)
    .where(and(eq(projectPlanVersions.projectId, projectId), eq(projectPlanVersions.status, "approved")))
    .orderBy(desc(projectPlanVersions.versionNumber))
    .limit(1);
  if (!approved) throw badRequest("A EAP precisa estar aprovada antes de gerar atividades.");

  const nodes = await db
    .select()
    .from(wbsNodes)
    .where(and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.versionId, approved.id)));
  const validation = validateEap(nodes);
  if (!validation.valid) {
    throw badRequest("A EAP aprovada possui inconsistências estruturais e não pode originar atividades.");
  }
  return approved;
}

import { calculateDeterministicCpm } from "./construction/cpm-calculator";
import { simulateScheduleRisk } from "./construction/monte-carlo-service";
import { resumirCobertura, sugerirVinculos } from "./construction/conciliacao";
import type { AtividadeConciliacao, ItemOrcamento } from "./construction/conciliacao";
import { persistCpmResult } from "./construction/cpm-persister";
import { coletarDadosEvms } from "./construction/evm-dados";
import { coletarDadosLookahead } from "./construction/lookahead-dados";
import { alocarProducaoNaVersaoAtual, coletarLancamentosExecutados } from "./construction/grade-dados";
import { computeLookahead, segundaFeira } from "./construction/lookahead";
import { computeEvm } from "./construction/evm";
import { consolidateControlProgress } from "./construction/control-summary";
import { coletarDadosMedicao } from "./financeiro/medicao-dados";
import {
  calcularMedicao,
  periodosSobrepostos,
  podeTransicionar,
  validarPeriodo,
  type MedicaoStatus,
} from "./financeiro/medicao";
import { coletarDadosDesembolso } from "./financeiro/desembolso-dados";
import { computeDesembolso } from "./financeiro/desembolso";
import { gradeDoCronograma, agregadoDoCronograma } from "@shared/cronograma-colunas";
import { compararComBaseline } from "@shared/desvios-baseline";
import { cpmResultadoAusente, deslocamentoEmDiasUteis, duracaoEmDiasUteis, fimDoPlanoEmDias, planejadoNoDia } from "@shared/posicao-no-plano";
import { templateDaEap, type TemplateEapNode } from "@shared/eap-templates";
import { escaparCuringaLike } from "@shared/busca";
import {
  classificarLancamento,
  dataCivilDaProducao,
  ehDataFutura,
  ehDaVersaoAtual,
  recalcularAvancoReal,
} from "./producao-progresso";
import {
  carregarCalendarioDaObra,
  carregarCalendarioDoPeriodo,
  estenderCalendarioAteIndice,
  hojeNoBrasil,
  idDoCalendarioDaObra,
  isoToLocalDate,
  localIso,
  removerExcecaoDoCalendario,
  salvarCalendarioDaObra,
  salvarExcecaoDoCalendario,
  semearCalendarioPadrao,
} from "./construction/calendario-obra";
import { dateAt, indexOf as calendarIndexOf, isWorkingDay, nextWorkingDay } from "../shared/work-calendar";
import { congelarDatasBaseline, lerDatasCapturadasBaseline } from "../shared/baseline-dates";
import {
  allowedSourcesFor,
  canTransitionFinding,
} from "./construction/finding-lifecycle";
import { deriveProjectProgress } from "./construction/project-progress";
import { derivePlanningEvidence } from "./construction/planning-evidence";
import {
  getAgentExecutionStatus,
  listAgentRuns,
  recoverStaleAgentRuns,
  startAgentExecution,
} from "./agent-execution";
import {
  listArquimedesMemories,
  setArquimedesMemoryStatus,
} from "./agent/memory";
import { getPublicLlmSettings, saveStoredLlmProviders } from "./llm-settings";
import { invalidateStoredProviderCache } from "./llm-provider-gateway";
import {
  callControlledMcpTool,
  callReadOnlyMcpTool,
  createProjectConstructionMcpClients,
  validateProjectMcpEndpoint,
  CONTROLLED_MUTATION_POLICY,
  MCP_TOOL_POLICY,
  getConstructionMcpStatus,
  toCentralCommandMcpDomains,
  PROJECT_SCOPED_READ_ONLY_TOOLS,
  runConstructionMcpHomologation,
} from "./integrations/construction-mcps";
import {
  buildPhase7ImportPlan,
  type Phase7ImportPlan,
} from "./integrations/phase7-import";
import {
  COORDINATOR_STAGES,
  nextCoordinatorStage,
} from "../shared/construction-stages";
import {
  describeStageGate,
  evaluateStageTransition,
} from "./construction/stage-gates";
import {
  approveCurrentPlanVersion,
  ensureWritablePlanVersion,
  getCurrentPlanVersion,
  listPlanVersionDetails,
} from "./construction/plan-versions"; import { listarBaselinesComMotivo } from "./construction/baseline-motivos";
import { revincularProducaoAVersao } from "./construction/revinculo-producao";
import { decidirEdicaoDaAtividade } from "./construction/edicao-em-vigor";
import { redeDePrecedencia, validarCoberturaDaRede } from "../shared/sequenciamento";

/** TTL cache para queries pesadas (catálogo SEINFRA ~11k itens, reconcile ~29s). */
const queryCache = new Map<string, { at: number; value: unknown }>();
const QUERY_CACHE_TTL_MS = 30_000;

function cacheGet<T>(key: string): T | undefined {
  const hit = queryCache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > QUERY_CACHE_TTL_MS) {
    queryCache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function cacheSet(key: string, value: unknown): void {
  queryCache.set(key, { at: Date.now(), value });
}

function cacheClearPrefix(prefix: string): void {
  for (const key of queryCache.keys()) {
    if (key.startsWith(prefix)) queryCache.delete(key);
  }
}

async function markCpmStaleForVersion(
  db: any,
  projectId: number,
  versionId: number
) {
  // P6/MS Project principle: a change to activity data or relationships invalidates
  // the stored schedule result until the network is scheduled again. Keep the last
  // cpmCalculatedAt for auditability, but clear derived CPM fields; the updatedAt
  // trigger then makes the stored result explicitly stale.
  await db
    .update(scheduleActivities)
    .set({
      critical: 0,
      earlyStart: null,
      earlyFinish: null,
      lateStart: null,
      lateFinish: null,
      totalFloat: null,
      freeFloat: null,
    })
    .where(
      and(
        eq(scheduleActivities.projectId, projectId),
        eq(scheduleActivities.versionId, versionId)
      )
    );
  await db.update(projects).set({ plannedFinish: null, updatedAt: new Date() }).where(eq(projects.id, projectId));
}

const TIPOS_REPLANEJAMENTO = [
  "nova_previsao",
  "quantidade",
  "restricao",
  "duracao",
  "reordenacao",
] as const;

type TipoReplanejamento = (typeof TIPOS_REPLANEJAMENTO)[number];

type ContextoReplanejamento = {
  commitment: {
    id: number;
    activityId: number;
    weekStart: Date;
    plannedQuantity: string | null;
    executedQuantity: string | null;
    status: "planejado" | "concluido" | "nao_concluido" | "cancelado";
    reason: string | null;
    teamId: number | null;
    frontId: number | null;
    responsible: string | null;
  } | null;
  activity: {
    id: number;
    wbsCode: string | null;
    name: string;
    durationDays: number | null;
    startOffset: number | null;
    earlyStart: number | null;
    earlyFinish: number | null;
    plannedQuantity: string | null;
    exemplo: number | null;
  } | null;
};

type PropostaReplanejamentoNormalizada =
  | { tipo: "nova_previsao"; semanaAlvo: string; plannedQuantity: number }
  | { tipo: "quantidade"; plannedQuantity: number }
  | {
      tipo: "restricao";
      constraint: {
        type: string;
        description: string;
        responsible: string | null;
        neededBy: string | null;
      };
    }
  | { tipo: "duracao"; durationDays: number }
  | { tipo: "reordenacao"; startOffset: number; durationDays?: number };

function isoDia(valor: Date | null | undefined): string | null {
  return valor ? new Date(valor).toISOString().slice(0, 10) : null;
}

function numeroObrigatorio(valor: unknown, campo: string, min = 0): number {
  const numero = typeof valor === "number" ? valor : Number(valor);
  if (!Number.isFinite(numero) || numero < min) {
    throw badRequest(`Informe ${campo} com um número maior ou igual a ${min}.`);
  }
  return numero;
}

function inteiroObrigatorio(valor: unknown, campo: string, min: number, max: number): number {
  const numero = typeof valor === "number" ? valor : Number(valor);
  if (!Number.isInteger(numero) || numero < min || numero > max) {
    throw badRequest(`${campo} deve ser um inteiro entre ${min} e ${max}.`);
  }
  return numero;
}

function normalizarPropostaReplanejamento(
  tipo: TipoReplanejamento,
  proposta: Record<string, unknown>,
  commitment: ContextoReplanejamento["commitment"],
  activity: ContextoReplanejamento["activity"]
): PropostaReplanejamentoNormalizada {
  if (tipo === "nova_previsao") {
    const semanaAlvo = segundaFeira(String(proposta.semanaAlvo ?? ""));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(semanaAlvo)) {
      throw badRequest("Informe a semana da nova previsão em AAAA-MM-DD.");
    }
    const plannedQuantity = numeroObrigatorio(proposta.plannedQuantity, "quantidade da nova previsão", 0.001);
    return { tipo, semanaAlvo, plannedQuantity: Number(plannedQuantity.toFixed(3)) };
  }

  if (tipo === "quantidade") {
    if (!commitment) throw badRequest("Informe o compromisso a replanejar.");
    const plannedQuantity = numeroObrigatorio(proposta.plannedQuantity, "nova quantidade", 0.001);
    return { tipo, plannedQuantity: Number(plannedQuantity.toFixed(3)) };
  }

  if (tipo === "restricao") {
    const bruto = proposta.constraint;
    if (!bruto || typeof bruto !== "object") {
      throw badRequest("Informe a restrição (tipo, descrição e responsável).");
    }
    const constraint = bruto as Record<string, unknown>;
    const type = String(constraint.type ?? "material");
    if (
      ![
        "material",
        "mao_de_obra",
        "equipamento",
        "projeto",
        "permissao",
        "frente_trabalho",
        "seguranca",
        "outro",
      ].includes(type)
    ) {
      throw badRequest("Tipo de restrição inválido.");
    }
    const description = String(constraint.description ?? "").trim();
    if (description.length < 3 || description.length > 400) {
      throw badRequest("Descreva a restrição com entre 3 e 400 caracteres.");
    }
    const responsible = constraint.responsible == null ? null : String(constraint.responsible).trim().slice(0, 160) || null;
    const neededBy = constraint.neededBy == null ? null : String(constraint.neededBy);
    if (neededBy && !/^\d{4}-\d{2}-\d{2}$/.test(neededBy)) {
      throw badRequest("Prazo da restrição em AAAA-MM-DD.");
    }
    return {
      tipo,
      constraint: { type, description, responsible, neededBy },
    };
  }

  if (tipo === "duracao") {
    if (!activity) throw badRequest("Informe a atividade a replanejar.");
    const durationDays = inteiroObrigatorio(proposta.durationDays, "nova duração", 1, 3650);
    return { tipo, durationDays };
  }

  // reordenacao
  if (!activity) throw badRequest("Informe a atividade a replanejar.");
  const startOffset = inteiroObrigatorio(proposta.startOffset, "novo início (offset em dias úteis)", 0, 36500);
  const durationDays =
    proposta.durationDays == null
      ? undefined
      : inteiroObrigatorio(proposta.durationDays, "nova duração", 1, 3650);
  return { tipo, startOffset, durationDays };
}

async function carregarContextoReplanejamento(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  commitmentId: number | undefined,
  activityId: number | undefined
): Promise<ContextoReplanejamento> {
  let commitment = null;
  if (commitmentId != null) {
    const [linha] = await db
      .select({
        id: weeklyCommitments.id,
        activityId: weeklyCommitments.activityId,
        weekStart: weeklyCommitments.weekStart,
        plannedQuantity: weeklyCommitments.plannedQuantity,
        executedQuantity: weeklyCommitments.executedQuantity,
        status: weeklyCommitments.status,
        reason: weeklyCommitments.reason,
        teamId: weeklyCommitments.teamId,
        frontId: weeklyCommitments.frontId,
        responsible: weeklyCommitments.responsible,
      })
      .from(weeklyCommitments)
      .where(and(eq(weeklyCommitments.id, commitmentId), eq(weeklyCommitments.projectId, projectId)))
      .limit(1);
    if (!linha) throw notFound("Compromisso não encontrado.");
    commitment = linha;
    activityId = linha.activityId;
  }
  if (activityId == null) throw badRequest("Informe o compromisso ou a atividade a replanejar.");
  const [atividade] = await db
    .select({
      id: scheduleActivities.id,
      wbsCode: scheduleActivities.wbsCode,
      name: scheduleActivities.name,
      durationDays: scheduleActivities.durationDays,
      startOffset: scheduleActivities.startOffset,
      earlyStart: scheduleActivities.earlyStart,
      earlyFinish: scheduleActivities.earlyFinish,
      plannedQuantity: scheduleActivities.plannedQuantity,
      exemplo: scheduleActivities.exemplo,
    })
    .from(scheduleActivities)
    .where(and(eq(scheduleActivities.id, activityId), eq(scheduleActivities.projectId, projectId)))
    .limit(1);
  if (!atividade) throw badRequest("Atividade não pertence a esta obra.");
  if (Number(atividade.exemplo ?? 0) === 1) {
    throw badRequest("Atividade de demonstração não pode ser replanejada.");
  }
  return { commitment, activity: atividade };
}

function baseReplanejamento(contexto: ContextoReplanejamento) {
  return {
    commitment: contexto.commitment
      ? {
          id: contexto.commitment.id,
          activityId: contexto.commitment.activityId,
          weekStart: isoDia(contexto.commitment.weekStart),
          plannedQuantity: contexto.commitment.plannedQuantity
            ? Number(contexto.commitment.plannedQuantity)
            : null,
          executedQuantity: contexto.commitment.executedQuantity
            ? Number(contexto.commitment.executedQuantity)
            : null,
          status: contexto.commitment.status,
          reason: contexto.commitment.reason,
          teamId: contexto.commitment.teamId,
          frontId: contexto.commitment.frontId,
          responsible: contexto.commitment.responsible,
        }
      : null,
    activity: contexto.activity
      ? {
          id: contexto.activity.id,
          wbsCode: contexto.activity.wbsCode,
          name: contexto.activity.name,
          durationDays: contexto.activity.durationDays,
          startOffset: contexto.activity.startOffset,
          plannedQuantity: contexto.activity.plannedQuantity
            ? Number(contexto.activity.plannedQuantity)
            : null,
        }
      : null,
  };
}

async function preverReplanejamento(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  contexto: ContextoReplanejamento,
  proposta: PropostaReplanejamentoNormalizada
): Promise<Record<string, unknown>> {
  const hoje = hojeNoBrasil();
  const versionId = await getCurrentPlanVersionId(db, projectId);
  const dados = await coletarDadosLookahead(db, projectId, hoje, hoje, versionId);
  const lookahead = computeLookahead(dados.input);
  const compromissoNaSemana = contexto.commitment
    ? lookahead.semanas
        .flatMap(semana => semana.compromissos.map(c => ({ semana, c })))
        .find(item => item.c.id === contexto.commitment?.id) ?? null
    : null;

  switch (proposta.tipo) {
    case "nova_previsao": {
      const alvo = lookahead.semanas.find(semana => semana.inicio === proposta.semanaAlvo);
      return {
        tipo: proposta.tipo,
        semanaAlvo: proposta.semanaAlvo,
        compromissosAntes: alvo?.compromissos.length ?? null,
        compromissosDepois: alvo ? alvo.compromissos.length + 1 : null,
        pendentesAntes: alvo?.pendentes ?? null,
        pendentesDepois: alvo ? alvo.pendentes + 1 : null,
        ppcAnterior: alvo?.ppc ?? null,
        ppcDepois: alvo?.ppc ?? null,
        foraDaJanela: !alvo,
        nota: "Nova previsão cria um novo compromisso na semana alvo; a semana avaliada não é reaberta.",
      };
    }
    case "quantidade": {
      if (!compromissoNaSemana) {
        return { tipo: proposta.tipo, foraDaJanela: true, nota: "Compromisso fora da janela de 4 semanas." };
      }
      const { semana, c } = compromissoNaSemana;
      const planejadaAntes = semana.compromissos.reduce(
        (soma, item) => soma + (item.plannedQuantity ?? 0),
        0
      );
      const executada = semana.compromissos.reduce(
        (soma, item) => soma + (item.executedQuantity ?? 0),
        0
      );
      const planejadaDepois =
        planejadaAntes - (c.plannedQuantity ?? 0) + proposta.plannedQuantity;
      const ppcDepois =
        planejadaDepois > 0 ? Math.round((executada / planejadaDepois) * 1000) / 10 : null;
      return {
        tipo: proposta.tipo,
        planoAnterior: c.plannedQuantity,
        planoDepois: proposta.plannedQuantity,
        executado: c.executedQuantity,
        ppcQuantidadeAnterior: semana.ppcQuantidade,
        ppcQuantidadeDepois: ppcDepois,
        semana: semana.inicio,
      };
    }
    case "restricao": {
      if (!contexto.activity) throw badRequest("Atividade não encontrada.");
      const restricoesAntes = dados.restricoesAbertas.filter(
        item => item.activityId === contexto.activity!.id
      ).length;
      const semanasAfetadas = lookahead.semanas.filter(semana =>
        semana.atividades.some(item => item.id === contexto.activity!.id)
      ).length;
      return {
        tipo: proposta.tipo,
        atividade: {
          id: contexto.activity.id,
          wbsCode: contexto.activity.wbsCode,
          name: contexto.activity.name,
        },
        restricoesAntes,
        restricoesDepois: restricoesAntes + 1,
        semanasAfetadas,
        bloqueadasAntes: lookahead.totalBloqueadas,
        bloqueadasDepois: lookahead.totalBloqueadas + semanasAfetadas,
        nota: "A restrição bloqueia a atividade nas semanas em que ela aparece.",
      };
    }
    case "duracao":
    case "reordenacao": {
      if (!contexto.activity) throw badRequest("Atividade não encontrada.");
      return {
        tipo: proposta.tipo,
        atividade: {
          id: contexto.activity.id,
          wbsCode: contexto.activity.wbsCode,
          name: contexto.activity.name,
        },
        duracaoAnterior: contexto.activity.durationDays,
        duracaoDepois:
          proposta.tipo === "duracao"
            ? proposta.durationDays
            : contexto.activity.durationDays,
        startOffsetAnterior: contexto.activity.startOffset,
        startOffsetDepois:
          proposta.tipo === "reordenacao"
            ? proposta.startOffset
            : contexto.activity.startOffset,
        cpmDesatualizado: true,
        nota: "Duração/início alteram a atividade; o CPM precisa ser recalculado para sucessores, folga e caminho crítico.",
      };
    }
  }
}

const demoProjects = [
  {
    id: 1,
    ownerUserId: null,
    code: "ED-22",
    name: "Edifício Residencial 22 Pavimentos",
    location: "São Paulo, SP",
    status: "Em execução" as const,
    progress: 38,
    plannedStart: new Date("2026-10-01T00:00:00Z"),
    plannedFinish: new Date("2027-03-27T00:00:00Z"),
    baseReferencia: "SEINFRA" as const,
    baseReferenciaRef: "SEINFRA 09/2026",
    createdAt: new Date("2026-09-19T00:00:00Z"),
    updatedAt: new Date("2026-09-19T00:00:00Z"),
  },
  {
    id: 2,
    ownerUserId: null,
    code: "TR-08",
    name: "Torre Residencial Parque Norte",
    location: "Campinas, SP",
    status: "Planejamento" as const,
    progress: 12,
    plannedStart: new Date("2027-01-11T00:00:00Z"),
    plannedFinish: new Date("2027-11-19T00:00:00Z"),
    createdAt: new Date("2026-09-18T00:00:00Z"),
    updatedAt: new Date("2026-09-18T00:00:00Z"),
  },
];

const demoActivities = [
  ["1.1", "Mobilização e canteiro", "Preparação", 0, 14, 100, "Concluído", 0],
  ["1.2", "Fundação e contenções", "Estrutura", 10, 28, 82, "Em andamento", 1],
  [
    "1.3",
    "Estrutura dos pavimentos 01–22",
    "Estrutura",
    38,
    178,
    44,
    "Em andamento",
    1,
  ],
  [
    "1.4",
    "Alvenaria dos pavimentos 01–22",
    "Vedação",
    70,
    146,
    29,
    "Em andamento",
    0,
  ],
  [
    "1.5",
    "Instalações prediais",
    "Instalações",
    102,
    121,
    18,
    "Em andamento",
    0,
  ],
  [
    "1.6",
    "Acabamentos e áreas comuns",
    "Acabamentos",
    148,
    82,
    5,
    "Não iniciado",
    0,
  ],
  [
    "1.7",
    "Comissionamento e entrega",
    "Entrega",
    208,
    12,
    0,
    "Não iniciado",
    0,
  ],
].map((item, index) => ({
  id: index + 1,
  projectId: 1,
  wbsCode: item[0] as string,
  name: item[1] as string,
  phase: item[2] as string,
  startOffset: item[3] as number,
  durationDays: item[4] as number,
  progress: item[5] as number,
  status: item[6] as string,
  critical: item[7] as number,
  sortOrder: index,
  createdAt: new Date("2026-09-19T00:00:00Z"),
  updatedAt: new Date("2026-09-19T00:00:00Z"),
}));

const starterWbs = [
  ["1", "Serviços preliminares", 1, "grupo"],
  ["1.1", "Canteiro e mobilização", 2, "pacote"],
  ["2", "Fundação e contenções", 1, "grupo"],
  ["2.1", "Escavação e contenção", 2, "pacote"],
  ["3", "Estrutura", 1, "grupo"],
  ["3.1", "Estrutura dos pavimentos", 2, "pacote"],
  ["4", "Vedação e instalações", 1, "grupo"],
  ["4.1", "Alvenaria", 2, "pacote"],
  ["4.2", "Instalações prediais", 2, "pacote"],
  ["5", "Acabamentos e entrega", 1, "grupo"],
  ["5.1", "Acabamentos e áreas comuns", 2, "pacote"],
  ["5.2", "Comissionamento e entrega", 2, "pacote"],
] as const;

const starterActivities = [
  ["1.1", "Mobilização e canteiro", "Preparação", 0, 14],
  ["2.1", "Fundação e contenções", "Estrutura", 14, 28],
  ["3.1", "Estrutura dos pavimentos", "Estrutura", 42, 178],
  ["4.1", "Alvenaria dos pavimentos", "Vedação", 80, 146],
  ["4.2", "Instalações prediais", "Instalações", 100, 121],
  ["5.1", "Acabamentos e áreas comuns", "Acabamentos", 150, 82],
  ["5.2", "Comissionamento e entrega", "Entrega", 232, 12],
] as const;

const starterFronts = [
  ["F-01", "Estrutura", "Pavimentos 01–22"],
  ["F-02", "Vedação", "Pavimentos 01–22"],
  ["F-03", "Instalações", "Pavimentos 01–22"],
] as const;

const starterTeams = [
  ["Equipe estrutura", "Estrutura", 8],
  ["Equipe alvenaria", "Vedação", 6],
  ["Equipe instalações", "Instalações", 5],
] as const;

const starterUnits = Array.from({ length: 5 }, (_, index) => ({
  code: `P${String(index + 1).padStart(2, "0")}`,
  name: `Pavimento ${String(index + 1).padStart(2, "0")}`,
  unitType: "pavimento",
  sortOrder: index,
}));

async function recomputeProjectProgress(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
): Promise<number> {
  // Escopo = versão atual do plano. Sem isto, as atividades de versões antigas
  // (que continuam na tabela) entravam na média e diluíam o avanço da obra:
  // o % do projeto não batia com a soma do que aparece no cronograma.
  const versaoAtual = await getCurrentPlanVersion(projectId);
  const escopoVersao = versaoAtual
    ? eq(scheduleActivities.versionId, versaoAtual.id)
    : isNull(scheduleActivities.versionId);
  const rows = await db
    .select({
      progress: scheduleActivities.progress,
      durationDays: scheduleActivities.durationDays,
    })
    .from(scheduleActivities)
    .where(and(
      eq(scheduleActivities.projectId, projectId),
      escopoVersao,
      eq(scheduleActivities.exemplo, 0),
    ));
  const progress = deriveProjectProgress(
    rows.map(row => ({
      progress: Number(row.progress ?? 0),
      durationDays: Number(row.durationDays ?? 0),
    }))
  );
  await db
    .update(projects)
    .set({ progress })
    .where(eq(projects.id, projectId));
  return progress;
}

async function seedStarterPlan(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
) {
  const insertedWbs = await db.insert(wbsNodes).values(
    starterWbs.map(([code, name, level, nodeType], index) => ({
      projectId,
      code,
      name,
      level,
      nodeType,
      parentId: null,
      sortOrder: index,
    }))
  ).returning({ id: wbsNodes.id });
  const wbsIdsByCode = new Map<string, number>();
  starterWbs.forEach(([code], index) => {
    const id = insertedWbs[index]?.id;
    if (!id) throw notFound(`EAP inicial inválida: ID ausente para ${code}.`);
    wbsIdsByCode.set(code, id);
  });
  for (const [code] of starterWbs) {
    const parentCode = code.includes(".") ? code.split(".").slice(0, -1).join(".") : null;
    if (!parentCode) continue;
    const nodeId = wbsIdsByCode.get(code);
    const parentId = wbsIdsByCode.get(parentCode);
    if (!nodeId || !parentId) throw notFound(`EAP inicial inválida: pai ausente para ${code}.`);
    await db.update(wbsNodes).set({ parentId }).where(and(eq(wbsNodes.id, nodeId), eq(wbsNodes.projectId, projectId)));
  }
  const inserted = await db
    .insert(scheduleActivities)
    .values(
      starterActivities.map(
        ([wbsCode, name, phase, startOffset, durationDays], index) => ({
          projectId,
          wbsNodeId: (() => {
            const nodeId = wbsIdsByCode.get(wbsCode);
            if (!nodeId) throw badRequest(`Atividade inicial sem nó EAP para ${wbsCode}.`);
            return nodeId;
          })(),
          wbsCode,
          name,
          phase,
          startOffset,
          durationDays,
          progress: 0,
          status: "Não iniciado" as const,
          critical: 0,
          sortOrder: index,
        })
      )
    )
    .returning({ id: scheduleActivities.id });
  await db.insert(scheduleDependencies).values(
    inserted.slice(0, -1).map((activity, index) => ({
      projectId,
      predecessorId: activity.id,
      successorId: inserted[index + 1].id,
      type: "FS" as const,
      lag: 0,
    }))
  );
  await seedProductionCatalog(db, projectId);
  await seedInitialBudget(db, projectId, wbsIdsByCode);
}

async function seedSolarAcaciasPlan(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
) {
  type NodeType = "grupo" | "pacote" | "entrega";
  let order = 0;
  const nodeIdsByCode = new Map<string, number>();
  const requireNodeId = (code: string) => {
    const id = nodeIdsByCode.get(code);
    if (!id) throw notFound(`EAP Solar inválida: nó ausente para ${code}.`);
    return id;
  };
  const addNode = async (parentId: number | null, code: string, name: string, level: number, nodeType: NodeType, unit?: string, plannedQuantity?: number) => {
    const [created] = await db.insert(wbsNodes).values({ projectId, parentId, code, name, level, nodeType, unit: unit ?? null, plannedQuantity: plannedQuantity == null ? null : plannedQuantity.toFixed(3), sortOrder: order++ }).returning({ id: wbsNodes.id });
    nodeIdsByCode.set(code, created.id);
    return created.id;
  };
  const rootId = await addNode(null, "1", "Edifício Residencial Solar das Acácias", 1, "grupo");
  const addPhase = async (code: string, name: string) => addNode(rootId, code, name, 2, "pacote");
  const addLocationPackages = async (parentId: number, code: string, location: string, packages: Array<[string, string, string?, number?]>) => {
    const locationId = await addNode(parentId, code, location, 3, "pacote");
    for (const [suffix, name, unit, quantity] of packages) await addNode(locationId, `${code}.${suffix}`, name, 4, "entrega", unit, quantity);
  };
  const preliminary = await addPhase("1.1", "Serviços preliminares e implantação");
  await addLocationPackages(preliminary, "1.1.1", "Canteiro e mobilização", [["1", "Instalação do canteiro", "mês", 1], ["2", "Locação e gabarito", "m²", 6800], ["3", "Ligações provisórias", "un", 1]]);
  await addLocationPackages(preliminary, "1.1.2", "Administração direta", [["1", "Planejamento executivo e compatibilização", "mês", 24], ["2", "Segurança, qualidade e meio ambiente", "mês", 24]]);
  const foundation = await addPhase("1.2", "Fundação e contenções");
  await addLocationPackages(foundation, "1.2.1", "Subsolo e escavação", [["1", "Escavação do subsolo", "m³", 2400], ["2", "Cortina de contenção em concreto", "m²", 850], ["3", "Impermeabilização de contenção", "m²", 850]]);
  await addLocationPackages(foundation, "1.2.2", "Fundação profunda", [["1", "Estacas hélice contínua Ã˜40 cm", "m", 768], ["2", "Blocos de coroamento", "un", 48], ["3", "Vigas baldrame e arranques", "m", 220]]);
  const structure = await addPhase("1.3", "Estrutura de concreto armado");
  const structuralLocations = ["Laje do subsolo", "Laje do térreo", ...Array.from({ length: 8 }, (_, index) => `Laje do pavimento-tipo ${index + 2}`), "Laje de cobertura"];
  for (let index = 0; index < structuralLocations.length; index += 1) {
    const location = structuralLocations[index];
    await addLocationPackages(structure, `1.3.${index + 1}`, location, [["1", "Formas de compensado plastificado", "m²", index > 1 && index < 10 ? 1100 : 1000], ["2", "Armação de aço", "kg", index > 1 && index < 10 ? 12500 : 10500], ["3", "Pilares, vigas e escoramento", "m³", index > 1 && index < 10 ? 145 : 130], ["4", "Concretagem da laje", "m³", index > 1 && index < 10 ? 145 : 130], ["5", "Cura, desforma e reescoramento", "dia", 7]]);
  }
  const masonry = await addPhase("1.4", "Vedação e fachadas");
  const masonryLocations = ["Subsolo", "Térreo", ...Array.from({ length: 8 }, (_, index) => `Pavimento-tipo ${index + 2}`), "Cobertura"];
  for (let index = 0; index < masonryLocations.length; index += 1) await addLocationPackages(masonry, `1.4.${index + 1}`, masonryLocations[index], [["1", "Alvenaria de blocos cerâmicos", "m²", index > 1 && index < 10 ? 780 : 520], ["2", "Vergas, contravergas e encunhamento", "m", 260], ["3", "Revestimento externo base", "m²", 300]]);
  const installations = await addPhase("1.5", "Instalações prediais");
  await addLocationPackages(installations, "1.5.1", "Prumadas e áreas comuns", [["1", "Instalações hidrossanitárias", "m", 1800], ["2", "Instalações elétricas e SPDA", "m", 4200], ["3", "Gás e combate a incêndio", "m", 1200], ["4", "Infraestrutura dos elevadores", "un", 2]]);
  await addLocationPackages(installations, "1.5.2", "Unidades privativas", [["1", "Pontos hidrossanitários", "un", 256], ["2", "Pontos elétricos", "un", 980], ["3", "Sistemas de medição", "un", 64]]);
  const finishes = await addPhase("1.6", "Revestimentos e acabamentos");
  await addLocationPackages(finishes, "1.6.1", "Áreas internas", [["1", "Emboço e reboco interno", "m²", 15800], ["2", "Contrapiso", "m²", 5600], ["3", "Piso cerâmico", "m²", 4900], ["4", "Pintura interna", "m²", 16200]]);
  await addLocationPackages(finishes, "1.6.2", "Fachadas e áreas externas", [["1", "Reboco externo", "m²", 3600], ["2", "Textura e pintura externa", "m²", 3600], ["3", "Esquadrias de alumínio", "un", 320], ["4", "Guarda-corpos de vidro", "m", 680]]);
  const delivery = await addPhase("1.7", "Comissionamento e entrega");
  await addLocationPackages(delivery, "1.7.1", "Áreas comuns e cobertura", [["1", "Impermeabilização da cobertura", "m²", 720], ["2", "Barrilete e reservatório superior", "un", 1], ["3", "Casa de máquinas e elevadores", "un", 2], ["4", "Comissionamento dos sistemas", "mês", 2]]);
  await addLocationPackages(delivery, "1.7.2", "Unidades e documentação", [["1", "Louças e metais", "un", 64], ["2", "Testes e entrega das unidades", "un", 32], ["3", "As built, manual e habite-se", "un", 1]]);
  const activityRows = structuralLocations.map((location, index) => ({ projectId, wbsNodeId: requireNodeId(`1.3.${index + 1}.4`), externalId: `SOL-EST-${index + 1}`, eapRef: `1.3.${index + 1}.4`, wbsCode: `1.3.${index + 1}.4`, name: `Ciclo estrutural — ${location}`, phase: "Estrutura", startOffset: 120 + index * 14, durationDays: 14, plannedQuantity: "1", productivity: "0.071", progress: 0, status: "Não iniciado" as const, critical: 0, sortOrder: index }));
  activityRows.push({ projectId, wbsNodeId: requireNodeId("1.2.1.1"), externalId: "SOL-FUND-01", eapRef: "1.2.1.1", wbsCode: "1.2.1.1", name: "Escavação e contenção do subsolo", phase: "Fundação", startOffset: 20, durationDays: 60, plannedQuantity: "2400", productivity: "40", progress: 0, status: "Não iniciado" as const, critical: 0, sortOrder: activityRows.length });
  const inserted = await db.insert(scheduleActivities).values(activityRows).returning({ id: scheduleActivities.id });
  await db.insert(scheduleDependencies).values(inserted.slice(0, -1).map((item, index) => ({ projectId, predecessorId: item.id, successorId: inserted[index + 1].id, type: "FS" as const, lag: 0 })));
  await seedProductionCatalog(db, projectId);
  await seedInitialBudget(db, projectId, nodeIdsByCode);
}

async function seedProductionCatalog(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
) {
  await db.insert(productionFronts).values(
    starterFronts.map(([code, name, location]) => ({
      projectId,
      code,
      name,
      location,
      status: "ativa" as const,
    }))
  );
  await db.insert(productionTeams).values(
    starterTeams.map(([name, trade, memberCount]) => ({
      projectId,
      name,
      trade,
      memberCount,
      active: 1,
    }))
  );
  await db
    .insert(productionUnits)
    .values(starterUnits.map(unit => ({ projectId, ...unit })));
}

async function seedInitialBudget(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  wbsIdsByCode: Map<string, number | undefined>
) {
  const existing = await db.select({ id: budgetVersions.id }).from(budgetVersions).where(eq(budgetVersions.projectId, projectId)).limit(1);
  if (existing.length) return;
  // ATENÇÃO: este orçamento é um ESQUELETO (sem preços, sem quantitativos
  // reais), criado apenas para dar estrutura inicial à obra recém-cadastrada.
  // Ele NÃO deve ser tratado como um orçamento válido em nenhuma tela ou
  // relatório até que cada item tenha preço e quantidade reais confirmados.
  // As linhas abaixo espelham 1:1 os pacotes de segundo nível da EAP inicial
  // (starterWbs / seedSolarAcaciasPlan) para não deixar nenhum grupo da EAP
  // sem cobertura orçamentária — antes desta correção, Vedação/Instalações
  // e Acabamentos/Entrega ficavam de fora do orçamento inicial.
  const [version] = await db.insert(budgetVersions).values({
    projectId,
    name: 'Orçamento inicial (ESQUELETO — sem preços reais, preencher antes de aprovar)',
    versionNumber: 1,
    status: 'rascunho',
    currency: 'BRL',
    notes: 'Estrutura gerada automaticamente na criação da obra, sem preços nem quantitativos reais. Nenhum valor aqui deve ser usado para decisão de planejamento até ser revisado e preenchido pelo responsável técnico.',
  }).returning({ id: budgetVersions.id });
  const skeletonItems: Array<{
    starterCode: string;
    solarCode: string;
    code: string;
    description: string;
    plannedDurationDays: number;
  }> = [
    { starterCode: '1.1', solarCode: '1.1', code: '01.001', description: 'Mobilização e canteiro', plannedDurationDays: 14 },
    { starterCode: '2.1', solarCode: '1.2', code: '02.001', description: 'Fundação e contenções', plannedDurationDays: 28 },
    { starterCode: '3.1', solarCode: '1.3', code: '03.001', description: 'Estrutura dos pavimentos', plannedDurationDays: 178 },
    { starterCode: '4.1', solarCode: '1.4', code: '04.001', description: 'Alvenaria e vedação', plannedDurationDays: 146 },
    { starterCode: '4.2', solarCode: '1.5', code: '04.002', description: 'Instalações prediais', plannedDurationDays: 121 },
    { starterCode: '5.1', solarCode: '1.6', code: '05.001', description: 'Acabamentos e áreas comuns', plannedDurationDays: 82 },
    { starterCode: '5.2', solarCode: '1.7', code: '05.002', description: 'Comissionamento e entrega', plannedDurationDays: 12 },
  ];
  await db.insert(budgetItems).values(
    skeletonItems.map((item, index) => ({
      budgetVersionId: version.id,
      wbsNodeId: wbsIdsByCode.get(item.starterCode) ?? wbsIdsByCode.get(item.solarCode),
      code: item.code,
      description: `${item.description} (ESQUELETO — sem preço real)`,
      unit: 'vb',
      quantity: '1.000',
      unitPrice: '0.00',
      plannedDurationDays: item.plannedDurationDays,
      source: 'A preencher — sem base de preço aplicada',
      sortOrder: index,
    }))
  );
}

const accessibleProjectCondition = (projectId: number, userId: number) =>
  and(eq(projects.id, projectId), eq(projects.ownerUserId, userId));

const mcpProviderSchema = z.enum(["eap", "cronograma", "ganttLob"]);
const mcpProviders = ["eap", "cronograma", "ganttLob"] as const;
type McpProvider = (typeof mcpProviders)[number];

const coordinatorStages = COORDINATOR_STAGES;

function mcpEndpoint(provider: McpProvider) {
  const baseUrl = {
    eap: ENV.mcpEapUrl,
    cronograma: ENV.mcpCronogramaUrl,
    ganttLob: ENV.mcpGanttLobUrl,
  }[provider];
  const normalized = baseUrl.replace(/\/$/, "");
  if (!normalized) return "";
  return /\/(?:public-)?mcp$/.test(normalized) ? normalized : `${normalized}/mcp`;
}

function requestIdFrom(ctx: {
  req: { headers: Record<string, string | string[] | undefined> };
}) {
  const header = ctx.req.headers["x-request-id"];
  return Array.isArray(header)
    ? header[0] || randomUUID()
    : typeof header === "string" && header.trim()
      ? header.trim()
      : randomUUID();
}

async function assertAccessibleProject(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  userId: number
) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(accessibleProjectCondition(projectId, userId))
    .limit(1);
  if (!project)
    throw forbidden("Obra não encontrada ou sem permissão de acesso.");
}

async function getCurrentPlanVersionId(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
): Promise<number | null> {
  const [version] = await db
    .select({ id: projectPlanVersions.id })
    .from(projectPlanVersions)
    .where(eq(projectPlanVersions.projectId, projectId))
    .orderBy(desc(projectPlanVersions.versionNumber))
    .limit(1);
  return version?.id ?? null;
}

type ActivityLobApplicability = { applicability: "aplicavel" | "fora_lob"; reason: string | null };

/**
 * Mapa `id antigo → id atual` das atividades da obra, pelo código da EAP.
 *
 * Relato de prazo e compromisso semanal nascem presos a um id de atividade. Ao
 * reabrir o plano (informar local, peso, atividade nova), as atividades ganham
 * ids novos e o histórico fica apontando para os velhos — e as telas que filtram
 * por id perdem tudo: na obra 35, reabrir para informar o local apagou da tela
 * 11 relatos de campo e 15 compromissos, derrubando PPC e previsão.
 */
async function mapaDeIdsPorCodigoDaEap(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  versionId: number | null,
): Promise<Map<number, number>> {
  const todas = await db
    .select({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode, versionId: scheduleActivities.versionId })
    .from(scheduleActivities)
    .where(eq(scheduleActivities.projectId, projectId));
  const daVersao = (item: { versionId: number | null }) =>
    versionId == null ? item.versionId == null : item.versionId === versionId;
  return mapearIdsPorCodigo(todas.filter(item => !daVersao(item)), todas.filter(daVersao));
}

/**
 * Cria as precedências que faltam na versão, pela fase de execução de cada
 * serviço (`shared/sequenciamento`).
 *
 * Não mexe no que já existe: vínculo registrado pelo engenheiro é decisão dele.
 * Só acrescenta pares ainda ausentes, e devolve as fases para a tela explicar a
 * ordem adotada em vez de apresentar uma cadeia sem justificativa.
 */
async function semearRedeDePrecedencias(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  versionId: number,
): Promise<{ vinculos: number; fases: ReturnType<typeof redeDePrecedencia>["fases"]; semFase: number[]; cobertura: ReturnType<typeof validarCoberturaDaRede> }> {
  const [atividades, nos, existentes] = await Promise.all([
    db.select({
      id: scheduleActivities.id,
      wbsCode: scheduleActivities.wbsCode,
      name: scheduleActivities.name,
      wbsNodeId: scheduleActivities.wbsNodeId,
      pavimento: scheduleActivities.pavimento,
    }).from(scheduleActivities)
      .where(and(eq(scheduleActivities.projectId, projectId), eq(scheduleActivities.versionId, versionId))),
    db.select({ id: wbsNodes.id, name: wbsNodes.name, parentId: wbsNodes.parentId }).from(wbsNodes)
      .where(and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.versionId, versionId))),
    db.select({ predecessorId: scheduleDependencies.predecessorId, successorId: scheduleDependencies.successorId })
      .from(scheduleDependencies)
      .where(and(eq(scheduleDependencies.projectId, projectId), eq(scheduleDependencies.versionId, versionId))),
  ]);
  if (atividades.length === 0) return { vinculos: 0, fases: [], semFase: [], cobertura: { completa: false, conexa: true, componentes: 0, semFase: [], alerta: "Nenhuma atividade no cronograma — nada para sequenciar." } };
  if (atividades.length === 1) return { vinculos: 0, fases: [], semFase: [], cobertura: { completa: true, conexa: true, componentes: 1, semFase: [], alerta: null } };

  /**
   * O GRUPO DO SERVIÇO É O NÓ PAI, NÃO O PRÓPRIO NÓ.
   *
   * Aqui estava `nomeDoNo.get(atividade.wbsNodeId)` — o nome da própria folha,
   * igual ao nome da atividade. Como a classificação usa o grupo só quando o
   * nome não decide, essa metade da regra nunca funcionava: "Testes de
   * estanqueidade", "Rejuntes, silicone e acabamentos" e "Limpeza fina" caíam em
   * "sem fase", ficavam sem nenhum vínculo e a rede saía desconectada em 7
   * blocos (CPM inválido numa obra recém-criada).
   */
  const noPorId = new Map(nos.map(no => [no.id, no]));
  /**
   * A FASE PODE ESTAR NO ANCESTRAL DA EAP (09/12/2026).
   *
   * "2º pavimento tipo — Torre A" não traz palavra de serviço e o grupo imediato
   * é "Pavimentos tipo repetitivos 2º–14º — Torre A" — também sem palavra. A
   * fase está um nível acima, em "Torre A — estrutura por pavimento". Olhar só o
   * pai deixava 31 atividades fora da rede (56 blocos, CPM inválido na obra 26).
   * A cadeia de ancestrais entra na classificação, do mais próximo ao mais
   * distante, e o termo mais longo continua vencendo.
   */
  const cadeiaDeAncestrais = (noId: number | null): string[] => {
    const nomes: string[] = [];
    let atual = noId == null ? undefined : noPorId.get(noId);
    let guarda = 0;
    while (atual && guarda < 6) {
      nomes.push(atual.name);
      atual = atual.parentId == null ? undefined : noPorId.get(atual.parentId);
      guarda += 1;
    }
    return nomes;
  };
  const rede = redeDePrecedencia(atividades.map(atividade => {
    const no = atividade.wbsNodeId == null ? undefined : noPorId.get(atividade.wbsNodeId);
    const ancestrais = cadeiaDeAncestrais(no?.parentId ?? null);
    return {
      id: atividade.id,
      wbsCode: atividade.wbsCode,
      name: atividade.name,
      grupo: ancestrais.length ? ancestrais.join(" · ") : null,
      pavimento: atividade.pavimento,
    };
  }));

  /**
   * NENHUMA ATIVIDADE PODE FICAR SOLTA (09/12/2026).
   *
   * Uma única atividade sem vínculo parte a rede em dois blocos e o CPM passa a
   * devolver duração 0 para a obra inteira (medido duas vezes na obra 26: com
   * "Infraestrutura de telecom" e com "Adequação de shafts"). Punir a obra toda
   * por causa de um serviço que o classificador não conhece é pior do que
   * declará-lo.
   *
   * Aqui a atividade órfã é ligada ao ÚLTIMO serviço do mesmo grupo da EAP: é
   * onde ela está pendurada na árvore, então "segue o grupo" é a única sequência
   * que o dado sustenta. Se o grupo não tem outro serviço, fica como está — e a
   * cobertura da rede declara a lacuna.
   */
  const comVinculo = new Set<number>();
  for (const vinculo of rede.vinculos) {
    comVinculo.add(vinculo.predecessorId);
    comVinculo.add(vinculo.successorId);
  }
  for (const atividade of atividades) {
    if (comVinculo.has(atividade.id)) continue;
    const no = atividade.wbsNodeId == null ? undefined : noPorId.get(atividade.wbsNodeId);
    const irmaos = atividades.filter(outra =>
      outra.id !== atividade.id
      && outra.wbsNodeId != null
      && noPorId.get(outra.wbsNodeId)?.parentId === (no?.parentId ?? null));
    const referencia = irmaos[irmaos.length - 1];
    if (!referencia) continue;
    rede.vinculos.push({
      predecessorId: referencia.id,
      successorId: atividade.id,
      type: "FS",
      lag: 0,
      motivo: "serviço sem fase reconhecida: segue o último serviço do mesmo grupo da EAP",
    });
  }

  const jaExiste = new Set(existentes.map(item => `${item.predecessorId}->${item.successorId}`));
  const novos = rede.vinculos.filter(vinculo => !jaExiste.has(`${vinculo.predecessorId}->${vinculo.successorId}`));
  if (novos.length) {
    await db.insert(scheduleDependencies).values(novos.map(vinculo => ({
      projectId,
      predecessorId: vinculo.predecessorId,
      successorId: vinculo.successorId,
      type: vinculo.type,
      lag: vinculo.lag,
      versionId,
    })));
  }
  return { vinculos: novos.length, fases: rede.fases, semFase: rede.semFase, cobertura: validarCoberturaDaRede(rede) };
}

/**
 * Aplicabilidade da LOB a partir das linhas de auditoria já lidas.
 *
 * Separado do loader para que a lista do plano possa trazer as linhas junto com
 * as demais consultas e aplicar a regra em memória — uma ida e volta a menos.
 */
function aplicarAplicabilidadeLob(
  rows: readonly { id: number; payload: unknown }[],
  versionId: number | null,
): Map<number, ActivityLobApplicability> {
  const current = new Map<number, ActivityLobApplicability>();
  if (versionId == null) return current;
  for (const row of rows) {
    const payload = row.payload as Record<string, unknown> | null;
    if (Number(payload?.versionId) !== versionId) continue;
    const activityId = Number(payload?.activityId);
    const applicability = payload?.applicability;
    if (!Number.isSafeInteger(activityId) || (applicability !== "aplicavel" && applicability !== "fora_lob") || current.has(activityId)) continue;
    const reason = typeof payload?.reason === "string" ? payload.reason.trim() : "";
    current.set(activityId, { applicability, reason: reason || null });
  }
  return current;
}

async function loadActivityLobApplicability(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  versionId: number | null,
): Promise<Map<number, ActivityLobApplicability>> {
  if (versionId == null) return new Map();
  const rows = await db.select({ id: projectAuditEvents.id, payload: projectAuditEvents.payload })
    .from(projectAuditEvents)
    .where(and(eq(projectAuditEvents.projectId, projectId), eq(projectAuditEvents.action, "activity_lob_applicability_changed")))
    .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id));
  return aplicarAplicabilidadeLob(rows, versionId);
}

async function assertCurrentPlanWbsLinks(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  nodeIds: number[],
) {
  const ids = [...new Set(nodeIds)];
  if (!ids.length) return;
  const versionId = await getCurrentPlanVersionId(db, projectId);
  const scope = versionId == null
    ? and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.versionId))
    : and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.versionId, versionId));
  const rows = await db
    .select({ id: wbsNodes.id })
    .from(wbsNodes)
    .where(and(scope, inArray(wbsNodes.id, ids)));
  if (rows.length !== ids.length) {
    throw badRequest("Todo vínculo da EAP deve pertencer à versão de trabalho atual desta obra.");
  }
}

async function assertAvailableWbsCode(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  code: string,
  exceptNodeId?: number,
  versionId?: number
) {
  const conditions = [eq(wbsNodes.projectId, projectId), eq(wbsNodes.code, code)];
  if (versionId != null) conditions.push(eq(wbsNodes.versionId, versionId));
  if (exceptNodeId) conditions.push(ne(wbsNodes.id, exceptNodeId));
  const [existingCode] = await db
    .select({ id: wbsNodes.id })
    .from(wbsNodes)
    .where(and(...conditions))
    .limit(1);
  if (existingCode) {
    throw conflict(`O código WBS ${code} já está em uso nesta versão da obra.`);
  }
}

function parseJsonValue(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

async function loadAgentCoordinatorSnapshot(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  userId: number
) {
  await assertAccessibleProject(db, projectId, userId);
  let [state] = await db
    .select()
    .from(agentProjectStates)
    .where(eq(agentProjectStates.projectId, projectId))
    .limit(1);
  if (!state) {
    await db.insert(agentProjectStates).values({ projectId });
    [state] = await db
      .select()
      .from(agentProjectStates)
      .where(eq(agentProjectStates.projectId, projectId))
      .limit(1);
  }
  if (!state)
    throw new Error("Não foi possível inicializar o estado do coordenador.");

  const gateEvidence = await loadStageGateEvidence(db, projectId, userId);
  const gate = describeStageGate(state.stage, gateEvidence);

  const [decisions, findings, memories] = await Promise.all([
    db
      .select()
      .from(agentDecisions)
      .where(
        and(
          eq(agentDecisions.projectId, projectId),
          eq(agentDecisions.userId, userId)
        )
      )
      .orderBy(desc(agentDecisions.createdAt))
      .limit(20),
    db
      .select()
      .from(agentFindings)
      .where(
        and(
          eq(agentFindings.projectId, projectId),
          eq(agentFindings.status, "open")
        )
      )
      .orderBy(desc(agentFindings.createdAt))
      .limit(30),
    db
      .select()
      .from(agentMemories)
      .where(
        and(
          eq(agentMemories.status, "approved"),
          or(
            eq(agentMemories.projectId, projectId),
            and(
              isNull(agentMemories.projectId),
              eq(agentMemories.ownerUserId, userId)
            )
          )
        )
      )
      .orderBy(desc(agentMemories.updatedAt))
      .limit(30),
  ]);

  const planVersions = await listPlanVersionDetails(projectId);
  const planVersion = planVersions[0] ?? null;

  return {
    stage: state.stage,
    blockerCount: gateEvidence.blockerCount,
    lastSummary: state.lastSummary,
    nextStage: gate.nextStage,
    canAdvance: gate.canAdvance,
    gateMessage: gate.message,
    gateChecks: gate.checks,
    planVersion: planVersion
      ? {
          id: planVersion.id,
          versionNumber: planVersion.versionNumber,
          status: planVersion.status,
          approvedAt: planVersion.approvedAt,
        }
      : null,
    approvedDecisions: decisions.map(decision => ({
      stage: decision.stage,
      decision: decision.decision,
      scope: parseJsonValue(decision.scopeJson),
      reason: decision.reason,
    })),
    openFindings: findings.map(finding => ({
      id: finding.id,
      status: finding.status,
      classification: finding.classification,
      entityType: finding.entityType,
      entityRef: finding.entityRef,
      description: finding.description,
      impact: finding.impact,
      confidence: finding.confidence,
      createdAt: finding.createdAt,
    })),
    approvedMemories: memories.map(memory => ({
      category: memory.category,
      key: memory.memoryKey,
      value: parseJsonValue(memory.valueJson),
      sourceType: memory.sourceType,
      sourceRef: memory.sourceRef,
      confidence: memory.confidence,
    })),
  };
}

async function countOpenBlockers(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`COUNT(*)` })
    .from(agentFindings)
    .where(
      and(
        eq(agentFindings.projectId, projectId),
        eq(agentFindings.status, "open"),
        eq(agentFindings.classification, "blocker")
      )
    );
  return Number(row?.total ?? 0);
}

async function loadStageGateEvidence(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  userId: number
) {
  await assertAccessibleProject(db, projectId, userId);
  const currentVersionId = await getCurrentPlanVersionId(db, projectId);
  const eapScope =
    currentVersionId == null
      ? and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.versionId))
      : and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.versionId, currentVersionId));
  const activityScope =
    currentVersionId == null
      ? and(eq(scheduleActivities.projectId, projectId), isNull(scheduleActivities.versionId))
      : and(eq(scheduleActivities.projectId, projectId), eq(scheduleActivities.versionId, currentVersionId));
  const dependencyScope =
    currentVersionId == null
      ? and(eq(scheduleDependencies.projectId, projectId), isNull(scheduleDependencies.versionId))
      : and(eq(scheduleDependencies.projectId, projectId), eq(scheduleDependencies.versionId, currentVersionId));
  const [project, eapNodes, activities, dependencies, blockerCount, activeBudgetVersion, dictionaryDecision] =
    await Promise.all([
      db
        .select({ name: projects.name, location: projects.location })
        .from(projects)
        .where(accessibleProjectCondition(projectId, userId))
        .limit(1),
      db.select().from(wbsNodes).where(eapScope),
      db
        .select()
        .from(scheduleActivities)
        .where(activityScope),
      db
        .select()
        .from(scheduleDependencies)
        .where(dependencyScope),
      countOpenBlockers(db, projectId),
      db
        .select({ id: budgetVersions.id })
        .from(budgetVersions)
        .where(eq(budgetVersions.projectId, projectId))
        .orderBy(desc(budgetVersions.versionNumber))
        .limit(1),
      db
        .select({ decision: agentDecisions.decision, scopeJson: agentDecisions.scopeJson })
        .from(agentDecisions)
        .where(and(eq(agentDecisions.projectId, projectId), eq(agentDecisions.stage, "EAP_DICIONARIO")))
        .orderBy(desc(agentDecisions.createdAt))
        .limit(1),
    ]);
  const eapValidation = validateEap(eapNodes);
  const dictionarySettings = dictionaryDecision[0]
    ? (parseJsonValue(dictionaryDecision[0].scopeJson) as { requiredFields?: unknown } | null)
    : null;
  const dictionaryApproved = Boolean(dictionaryDecision[0] && dictionaryDecision[0].decision !== "rejected");
  const eapApprovalValidation = validateEapForApproval(eapNodes, dictionarySettings?.requiredFields);
  const eapBaselineValidation = validateEapForBaseline(eapNodes, {
    requiredDictionaryFields: normalizeEapDictionaryFields(dictionarySettings?.requiredFields),
  });
  const eapDictionaryCompliant = dictionaryApproved && eapBaselineValidation.readyForBaseline;
  const operationalPlanning = selectOperationalPlanning(activities, dependencies);
  const dependencyValidation = validateDependencies(operationalPlanning.activities, operationalPlanning.dependencies);
  const cpm = calculateDeterministicCpm(operationalPlanning.activities, operationalPlanning.dependencies);
  const evidenceBudgetItems = activeBudgetVersion[0]
    ? await db
        .select({
          id: budgetItems.id,
          quantity: budgetItems.quantity,
          unit: budgetItems.unit,
          productivity: budgetItems.productivity,
          source: budgetItems.source,
        })
        .from(budgetItems)
        .where(eq(budgetItems.budgetVersionId, activeBudgetVersion[0].id))
    : [];
  const evidenceBudgetById = new Map(evidenceBudgetItems.map(item => [item.id, item]));
  const planningEvidence = operationalPlanning.activities.map(activity => ({
    activityId: activity.id,
    eapRef: activity.eapRef ?? activity.wbsCode ?? null,
    name: activity.name,
    evidence: derivePlanningEvidence({
      plannedQuantity: activity.plannedQuantity == null ? (Number(evidenceBudgetById.get(activity.budgetItemId ?? -1)?.quantity) || null) : Number(activity.plannedQuantity),
      productivity: activity.productivity == null ? (Number(evidenceBudgetById.get(activity.budgetItemId ?? -1)?.productivity) || null) : Number(activity.productivity),
      quantityUnit: activity.unit ?? evidenceBudgetById.get(activity.budgetItemId ?? -1)?.unit ?? null,
      productivityUnit: null,
      durationDays: Number(activity.durationDays ?? 0),
      budgetItemId: activity.budgetItemId,
      source: evidenceBudgetById.get(activity.budgetItemId ?? -1)?.source ?? null,
    }),
  }));
  const evidenceSummary = planningEvidence.reduce((summary, item) => {
    summary[item.evidence.level] += 1;
    return summary;
  }, {
    not_informed: 0,
    estimate: 0,
    engineer_informed: 0,
    source_supported: 0,
    validated: 0,
  } as Record<import("./construction/planning-evidence").EvidenceLevel, number>);
  const budgetItemRefs = activeBudgetVersion[0]
    ? await db
        .select({
          wbsNodeId: budgetItems.wbsNodeId,
          quantity: budgetItems.quantity,
          unitPrice: budgetItems.unitPrice,
        })
        .from(budgetItems)
        .where(eq(budgetItems.budgetVersionId, activeBudgetVersion[0].id))
    : [];
  // Regra dos 100% aplicada a custo: só faz sentido avaliar cobertura de
  // custo quando a EAP em si já é estruturalmente válida (senão a árvore
  // de pai/filho usada para achar folhas e duplicidade não é confiável).
  const costCoverage = eapValidation.valid
    ? validateWbsCostCoverage(eapNodes, budgetItemRefs)
    : { valid: false, issues: [] };
  return {
    hasDescription: Boolean(project[0]?.name?.trim() && project[0]?.location?.trim()),
    eapNodeCount: eapNodes.length,
    eapValid: eapValidation.valid,
    activityCount: operationalPlanning.activities.length,
    dependenciesValid: operationalPlanning.activities.length > 0 && dependencyValidation.valid,
    // Rede calculável não significa cronograma viável: folga negativa bloqueia aprovação.
    cpmValid: cpm.valid && !cpm.infeasible,
    blockerCount,
    costCoverageValid: costCoverage.valid,
    eapDictionaryStandardApproved: dictionaryApproved,
    eapDictionaryCompliant,
    eapApprovalReady: dictionaryApproved && eapApprovalValidation.valid,
    activitiesPlanned: operationalPlanning.activities.filter(activity => Number(activity.durationDays ?? 0) > 0).length,
    activitiesWithoutQuantity: operationalPlanning.activities.filter(activity => activity.plannedQuantity == null).length,
    planningEvidence: { summary: evidenceSummary, activities: planningEvidence },
  };
}

async function buildPhase7PlanForProject(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number
): Promise<Phase7ImportPlan> {
  const mappings = await db
    .select()
    .from(projectMcpIntegrations)
    .where(eq(projectMcpIntegrations.projectId, projectId));
  const externalProjectId = (provider: McpProvider) => {
    const value = mappings.find(
      item => item.provider === provider
    )?.externalProjectId;
    if (!value || value.toLowerCase() === "default") {
      throw badRequest(
        `Cadastre um project_id de homologação válido para o MCP ${provider}.`
      );
    }
    return value;
  };
  // Não importar como dados reais os cálculos stateless dos MCPs públicos.
  // O caminho antigo /mcp com projeto privado não faz parte desta integração.
  if (mappings.some(row => row.endpointUrl.endsWith("/public-mcp"))) {
    throw badRequest("Importação externa indisponível para MCP público stateless; use dados locais versionados da obra.");
  }
  const eapProjectId = externalProjectId("eap");
  const cronogramaProjectId = externalProjectId("cronograma");
  const [eapResult, activityResult, dependencyResult] = await Promise.all([
    callReadOnlyMcpTool("eap", "get_eap_tree", { project_id: eapProjectId }),
    callReadOnlyMcpTool("cronograma", "listar_atividades", {
      project_id: cronogramaProjectId,
      limit: 500,
    }),
    callReadOnlyMcpTool("cronograma", "listar_dependencias", {
      project_id: cronogramaProjectId,
    }),
  ]);
  const cpmResult = await callReadOnlyMcpTool(
    "cronograma",
    "calcular_caminho_critico",
    {
      project_id: cronogramaProjectId,
    }
  );
  return buildPhase7ImportPlan(
    cronogramaProjectId,
    eapResult,
    activityResult,
    dependencyResult,
    cpmResult
  );
}

async function persistPhase7Plan(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  plan: Phase7ImportPlan,
  versionId: number
) {
  const [project] = await db
    .select({ plannedStart: projects.plannedStart })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) throw notFound("Obra não encontrada para importar o plano.");
  if (!project.plannedStart && plan.activities.some(activity => activity.startDate)) {
    throw badRequest("Defina o início planejado da obra antes de importar atividades com datas civis.");
  }
  return db.transaction(async tx => {
    const localWbsByExternalId = new Map<string, number>();
    for (const node of plan.wbsNodes) {
      const parentId = node.parentExternalId
        ? (localWbsByExternalId.get(node.parentExternalId) ?? null)
        : null;
      const existing = await tx
        .select({ id: wbsNodes.id })
        .from(wbsNodes)
        .where(
          and(
            eq(wbsNodes.projectId, projectId),
            eq(wbsNodes.externalId, node.externalId)
          )
        )
        .limit(1);
      const existingByCode = existing[0]
        ? existing
        : await tx
            .select({ id: wbsNodes.id })
            .from(wbsNodes)
            .where(
              and(
                eq(wbsNodes.projectId, projectId),
                eq(wbsNodes.code, node.code)
              )
            )
            .limit(1);
      if (existingByCode[0]) {
        await tx
          .update(wbsNodes)
          .set({
            externalUid: node.externalUid,
            parentId,
            code: node.code,
            name: node.name,
            level: node.level,
            nodeType: node.nodeType,
            unit: node.unit,
            plannedQuantity: node.plannedQuantity == null ? null : Number(node.plannedQuantity).toFixed(3),
            sortOrder: node.sortOrder,
          })
          .where(eq(wbsNodes.id, existingByCode[0].id));
        localWbsByExternalId.set(node.externalId, existingByCode[0].id);
      } else {
        const [created] = await tx
          .insert(wbsNodes)
          .values({
            projectId,
            externalId: node.externalId,
            externalUid: node.externalUid,
            parentId,
            code: node.code,
            name: node.name,
            level: node.level,
            nodeType: node.nodeType,
            unit: node.unit,
            plannedQuantity: node.plannedQuantity == null ? null : Number(node.plannedQuantity).toFixed(3),
            sortOrder: node.sortOrder,
            versionId,
          })
          .returning({ id: wbsNodes.id });
        localWbsByExternalId.set(node.externalId, created.id);
      }
    }

    const localActivitiesByExternalId = new Map<string, number>();
    for (const activity of plan.activities) {
      const existing = await tx
        .select({ id: scheduleActivities.id })
        .from(scheduleActivities)
        .where(
          and(
            eq(scheduleActivities.projectId, projectId),
            eq(scheduleActivities.externalId, activity.externalId)
          )
        )
        .limit(1);
      const wbsNodeId = localWbsByExternalId.get(activity.eapRef);
      if (!wbsNodeId) {
        throw badRequest(`Atividade ${activity.externalId} referencia EAP inexistente: ${activity.eapRef}.`);
      }
      const values = {
        projectId,
        wbsNodeId,
        externalId: activity.externalId,
        eapRef: activity.eapRef,
        wbsCode: activity.eapRef,
        name: activity.name,
        phase: activity.phase,
        startOffset: activity.startDate && project.plannedStart
          ? Math.max(
              0,
              Math.round(
                (Date.parse(activity.startDate) -
                  project.plannedStart.getTime()) /
                  86400000
              )
            )
          : 0,
        durationDays: activity.durationDays,
        progress: activity.progress,
        status:
          activity.progress >= 100
            ? ("Concluído" as const)
            : activity.progress > 0
              ? ("Em andamento" as const)
              : ("Não iniciado" as const),
        critical: activity.critical,
        sortOrder: activity.sortOrder,
        versionId,
      };
      if (existing[0]) {
        await tx
          .update(scheduleActivities)
          .set(values)
          .where(eq(scheduleActivities.id, existing[0].id));
        localActivitiesByExternalId.set(activity.externalId, existing[0].id);
      } else {
        const [created] = await tx
          .insert(scheduleActivities)
          .values(values)
          .returning({ id: scheduleActivities.id });
        localActivitiesByExternalId.set(activity.externalId, created.id);
      }
    }

    for (const dependency of plan.dependencies) {
      const predecessorId = localActivitiesByExternalId.get(
        dependency.predecessorExternalId
      );
      const successorId = localActivitiesByExternalId.get(
        dependency.successorExternalId
      );
      if (!predecessorId || !successorId)
        throw badRequest("Dependência sem atividades locais correspondentes.");
      const existing = await tx
        .select({ id: scheduleDependencies.id })
        .from(scheduleDependencies)
        .where(
          and(
            eq(scheduleDependencies.projectId, projectId),
            eq(scheduleDependencies.externalId, dependency.externalId)
          )
        )
        .limit(1);
      const values = {
        projectId,
        externalId: dependency.externalId,
        predecessorId,
        successorId,
        type: dependency.type,
        lag: Math.round(dependency.lag),
        // O `versionId` faltava aqui e só aparecia no ramo de insert. Uma
        // dependência re-importada pelo `externalId` ficava para sempre sem
        // versão — e `calculateCpm`/`captureBaseline` filtram por `versionId`,
        // então essa ligação saía da rede sem erro nem aviso: o CPM ficava
        // "fresco" sem nunca ter considerado a relação. É a origem das 6
        // dependências órfãs de DEMO-ZF6A7H.
        versionId,
      };
      if (existing[0]) {
        await tx
          .update(scheduleDependencies)
          .set(values)
          .where(eq(scheduleDependencies.id, existing[0].id));
      } else {
        await tx.insert(scheduleDependencies).values({ projectId, externalId: dependency.externalId, predecessorId, successorId, type: dependency.type, lag: Math.round(dependency.lag), versionId });
      }
    }
    return {
      wbsNodes: localWbsByExternalId.size,
      activities: localActivitiesByExternalId.size,
      dependencies: plan.dependencies.length,
      criticalPath: plan.criticalPath,
      totalDurationDays: plan.totalDurationDays,
    };
  });
}

function dayKeyAt(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Ano final necessário para converter offsets e restrições civis no eixo CPM. */
function anoFinalCalendarioCpm(
  inicioProjeto: Date,
  activities: Array<{
    startOffset?: number | null;
    mustStartOn?: Date | null;
    finishNoLaterThan?: Date | null;
  }>
): number {
  let anoFinal = inicioProjeto.getFullYear();
  for (const activity of activities) {
    const dataDeInicio = new Date(inicioProjeto);
    dataDeInicio.setDate(dataDeInicio.getDate() + Number(activity.startOffset ?? 0));
    anoFinal = Math.max(anoFinal, dataDeInicio.getFullYear());
    if (activity.mustStartOn) anoFinal = Math.max(anoFinal, activity.mustStartOn.getFullYear());
    if (activity.finishNoLaterThan) anoFinal = Math.max(anoFinal, activity.finishNoLaterThan.getFullYear());
  }
  return anoFinal;
}

async function approvedSnapshotForMcpAudit(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>, projectId: number
): Promise<ApprovedSnapshot> {
  // Usar SOMENTE a última versão aprovada da própria obra, nunca misturar rascunhos.
  const [version] = await db.select({ id: projectPlanVersions.id })
    .from(projectPlanVersions)
    .where(and(eq(projectPlanVersions.projectId, projectId),
      eq(projectPlanVersions.status, "approved")))
    .orderBy(desc(projectPlanVersions.versionNumber)).limit(1);
  if (!version) throw badRequest("Homologação exige versão do plano aprovada.");
  const scope = and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.versionId, version.id));
  const taskScope = and(eq(scheduleActivities.projectId, projectId),
    eq(scheduleActivities.versionId, version.id));
  const depScope = and(eq(scheduleDependencies.projectId, projectId),
    eq(scheduleDependencies.versionId, version.id));
  const lobScope = and(eq(lobActivityLocations.projectId, projectId),
    eq(lobActivityLocations.versionId, version.id));
  const [nodes, activities, dependencies, lobRows] = await Promise.all([
    db.select({ id:wbsNodes.id, code:wbsNodes.code, parentId:wbsNodes.parentId,
      level:wbsNodes.level }).from(wbsNodes).where(scope),
    db.select({ id:scheduleActivities.id, durationDays:scheduleActivities.durationDays,
      earlyStart:scheduleActivities.earlyStart, earlyFinish:scheduleActivities.earlyFinish,
      lateStart:scheduleActivities.lateStart, lateFinish:scheduleActivities.lateFinish,
      totalFloat:scheduleActivities.totalFloat, freeFloat:scheduleActivities.freeFloat,
      critical:scheduleActivities.critical }).from(scheduleActivities).where(taskScope),
    db.select({ predecessorId:scheduleDependencies.predecessorId,
      successorId:scheduleDependencies.successorId, type:scheduleDependencies.type,
      lag:scheduleDependencies.lag }).from(scheduleDependencies).where(depScope),
    db.select({ id:lobActivityLocations.id }).from(lobActivityLocations).where(lobScope),
  ]);
  const activityIds = activities.map(a=>a.id);
  const allocations = activityIds.length ? await db.select({
    activityId: activityResourceAllocations.activityId,
  }).from(activityResourceAllocations)
    .where(inArray(activityResourceAllocations.activityId, activityIds)) : [];
  return {
    nodes, activities, dependencies, lobRows: lobRows.length,
    activitiesWithResourceAllocations: new Set(allocations.map(a=>a.activityId)).size,
  };
}

/**
 * UNIDADE DA ATIVIDADE: normalizada na CRIAÇÃO, ou recusa com o nome da folha.
 *
 * A atividade herda a unidade da folha da EAP (`input.unit ?? node.unit`). Como
 * a folha pode vir de catálogo/extração com a grafia do preço ("m2", "m3"), a
 * atividade nascia com duas grafias possíveis da mesma unidade — 47 atividades da
 * obra 26 ficaram assim. Aqui a porta fecha: entra a forma canônica do
 * vocabulário ou nada entra.
 */
function normalizarUnidadeDaAtividade(
  unidade: string | null | undefined,
  folha: { code: string; name: string; unit: string | null },
): string | null {
  const escolhida = unidade !== undefined && unidade !== null ? unidade : folha.unit;
  const validada = validarUnidadeDoPlano(escolhida);
  if (validada.erro) {
    throw badRequest(`Atividade de ${folha.code} "${folha.name}": ${validada.erro}`);
  }
  return validada.unidade;
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, cookieOptions);
      return { success: true } as const;
    }),
  }),
  admin: router({
    llmSettings: router({
      get: adminProcedure.query(() => getPublicLlmSettings()),
      save: adminProcedure
        .input(
          z.union([
            z.object({
              provider: z.string().trim().min(2).max(80),
              baseUrl: z.string().trim().url().refine(value => value.startsWith("https://"), { message: "A URL do provedor deve usar HTTPS." }),
              apiKey: z.string().trim().min(10).max(500),
              model: z.string().trim().min(2).max(160),
            }),
            z.object({
              providers: z.array(z.object({
                provider: z.string().trim().min(2).max(80),
                baseUrl: z.string().trim().url().refine(value => value.startsWith("https://"), { message: "A URL do provedor deve usar HTTPS." }),
                apiKey: z.string().trim().min(10).max(500),
                model: z.string().trim().min(2).max(160),
                enabled: z.boolean().optional(),
              })).min(1).max(12),
            }),
          ])
        )
        .mutation(async ({ ctx, input }) => {
          const providers = "providers" in input ? input.providers : [input];
          await saveStoredLlmProviders(providers, ctx.user.id);
          invalidateStoredProviderCache();
          return {
            saved: true as const,
            settings: await getPublicLlmSettings(),
          };
        }),
    }),
    capabilities: router({
      snapshot: adminProcedure.query(async ({ ctx }) => {
        const [db, mcpStatus] = await Promise.all([
          getDb(),
          getConstructionMcpStatus(requestIdFrom(ctx)),
        ]);
        const mcpDomains = toCentralCommandMcpDomains(mcpStatus);
        const defaults=[
          {id:"eap",kind:"ability",name:"EAP",version:"1.0.0",domain:"planejamento",description:"Estrutura analítica e validação de EAP."},
          {id:"cronograma",kind:"ability",name:"Cronograma",version:"1.0.0",domain:"planejamento",description:"Planejamento, atividades e controle de prazo."},
          {id:"gantt-lob",kind:"ability",name:"Gantt e Linha de Balanço",version:"1.0.0",domain:"planejamento",description:"Visualização de cronograma e produção."},
          {id:"arquimedes-coordinator",kind:"skill",name:"Coordenador Arquimedes",version:"1.0.0",domain:"agente",description:"Coordenação do fluxo de engenharia."},
        ];
        if(!db) return {capabilities:defaults.map(x=>({...x,status:"available",enabled:false,removable:true})),summary:{installed:0,enabled:0,total:defaults.length},generatedAt:mcpStatus.checkedAt,overallMcpStatus:mcpStatus.status,mcpDomains,permissions:[],policy:{readOnlyTools:0,confirmationTools:0,destructiveTools:0},events:[]};
        let rows=await db.select().from(arquimedesCapabilities);
        if(!rows.length){await db.insert(arquimedesCapabilities).values(defaults.map(x=>({...x,status:"installed",enabled:true,removable:false,dependenciesJson:"[]"}))); rows=await db.select().from(arquimedesCapabilities);}
        const capabilities=rows.map(row=>({...row,dependencies:parseJsonValue(row.dependenciesJson)}));
        return {capabilities,summary:{installed:capabilities.filter(x=>x.status==="installed").length,enabled:capabilities.filter(x=>x.enabled).length,total:capabilities.length},generatedAt:mcpStatus.checkedAt,overallMcpStatus:mcpStatus.status,mcpDomains,permissions:[],policy:{readOnlyTools:0,confirmationTools:0,destructiveTools:0},events:[]};
      }),
      install: adminProcedure.input(z.object({capabilityId:z.string().min(1)})).mutation(async({ctx,input})=>{const db=await getDb();if(!db)throw new Error("Banco de dados não configurado.");const [row]=await db.update(arquimedesCapabilities).set({status:"installed",enabled:true,installedBy:ctx.user.id,installedAt:new Date(),updatedAt:new Date()}).where(eq(arquimedesCapabilities.id,input.capabilityId)).returning();if(!row)throw notFound("Capacidade não encontrada.");return {name:row.name,enabled:true};}),
      setEnabled: adminProcedure.input(z.object({capabilityId:z.string().min(1),enabled:z.boolean()})).mutation(async({input})=>{const db=await getDb();if(!db)throw new Error("Banco de dados não configurado.");const [row]=await db.update(arquimedesCapabilities).set({enabled:input.enabled,status:input.enabled?"installed":"available",updatedAt:new Date()}).where(eq(arquimedesCapabilities.id,input.capabilityId)).returning();if(!row)throw notFound("Capacidade não encontrada.");return {name:row.name,enabled:row.enabled};}),
      uninstall: adminProcedure.input(z.object({capabilityId:z.string().min(1)})).mutation(async({input})=>{const db=await getDb();if(!db)throw new Error("Banco de dados não configurado.");const [row]=await db.update(arquimedesCapabilities).set({enabled:false,status:"available",updatedAt:new Date()}).where(eq(arquimedesCapabilities.id,input.capabilityId)).returning();if(!row)throw notFound("Capacidade não encontrada.");return {name:row.name};}),
    }),
  }),
  risks: router({
    list: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return db.select().from(projectRisks).where(eq(projectRisks.projectId, input.projectId)).orderBy(desc(projectRisks.updatedAt), desc(projectRisks.id));
      }),
    create: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        title: z.string().trim().min(3).max(180),
        description: z.string().trim().min(3).max(4000),
        probability: z.number().int().min(1).max(5),
        impact: z.number().int().min(1).max(5),
        responsePlan: z.string().trim().max(4000).optional(),
        responsible: z.string().trim().max(160).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [risk] = await db.insert(projectRisks).values({ ...input, responsePlan: input.responsePlan || null, responsible: input.responsible || null, createdBy: ctx.user.id }).returning();
        return risk;
      }),
    update: protectedProcedure
      .input(z.object({
        id: z.number().int().positive(),
        projectId: z.number().int().positive(),
        title: z.string().trim().min(3).max(180).optional(),
        description: z.string().trim().min(3).max(4000).optional(),
        probability: z.number().int().min(1).max(5).optional(),
        impact: z.number().int().min(1).max(5).optional(),
        responsePlan: z.string().trim().max(4000).nullable().optional(),
        responsible: z.string().trim().max(160).nullable().optional(),
        status: z.enum(["aberto", "mitigado", "encerrado"]).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const { id, projectId, ...changes } = input;
        const [risk] = await db.update(projectRisks).set({ ...changes, updatedAt: new Date() }).where(and(eq(projectRisks.id, id), eq(projectRisks.projectId, projectId))).returning();
        if (!risk) throw notFound("Risco não encontrado.");
        return risk;
      }),
  }),
  projects: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return ENV.allowDemoData ? demoProjects : [];
      const rows = await db
        .select()
        .from(projects)
        .where(and(eq(projects.ownerUserId, ctx.user.id), isNull(projects.deletedAt)))
        .orderBy(desc(projects.updatedAt));
      return rows;
    }),
    updateScope: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        location: z.string().trim().min(2).max(180),
        tipoDeObra: z.enum(["edificio", "reforma", "pavimentacao", "saneamento", "todos"]).nullable(),
        descricao: z.string().trim().max(4000),
        // R6-02: CUB declarado (valor + UF + mes) e BDI declarado (fracao).
        // Cada campo e independente de proposito: o estado PARCIAL (ex.: valor
        // sem mes) existe e precisa ser representavel — a cobertura nomeia o
        // campo que falta. null limpa a declaracao; undefined nao mexe nela.
        cubValor: z.number().positive().max(1_000_000).nullable().optional(),
        cubUf: z.string().trim().toUpperCase().length(2).nullable().optional(),
        cubMes: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use o formato AAAA-MM.").nullable().optional(),
        bdiDeclarado: z.number().min(0).max(1).nullable().optional(),
        plannedStart: z.date().nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [periodoAtual] = await db
          .select({ plannedStart: projects.plannedStart })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        if (!periodoAtual) throw notFound("Obra não encontrada para atualizar o período.");
        const inicioAlterado = input.plannedStart !== undefined &&
          (input.plannedStart?.getTime() ?? null) !== (periodoAtual.plannedStart?.getTime() ?? null);
        const currentVersion = inicioAlterado ? await getCurrentPlanVersion(input.projectId) : null;
        const updated = await db.transaction(async tx => {
          const [saved] = await tx
            .update(projects)
            .set({
            location: input.location,
            tipoDeObra: input.tipoDeObra,
            descricao: input.descricao || null,
            // Coluna numeric recebe string; undefined = nao mexer, null = limpar.
            cubValor: input.cubValor === undefined ? undefined : input.cubValor == null ? null : input.cubValor.toFixed(2),
            cubUf: input.cubUf === undefined ? undefined : input.cubUf || null,
            cubMes: input.cubMes === undefined ? undefined : input.cubMes || null,
            bdiDeclarado: input.bdiDeclarado === undefined ? undefined : input.bdiDeclarado == null ? null : input.bdiDeclarado.toFixed(6),
            plannedStart: input.plannedStart,
            plannedFinish: inicioAlterado ? null : undefined,
            updatedAt: new Date(),
          })
          .where(and(
            eq(projects.id, input.projectId),
            eq(projects.ownerUserId, ctx.user.id),
            isNull(projects.deletedAt),
          ))
            .returning({ id: projects.id, name: projects.name, location: projects.location, descricao: projects.descricao, tipoDeObra: projects.tipoDeObra, cubValor: projects.cubValor, cubUf: projects.cubUf, cubMes: projects.cubMes, bdiDeclarado: projects.bdiDeclarado, plannedStart: projects.plannedStart, plannedFinish: projects.plannedFinish, updatedAt: projects.updatedAt });
          if (inicioAlterado) {
            const versionScope = currentVersion
              ? eq(scheduleActivities.versionId, currentVersion.id)
              : isNull(scheduleActivities.versionId);
            await tx.update(scheduleActivities).set({
              critical: 0,
              earlyStart: null,
              earlyFinish: null,
              lateStart: null,
              lateFinish: null,
              totalFloat: null,
              freeFloat: null,
              cpmCalculatedAt: null,
            }).where(and(eq(scheduleActivities.projectId, input.projectId), versionScope));
          }
          return saved;
        });
        if (!updated) throw notFound("Obra não encontrada para atualizar o escopo.");
        return updated;
      }),
    activities: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db)
          return ENV.allowDemoData && input.projectId === 1
            ? demoActivities
            : [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        const rows = await db
          .select()
          .from(scheduleActivities)
          .where(
            versionId == null
              ? and(eq(scheduleActivities.projectId, input.projectId), isNull(scheduleActivities.versionId))
              : and(
                  eq(scheduleActivities.projectId, input.projectId),
                  eq(scheduleActivities.versionId, versionId)
                )
          )
          .orderBy(scheduleActivities.sortOrder);
        return rows;
      }),
    updateActivity: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          activityId: z.number().int().positive(),
          name: z.string().trim().min(2).max(220),
          phase: z.string().trim().min(2).max(80),
           startOffset: z.number().int().min(0),
           earlyStart: z.number().int().min(0).optional(),
           durationDays: z.number().int().positive(),
          plannedQuantity: z.number().positive().optional(),
          productivity: z.number().positive().optional(),
          budgetItemId: z.number().int().positive().nullable().optional(),
          progress: z.number().int().min(0).max(100),
          status: z.enum([
            "Não iniciado",
            "Em andamento",
            "Concluído",
            "Em risco",
          ]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [activity] = await db
          .select({
            id: scheduleActivities.id,
            versionId: scheduleActivities.versionId,
          })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.id, input.activityId),
              eq(scheduleActivities.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!activity) throw notFound("Atividade não encontrada nesta obra.");
        if (activity.versionId == null) {
          throw conflict("A atividade está sem versão de plano; ela precisa ser reconciliada antes de ser editada.");
        }
        const [activityVersion] = await db
          .select({ status: projectPlanVersions.status })
          .from(projectPlanVersions)
          .where(
            and(
              eq(projectPlanVersions.id, activity.versionId),
              eq(projectPlanVersions.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!activityVersion || !["draft", "proposed"].includes(activityVersion.status)) {
          throw conflict("A versão aprovada/histórica está congelada. Abra uma nova versão de trabalho antes de editar a atividade.");
        }
        await db
          .update(scheduleActivities)
          .set({
            name: input.name,
            phase: input.phase,
            startOffset: input.startOffset,
            ...(input.earlyStart !== undefined && { earlyStart: input.earlyStart }),
            durationDays: input.durationDays,
            plannedQuantity: input.plannedQuantity === undefined ? null : String(input.plannedQuantity),
            productivity: input.productivity === undefined ? null : String(input.productivity),
            ...(input.budgetItemId !== undefined && { budgetItemId: input.budgetItemId }),
            progress: input.progress,
            status: input.status,
            critical: 0,
            earlyStart: null,
            earlyFinish: null,
            lateStart: null,
            lateFinish: null,
            totalFloat: null,
            freeFloat: null,
          })
          .where(eq(scheduleActivities.id, input.activityId));
        await recomputeProjectProgress(db, input.projectId);
        return { updated: true as const };
      }),
    wbs: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        return db
          .select()
          .from(wbsNodes)
          .where(
            versionId == null
              ? and(eq(wbsNodes.projectId, input.projectId), isNull(wbsNodes.versionId))
              : and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, versionId))
          )
          .orderBy(wbsNodes.sortOrder, wbsNodes.id);
      }),
    updateWbsNode: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          nodeId: z.number().int().positive(),
          code: z.string().trim().min(1).max(32),
          name: z.string().trim().min(2).max(220),
          nodeType: z.enum(["grupo", "pacote", "entrega"]),
          unit: z.string().trim().max(32).optional(),
          plannedQuantity: z.number().min(0).max(99_999_999_999.999).refine(
          value => Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-7,
          "A quantidade deve ter no máximo 3 casas decimais."
        ).optional(),
          decompositionBasis: z.enum(["project","deliverable","system","discipline","location","phase","component","other"]).optional(), description: z.string().trim().max(5000).optional(), inclusions: z.string().trim().max(5000).optional(), exclusions: z.string().trim().max(5000).optional(), location: z.string().trim().max(180).optional(), responsible: z.string().trim().max(180).optional(), acceptanceCriteria: z.string().trim().max(5000).optional(), scopeStatus: z.string().trim().max(40).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, { acao: "edição da estrutura da EAP", alvo: "trabalho" });
        const node = await resolveWbsNodeInVersion(db, input.projectId, input.nodeId, writable.id);
        if (!node) throw notFound("Item da EAP não encontrado na versão de trabalho.");
        // A unidade é do vocabulário (m², m³, ml, un, pt, vb, conj, kg) — texto
        // livre deixou entrar `"null"` e o lançamento passou como compatível.
        const unidadeValidada = validarUnidadeDoPlano(input.unit);
        if (unidadeValidada.erro) throw badRequest(unidadeValidada.erro);
        if (input.code !== node.code) {
          throw badRequest("O código da EAP é derivado da hierarquia; use a movimentação/reordenação para alterar a numeração.");
        }
        if (!eapNodeCanHaveChildren(input.nodeType)) {
          const children = await db
            .select({ id: wbsNodes.id })
            .from(wbsNodes)
            .where(and(
              eq(wbsNodes.projectId, input.projectId),
              eq(wbsNodes.versionId, writable.id),
              eq(wbsNodes.parentId, node.id)
            ));
          if (children.length > 0) {
            throw badRequest("Não é possível transformar um nó com filhos em pacote de trabalho ou entrega; esses tipos são terminais.");
          }
        }
        await assertAvailableWbsCode(db, input.projectId, input.code, node.id, writable.id);
        return db.transaction(async tx => {
          await tx
            .update(wbsNodes)
            .set({
              code: input.code,
              name: input.name,
              nodeType: input.nodeType as "grupo" | "pacote" | "entrega",
              unit: unidadeValidada.unidade,
              plannedQuantity: input.plannedQuantity == null ? null : input.plannedQuantity.toFixed(3),
              ...(input.decompositionBasis !== undefined && { decompositionBasis: input.decompositionBasis }), ...(input.description !== undefined && { description: input.description }), ...(input.inclusions !== undefined && { inclusions: input.inclusions }), ...(input.exclusions !== undefined && { exclusions: input.exclusions }), ...(input.location !== undefined && { location: input.location }), ...(input.responsible !== undefined && { responsible: input.responsible }), ...(input.acceptanceCriteria !== undefined && { acceptanceCriteria: input.acceptanceCriteria }), ...(input.scopeStatus !== undefined && { scopeStatus: input.scopeStatus }),
            })
            .where(and(eq(wbsNodes.id, node.id), eq(wbsNodes.versionId, writable.id)));
          await tx
            .update(scheduleActivities)
            .set({ wbsCode: input.code, eapRef: input.code })
            .where(
              and(
                eq(scheduleActivities.projectId, input.projectId),
                eq(scheduleActivities.versionId, writable.id),
                eq(scheduleActivities.wbsNodeId, node.id)
              )
            );
          return { updated: true as const };
        });
      }),
    createWbsNode: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        parentId: z.number().int().positive().optional(),
        name: z.string().trim().min(2).max(220),
        nodeType: z.enum(["grupo", "pacote", "entrega"]),
        unit: z.string().trim().max(32).optional(),
        plannedQuantity: z.number().min(0).max(99_999_999_999.999).refine(
          value => Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-7,
          "A quantidade deve ter no máximo 3 casas decimais."
        ).optional(),
        decompositionBasis: z.enum(["project", "deliverable", "system", "discipline", "location", "phase", "component", "other"]).optional(), description: z.string().trim().max(5000).optional(), inclusions: z.string().trim().max(5000).optional(), exclusions: z.string().trim().max(5000).optional(), location: z.string().trim().max(180).optional(), responsible: z.string().trim().max(180).optional(), acceptanceCriteria: z.string().trim().max(5000).optional(), scopeStatus: z.string().trim().max(40).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, { acao: "edição da estrutura da EAP", alvo: "trabalho" });
        const parent = input.parentId
          ? await resolveWbsNodeInVersion(db, input.projectId, input.parentId, writable.id)
          : undefined;
        if (input.parentId && !parent) throw forbidden("O pai selecionado não pertence à versão de trabalho desta obra.");
        if (parent && !eapNodeCanHaveChildren(parent.nodeType)) {
          throw badRequest("Somente grupos podem receber filhos na EAP; pacotes de trabalho e entregas são terminais.");
        }
        const siblings = await db.select().from(wbsNodes).where(parent ? and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.parentId, parent.id), eq(wbsNodes.versionId, writable.id)) : and(eq(wbsNodes.projectId, input.projectId), isNull(wbsNodes.parentId), eq(wbsNodes.versionId, writable.id))).orderBy(wbsNodes.sortOrder);
        if (!parent && siblings.length > 0) {
          throw badRequest("A EAP deve possuir uma única raiz; crie novos itens dentro da raiz existente.");
        }
        const nextNumber = siblings.reduce((max, item) => Math.max(max, Number(item.code.split(".").at(-1)) || 0), 0) + 1;
        const code = parent ? `${parent.code}.${nextNumber}` : `${nextNumber}`;
        await assertAvailableWbsCode(db, input.projectId, code, undefined, writable.id);
        const [created] = await db.insert(wbsNodes).values({
          projectId: input.projectId,
          parentId: parent?.id ?? null,
          code,
          name: input.name,
          level: (parent?.level ?? 0) + 1,
          nodeType: input.nodeType,
          unit: (() => {
            const validada = validarUnidadeDoPlano(input.unit);
            if (validada.erro) throw badRequest(validada.erro);
            return validada.unidade;
          })(),
          plannedQuantity: input.plannedQuantity == null ? null : input.plannedQuantity.toFixed(3),
          decompositionBasis: input.decompositionBasis,
          description: input.description ?? null,
          inclusions: input.inclusions ?? null,
          exclusions: input.exclusions ?? null,
          location: input.location ?? null,
          responsible: input.responsible ?? null,
          acceptanceCriteria: input.acceptanceCriteria ?? null,
          scopeStatus: input.scopeStatus ?? "rascunho",
          sortOrder: siblings.length,
          versionId: writable.id,
        }).returning({ id: wbsNodes.id });
        return created;
      }),
    moveWbsNode: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), nodeId: z.number().int().positive(), targetParentId: z.number().int().positive().nullable(), targetIndex: z.number().int().min(0).default(0) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, { acao: "edição da estrutura da EAP", alvo: "trabalho" });
        const resolvedNode = await resolveWbsNodeInVersion(db, input.projectId, input.nodeId, writable.id);
        const resolvedParent = input.targetParentId === null
          ? null
          : await resolveWbsNodeInVersion(db, input.projectId, input.targetParentId, writable.id);
        if (!resolvedNode) throw notFound("Item da EAP não encontrado nesta obra.");
        if (input.targetParentId !== null && !resolvedParent) throw badRequest("Destino inválido.");

        return db.transaction(async tx => {
          const all = await tx
            .select()
            .from(wbsNodes)
            .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id)));
          const node = all.find(item => item.id === resolvedNode.id);
          const parent = resolvedParent === null
            ? null
            : all.find(item => item.id === resolvedParent.id) ?? null;
          if (!node) throw notFound("Item da EAP não encontrado nesta obra.");
          if (input.targetParentId === null && node.parentId !== null) {
            throw badRequest("A EAP deve possuir uma única raiz; não mova um item subordinado para a raiz.");
          }
          if (resolvedParent !== null && !parent) throw badRequest("Destino inválido.");
          if (parent && !eapNodeCanHaveChildren(parent.nodeType)) {
            throw badRequest("Somente grupos podem receber filhos na EAP; pacotes de trabalho e entregas são terminais.");
          }

          const byId = new Map(all.map(item => [item.id, item]));
          let ancestor = parent;
          while (ancestor) {
            if (ancestor.id === node.id) {
              throw badRequest("Não é possível mover um item para dentro de sua própria descendência.");
            }
            ancestor = ancestor.parentId === null ? null : byId.get(ancestor.parentId) ?? null;
          }

          const compareOrder = (left: typeof all[number], right: typeof all[number]) =>
            left.sortOrder - right.sortOrder || left.id - right.id;
          const children = new Map<number | null, typeof all>();
          for (const item of all) {
            const current = children.get(item.parentId) ?? [];
            current.push(item);
            children.set(item.parentId, current);
          }
          for (const siblings of Array.from(children.values())) siblings.sort(compareOrder);

          const oldSiblings = (children.get(node.parentId) ?? []).filter(item => item.id !== node.id);
          const targetSiblings = (children.get(parent?.id ?? null) ?? []).filter(item => item.id !== node.id);
          const targetIndex = Math.min(input.targetIndex, targetSiblings.length);
          const nextTargetSiblings = [...targetSiblings];
          nextTargetSiblings.splice(targetIndex, 0, node);
          children.set(node.parentId, oldSiblings);
          children.set(parent?.id ?? null, nextTargetSiblings);

          const desired = new Map<number, { parentId: number | null; code: string; level: number; sortOrder: number }>();
          const visit = (parentId: number | null, prefix: string, level: number) => {
            const siblings = children.get(parentId) ?? [];
            siblings.forEach((item, index) => {
              const code = prefix ? `${prefix}.${index + 1}` : `${index + 1}`;
              desired.set(item.id, { parentId, code, level, sortOrder: index });
              visit(item.id, code, level + 1);
            });
          };
          visit(null, "", 1);

          const updates = Array.from(desired.entries());
          if (updates.length) {
            for (const [id] of updates) {
              await tx
                .update(wbsNodes)
                .set({ code: `__wbs_tmp__${id}` })
                .where(
                  and(
                    eq(wbsNodes.id, id),
                    eq(wbsNodes.projectId, input.projectId),
                    eq(wbsNodes.versionId, writable.id)
                  )
                );
            }

            for (const [id, value] of updates) {
              await tx
                .update(wbsNodes)
                .set({
                  parentId: value.parentId,
                  code: value.code,
                  level: value.level,
                  sortOrder: value.sortOrder,
                })
                .where(
                  and(
                    eq(wbsNodes.id, id),
                    eq(wbsNodes.projectId, input.projectId),
                    eq(wbsNodes.versionId, writable.id)
                  )
                );

              await tx
                .update(scheduleActivities)
                .set({ wbsCode: value.code, eapRef: value.code })
                .where(
                  and(
                    eq(scheduleActivities.projectId, input.projectId),
                    eq(scheduleActivities.versionId, writable.id),
                    eq(scheduleActivities.wbsNodeId, id)
                  )
                );
            }
          }
          const moved = desired.get(node.id);
          return {
            moved: true as const,
            nodeId: node.id,
            code: moved?.code ?? node.code,
            affectedNodeIds: updates.map(([id]) => id),
          };
        });
      }),
    duplicateWbsNode: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), nodeId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, { acao: "edição da estrutura da EAP", alvo: "trabalho" });
        const mapped = await resolveWbsNodeInVersion(db, input.projectId, input.nodeId, writable.id);
        if (!mapped) throw notFound("Item da EAP não encontrado nesta obra.");
        const [source] = await db.select().from(wbsNodes).where(and(eq(wbsNodes.id, mapped.id), eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id))).limit(1);
        if (!source) throw notFound("Item da EAP não encontrado nesta obra.");
        if (source.parentId === null) {
          throw badRequest("Não é possível duplicar a raiz única da EAP; duplique um nó interno.");
        }
        const siblings = await db.select().from(wbsNodes).where(source.parentId === null ? and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id), isNull(wbsNodes.parentId)) : and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id), eq(wbsNodes.parentId, source.parentId))).orderBy(wbsNodes.sortOrder);
        const nextNumber = siblings.reduce((max, item) => Math.max(max, Number(item.code.split(".").at(-1)) || 0), 0) + 1;
        const code = source.parentId
          ? `${source.code.split(".").slice(0, -1).join(".")}.${nextNumber}`
          : `${nextNumber}`;
        await assertAvailableWbsCode(db, input.projectId, code, undefined, writable.id);
        const [created] = await db.insert(wbsNodes).values({ projectId: input.projectId, parentId: source.parentId, code, name: `${source.name} (cópia)`, level: source.level, nodeType: source.nodeType, unit: source.unit, plannedQuantity: source.plannedQuantity, sortOrder: siblings.length, versionId: writable.id }).returning({ id: wbsNodes.id });
        return created;
      }),
    deleteWbsNode: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), nodeId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, { acao: "edição da estrutura da EAP", alvo: "trabalho" });
        const mapped = await resolveWbsNodeInVersion(db, input.projectId, input.nodeId, writable.id);
        if (!mapped) throw notFound("Item da EAP não encontrado nesta obra.");
        const [node] = await db.select().from(wbsNodes).where(and(eq(wbsNodes.id, mapped.id), eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id))).limit(1);
        if (!node) throw notFound("Item da EAP não encontrado nesta obra.");
        const all = await db.select({ id: wbsNodes.id, code: wbsNodes.code }).from(wbsNodes).where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id)));
        const ids = all.filter(item => item.id === node.id || item.code.startsWith(`${node.code}.`)).map(item => item.id);
        const linkedActivities = ids.length
          ? await db.select({ id: scheduleActivities.id }).from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, writable.id), inArray(scheduleActivities.wbsNodeId, ids)))
          : [];
        if (linkedActivities.length) throw badRequest("Não é possível excluir uma EAP vinculada a atividades. Realoque ou remova as atividades primeiro.");
        const linkedBudgetItems = ids.length
          ? await db.select({ id: budgetItems.id }).from(budgetItems).where(inArray(budgetItems.wbsNodeId, ids))
          : [];
        if (linkedBudgetItems.length) throw badRequest("Não é possível excluir uma EAP vinculada ao orçamento. Realoque ou remova os itens primeiro.");
        if (ids.length) await db.delete(wbsNodes).where(and(eq(wbsNodes.versionId, writable.id), inArray(wbsNodes.id, ids)));
        return { deleted: true as const, count: ids.length };
      }),
    dependencies: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        return db
          .select()
          .from(scheduleDependencies)
          .where(
            versionId == null
              ? and(eq(scheduleDependencies.projectId, input.projectId), isNull(scheduleDependencies.versionId))
              : and(eq(scheduleDependencies.projectId, input.projectId), eq(scheduleDependencies.versionId, versionId))
          );
      }),
    trash: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db.select().from(projects).where(and(eq(projects.ownerUserId, ctx.user.id), sql`${projects.deletedAt} is not null`)).orderBy(desc(projects.deletedAt));
    }),
    moveToTrash: adminProcedure
      .input(z.object({ projectId: z.number().int().positive(), confirmationName: z.string().min(1) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [project] = await db.select().from(projects).where(and(eq(projects.id, input.projectId), eq(projects.ownerUserId, ctx.user.id))).limit(1);
        if (!project) throw notFound("Obra não encontrada.");
        if (project.name !== input.confirmationName) throw badRequest("O nome de confirmação não confere.");
        await db.update(projects).set({ deletedAt: new Date(), deletedAtBy: ctx.user.id }).where(eq(projects.id, input.projectId));
        return { moved: true as const };
      }),
    restoreFromTrash: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await db.update(projects).set({ deletedAt: null, deletedAtBy: null }).where(and(eq(projects.id, input.projectId), eq(projects.ownerUserId, ctx.user.id)));
        return { restored: true as const };
      }),
    createDemoGantt: protectedProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Banco de dados não configurado.");

      // Idempotência: reutiliza a demonstração ativa do usuário em vez de
      // criar uma nova obra a cada clique em "Ver obra demonstrativa".
      const demoName = "Obra demonstrativa — Gantt e Linha de Balanço";
      const [existingDemo] = await db
        .select()
        .from(projects)
        .where(and(
          eq(projects.ownerUserId, ctx.user.id),
          eq(projects.name, demoName),
          isNull(projects.deletedAt),
        ))
        .orderBy(desc(projects.updatedAt))
        .limit(1);
      if (existingDemo) return existingDemo;

      // Cenário explicitamente demonstrativo: mantém uma âncora visual, mas o
      // término é calculado somente depois do CPM.
      const plannedStart = new Date();
      const code = `DEMO-${Date.now().toString(36).slice(-6).toUpperCase()}`;
      const [createdId] = await db.insert(projects).values({
        ownerUserId: ctx.user.id,
        code,
        name: demoName,
        location: "Demonstração",
        status: "Planejamento",
        progress: 0,
        plannedStart,
        plannedFinish: null,
      }).returning({ id: projects.id });
      await seedStarterPlan(db, createdId.id);
      const [created] = await db.select().from(projects).where(eq(projects.id, createdId.id)).limit(1);
      return created;
    }),
    create: protectedProcedure
      .input(
        z
          .object({
            name: z.string().trim().min(2).max(180),
            location: z.string().trim().min(2).max(180).default("A cadastrar"),
            plannedStart: z.date().nullable().optional(),
            descricao: z.string().trim().max(4000).optional(),
            tipoDeObra: z.enum(["edificio", "reforma", "pavimentacao", "saneamento", "todos"]).optional(),
          })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db)
          throw new Error(
            "Banco de dados não configurado; a obra não foi persistida."
          );
        const code = `OB-${Date.now().toString(36).slice(-6).toUpperCase()}`;
        return db.transaction(async tx => {
          const [createdId] = await tx
            .insert(projects)
            .values({
              ownerUserId: ctx.user.id,
              code,
              name: input.name,
              location: input.location,
              descricao: input.descricao ?? null,
              tipoDeObra: input.tipoDeObra ?? null,
              status: "Planejamento",
              progress: 0,
              plannedStart: input.plannedStart ?? null,
              plannedFinish: null,
            })
            .returning({ id: projects.id });
          const [planVersion] = await tx.insert(projectPlanVersions).values({ projectId: createdId.id, versionNumber: 1, status: "draft", notes: "Versão inicial aguardando proposta e revisão da EAP pelo Arquimedes.", createdBy: ctx.user.id }).returning({ id: projectPlanVersions.id });
          await tx.insert(agentProjectStates).values({ projectId: createdId.id, stage: "EAP_PROPOSTA", activeSection: "eap", activeSubtab: "estrutura" });
          const [created] = await tx
            .select()
            .from(projects)
            .where(eq(projects.id, createdId.id))
            .limit(1);
          return created;
        });
      }),
    initializePlan: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [project] = await db
          .select()
          .from(projects)
          .where(accessibleProjectCondition(input.projectId, ctx.user.id))
          .limit(1);
        if (!project)
          throw forbidden("Obra não encontrada ou sem permissão de acesso.");
        const existing = await db
          .select({ id: wbsNodes.id })
          .from(wbsNodes)
          .where(eq(wbsNodes.projectId, input.projectId))
          .limit(1);
        if (existing.length) {
          const fronts = await db
            .select({ id: productionFronts.id })
            .from(productionFronts)
            .where(eq(productionFronts.projectId, input.projectId))
            .limit(1);
          if (!fronts.length) await seedProductionCatalog(db, input.projectId);
          return { initialized: false as const };
        }
        await seedStarterPlan(db, input.projectId);
        return { initialized: true as const };
      }),
    setBaseReferencia: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          baseReferencia: z.enum(["SEINFRA", "SINAPI", "PROPRIA"]),
          reference: z.string().trim().min(2).max(20),
          confirm: z.boolean().default(false),
          catalogId: z.number().int().positive().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db
          .select()
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        if (!project) throw notFound("Obra não encontrada.");
        const previousBase = project.baseReferencia;
        const changing =
          previousBase !== null &&
          (previousBase !== input.baseReferencia ||
            project.baseReferenciaRef !== input.reference);
        if (changing) {
          const [approved] = await db
            .select({ id: budgetVersions.id })
            .from(budgetVersions)
            .where(
              and(
                eq(budgetVersions.projectId, input.projectId),
                eq(budgetVersions.status, "aprovado")
              )
            )
            .limit(1);
          if (approved && !input.confirm) {
            throw conflict(
              "Esta obra já tem orçamento aprovado com a base atual. Confirme explicitamente a troca (confirm=true); preços congelados não serão alterados."
            );
          }
        }
        await db
          .update(projects)
          .set({
            baseReferencia: input.baseReferencia,
            baseReferenciaRef: input.reference,
          })
          .where(eq(projects.id, input.projectId));
        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: changing ? "base_changed" : "base_defined",
          payload: {
            from: previousBase,
            fromRef: project.baseReferenciaRef,
            to: input.baseReferencia,
            toRef: input.reference,
            catalogId: input.catalogId ?? null,
            confirmed: input.confirm,
            at: new Date().toISOString(),
          },
        });
        return {
          baseReferencia: input.baseReferencia,
          baseReferenciaRef: input.reference,
        };
      }),
  }),
  eap: router({
    eapDictionaryStandard: protectedProcedure.input(z.object({projectId:z.number().int().positive()})).query(async({ctx,input})=>{
      const db=await getDb(); if(!db) return {status:"pending" as const,requiredFields:[],conditionalFields:[],summary:"Banco de dados não configurado."};
      await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const rows=await db.select().from(agentDecisions).where(and(eq(agentDecisions.projectId,input.projectId),eq(agentDecisions.stage,"EAP_DICIONARIO"))).orderBy(desc(agentDecisions.createdAt)).limit(1);
      if(!rows[0]) return {status:"pending" as const,requiredFields:[],conditionalFields:[],summary:"Padrão do dicionário ainda não aprovado."};
      const scope=parseJsonValue(rows[0].scopeJson) as {requiredFields?:string[];conditionalFields?:string[]}|null;
      return {status:rows[0].decision==="rejected"?"rejected" as const:"approved" as const,requiredFields:scope?.requiredFields??[],conditionalFields:scope?.conditionalFields??[],summary:rows[0].reason??""};
    }),
    decideEapDictionaryStandard: protectedProcedure.input(z.object({projectId:z.number().int().positive(),decision:z.enum(["approved","partially_approved","rejected"]),requiredFields:z.array(z.string()).max(30),conditionalFields:z.array(z.string()).max(30),summary:z.string().max(2000)})).mutation(async({ctx,input})=>{
      const db=await getDb(); if(!db) throw new Error("Banco de dados não configurado."); await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const [decision]=await db.insert(agentDecisions).values({projectId:input.projectId,userId:ctx.user.id,stage:"EAP_DICIONARIO",decision:input.decision,scopeJson:JSON.stringify({requiredFields:input.requiredFields,conditionalFields:input.conditionalFields}),reason:input.summary}).returning({id:agentDecisions.id});
      return {saved:true as const,decisionId:decision.id};
    }),
    validateWbsStructure: protectedProcedure.input(z.object({projectId:z.number().int().positive()})).query(async({ctx,input})=>{
      const db=await getDb(); if(!db) return {valid:true,issues:[],summary:{errors:0,warnings:0,costErrors:0}};
      await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const versionId=await getCurrentPlanVersionId(db,input.projectId);
      const [nodes,dictionaryDecision]=await Promise.all([
        db.select().from(wbsNodes).where(
          versionId == null
            ? and(eq(wbsNodes.projectId,input.projectId),isNull(wbsNodes.versionId))
            : and(eq(wbsNodes.projectId,input.projectId),eq(wbsNodes.versionId,versionId))
        ).orderBy(wbsNodes.sortOrder,wbsNodes.id),
        db.select({scopeJson:agentDecisions.scopeJson}).from(agentDecisions)
          .where(and(eq(agentDecisions.projectId,input.projectId),eq(agentDecisions.stage,"EAP_DICIONARIO"),eq(agentDecisions.decision,"approved")))
          .orderBy(desc(agentDecisions.createdAt)).limit(1),
      ]);
      const dictionary=parseJsonValue(dictionaryDecision[0]?.scopeJson) as {requiredFields?:unknown}|null;
      // A mesma validação de aprovação usada pelo gate deve ser visível ao
      // engenheiro; a checagem estrutural sozinha escondia alertas de escopo.
      const result=validateEapForApproval(nodes,dictionary?.requiredFields);
      // UM critério só: a mesma lista que o gate de aprovação usa, devolvida
      // para a tela. Antes a tela contava `severity === "error"` por conta
      // própria e mostrava "0 erro(s)" com sete folhas bloqueando.
      const bloqueios = getEapApprovalBlockers(result.issues);
      const errors=bloqueios.length;
      const warnings=result.issues.length-bloqueios.length;
      return {...result,blockingIssues:bloqueios,summary:{nodes:nodes.length,leaves:nodes.filter(n=>!nodes.some(child=>child.parentId===n.id)).length,errors,warnings,costErrors:0}};
    }),
    eapArquimedesReview: protectedProcedure.input(z.object({projectId:z.number().int().positive()})).query(async({ctx,input})=>{
      const db=await getDb(); if(!db) return {proposal:null,createdAt:null,mode:"analisar",resolutionCycle:null};
      await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const rows=await db.select().from(agentMemories).where(and(eq(agentMemories.projectId,input.projectId),eq(agentMemories.ownerUserId,ctx.user.id),eq(agentMemories.category,"eap_proposal"),eq(agentMemories.status,"proposed"))).orderBy(desc(agentMemories.updatedAt)).limit(1);
      return {proposal:rows[0]?(parseJsonValue(rows[0].valueJson) as ArquimedesEapProposal):null,createdAt:rows[0]?.updatedAt??null,mode:rows[0]?.sourceRef==="arquimedes-eap-review"?"resolver_bloqueios":"analisar",resolutionCycle:null};
    }),
    analisarEapComArquimedes: protectedProcedure.input(z.object({projectId:z.number().int().positive(),mode:z.enum(["analisar","resolver_bloqueios"]).optional()})).mutation(async({ctx,input})=>{
      const db=await getDb(); if(!db) throw new Error("Banco de dados não configurado."); await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const current=await getCurrentPlanVersion(input.projectId);
      const nodes=current
        ? await db.select().from(wbsNodes).where(and(eq(wbsNodes.projectId,input.projectId),eq(wbsNodes.versionId,current.id))).orderBy(wbsNodes.sortOrder,wbsNodes.id)
        : [];
      const [project]=await db.select({name:projects.name,descricao:projects.descricao,tipoDeObra:projects.tipoDeObra}).from(projects).where(eq(projects.id,input.projectId)).limit(1);
      if(!project) throw notFound("Obra não encontrada.");
      let proposal: ArquimedesEapProposal;
      if (nodes.length > 0) {
        const codeById = new Map(nodes.map(node => [node.id, node.code]));
        const currentNodes = nodes.map(node => ({
          id: node.id,
          code: node.code,
          name: node.name,
          parentId: node.parentId,
          level: node.level,
          nodeType: node.nodeType,
          unit: node.unit,
          plannedQuantity: node.plannedQuantity,
          location: node.location,
          responsible: node.responsible,
          description: node.description,
          inclusions: node.inclusions,
          exclusions: node.exclusions,
          acceptanceCriteria: node.acceptanceCriteria,
          decompositionBasis: node.decompositionBasis,
        }));
        const validation = validateEapForApproval(nodes);
        const resolutionIssues = validation.issues.map(issue => ({
          code: issue.code,
          message: issue.message,
          entityRef: issue.entityRef,
        }));
        const resolutionPlan = buildEapResolutionPlan(
          nodes.map(node => ({
            nodeId: node.id,
            code: node.code,
            name: node.name,
            parentCode: node.parentId == null ? null : codeById.get(node.parentId) ?? null,
            description: node.description,
            inclusions: node.inclusions,
            exclusions: node.exclusions,
            responsible: node.responsible,
            acceptanceCriteria: node.acceptanceCriteria,
          })),
          resolutionIssues,
        );
        const resolutionTargets = Array.from(new Set(resolutionPlan.flatMap(group => group.affectedNodeIds)))
          .map(nodeId => {
            const node = nodes.find(item => item.id === nodeId);
            if (!node) return null;
            return {
              nodeId: node.id,
              code: node.code,
              name: node.name,
              parentCode: node.parentId == null ? null : codeById.get(node.parentId) ?? null,
              description: node.description,
              inclusions: node.inclusions,
              exclusions: node.exclusions,
            };
          })
          .filter((node): node is NonNullable<typeof node> => node !== null);
        const context: ArquimedesProjectContext = {
          projectId: input.projectId,
          planVersionId: current?.id ?? null,
          name: project.name,
          description: project.descricao,
          tipoDeObra: project.tipoDeObra,
          stage: "EAP_REVISAO",
          wbs: currentNodes.map(node => ({
            ...node,
            plannedQuantity: node.plannedQuantity == null ? null : String(node.plannedQuantity),
          })),
        };
        const generated = await proposeEapWithArquimedes(context, new GatewayArquimedesProvider(), {
          mode: input.mode === "resolver_bloqueios" ? "resolver_bloqueios" : "analisar",
          resolutionIssues,
          resolutionTargets,
          resolutionPlan,
        });
        proposal = parseEapProposal(generated.raw);
        proposal.resolutionPlan = resolutionPlan;
        proposal = validateAndNormalizeEapProposal(nodes, proposal);
      } else {
        proposal=buildInitialEapProposal(project, false);
      }
      // Preenche unidade e quantidade que o agente deixou em branco (o template já preenche as suas).
      proposal = preencherQuantidadesDaProposta(proposal, project);
      await db.update(agentMemories).set({status:"obsolete",updatedAt:new Date()}).where(and(eq(agentMemories.projectId,input.projectId),eq(agentMemories.ownerUserId,ctx.user.id),eq(agentMemories.category,"eap_proposal"),eq(agentMemories.status,"proposed")));
      await db.insert(agentMemories).values({projectId:input.projectId,ownerUserId:ctx.user.id,scope:"project",category:"eap_proposal",memoryKey:"latest",valueJson:JSON.stringify(proposal),sourceType:"arquimedes",sourceRef:nodes.length>0?"arquimedes-eap-review":"eap-estrutura-base-por-tipologia",confidence:"medium",status:"proposed"});
      return {proposal};
    }),
    aplicarPropostaEap: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), confirm: z.literal(true), proposal: eapProposalInput }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return applyEapProposalToDraft({
          projectId: input.projectId,
          userId: ctx.user.id,
          proposal: input.proposal as ArquimedesEapProposal,
        });
      }),
    enviarEapParaRevisao: protectedProcedure.input(z.object({projectId:z.number().int().positive()})).mutation(async({ctx,input})=>{
      const db=await getDb(); if(!db) throw new Error("Banco de dados não configurado."); await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const [state]=await db.select().from(agentProjectStates).where(eq(agentProjectStates.projectId,input.projectId)).limit(1);
      if(!state) await db.insert(agentProjectStates).values({projectId:input.projectId,stage:"EAP_REVISAO"}); else await db.update(agentProjectStates).set({stage:"EAP_REVISAO",updatedAt:new Date()}).where(eq(agentProjectStates.projectId,input.projectId));
      return {stage:"EAP_REVISAO" as const};
    }),
    // Preenche o dicionário das folhas com o texto que o template da tipologia
    // já escreveu (inclusões, exclusões, critério de aceitação) e, se informado,
    // com um responsável comum.
    //
    // Por que existe: sem esses campos a EAP não pode ser aprovada, e sem
    // aprovação não há atividade, CPM, baseline nem produção. Na obra 27 eram
    // 32 folhas × 4 campos digitados à mão, um por um, no meio do caminho.
    // A regra é conservadora: nunca sobrescreve o que o engenheiro já escreveu,
    // salvo `sobrescrever: true`, e não inventa unidade nem quantidade — esses
    // pertencem ao levantamento quantitativo.
    completarDicionarioDasFolhas: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        responsavel: z.string().trim().min(2).max(180).optional(),
        sobrescrever: z.boolean().default(false),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db
          .select({ tipoDeObra: projects.tipoDeObra })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        if (!project) throw notFound("Obra não encontrada.");
        const tipo = (["edificio", "reforma", "pavimentacao", "saneamento", "todos"] as const)
          .find(item => item === project.tipoDeObra) ?? "edificio";
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id);
        const nodes = await db
          .select()
          .from(wbsNodes)
          .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id)))
          .orderBy(wbsNodes.sortOrder, wbsNodes.id);
        const paiIds = new Set(nodes.map(node => node.parentId).filter((id): id is number => id != null));
        const folhas = nodes.filter(node => !paiIds.has(node.id) && eapNodeCanHaveChildren(node.nodeType) === false);
        if (!folhas.length) throw badRequest("A versão de trabalho não tem folhas para receber o dicionário.");

        const normalizar = (valor: unknown) => String(valor ?? "")
          .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
        const porNome = new Map<string, TemplateEapNode>();
        for (const grupo of templateDaEap(tipo)) {
          porNome.set(normalizar(grupo.name), grupo);
          for (const filho of grupo.children ?? []) porNome.set(normalizar(filho.name), filho);
        }

        const campos = ["description", "inclusions", "exclusions", "acceptanceCriteria"] as const;
        let atualizadas = 0;
        let camposPreenchidos = 0;
        const semTemplate: string[] = [];

        for (const folha of folhas) {
          const referencia = porNome.get(normalizar(folha.name));
          if (!referencia) semTemplate.push(`${folha.code} ${folha.name}`);
          const patch: Record<string, string> = {};
          for (const campo of campos) {
            const vazio = !String(folha[campo] ?? "").trim();
            const sugerido = String(referencia?.[campo] ?? "").trim();
            if (sugerido && (input.sobrescrever || vazio)) {
              if (String(folha[campo] ?? "") !== sugerido) {
                patch[campo] = sugerido;
                camposPreenchidos += 1;
              }
            }
          }
          if (input.responsavel && (input.sobrescrever || !String(folha.responsible ?? "").trim())) {
            if (String(folha.responsible ?? "") !== input.responsavel) {
              patch.responsible = input.responsavel;
              camposPreenchidos += 1;
            }
          }
          if (Object.keys(patch).length === 0) continue;
          await db.update(wbsNodes)
            .set({ ...patch, scopeStatus: folha.scopeStatus ?? "rascunho" })
            .where(and(eq(wbsNodes.id, folha.id), eq(wbsNodes.projectId, input.projectId)));
          atualizadas += 1;
        }

        return {
          folhas: folhas.length,
          atualizadas,
          camposPreenchidos,
          semTemplate,
          template: tipo,
          message: atualizadas
            ? `${atualizadas} folha(s) completadas a partir do template (${tipo}). Revise e aprove a versão.`
            : "Nenhuma folha precisava de complemento: o dicionário já está preenchido.",
        };
      }),
    generateEapFromCatalog: protectedProcedure.input(z.object({projectId:z.number().int().positive(),confirm:z.boolean().optional(),refazer:z.boolean().optional(),tipoDeObra:z.enum(["edificio","reforma","pavimentacao","saneamento","todos"]).optional()})).mutation(async({ctx,input})=>{
      const db=await getDb(); if(!db) throw new Error("Banco de dados não configurado."); await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const [project]=await db.select({tipoDeObra:projects.tipoDeObra}).from(projects).where(eq(projects.id,input.projectId)).limit(1);
      if(!project) throw notFound("Obra não encontrada.");
      const tiposValidos=["edificio","reforma","pavimentacao","saneamento","todos"] as const;
      const tipoCadastrado=tiposValidos.find(tipo=>tipo===project.tipoDeObra);
      const tipoDeObra=input.tipoDeObra ?? tipoCadastrado;
      if(!tipoDeObra) throw badRequest("Informe a natureza da obra antes de gerar a estrutura-base.");
      const writable=await ensureWritablePlanVersion(input.projectId,ctx.user.id);
      const semeadura=await semearEapDoCatalogo(db,input.projectId,{tipoDeObra,versionId:writable.id});
      if(semeadura.nosCriados===0) throw badRequest(semeadura.aviso ?? "A estrutura-base não foi criada.");
      return {semeadura,message:"Estrutura-base da EAP criada como rascunho versionado. Nenhuma atividade, dependência ou item de orçamento foi criado; revise e complete o dicionário antes de aprovar."};
    }),
  }),
  production: router({
    createFront: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          code: z.string().trim().min(1).max(32),
          name: z.string().trim().min(2).max(180),
          location: z.string().trim().max(180).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [created] = await db
          .insert(productionFronts)
          .values({
            projectId: input.projectId,
            code: input.code,
            name: input.name,
            location: input.location || null,
            status: "ativa",
          })
          .returning({ id: productionFronts.id });
        return created;
      }),
    createTeam: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          name: z.string().trim().min(2).max(180),
          trade: z.string().trim().min(2).max(120),
          memberCount: z.number().int().min(0).max(999).default(0),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [created] = await db
          .insert(productionTeams)
          .values({ ...input, active: 1 })
          .returning({ id: productionTeams.id, name: productionTeams.name });
        return created;
      }),
    createUnit: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          code: z.string().trim().min(1).max(32),
          name: z.string().trim().min(2).max(180),
          unitType: z.string().trim().min(2).max(80),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [created] = await db
          .insert(productionUnits)
          .values({ ...input, sortOrder: 0 })
          .returning({ id: productionUnits.id });
        return created;
      }),
    fronts: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return db
          .select()
          .from(productionFronts)
          .where(eq(productionFronts.projectId, input.projectId))
          .orderBy(productionFronts.name);
      }),
    teams: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return db
          .select()
          .from(productionTeams)
          .where(eq(productionTeams.projectId, input.projectId))
          .orderBy(productionTeams.name);
      }),
    /**
     * PRODUÇÃO POR EQUIPE (10/12/2026).
     *
     * O registro do dia passou a dizer QUEM executou. Esta leitura fecha o
     * ciclo: quantos dias a equipe trabalhou, quanto entregou, em quais serviços
     * e até quando — é isso que fecha pacote com os funcionários (equipe ×
     * serviço) e mostra quem já terminou e está livre.
     *
     * Só conta lançamento confirmado e não-exemplo, a mesma régua do avanço.
     *
     * "Fechado" tem DUAS réguas e elas divergem:
     *  - o campo diz "concluí" (último relato de prazo);
     *  - a conta diz se a quantidade chegou ao planejado.
     * Quando o campo fecha e a quantidade não chegou, o pacote não é fechado:
     * é divergência, e ela aparece na tela em vez de virar um total bonito.
     */
    porEquipe: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { equipes: [], semEquipe: { lancamentos: 0, atividades: 0 } };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const linhas = await db
          .select({
            equipeId: productionEntries.teamId,
            equipe: productionTeams.name,
            oficio: productionTeams.trade,
            integrantes: productionTeams.memberCount,
            activityId: productionEntries.activityId,
            atividade: scheduleActivities.name,
            wbsCode: scheduleActivities.wbsCode,
            unidade: productionEntries.measurementUnit,
            quantidade: productionEntries.quantity,
            dia: productionEntries.productionDate,
            statusAtividade: scheduleActivities.status,
            planejado: scheduleActivities.plannedQuantity,
          })
          .from(productionEntries)
          .leftJoin(productionTeams, eq(productionTeams.id, productionEntries.teamId))
          .leftJoin(scheduleActivities, eq(scheduleActivities.id, productionEntries.activityId))
          .where(and(
            eq(productionEntries.projectId, input.projectId),
            eq(productionEntries.status, "confirmada"),
            eq(productionEntries.exemplo, 0),
          ));

        /**
         * A data vem como `Date` de um driver e como texto ISO de outro.
         * `String(new Date(...)).slice(0, 10)` devolve "Wed Dec 09": o dia vira
         * o nome do dia da semana e "qual foi o último dia" passa a comparar
         * letras. O teste pegou isso no resumo por equipe.
         */
        const diaIso = (valor: Date | string) =>
          valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor).slice(0, 10);

        // Último relato de prazo por atividade: é o que o mestre marcou no dia.
        const relatos = await db          .select({
            activityId: activityScheduleUpdates.activityId,
            status: activityScheduleUpdates.status,
            posicao: activityScheduleUpdates.positionDate,
          })
          .from(activityScheduleUpdates)
          .where(eq(activityScheduleUpdates.projectId, input.projectId));
        const ultimoRelato = new Map<number, { status: string; posicao: Date | string }>();
        for (const relato of relatos) {
          const anterior = ultimoRelato.get(relato.activityId);
          if (!anterior || diaIso(relato.posicao) >= diaIso(anterior.posicao)) {
            ultimoRelato.set(relato.activityId, { status: String(relato.status), posicao: relato.posicao });
          }
        }

        type Pacote = {
          nome: string; codigo: string; unidade: string;
          /** Quanto ESTA equipe entregou do serviço. */
          quantidade: number;
          /** Quanto a obra inteira já entregou — é a régua do planejado. */
          totalObra: number;
          planejado: number | null; concluida: boolean; relatoConcluido: boolean;
        };
        type Resumo = {
          equipeId: number | null; equipe: string; oficio: string | null; integrantes: number;
          lancamentos: number; dias: Set<string>; atividades: Map<number, Pacote>;
          porUnidade: Map<string, number>; ultimoDia: string;
        };

        // O total do SERVIÇO soma todas as equipes (inclusive quem não informou
        // equipe). Comparar a fatia de uma equipe com o planejado da obra dizia
        // "87,9%" num serviço já 100% executado — e o pacote aparecia como
        // fechado ao lado do próprio percentual contradizendo isso.
        const totalPorAtividade = new Map<number, number>();
        for (const linha of linhas) {
          const chave = Number(linha.activityId);
          totalPorAtividade.set(chave, (totalPorAtividade.get(chave) ?? 0) + Number(linha.quantidade));
        }

        const porEquipe = new Map<number | null, Resumo>();
        for (const linha of linhas) {
          const dia = diaIso(linha.dia);
          const resumo = porEquipe.get(linha.equipeId) ?? {
            equipeId: linha.equipeId,
            equipe: linha.equipe ?? "sem equipe informada",
            oficio: linha.oficio ?? null,
            integrantes: Number(linha.integrantes ?? 0),
            lancamentos: 0, dias: new Set<string>(), atividades: new Map(), porUnidade: new Map(), ultimoDia: dia,
          };
          resumo.lancamentos += 1;
          resumo.dias.add(dia);
          resumo.porUnidade.set(String(linha.unidade), (resumo.porUnidade.get(String(linha.unidade)) ?? 0) + Number(linha.quantidade));
          const chave = Number(linha.activityId);
          const atual = resumo.atividades.get(chave) ?? {
            nome: String(linha.atividade ?? ""), codigo: String(linha.wbsCode ?? ""),
            unidade: String(linha.unidade), quantidade: 0,
            totalObra: totalPorAtividade.get(chave) ?? 0,
            planejado: linha.planejado == null ? null : Number(linha.planejado),
            concluida: String(linha.statusAtividade ?? "") === "Concluído",
            relatoConcluido: ultimoRelato.get(chave)?.status === "concluida",
          };
          atual.quantidade += Number(linha.quantidade);
          resumo.atividades.set(chave, atual);
          if (dia > resumo.ultimoDia) resumo.ultimoDia = dia;
          porEquipe.set(linha.equipeId, resumo);
        }

        const equipes = [...porEquipe.values()]
          .filter(resumo => resumo.equipeId != null)
          .map(resumo => ({
            equipeId: resumo.equipeId as number,
            equipe: resumo.equipe,
            oficio: resumo.oficio,
            integrantes: resumo.integrantes,
            lancamentos: resumo.lancamentos,
            diasTrabalhados: resumo.dias.size,
            ultimoDia: resumo.ultimoDia,
            porUnidade: [...resumo.porUnidade.entries()].map(([unidade, quantidade]) => ({ unidade, quantidade: Number(quantidade.toFixed(3)) })),
            pacotes: [...resumo.atividades.values()]
              .map(pacote => {
                const percentual = pacote.planejado && pacote.planejado > 0
                  ? Number(((pacote.totalObra / pacote.planejado) * 100).toFixed(1))
                  : null;
                // Fechado: o serviço chegou ao planejado E o campo confirmou. O
                // status do plano sozinho não basta (ele também vem do relato) e
                // o relato sozinho também não.
                const fechado = (pacote.concluida || pacote.relatoConcluido)
                  && (percentual == null || percentual >= 99.5);
                return {
                  ...pacote,
                  quantidade: Number(pacote.quantidade.toFixed(3)),
                  totalObra: Number(pacote.totalObra.toFixed(3)),
                  percentual,
                  fechado,
                  divergencia: !fechado && (pacote.concluida || pacote.relatoConcluido),
                };
              })
              .sort((a, b) => Number(b.fechado) - Number(a.fechado) || b.quantidade - a.quantidade),
          }))
          .sort((a, b) => b.lancamentos - a.lancamentos);

        const semEquipe = porEquipe.get(null);
        return {
          equipes,
          semEquipe: {
            lancamentos: semEquipe?.lancamentos ?? 0,
            atividades: semEquipe?.atividades.size ?? 0,
          },
        };
      }),
    units: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return db
          .select()
          .from(productionUnits)
          .where(eq(productionUnits.projectId, input.projectId))
          .orderBy(productionUnits.sortOrder);
      }),
    /**
     * RITMO POR EQUIPE NA LINHA DE BALANÇO (11/12/2026).
     *
     * A LOB já mostrava a escadinha por pavimento. O que faltava era a pergunta
     * de quem executa: cada equipe tem um ritmo (dias por pavimento) e, se a
     * sucessora é mais rápida que a predecessora, a equipe termina a unidade e
     * fica parada esperando. Sem isso não há como balancear frente.
     *
     * Fonte: parcelas da LOB (`lob_activity_locations`) para o ritmo PLANEJADO e
     * lançamentos confirmados com equipe (#534) para o MEDIDO. Sem medição, o
     * ritmo medido vem `null` — a tela diz o que falta em vez de estimar.
     */
    ritmoPorEquipe: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { equipes: [], atividadesSemEquipe: 0, temLob: false };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versao = await getCurrentPlanVersion(input.projectId);
        if (!versao) return { equipes: [], atividadesSemEquipe: 0, temLob: false };

        const [parcelas, atividades, equipesDaObra, lancamentos] = await Promise.all([
          db.select({
            activityId: lobActivityLocations.activityId,
            inicio: lobActivityLocations.startDate,
            fim: lobActivityLocations.finishDate,
            quantidade: lobActivityLocations.plannedQuantity,
          }).from(lobActivityLocations).where(and(
            eq(lobActivityLocations.projectId, input.projectId),
            eq(lobActivityLocations.versionId, versao.id),
          )),
          db.select({
            id: scheduleActivities.id,
            codigo: scheduleActivities.wbsCode,
            nome: scheduleActivities.name,
            unidade: scheduleActivities.unit,
            planejado: scheduleActivities.plannedQuantity,
            exemplo: scheduleActivities.exemplo,
          }).from(scheduleActivities).where(and(
            eq(scheduleActivities.projectId, input.projectId),
            eq(scheduleActivities.versionId, versao.id),
          )),
          db.select().from(productionTeams).where(eq(productionTeams.projectId, input.projectId)),
          db.select({
            teamId: productionEntries.teamId,
            activityId: productionEntries.activityId,
            dia: productionEntries.productionDate,
            quantidade: productionEntries.quantity,
          }).from(productionEntries).where(and(
            eq(productionEntries.projectId, input.projectId),
            eq(productionEntries.status, "confirmada"),
            eq(productionEntries.exemplo, 0),
            isNotNull(productionEntries.teamId),
          )),
        ]);

        if (!parcelas.length) return { equipes: [], atividadesSemEquipe: 0, temLob: false };

        /** Data civil do lançamento: `Date` de um driver, texto ISO de outro. */
        const diaIso = (valor: Date | string) =>
          valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor).slice(0, 10);

        const atividadePorId = new Map(atividades.map(atividade => [atividade.id, atividade]));
        const equipePorId = new Map(equipesDaObra.map(equipe => [equipe.id, equipe]));

        // Agrupa as parcelas por atividade: quantas unidades físicas e a janela
        // total da operação. É o que vira "dias por unidade".
        type Operacao = {
          activityId: number; codigo: string; nome: string; unidade: string | null;
          unidades: number; inicio: string; fim: string;
          /** Soma das parcelas DISTRIBUÍDAS (não o total da atividade). */
          quantidadePlanejada: number | null; exemplo: number;
        };
        const porAtividade = new Map<number, Operacao>();
        for (const parcela of parcelas) {
          const atividade = atividadePorId.get(parcela.activityId);
          if (!atividade) continue;
          const inicio = String(parcela.inicio).slice(0, 10);
          const fim = String(parcela.fim).slice(0, 10);
          const atual = porAtividade.get(parcela.activityId) ?? {
            activityId: parcela.activityId,
            codigo: String(atividade.codigo),
            nome: String(atividade.nome),
            unidade: atividade.unidade ?? null,
            unidades: 0,
            inicio,
            fim,
            /**
             * O planejado POR UNIDADE vem das parcelas, não do total da
             * atividade. Com o total, uma obra que distribuiu 2 de 10 pavimentos
             * (cada parcela = 1/10 do serviço) era lida como se cada pavimento
             * valesse metade da atividade — e o ritmo medido saía 5x maior.
             */
            quantidadePlanejada: 0,
            exemplo: Number(atividade.exemplo ?? 0),
          };
          atual.unidades += 1;
          atual.quantidadePlanejada = Number(atual.quantidadePlanejada ?? 0) + Number(parcela.quantidade ?? 0);
          if (inicio < atual.inicio) atual.inicio = inicio;
          if (fim > atual.fim) atual.fim = fim;
          porAtividade.set(parcela.activityId, atual);
        }

        // Medição por equipe × atividade: dias distintos trabalhados e quantidade.
        type Medicao = { dias: Set<string>; quantidade: number };
        const medidoPorEquipe = new Map<number, Map<number, Medicao>>();
        for (const lancamento of lancamentos) {
          const equipeId = Number(lancamento.teamId);
          const atividadeId = Number(lancamento.activityId);
          const porAtividadeDaEquipe = medidoPorEquipe.get(equipeId) ?? new Map<number, Medicao>();
          const medicao = porAtividadeDaEquipe.get(atividadeId) ?? { dias: new Set<string>(), quantidade: 0 };
          medicao.dias.add(diaIso(lancamento.dia));
          medicao.quantidade += Number(lancamento.quantidade);
          porAtividadeDaEquipe.set(atividadeId, medicao);
          medidoPorEquipe.set(equipeId, porAtividadeDaEquipe);
        }

        const equipes = [...medidoPorEquipe.entries()]
          .map(([equipeId, porAtividadeMedida]) => {
            const equipe = equipePorId.get(equipeId);
            const operacoes = [...porAtividadeMedida.entries()]
              .map(([atividadeId, medicao]) => {
                const operacao = porAtividade.get(atividadeId);
                // Atividade sem parcela na LOB não tem ritmo por unidade: fica de
                // fora da conta em vez de aparecer com ritmo zero.
                if (!operacao) return null;
                return {
                  atividadeId,
                  codigo: operacao.codigo,
                  nome: operacao.nome,
                  unidade: operacao.unidade,
                  unidades: operacao.unidades,
                  inicio: operacao.inicio,
                  fim: operacao.fim,
                  quantidadePlanejada: operacao.quantidadePlanejada,
                  diasTrabalhados: medicao.dias.size,
                  quantidadeExecutada: Number(medicao.quantidade.toFixed(3)),
                };
              })
              .filter((item): item is NonNullable<typeof item> => item != null)
              .sort((a, b) => a.inicio.localeCompare(b.inicio) || a.codigo.localeCompare(b.codigo));
            const analise = analisarRitmoDaEquipe(operacoes);
            return {
              equipeId,
              equipe: equipe?.name ?? `equipe ${equipeId}`,
              oficio: equipe?.trade ?? null,
              integrantes: Number(equipe?.memberCount ?? 0),
              operacoes: analise.operacoes,
              riscoDeEspera: analise.riscoDeEspera,
              alerta: analise.alerta,
            };
          })
          .filter(equipe => equipe.operacoes.length > 0)
          .sort((a, b) => b.operacoes.length - a.operacoes.length || a.equipe.localeCompare(b.equipe));

        // Atividades da LOB que ninguém mediu: a tela precisa dizer quantas são,
        // não esconder equipe sem dado atrás de uma tabela vazia.
        const medidas = new Set(equipes.flatMap(equipe => equipe.operacoes.map(operacao => operacao.atividadeId)));
        const atividadesSemEquipe = [...porAtividade.values()]
          .filter(operacao => operacao.exemplo !== 1 && !medidas.has(operacao.activityId)).length;

        return { equipes, atividadesSemEquipe, temLob: true };
      }),
    entries: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [lancamentos, atividades, versaoAtual] = await Promise.all([
          db
            .select()
            .from(productionEntries)
            .where(eq(productionEntries.projectId, input.projectId))
            .orderBy(desc(productionEntries.productionDate), desc(productionEntries.id)),
          db
            .select({
              id: scheduleActivities.id,
              versionId: scheduleActivities.versionId,
              wbsCode: scheduleActivities.wbsCode,
              name: scheduleActivities.name,
              unit: scheduleActivities.unit,
              plannedQuantity: scheduleActivities.plannedQuantity,
              exemplo: scheduleActivities.exemplo,
            })
            .from(scheduleActivities)
            .where(eq(scheduleActivities.projectId, input.projectId)),
          getCurrentPlanVersion(input.projectId),
        ]);
        const versaoAtualId = versaoAtual?.id ?? null;
        const porId = new Map(atividades.map(atividade => [atividade.id, atividade]));
        // Mesma regra da grade e da curva S: o id atual manda; se o lançamento é
        // de uma versão anterior da EAP, ele é reencontrado pelo código.
        const atuais = atividades.filter(item => ehDaVersaoAtual(item, versaoAtualId));
        const idsAtuais = new Set(atuais.map(item => item.id));
        const idPorCodigo = indexarAtividadesPorCodigo(atuais);
        // Cada lançamento carrega o código da EAP e o nome da atividade de HOJE,
        // para a tela não mostrar um lançamento "solto" quando a versão do plano
        // muda. `vinculo` diz se ele ainda fecha com o cronograma atual.
        return lancamentos.map(lancamento => {
          const origem = porId.get(lancamento.activityId);
          const idAtual = resolverAtividadeDaProducao(
            lancamento.activityId, origem?.wbsCode, idsAtuais, idPorCodigo,
          );
          const atual = idAtual != null && idsAtuais.has(idAtual) ? porId.get(idAtual) ?? null : null;
          const unidadePlanejada = atual?.unit ?? origem?.unit ?? null;
          return {
            ...lancamento,
            codigoEap: origem?.wbsCode ?? null,
            // Id da atividade na versão CORRENTE do plano. O `activityId` do
            // lançamento pode ser de uma versão anterior: a EAP reimportada
            // ganha ids novos e o painel, somando por id, concluía "sem
            // produção" com 45,2% medidos na grade.
            activityAtualId: atual?.id ?? null,
            atividadeNome: atual?.name ?? origem?.name ?? null,
            unidade: unidadePlanejada,
            unidadePlanejada,
            exemplo: Number(lancamento.exemplo ?? 0) === 1 || Number(origem?.exemplo ?? 0) === 1 ? 1 : 0,
            unidadeCompativel: unitsCompatible(lancamento.measurementUnit, unidadePlanejada),
            vinculo: classificarLancamento(lancamento.activityId, atividades, versaoAtualId),
          };
        });
      }),
    createEntry: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          // Frente, equipe e unidade são opcionais no schema desde a migração do
          // organograma, mas a rota continuava exigindo as três: obra gerada do
          // catálogo (sem gente cadastrada) recebia "Frente, equipe, unidade e
          // atividade devem pertencer à mesma obra" e não registrava produção.
          frontId: z.number().int().positive().optional(),
          teamId: z.number().int().positive().optional(),
          unitId: z.number().int().positive().optional(),
          activityId: z.number().int().positive(),
          productionDate: z.coerce.date(),
          quantity: z.number().positive().max(999999),
          measurementUnit: z.string().trim().min(1).max(32),
          notes: z.string().trim().max(2000).optional(),
          status: z.enum(["rascunho", "confirmada"]).default("rascunho"),
          /**
           * Importação de medição histórica pode declarar que o excesso é real.
           *
           * A TELA NUNCA MANDA ESTE CAMPO. Ele existe porque este caminho ficou
           * fora do Registro do Dia e, com isso, virou uma segunda porta de
           * lançamento com regra própria: em 08/12/2026 ele aceitou 999 m² numa
           * atividade de 120 m² já concluída (obra 51) enquanto o Registro do Dia
           * recusava. Uma porta que aceita o que a outra proíbe não é tolerância,
           * é dado errado com aparência de medido.
           */
          permitirExcedente: z.boolean().default(false),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [project] = await db
          .select({ id: projects.id })
          .from(projects)
          .where(accessibleProjectCondition(input.projectId, ctx.user.id))
          .limit(1);
        if (!project)
          throw forbidden("Obra não encontrada ou sem permissão de acesso.");
        if (ehDataFutura(input.productionDate))
          throw badRequest(
            `A data do lançamento (${input.productionDate.toLocaleDateString("pt-BR", { timeZone: "UTC" })}) está no futuro. Produção registra o que já aconteceu.`
          );
        const [front, team, unit, activity] = await Promise.all([
          input.frontId
            ? db
                .select({ id: productionFronts.id })
                .from(productionFronts)
                .where(
                  and(
                    eq(productionFronts.id, input.frontId),
                    eq(productionFronts.projectId, input.projectId)
                  )
                )
                .limit(1)
            : Promise.resolve([{ id: 0 }]),
          input.teamId
            ? db
                .select({ id: productionTeams.id })
                .from(productionTeams)
                .where(
                  and(
                    eq(productionTeams.id, input.teamId),
                    eq(productionTeams.projectId, input.projectId)
                  )
                )
                .limit(1)
            : Promise.resolve([{ id: 0 }]),
          input.unitId
            ? db
                .select({ id: productionUnits.id })
                .from(productionUnits)
                .where(
                  and(
                    eq(productionUnits.id, input.unitId),
                    eq(productionUnits.projectId, input.projectId)
                  )
                )
                .limit(1)
            : Promise.resolve([{ id: 0 }]),
          db
            .select({
              id: scheduleActivities.id,
              unit: scheduleActivities.unit,
              exemplo: scheduleActivities.exemplo,
              plannedQuantity: scheduleActivities.plannedQuantity,
            })
            .from(scheduleActivities)
            .where(
              and(
                eq(scheduleActivities.id, input.activityId),
                eq(scheduleActivities.projectId, input.projectId)
              )
            )
            .limit(1),
        ]);
        const planningNodes = await db
          .select({ id: wbsNodes.id })
          .from(wbsNodes)
          .where(eq(wbsNodes.projectId, input.projectId))
          .limit(1);
        if (!planningNodes.length) {
          throw badRequest("Monte e valide a EAP antes de lançar produção.");
        }
        if (!activity.length) {
          throw badRequest("A atividade do lançamento não pertence a esta obra.");
        }
        validarUnidadeDaProducao(input.measurementUnit, activity[0]?.unit);
        if (input.frontId && !front.length) throw badRequest("A frente informada não pertence a esta obra.");
        if (input.teamId && !team.length) throw badRequest("A equipe informada não pertence a esta obra.");
        if (input.unitId && !unit.length) throw badRequest("A unidade informada não pertence a esta obra.");

        // A MESMA TRAVA DE QUANTIDADE DO `registrarDia`.
        //
        // Unidade primeiro, quantidade depois: é a ordem do Registro do Dia, e
        // ela existe porque a trava de quantidade roubava a mensagem de unidade
        // ("passa do restante" para um lançamento em `un` numa atividade em m²).
        if (!input.permitirExcedente) {
          const [jaExecutado] = await db
            .select({ total: sql<string>`coalesce(sum(${productionEntries.quantity}), 0)` })
            .from(productionEntries)
            .where(and(
              eq(productionEntries.projectId, input.projectId),
              eq(productionEntries.activityId, input.activityId),
              eq(productionEntries.status, "confirmada"),
              eq(productionEntries.exemplo, 0),
            ));
          const erroDeQuantidade = validarQuantidadeDoDia({
            quantidade: input.quantity,
            planejada: Number(activity[0]?.plannedQuantity ?? 0),
            executada: Number(jaExecutado?.total ?? 0),
          });
          if (erroDeQuantidade) throw badRequest(erroDeQuantidade);
        }
        const [createdId] = await db
          .insert(productionEntries)
          .values({
            projectId: input.projectId,
            frontId: input.frontId ?? null,
            teamId: input.teamId ?? null,
            unitId: input.unitId ?? null,
            activityId: input.activityId,
            productionDate: dataCivilDaProducao(input.productionDate),
            quantity: input.quantity.toFixed(3),
            measurementUnit: input.measurementUnit,
            notes: input.notes || null,
            status: input.status,
            exemplo: Number(activity[0]?.exemplo ?? 0) === 1 || isClearlyQaExampleNote(input.notes) ? 1 : 0,
            createdBy: ctx.user.id,
          })
          .returning({ id: productionEntries.id });
        // O formulário da aba Controle grava o apontamento já com
        // `status: "confirmada"` (a tela avisa "já conta no % Real"). Como o
        // recálculo do avanço morava só no `confirmEntry`, o lançamento entrava
        // na lista e na Curva S mas deixava a atividade — e o Gantt — parados no
        // último `confirmEntry`: 15 m² confirmados de 15 m² planejados com a
        // coluna `progress` ainda em 60. Confirmar aqui fecha a conta no mesmo
        // instante em que o lançamento nasce confirmado.
        if (input.status === "confirmada") {
          await recalcularAvancoReal(db, input.projectId);
          await recomputeProjectProgress(db, input.projectId);
        }
        return { id: createdId.id };
      }),
    /**
     * Registro do dia: produção e relato de prazo na MESMA ação.
     *
     * É a rotina do mestre de obras — "quanto executou" e "como está o serviço".
     * As duas gravações caem na mesma transação, com as validações que já
     * existiam em cada caminho (unidade compatível, data não futura, previsão
     * para em andamento, motivo para bloqueio).
     */
    registrarDia: protectedProcedure
      .input(registrarDiaInput)
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [atividade] = await db
          .select({
            id: scheduleActivities.id,
            versionId: scheduleActivities.versionId,
            unit: scheduleActivities.unit,
            exemplo: scheduleActivities.exemplo,
            name: scheduleActivities.name,
            wbsCode: scheduleActivities.wbsCode,
          })
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.id, input.activityId), eq(scheduleActivities.projectId, input.projectId)))
          .limit(1);
        if (!atividade) throw badRequest("A atividade do registro não pertence a esta obra.");
        const [eap] = await db.select({ id: wbsNodes.id }).from(wbsNodes).where(eq(wbsNodes.projectId, input.projectId)).limit(1);
        if (!eap) throw badRequest("Monte e valide a EAP antes de registrar o dia.");

        const [inicio] = await db
          .select({ productionDate: productionEntries.productionDate })
          .from(productionEntries)
          .where(and(
            eq(productionEntries.projectId, input.projectId),
            eq(productionEntries.activityId, input.activityId),
            eq(productionEntries.status, "confirmada"),
          ))
          .orderBy(productionEntries.productionDate)
          .limit(1);
        const [ultima] = await db
          .select({ productionDate: productionEntries.productionDate })
          .from(productionEntries)
          .where(and(
            eq(productionEntries.projectId, input.projectId),
            eq(productionEntries.activityId, input.activityId),
            eq(productionEntries.status, "confirmada"),
          ))
          .orderBy(desc(productionEntries.productionDate))
          .limit(1);
        const iso = (valor: unknown) => {
          const data = valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor ?? "").slice(0, 10);
          return /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null;
        };

        /**
         * O QUE JÁ FOI EXECUTADO — de TODAS as versões do código, não só da linha.
         *
         * A produção é alocada pelo código da EAP (a identidade que sobrevive ao
         * fork). Somar só o `activityId` atual deixaria lançamento de geração
         * anterior fora da conta e o restante apareceria maior do que é.
         */
        const [planejado, jaExecutado] = await Promise.all([
          db.select({ id: scheduleActivities.id, plannedQuantity: scheduleActivities.plannedQuantity })
            .from(scheduleActivities)
            .where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.wbsCode, atividade.wbsCode))),
          db.select({ total: sql<string>`coalesce(sum(${productionEntries.quantity}), 0)` })
            .from(productionEntries)
            .innerJoin(scheduleActivities, eq(productionEntries.activityId, scheduleActivities.id))
            .where(and(
              eq(productionEntries.projectId, input.projectId),
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.wbsCode, atividade.wbsCode),
              eq(productionEntries.status, "confirmada"),
              eq(productionEntries.exemplo, 0),
            )),
        ]);
        const quantidadePlanejada = planejado.reduce((maior, item) => {
          const valor = Number(item.plannedQuantity ?? 0);
          return valor > maior ? valor : maior;
        }, 0);

        const plano = planejarRegistroDoDia({
          input,
          atividade: {
            id: atividade.id,
            versionId: atividade.versionId,
            unidade: atividade.unit,
            exemplo: Number(atividade.exemplo ?? 0),
            nome: atividade.name,
          },
          hoje: hojeNoBrasil(),
          inicioReal: iso(inicio?.productionDate),
          ultimaProducao: iso(ultima?.productionDate),
        });
        if (!plano.ok) throw badRequest(plano.erro);

        // A quantidade é checada DEPOIS das regras do dia (data, unidade, prazo):
        // a mensagem mais específica tem de vir primeiro. Antes desta ordem, um
        // lançamento com unidade errada era recusado por "passa do restante".
        const erroDeQuantidade = validarQuantidadeDoDia({
          quantidade: input.quantidade,
          planejada: quantidadePlanejada,
          executada: Number(jaExecutado[0]?.total ?? 0),
        });
        if (erroDeQuantidade) throw badRequest(erroDeQuantidade);

        const operationId = input.operationId ?? null;
        const assinatura = operationId ? assinaturaRegistroDoDia(input) : null;

        // Retry do mesmo envio: a chave já existe, o conteúdo é o mesmo e o
        // servidor devolve o que já gravou. Sem isso, uma resposta perdida em
        // volta cria um segundo lançamento/relato para o mesmo dia.
        if (operationId && assinatura) {
          const [existente] = await db
            .select({
              id: dailyOperations.id,
              assinatura: dailyOperations.assinatura,
              productionEntryId: dailyOperations.productionEntryId,
              scheduleUpdateId: dailyOperations.scheduleUpdateId,
            })
            .from(dailyOperations)
            .where(eq(dailyOperations.operationId, operationId))
            .limit(1);
          if (existente) {
            if (existente.assinatura !== assinatura) {
              throw conflict("Esta operação já foi registrada com outro conteúdo. Use um novo registro.");
            }
            return {
              lancamentoId: existente.productionEntryId,
              relatoId: existente.scheduleUpdateId,
              quantidade: plano.lancamento?.quantity ?? null,
              status: plano.relato?.status ?? null,
              idempotente: true,
            };
          }
        }

        const gravado = await db.transaction(async tx => {
          let operacaoId: number | null = null;
          if (operationId && assinatura) {
            const [operacao] = await tx
              .insert(dailyOperations)
              .values({
                operationId,
                projectId: input.projectId,
                activityId: input.activityId,
                operationDate: input.data,
                assinatura,
              })
              .onConflictDoNothing()
              .returning({ id: dailyOperations.id });
            if (operacao) {
              operacaoId = operacao.id;
            } else {
              // Corrida: outro request criou a chave primeiro. Releia e confira.
              const [existente] = await tx
                .select({
                  id: dailyOperations.id,
                  assinatura: dailyOperations.assinatura,
                  productionEntryId: dailyOperations.productionEntryId,
                  scheduleUpdateId: dailyOperations.scheduleUpdateId,
                })
                .from(dailyOperations)
                .where(eq(dailyOperations.operationId, operationId))
                .limit(1);
              if (!existente) throw conflict("Não foi possível confirmar a operação de dia.");
              if (existente.assinatura !== assinatura) {
                throw conflict("Esta operação já foi registrada com outro conteúdo. Use um novo registro.");
              }
              return {
                lancamentoId: existente.productionEntryId,
                relatoId: existente.scheduleUpdateId,
                idempotente: true,
              };
            }
          }

          let lancamentoId: number | null = null;
          if (plano.lancamento) {
            // A equipe é validada contra a obra: id de outra obra viraria
            // produtividade de ninguém.
            if (plano.lancamento.equipeId != null) {
              const [equipe] = await tx
                .select({ id: productionTeams.id })
                .from(productionTeams)
                .where(and(eq(productionTeams.id, plano.lancamento.equipeId), eq(productionTeams.projectId, input.projectId)))
                .limit(1);
              if (!equipe) throw badRequest("A equipe informada não pertence a esta obra.");
            }
            const [linha] = await tx.insert(productionEntries).values({
              projectId: input.projectId,
              activityId: input.activityId,
              teamId: plano.lancamento.equipeId,
              productionDate: dataCivilDaProducao(new Date(`${plano.lancamento.productionDate}T00:00:00Z`)),
              quantity: plano.lancamento.quantity.toFixed(3),
              measurementUnit: plano.lancamento.measurementUnit,
              notes: plano.lancamento.notes,
              status: "confirmada",
              exemplo: plano.lancamento.exemplo,
              createdBy: ctx.user.id,
            }).returning({ id: productionEntries.id });
            lancamentoId = linha.id;
          }
          let relatoId: number | null = null;
          if (plano.relato) {
            const [linha] = await tx.insert(activityScheduleUpdates).values({
              projectId: input.projectId,
              activityId: input.activityId,
              versionId: atividade.versionId,
              positionDate: plano.relato.positionDate,
              status: plano.relato.status,
              actualStartDate: plano.relato.actualStartDate,
              actualFinishDate: plano.relato.actualFinishDate,
              remainingDurationDays: plano.relato.remainingDurationDays,
              forecastFinishDate: plano.relato.forecastFinishDate,
              blockerReason: plano.relato.blockerReason,
              note: plano.relato.note,
              authorUserId: ctx.user.id,
            }).returning({ id: activityScheduleUpdates.id });
            relatoId = linha.id;
          }
          if (operacaoId != null) {
            await tx
              .update(dailyOperations)
              .set({ productionEntryId: lancamentoId, scheduleUpdateId: relatoId })
              .where(eq(dailyOperations.id, operacaoId));
          }
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "registro_do_dia",
            payload: {
              activityId: input.activityId,
              wbsCode: atividade.wbsCode,
              data: input.data,
              quantidade: plano.lancamento?.quantity ?? null,
              unidade: plano.lancamento?.measurementUnit ?? null,
              equipeId: plano.lancamento?.equipeId ?? null,
              status: plano.relato?.status ?? null,
              previsao: plano.relato?.forecastFinishDate ?? null,
              motivo: plano.relato?.blockerReason ?? null,
              lancamentoId,
              relatoId,
              operationId: operationId ?? null,
              at: new Date().toISOString(),
            },
          });
          return { lancamentoId, relatoId, idempotente: Boolean(operationId) };
        });

        if (gravado.lancamentoId != null) {
          await recalcularAvancoReal(db, input.projectId);
          await recomputeProjectProgress(db, input.projectId);
        }
        return {
          lancamentoId: gravado.lancamentoId,
          relatoId: gravado.relatoId,
          quantidade: plano.lancamento?.quantity ?? null,
          status: plano.relato?.status ?? null,
          idempotente: gravado.idempotente,
        };
      }),
    createEntries: protectedProcedure      .input(
        z.object({
          projectId: z.number().int().positive(),
          entries: z.array(
            z.object({
              frontId: z.number().int().positive().optional(),
              teamId: z.number().int().positive().optional(),
              unitId: z.number().int().positive().optional(),
              activityId: z.number().int().positive(),
              productionDate: z.coerce.date(),
              quantity: z.number().positive().max(999999),
              measurementUnit: z.string().trim().min(1).max(32),
              notes: z.string().trim().max(2000).optional(),
              status: z.enum(["rascunho", "confirmada"]).default("rascunho"),
            })
          ).min(1).max(5000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const futura = input.entries.find(item => ehDataFutura(item.productionDate));
        if (futura)
          throw badRequest(
            `A data do lançamento (${futura.productionDate.toLocaleDateString("pt-BR", { timeZone: "UTC" })}) está no futuro. Produção registra o que já aconteceu.`
          );
        const ids = (valores: (number | undefined)[]) =>
          Array.from(new Set(valores.filter((valor): valor is number => typeof valor === "number")));
        const frontIds = ids(input.entries.map(item => item.frontId));
        const teamIds = ids(input.entries.map(item => item.teamId));
        const unitIds = ids(input.entries.map(item => item.unitId));
        const activityIds = ids(input.entries.map(item => item.activityId));
        const [fronts, teams, units, activitiesFound] = await Promise.all([
          frontIds.length ? db.select({ id: productionFronts.id }).from(productionFronts).where(and(eq(productionFronts.projectId, input.projectId), inArray(productionFronts.id, frontIds))) : Promise.resolve([]),
          teamIds.length ? db.select({ id: productionTeams.id }).from(productionTeams).where(and(eq(productionTeams.projectId, input.projectId), inArray(productionTeams.id, teamIds))) : Promise.resolve([]),
          unitIds.length ? db.select({ id: productionUnits.id }).from(productionUnits).where(and(eq(productionUnits.projectId, input.projectId), inArray(productionUnits.id, unitIds))) : Promise.resolve([]),
          db.select({ id: scheduleActivities.id, unit: scheduleActivities.unit, exemplo: scheduleActivities.exemplo }).from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), inArray(scheduleActivities.id, activityIds))),
        ]);
        if (
          fronts.length !== frontIds.length ||
          teams.length !== teamIds.length ||
          units.length !== unitIds.length ||
          activitiesFound.length !== activityIds.length
        )
          throw forbidden("Uma ou mais referências não pertencem à obra.");
        const atividadePorId = new Map(activitiesFound.map(activity => [activity.id, activity]));
        for (const item of input.entries) {
          validarUnidadeDaProducao(item.measurementUnit, atividadePorId.get(item.activityId)?.unit);
        }
        await db.insert(productionEntries).values(
          input.entries.map(item => ({
            projectId: input.projectId,
            frontId: item.frontId ?? null,
            teamId: item.teamId ?? null,
            unitId: item.unitId ?? null,
            activityId: item.activityId,
            productionDate: dataCivilDaProducao(item.productionDate),
            quantity: item.quantity.toFixed(3),
            measurementUnit: item.measurementUnit,
            notes: item.notes ?? null,
            status: item.status,
            exemplo: Number(atividadePorId.get(item.activityId)?.exemplo ?? 0) === 1 || isClearlyQaExampleNote(item.notes) ? 1 : 0,
          }))
        );
        // Mesma regra do `createEntry`: lote que já nasce confirmado também
        // precisa mover o avanço, senão a importação de RDO fica sem efeito no
        // Gantt e no status das atividades.
        if (input.entries.some(item => item.status === "confirmada")) {
          await recalcularAvancoReal(db, input.projectId);
          await recomputeProjectProgress(db, input.projectId);
        }
        return { created: input.entries.length };
      }),
    confirmEntry: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), entryId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [entry] = await db.select().from(productionEntries).where(and(eq(productionEntries.id, input.entryId), eq(productionEntries.projectId, input.projectId))).limit(1);
        if (!entry) throw notFound("Medição não encontrada nesta obra.");
        if (entry.exemplo === 1) {
          throw badRequest("Premissa QA não pode ser confirmada como produção real. Registre a medição de campo separadamente com evidência rastreável.");
        }
        if (isClearlyQaExampleNote(entry.notes)) {
          throw badRequest("A nota identifica uma simulação QA. Classifique como Premissa QA antes de confirmar, pois esse valor não é medição real.");
        }
        const unidadePlanejada = await obterUnidadePlanejadaAtualDaProducao(db, input.projectId, entry.activityId);
        validarUnidadeDaProducao(entry.measurementUnit, unidadePlanejada);
        await db.update(productionEntries).set({ status: "confirmada" }).where(eq(productionEntries.id, input.entryId));
        // Antes a conta era feita aqui, somando só `entry.activityId`: lançamento
        // preso a uma versão antiga da EAP não mexia em atividade nenhuma. Agora
        // o avanço real é recalculado por código da EAP (ver producao-progresso).
        const avanco = await recalcularAvancoReal(db, input.projectId);
        await recomputeProjectProgress(db, input.projectId);
        return {
          confirmed: true as const,
          atividadesAtualizadas: avanco.atualizadas,
          lancamentosSemVinculo: avanco.lancamentosPerdidos,
        };
      }),
    unconfirmEntry: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), entryId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [entry] = await db.select().from(productionEntries).where(and(eq(productionEntries.id, input.entryId), eq(productionEntries.projectId, input.projectId))).limit(1);
        if (!entry) throw notFound("Medição não encontrada nesta obra.");
        if (entry.status !== "confirmada") return { unconfirmed: false as const };
        // Desfazer a confirmação é o caminho para corrigir um número já enviado,
        // sem apagar o histórico: a medição volta para rascunho e o avanço real é
        // recalculado sem ela.
        await db.update(productionEntries).set({ status: "rascunho" }).where(eq(productionEntries.id, input.entryId));
        await recalcularAvancoReal(db, input.projectId);
        await recomputeProjectProgress(db, input.projectId);
        return { unconfirmed: true as const };
      }),
    updateEntry: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          entryId: z.number().int().positive(),
          productionDate: z.coerce.date().optional(),
          quantity: z.number().positive().max(999999).optional(),
          measurementUnit: z.string().trim().min(1).max(32).optional(),
          notes: z.string().trim().max(2000).optional(),
          frontId: z.number().int().positive().optional(),
          teamId: z.number().int().positive().optional(),
          unitId: z.number().int().positive().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [entry] = await db.select().from(productionEntries).where(and(eq(productionEntries.id, input.entryId), eq(productionEntries.projectId, input.projectId))).limit(1);
        if (!entry) throw notFound("Medição não encontrada nesta obra.");
        if (entry.status === "confirmada")
          throw conflict("Esta medição já foi confirmada. Desfaça a confirmação para corrigir.");
        if (input.productionDate && ehDataFutura(input.productionDate))
          throw badRequest(
            `A data do lançamento (${input.productionDate.toLocaleDateString("pt-BR", { timeZone: "UTC" })}) está no futuro. Produção registra o que já aconteceu.`
          );
        const unidadeRegistrada = input.measurementUnit ?? entry.measurementUnit;
        const unidadePlanejada = await obterUnidadePlanejadaAtualDaProducao(db, input.projectId, entry.activityId);
        validarUnidadeDaProducao(unidadeRegistrada, unidadePlanejada);
        if (input.measurementUnit && input.measurementUnit !== entry.measurementUnit && (
          !input.notes?.trim() || input.notes.trim() === (entry.notes ?? "").trim()
        )) {
          throw badRequest("Informe uma nova referência da medição para justificar a correção da unidade.");
        }
        const marcarComoExemploQa = entry.exemplo !== 1 && isClearlyQaExampleNote(input.notes);
        const atualizado = await db.transaction(async tx => {
          const [updated] = await tx
            .update(productionEntries)
            .set({
              ...(input.productionDate ? { productionDate: input.productionDate } : {}),
              ...(input.quantity !== undefined ? { quantity: input.quantity.toFixed(3) } : {}),
              ...(input.measurementUnit ? { measurementUnit: input.measurementUnit } : {}),
              ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
              ...(marcarComoExemploQa ? { exemplo: 1 } : {}),
              ...(input.frontId ? { frontId: input.frontId } : {}),
              ...(input.teamId ? { teamId: input.teamId } : {}),
              ...(input.unitId ? { unitId: input.unitId } : {}),
              updatedAt: new Date(),
            })
            .where(and(eq(productionEntries.id, input.entryId), eq(productionEntries.projectId, input.projectId)))
            .returning();
          if (marcarComoExemploQa && updated) {
            await tx.insert(projectAuditEvents).values({
              projectId: input.projectId,
              userId: ctx.user.id,
              action: "production_entry_marked_qa_example",
              payload: {
                entryId: entry.id,
                previousStatus: entry.status,
                quantity: updated.quantity,
                measurementUnit: updated.measurementUnit,
                notes: updated.notes,
                classification: "qa_example_not_real_production",
              },
            });
          }
          return updated;
        });
        if (!atualizado) throw notFound("Medição não encontrada nesta obra.");
        if (marcarComoExemploQa) {
          await recalcularAvancoReal(db, input.projectId);
          await recomputeProjectProgress(db, input.projectId);
        }
        return atualizado;
      }),
    markAsQaExample: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), entryId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [entry] = await db
          .select()
          .from(productionEntries)
          .where(and(eq(productionEntries.id, input.entryId), eq(productionEntries.projectId, input.projectId)))
          .limit(1);
        if (!entry) throw notFound("Lançamento de produção não encontrado nesta obra.");
        if (entry.exemplo === 1) return { marked: false as const, countedAsReal: false as const };
        if (!isClearlyQaExampleNote(entry.notes)) {
          throw badRequest("A nota precisa identificar explicitamente Premissa QA, Simulação QA ou dado sintético para classificar o lançamento como exemplo.");
        }

        const marcou = await db.transaction(async tx => {
          const [updated] = await tx.update(productionEntries)
            .set({ exemplo: 1, updatedAt: new Date() })
            .where(and(
              eq(productionEntries.id, input.entryId),
              eq(productionEntries.projectId, input.projectId),
              eq(productionEntries.exemplo, 0),
              eq(productionEntries.notes, entry.notes!),
            ))
            .returning({ id: productionEntries.id });
          if (!updated) return false;
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "production_entry_marked_qa_example",
            payload: {
              entryId: entry.id,
              previousStatus: entry.status,
              quantity: entry.quantity,
              measurementUnit: entry.measurementUnit,
              notes: entry.notes,
              classification: "qa_example_not_real_production",
            },
          });
          return true;
        });
        if (!marcou) {
          const [atual] = await db.select({ exemplo: productionEntries.exemplo })
            .from(productionEntries)
            .where(and(eq(productionEntries.id, input.entryId), eq(productionEntries.projectId, input.projectId)))
            .limit(1);
          if (atual?.exemplo === 1) return { marked: false as const, countedAsReal: false as const };
          throw conflict("O lançamento foi alterado durante a classificação. Atualize a lista e tente novamente.");
        }
        await recalcularAvancoReal(db, input.projectId);
        await recomputeProjectProgress(db, input.projectId);
        return { marked: true as const, countedAsReal: false as const };
      }),
    revincularVersaoAtual: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        if (!currentVersion) throw notFound("A obra não possui versão de planejamento.");
        // Mesma rotina da aprovação da versão: um só lugar decide o vínculo, para
        // o botão manual e o automático não divergirem com o tempo.
        const revinculo = await revincularProducaoAVersao(db, input.projectId, currentVersion.id);
        const avanco = await recalcularAvancoReal(db, input.projectId);
        await recomputeProjectProgress(db, input.projectId);
        return {
          relinked: revinculo.relinked,
          unresolved: revinculo.unresolved,
          atividadesAtualizadas: avanco.atualizadas,
        };
      }),
    deleteEntry: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), entryId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [entry] = await db.select().from(productionEntries).where(and(eq(productionEntries.id, input.entryId), eq(productionEntries.projectId, input.projectId))).limit(1);
        if (!entry) throw notFound("Medição não encontrada nesta obra.");
        if (entry.status === "confirmada")
          throw conflict("Esta medição já foi confirmada. Desfaça a confirmação para excluir.");
        /**
         * EXCLUIR MEDIÇÃO DEIXA RASTRO (11/12/2026).
         *
         * O `delete` era puro: apagava a linha e recalculava o avanço, sem
         * registrar NADA. Numa conversão de unidades eu apaguei uma medição da
         * obra 7, a regravação foi recusada por saldo — e a data, a equipe e a
         * observação desapareceram com ela, sem como reconstruir. Registro de
         * obra não pode sumir assim: o relato de prazo tem invalidação com
         * histórico, a medição tinha DELETE.
         *
         * Agora o conteúdo vai para a auditoria na MESMA transação da exclusão:
         * ou some o dado e fica o rastro, ou não acontece nada.
         */
        await db.transaction(async tx => {
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "production_entry_deleted",
            payload: {
              entryId: entry.id,
              activityId: entry.activityId,
              productionDate: entry.productionDate instanceof Date
                ? entry.productionDate.toISOString().slice(0, 10)
                : entry.productionDate,
              quantity: entry.quantity,
              measurementUnit: entry.measurementUnit,
              teamId: entry.teamId,
              frontId: entry.frontId,
              unitId: entry.unitId,
              status: entry.status,
              exemplo: entry.exemplo,
              notes: entry.notes,
              at: new Date().toISOString(),
            },
          });
          await tx.delete(productionEntries).where(eq(productionEntries.id, input.entryId));
        });
        await recalcularAvancoReal(db, input.projectId);
        await recomputeProjectProgress(db, input.projectId);
        return { deleted: true as const };
      }),
    recalcularAvanco: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const antes = await db
          .select({ id: scheduleActivities.id, progress: scheduleActivities.progress })
          .from(scheduleActivities)
          .where(eq(scheduleActivities.projectId, input.projectId))
          .orderBy(scheduleActivities.id);
        const avanco = await recalcularAvancoReal(db, input.projectId);
        await recomputeProjectProgress(db, input.projectId);
        const depois = await db
          .select({ id: scheduleActivities.id, progress: scheduleActivities.progress })
          .from(scheduleActivities)
          .where(eq(scheduleActivities.projectId, input.projectId))
          .orderBy(scheduleActivities.id);
        // Devolve quantas linhas mudaram para a tela poder dizer "14 atividades
        // saíram de 0%" em vez de um "feito" sem informação.
        const mudaram = depois.filter(
          (linha, indice) => Number(linha.progress ?? 0) !== Number(antes[indice]?.progress ?? 0)
        ).length;
        return {
          atividadesAtualizadas: avanco.atualizadas,
          atividadesQueMudaram: mudaram,
          lancamentosSemVinculo: avanco.lancamentosPerdidos,
        };
      }),
  }),
  budgets: router({
    // Curva S e decisões de desempenho usam exclusivamente pesos aprovados.
    // budgets.list continua exibindo o rascunho mais recente para edição.
    approvedForCurve: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { versionId: null, items: [] };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [approved] = await db
          .select({ id: budgetVersions.id })
          .from(budgetVersions)
          .where(and(
            eq(budgetVersions.projectId, input.projectId),
            eq(budgetVersions.status, "aprovado"),
          ))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);
        if (!approved) return { versionId: null, items: [] };
        const items = await db
          .select()
          .from(budgetItems)
          .where(eq(budgetItems.budgetVersionId, approved.id))
          .orderBy(budgetItems.sortOrder);
        return { versionId: approved.id, items };
      }),
    list: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db)
          return {
            versions: [],
            activeVersionId: null,
            items: [],
            eapNodes: [],
            total: 0,
            unavailable: true,
          };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versions = await db
          .select()
          .from(budgetVersions)
          .where(eq(budgetVersions.projectId, input.projectId))
          .orderBy(desc(budgetVersions.versionNumber));
        const active = versions[0];
        const items = active
          ? await db
              .select()
              .from(budgetItems)
              .where(eq(budgetItems.budgetVersionId, active.id))
              .orderBy(budgetItems.sortOrder)
          : [];
        const nodeIds = [...new Set(items.flatMap(item => item.wbsNodeId == null ? [] : [item.wbsNodeId]))];
        const linkedNodes = nodeIds.length
          ? await db.select({ id: wbsNodes.id, code: wbsNodes.code, name: wbsNodes.name })
              .from(wbsNodes).where(inArray(wbsNodes.id, nodeIds))
          : [];
        const linkedNodeById = new Map(linkedNodes.map(node => [node.id, node]));
        const currentPlanVersionId = await getCurrentPlanVersionId(db, input.projectId);
        const eapNodes = currentPlanVersionId == null ? [] : await db
          .select({ id: wbsNodes.id, code: wbsNodes.code, name: wbsNodes.name, nodeType: wbsNodes.nodeType })
          .from(wbsNodes)
          .where(and(
            eq(wbsNodes.projectId, input.projectId),
            eq(wbsNodes.versionId, currentPlanVersionId),
            inArray(wbsNodes.nodeType, ["pacote", "entrega"]),
          ))
          .orderBy(wbsNodes.code);
        const total = items.reduce(
          (sum, item) => sum + Number(item.quantity) * Number(item.unitPrice),
          0
        );
        return {
          versions,
          activeVersionId: active?.id ?? null,
          items: items.map(item => ({
            ...item,
            wbsCode: item.wbsNodeId == null ? null : linkedNodeById.get(item.wbsNodeId)?.code ?? null,
            wbsName: item.wbsNodeId == null ? null : linkedNodeById.get(item.wbsNodeId)?.name ?? null,
          })),
          eapNodes,
          total,
          unavailable: false,
        };
      }),
    updateVersionStatus: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), budgetVersionId: z.number().int().positive(), status: z.enum(["em_revisao", "aprovado", "arquivado"]) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return db.transaction(async tx => {
          const [version] = await tx.select({ id: budgetVersions.id, versionNumber: budgetVersions.versionNumber, status: budgetVersions.status }).from(budgetVersions).where(and(eq(budgetVersions.id, input.budgetVersionId), eq(budgetVersions.projectId, input.projectId))).limit(1);
          if (!version) throw notFound("Versão de orçamento não encontrada.");
          if (version.status === "arquivado") throw conflict("Uma versão arquivada não pode voltar ao fluxo.");
          if (input.status === "aprovado") {
            const items = await tx.select({ code: budgetItems.code, unitPrice: budgetItems.unitPrice, source: budgetItems.source, officialPriceItemId: budgetItems.officialPriceItemId, compositionId: budgetItems.compositionId, isPriceException: budgetItems.isPriceException, quantityEvidence: budgetItems.quantityEvidence, quantityEvidenceStatus: budgetItems.quantityEvidenceStatus }).from(budgetItems).where(eq(budgetItems.budgetVersionId, input.budgetVersionId));
            if (!items.length) throw badRequest("O orçamento precisa ter itens antes da aprovação.");
            const pendencias = findBudgetApprovalBlockers(items);
            if (pendencias.length) {
              const didaticos = pendencias.filter(item => item.reason === "fonte_didatica").length;
              const quantitativos = pendencias.filter(item => item.reason === "sem_evidencia_quantidade" || item.reason === "quantidade_pendente").length;
              const semRastreio = pendencias.filter(item => item.reason === "sem_vinculo_rastreavel" || item.reason === "fonte_pendente").length;
              throw badRequest(
                `O orçamento ainda tem ${pendencias.length} bloqueio(s) de aprovação: ${pendencias.slice(0, 5).map(item => `${item.code} (${item.reason})`).join(", ")}.` +
                (didaticos ? ` ${didaticos} item(ns) usam fonte didática; substitua por composição ou fonte de custo validada.` : "") +
                (semRastreio ? ` ${semRastreio} item(ns) não têm vínculo de preço rastreável ou ainda usam valor simbólico/pendente.` : "") +
                (quantitativos ? ` ${quantitativos} pendência(s) de quantitativo; informe a evidência e classifique como cenário ou validada.` : "")
              );
            }
            await tx.update(budgetVersions).set({ status: "arquivado", updatedAt: new Date() }).where(and(eq(budgetVersions.projectId, input.projectId), eq(budgetVersions.status, "aprovado"), ne(budgetVersions.id, input.budgetVersionId)));
          }
          const [updated] = await tx.update(budgetVersions).set({ status: input.status, updatedAt: new Date() }).where(eq(budgetVersions.id, input.budgetVersionId)).returning({ id: budgetVersions.id, status: budgetVersions.status });
          if (version.status === "aprovado" && input.status === "em_revisao") {
            await tx.insert(projectAuditEvents).values({
              projectId: input.projectId,
              userId: ctx.user.id,
              action: "budget_version_reopened_for_corrections",
              payload: { budgetVersionId: version.id, versionNumber: version.versionNumber, from: version.status, to: input.status },
            });
          }
          return updated;
        });
      }),
    createReviewVersion: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return db.transaction(async tx => {
          const [latest] = await tx
            .select()
            .from(budgetVersions)
            .where(eq(budgetVersions.projectId, input.projectId))
            .orderBy(desc(budgetVersions.versionNumber))
            .limit(1);
          if (!latest) throw notFound("Não existe orçamento para revisar.");
          if (latest.status !== "aprovado")
            throw conflict("Já existe uma versão em edição. Conclua essa revisão antes de abrir outra.");

          const sourceItems = await tx
            .select()
            .from(budgetItems)
            .where(eq(budgetItems.budgetVersionId, latest.id))
            .orderBy(asc(budgetItems.sortOrder), asc(budgetItems.id));
          if (!sourceItems.length) throw badRequest("O orçamento aprovado não contém itens para copiar.");

          const versionNumber = latest.versionNumber + 1;
          const [created] = await tx
            .insert(budgetVersions)
            .values({
              projectId: input.projectId,
              name: `Revisão v${versionNumber} — ${latest.name}`.slice(0, 160),
              versionNumber,
              status: "em_revisao",
              currency: latest.currency,
              notes: `Cópia integral da versão aprovada ${latest.versionNumber} (ID ${latest.id}) para revisão dos vínculos e fontes. A versão aprovada permanece preservada.`,
              createdBy: ctx.user.id,
            })
            .returning({ id: budgetVersions.id });

          await tx.insert(budgetItems).values(sourceItems.map(item => ({
            budgetVersionId: created.id,
            wbsNodeId: item.wbsNodeId,
            code: item.code,
            description: item.description,
            unit: item.unit,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            officialPriceItemId: item.officialPriceItemId,
            compositionId: item.compositionId,
            compositionUnitCost: item.compositionUnitCost,
            productivity: item.productivity,
            plannedDurationDays: item.plannedDurationDays,
            source: item.source,
            quantityEvidence: item.quantityEvidence,
            quantityEvidenceStatus: item.quantityEvidenceStatus,
            referencePeriod: item.referencePeriod,
            compositionNote: item.compositionNote,
            isPriceException: item.isPriceException,
            sortOrder: item.sortOrder,
          })));

          return { id: created.id, versionNumber, status: "em_revisao" as const, copiedItems: sourceItems.length };
        });
      }),
    replacePlaceholderItems: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        budgetVersionId: z.number().int().positive(),
        replacements: z.array(z.object({

          items: z.array(z.object({
            code: z.string().trim().min(1).max(48),
            description: z.string().trim().min(2).max(240),
            unit: z.string().trim().min(1).max(32),
            quantity: z.number().positive(),
            compositionCode: z.string().trim().min(1).max(64).optional(),
            officialPriceCode: z.string().trim().min(1).max(64).optional(),
            officialCatalogName: z.string().trim().min(3).max(160),
            quantityEvidence: z.string().trim().min(1).max(2000),
            quantityEvidenceStatus: z.enum(["pendente", "cenario", "validada"]),
          })).min(1).max(2000),
        }).and(z.union([
          z.object({ placeholderCode: z.string().trim().min(1).max(48), partialPlaceholderCode: z.never().optional() }),
          z.object({ partialPlaceholderCode: z.string().trim().min(1).max(48), placeholderCode: z.never().optional() }),
        ])).transform(group => ({
          placeholderCode: group.partialPlaceholderCode ?? group.placeholderCode!,
          preservePlaceholder: group.partialPlaceholderCode !== undefined,
          items: group.items,
        }))).min(1).max(200),
      }).superRefine((input, ctx) => {
        const placeholders = input.replacements.map(row => row.placeholderCode);
        if (new Set(placeholders).size !== placeholders.length) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Cada placeholder pode ser substituído uma única vez." });
        }
        const items = input.replacements.flatMap(row => row.items);
        if (items.length > 2000) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "O detalhamento pode conter até 2.000 linhas." });
        }
        const codes = items.map(item => item.code);
        if (new Set(codes).size !== codes.length) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Os códigos das novas linhas precisam ser únicos." });
        }
        for (const item of items) {
          if (Boolean(item.compositionCode) === Boolean(item.officialPriceCode)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `A linha ${item.code} precisa apontar para exatamente uma composição ou serviço oficial.` });
          }
        }
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const result = await db.transaction(async tx => {
          const [version] = await tx
            .select({ id: budgetVersions.id, status: budgetVersions.status })
            .from(budgetVersions)
            .where(and(eq(budgetVersions.id, input.budgetVersionId), eq(budgetVersions.projectId, input.projectId)))
            .for("update")
            .limit(1);
          if (!version) throw notFound("Versão de orçamento não encontrada.");
          if (version.status === "aprovado" || version.status === "arquivado")
            throw conflict("Esta versão não aceita detalhamento.");

          const placeholderCodes = input.replacements.map(row => row.placeholderCode);
          const placeholders = await tx.select().from(budgetItems).where(and(
            eq(budgetItems.budgetVersionId, input.budgetVersionId),
            inArray(budgetItems.code, placeholderCodes),
          ));
          if (placeholders.length !== placeholderCodes.length)
            throw notFound("Um ou mais placeholders não pertencem à versão de orçamento informada.");
          for (const placeholder of placeholders) {
            const symbolicSource = /simb[oó]lic|placeholder|premissa qa/i.test(String(placeholder.source ?? ""));
            const isSymbolic = placeholder.unit.trim().toLowerCase() === "vb" &&
              Number(placeholder.quantity) === 1 && Number(placeholder.unitPrice) === 1 &&
              placeholder.compositionId == null && placeholder.officialPriceItemId == null && symbolicSource;
            if (!isSymbolic) throw badRequest(`O item ${placeholder.code} não é um placeholder simbólico seguro para substituição.`);
          }

          const newItems = input.replacements.flatMap(group => group.items.map(item => ({
            ...item,
            placeholderCode: group.placeholderCode,
          })));
          const newCodes = newItems.map(item => item.code);
          const collisions = await tx.select({ code: budgetItems.code, unit: budgetItems.unit, quantity: budgetItems.quantity, officialPriceItemId: budgetItems.officialPriceItemId, compositionId: budgetItems.compositionId }).from(budgetItems).where(and(
            eq(budgetItems.budgetVersionId, input.budgetVersionId),
            inArray(budgetItems.code, newCodes),
          ));
          // A parcela pode já existir quando um pacote foi importado anteriormente.
          // Nesse caso, reutilizamos a linha somente se ela já estiver vinculada a
          // composição/serviço (evita duplicar quantitativos e mantém a importação idempotente).
          const collisionByCode = new Map(collisions.map(row => [row.code, row]));
          const replacedCodes = input.replacements.filter(group => !group.preservePlaceholder).map(group => group.placeholderCode);
          const replacing = new Set(replacedCodes);
          const collision = collisions.find(row => {
            const alreadyLinked = row.officialPriceItemId != null || row.compositionId != null;
            return !alreadyLinked && !replacing.has(row.code);
          });
          if (collision) throw conflict(`O código ${collision.code} já existe nesta versão do orçamento.`);

          const projectNodes = new Map(placeholders.flatMap(item => item.wbsNodeId == null ? [] : [[item.code, item.wbsNodeId] as const]));
          const nodeIds = placeholders.flatMap(item => item.wbsNodeId == null ? [] : [item.wbsNodeId]);
          if (nodeIds.length !== placeholders.length)
            throw badRequest("Associe cada placeholder a um pacote da EAP antes de importar o detalhamento.");
          const [currentPlan] = await tx.select({ id: projectPlanVersions.id })
            .from(projectPlanVersions)
            .where(eq(projectPlanVersions.projectId, input.projectId))
            .orderBy(desc(projectPlanVersions.versionNumber))
            .limit(1);
          const currentPlanScope = currentPlan == null
            ? and(eq(wbsNodes.projectId, input.projectId), isNull(wbsNodes.versionId))
            : and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, currentPlan.id));
          const currentNodes = await tx.select({ id: wbsNodes.id }).from(wbsNodes)
            .where(and(currentPlanScope, inArray(wbsNodes.id, nodeIds)));
          if (currentNodes.length !== new Set(nodeIds).size)
            throw badRequest("Todo vínculo da EAP deve pertencer à versão de trabalho atual desta obra.");

          const [project] = await tx.select({ location: projects.location }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
          const projectState = project?.location.match(/\b([A-Z]{2})\s*$/)?.[1]?.toUpperCase();
          const activeCatalogs = await tx.select().from(priceCatalogs).where(and(
            eq(priceCatalogs.status, "ativo"),
            inArray(priceCatalogs.sourceType, ["SINAPI", "SEINFRA", "SICRO"]),
          ));

          const requiredCatalogNames = [...new Set(newItems.map(item => item.officialCatalogName.toLocaleLowerCase()))];
          const catalogByRequestedName = new Map<string, typeof activeCatalogs[number]>();
          for (const requestedName of requiredCatalogNames) {
            const matches = activeCatalogs.filter(catalog => catalog.name.toLocaleLowerCase() === requestedName);
            if (matches.length !== 1) throw badRequest(`A base oficial ativa “${requestedName}” não foi encontrada de forma única.`);
            catalogByRequestedName.set(requestedName, matches[0]!);
          }

          const compositionCodes = [...new Set(newItems.flatMap(item => item.compositionCode ? [item.compositionCode] : []))];
          const priceCodes = [...new Set(newItems.flatMap(item => item.officialPriceCode ? [item.officialPriceCode] : []))];
          const compositions = compositionCodes.length
            ? await tx.select().from(serviceCompositions).where(and(inArray(serviceCompositions.code, compositionCodes), eq(serviceCompositions.status, "validada")))
            : [];
          const compositionIds = compositions.map(item => item.id);
          const compositionParts = compositionIds.length
            ? await tx.select({
                compositionId: compositionComponents.compositionId,
                coefficient: compositionComponents.coefficient,
                unitPriceSnapshot: compositionComponents.unitPriceSnapshot,
                priceCatalogId: priceItems.catalogId,
              }).from(compositionComponents).innerJoin(priceItems, eq(priceItems.id, compositionComponents.priceItemId)).where(inArray(compositionComponents.compositionId, compositionIds))
            : [];
          const compositionRows = new Map<number, typeof compositions[number]>();
          compositions.forEach(item => compositionRows.set(item.id, item));
          const officialItems = priceCodes.length
            ? await tx.select({
                id: priceItems.id,
                code: priceItems.code,
                description: priceItems.description,
                unit: priceItems.unit,
                itemType: priceItems.itemType,
                unitPrice: priceItems.unitPrice,
                catalogId: priceCatalogs.id,
                catalogName: priceCatalogs.name,
                sourceType: priceCatalogs.sourceType,
                state: priceCatalogs.state,
                referencePeriod: priceCatalogs.referencePeriod,
              }).from(priceItems).innerJoin(priceCatalogs, eq(priceCatalogs.id, priceItems.catalogId)).where(and(
                inArray(priceItems.code, priceCodes),
                eq(priceCatalogs.status, "ativo"),
                inArray(priceCatalogs.sourceType, ["SINAPI", "SEINFRA", "SICRO"]),
              ))
            : [];

          const calculated = newItems.map(item => {
            const catalog = catalogByRequestedName.get(item.officialCatalogName.toLocaleLowerCase())!;
            const nodeId = projectNodes.get(item.placeholderCode)!;
            if (item.compositionCode) {
              const matches = compositions.filter(composition => composition.code === item.compositionCode && composition.sourceCatalogId === catalog.id);
              if (matches.length !== 1) throw badRequest(`A composição ${item.compositionCode} não está validada de forma única em ${catalog.name}.`);
              const composition = matches[0]!;
              if (!unitsCompatible(item.unit, composition.unit)) throw badRequest(`Unidade incompatível em ${item.code}: ${item.unit} e ${composition.unit}.`);
              const parts = compositionParts.filter(part => part.compositionId === composition.id);
              if (!parts.length || parts.some(part => part.priceCatalogId !== catalog.id))
                throw badRequest(`A composição ${composition.code} não tem componentes rastreados integralmente na base ${catalog.name}.`);
              const unitPrice = parts.reduce((sum, part) => sum + Number(part.coefficient) * Number(part.unitPriceSnapshot), 0);
              return {
                budgetVersionId: input.budgetVersionId,
                wbsNodeId: nodeId,
                code: item.code,
                description: item.description,
                unit: item.unit,
                quantity: item.quantity.toFixed(3),
                unitPrice: unitPrice.toFixed(2),
                compositionId: composition.id,
                compositionUnitCost: unitPrice.toFixed(2),
                officialPriceItemId: null,
                source: `${catalog.sourceType} · ${catalog.name}`.slice(0, 80),
                quantityEvidence: item.quantityEvidence,
                quantityEvidenceStatus: item.quantityEvidenceStatus,
                referencePeriod: composition.referencePeriod ?? catalog.referencePeriod,
                compositionNote: `${composition.code} · ${composition.description}`,
                sortOrder: placeholders.find(row => row.code === item.placeholderCode)!.sortOrder,
              };
            }

            const matches = officialItems.filter(official => official.code === item.officialPriceCode && official.catalogId === catalog.id);
            if (matches.length !== 1) throw badRequest(`O serviço ${item.officialPriceCode} não foi encontrado de forma única em ${catalog.name}.`);
            const official = matches[0]!;
            if (official.itemType !== "servico") throw badRequest(`O código ${official.code} não é um serviço de catálogo.`);
            if (!unitsCompatible(item.unit, official.unit)) throw badRequest(`Unidade incompatível em ${item.code}: ${item.unit} e ${official.unit}.`);
            if (projectState && official.state && official.state.toUpperCase() !== projectState)
              throw badRequest(`Base regional incompatível: obra ${projectState}, catálogo ${official.state}.`);
            if (projectState && ["SEINFRA", "SICRO"].includes(official.sourceType) && official.state?.toUpperCase() !== projectState)
              throw badRequest(`A base oficial precisa corresponder à UF da obra (${projectState}).`);
            return {
              budgetVersionId: input.budgetVersionId,
              wbsNodeId: nodeId,
              code: item.code,
              description: item.description,
              unit: item.unit,
              quantity: item.quantity.toFixed(3),
              unitPrice: Number(official.unitPrice).toFixed(2),
              compositionId: null,
              compositionUnitCost: null,
              officialPriceItemId: official.id,
              source: `${official.sourceType} · ${official.catalogName}`.slice(0, 80),
              quantityEvidence: item.quantityEvidence,
              quantityEvidenceStatus: item.quantityEvidenceStatus,
              referencePeriod: official.referencePeriod,
              compositionNote: `${official.code} · ${official.description}`,
              sortOrder: placeholders.find(row => row.code === item.placeholderCode)!.sortOrder,
            };
          });

          const reusableCodes = new Set(calculated
            .filter(item => collisionByCode.has(item.code))
            .map(item => item.code));
          for (const item of calculated) {
            const existing = collisionByCode.get(item.code);
            if (!existing) continue;
            const linked = existing.officialPriceItemId != null || existing.compositionId != null;
            if (!linked || existing.unit.trim().toLowerCase() !== item.unit.trim().toLowerCase() || Number(existing.quantity) !== Number(item.quantity)) {
              throw conflict(`O código ${item.code} já existe com vínculo ou quantitativo incompatível.`);
            }
          }
          const toInsert = calculated.filter(item => !reusableCodes.has(item.code));
          if (replacedCodes.length) {
            await tx.delete(budgetItems).where(and(eq(budgetItems.budgetVersionId, input.budgetVersionId), inArray(budgetItems.code, replacedCodes)));
          }
          const created = toInsert.length ? await tx.insert(budgetItems).values(toInsert).returning({ id: budgetItems.id, code: budgetItems.code }) : [];
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "budget_items_replaced_by_detail_import",
            payload: {
              budgetVersionId: input.budgetVersionId,
              placeholders: placeholders.map(item => ({ id: item.id, code: item.code, description: item.description, unit: item.unit, quantity: item.quantity, unitPrice: item.unitPrice, source: item.source, wbsNodeId: item.wbsNodeId })),
              created: created.map(item => ({ id: item.id, code: item.code })),
              preservedCodes: placeholderCodes.filter(code => !replacing.has(code)),
              detailCount: calculated.length,
              reusedCodes: [...reusableCodes],
            },
          });
          return { removed: replacedCodes.length, created: created.length, versionId: input.budgetVersionId, itemCodes: created.map(item => item.code) };
        });
        cacheClearPrefix(`reconcilePreview:${input.projectId}:`);
        return result;
      }),
    createVersion: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          name: z.string().trim().min(2).max(160),
          notes: z.string().trim().max(2000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const existing = await db
          .select({ versionNumber: budgetVersions.versionNumber })
          .from(budgetVersions)
          .where(eq(budgetVersions.projectId, input.projectId))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);
        const [createdId] = await db
          .insert(budgetVersions)
          .values({
            projectId: input.projectId,
            name: input.name,
            versionNumber: (existing[0]?.versionNumber ?? 0) + 1,
            status: "rascunho",
            notes: input.notes || null,
            createdBy: ctx.user.id,
          })
          .returning({ id: budgetVersions.id });
        return { id: createdId.id };
      }),
    ensureVersion: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const existing = await db
          .select({
            id: budgetVersions.id,
            versionNumber: budgetVersions.versionNumber,
          })
          .from(budgetVersions)
          .where(eq(budgetVersions.projectId, input.projectId))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);
        if (existing[0]) {
          const items = await db
            .select({ id: budgetItems.id })
            .from(budgetItems)
            .where(eq(budgetItems.budgetVersionId, existing[0].id))
            .limit(1);
          if (items.length) return { id: existing[0].id, created: false };
        }

        // Para obras novas, sem orçamento, semear um rascunho rastreável a
        // partir das folhas da EAP corrente. Os valores são deliberadamente
        // didáticos (1 vb / R$ 0,00), nunca apresentados como medição ou preço
        // real; o engenheiro precisa substituir cada linha antes da aprovação.
        const eapVersionId = await getCurrentPlanVersionId(db, input.projectId);
        if (eapVersionId) {
          const eapRows = await db
            .select({
              id: wbsNodes.id,
              code: wbsNodes.code,
              name: wbsNodes.name,
              parentId: wbsNodes.parentId,
              nodeType: wbsNodes.nodeType,
              versionId: wbsNodes.versionId,
            })
            .from(wbsNodes)
            .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, eapVersionId)))
            .orderBy(asc(wbsNodes.sortOrder), asc(wbsNodes.id));
          const parentIds = new Set(eapRows.map(row => row.parentId).filter((id): id is number => id != null));
          const leaves = eapRows.filter(row => row.nodeType === "pacote" && !parentIds.has(row.id));
          if (leaves.length > 0) {
            const [createdDidactic] = await db
              .insert(budgetVersions)
              .values({
                projectId: input.projectId,
                name: "Orçamento didático inicial — substituir premissas",
                versionNumber: 1,
                status: "rascunho",
                currency: "BRL",
                notes: "Linhas semeadas das folhas da EAP corrente. Quantidade, unidade e preço são placeholders didáticos e precisam de validação do engenheiro.",
                createdBy: ctx.user.id,
              })
              .returning({ id: budgetVersions.id });
            await db.insert(budgetItems).values(leaves.map((leaf, index) => ({
              budgetVersionId: createdDidactic.id,
              wbsNodeId: leaf.id,
              code: leaf.code,
              description: leaf.name,
              unit: "vb",
              quantity: "1.000",
              unitPrice: "0.00",
              source: "PENDÊNCIA DIDÁTICA — unidade, quantidade e preço não validados",
              sortOrder: index,
            })));
            return { id: createdDidactic.id, created: true };
          }
        }
        const wbsRows = await db
          .select({ id: wbsNodes.id, code: wbsNodes.code })
          .from(wbsNodes)
          .where(eq(wbsNodes.projectId, input.projectId));
        const wbsIdByCode = new Map(wbsRows.map(row => [row.code, row.id]));
        const wbsFor = (...codes: string[]): number | null => {
          for (const code of codes) {
            const id = wbsIdByCode.get(code);
            if (id) return id;
          }
          return null;
        };
        const versionId = existing[0]?.id;
        if (versionId) {
          await db.insert(budgetItems).values([
            {
              budgetVersionId: versionId,
              wbsNodeId: wbsFor("1.1", "1"),
              code: "01.001",
              description: "Mobilização e canteiro",
              unit: "vb",
              quantity: "1.000",
              unitPrice: "0.00",
              plannedDurationDays: 14,
              source: "A preencher",
              sortOrder: 0,
            },
            {
              budgetVersionId: versionId,
              wbsNodeId: wbsFor("2.1", "1.2"),
              code: "02.001",
              description: "Fundação e contenções",
              unit: "vb",
              quantity: "1.000",
              unitPrice: "0.00",
              plannedDurationDays: 28,
              source: "A preencher",
              sortOrder: 1,
            },
            {
              budgetVersionId: versionId,
              wbsNodeId: wbsFor("3.1", "1.3"),
              code: "03.001",
              description: "Estrutura dos pavimentos",
              unit: "vb",
              quantity: "1.000",
              unitPrice: "0.00",
              plannedDurationDays: 178,
              source: "A preencher",
              sortOrder: 2,
            },
          ]);
          return { id: versionId, created: true };
        }
        const [createdId] = await db
          .insert(budgetVersions)
          .values({
            projectId: input.projectId,
            name: "Orçamento inicial — preencher preços",
            versionNumber: 1,
            status: "rascunho",
            currency: "BRL",
            notes:
              "Versão inicial criada para orientar o cadastro; preços ainda precisam ser confirmados.",
            createdBy: ctx.user.id,
          })
          .returning({ id: budgetVersions.id });
        await db.insert(budgetItems).values([
          {
            budgetVersionId: createdId.id,
            wbsNodeId: wbsFor("1.1", "1"),
            code: "01.001",
            description: "Mobilização e canteiro",
            unit: "vb",
            quantity: "1.000",
            unitPrice: "0.00",
            plannedDurationDays: 14,
            source: "A preencher",
            sortOrder: 0,
          },
          {
            budgetVersionId: createdId.id,
            wbsNodeId: wbsFor("2.1", "1.2"),
            code: "02.001",
            description: "Fundação e contenções",
            unit: "vb",
            quantity: "1.000",
            unitPrice: "0.00",
            plannedDurationDays: 28,
            source: "A preencher",
            sortOrder: 1,
          },
          {
            budgetVersionId: createdId.id,
            wbsNodeId: wbsFor("3.1", "1.3"),
            code: "03.001",
            description: "Estrutura dos pavimentos",
            unit: "vb",
            quantity: "1.000",
            unitPrice: "0.00",
            plannedDurationDays: 178,
            source: "A preencher",
            sortOrder: 2,
          },
        ]);
        return { id: createdId.id, created: true };
      }),
    createItem: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          budgetVersionId: z.number().int().positive(),
          code: z.string().trim().min(1).max(48),
          description: z.string().trim().min(2).max(240),
          unit: z.string().trim().min(1).max(32),
          quantity: z.number().positive(),
          unitPrice: z.number().nonnegative(),
          compositionId: z.number().int().positive().optional(),
          productivity: z.number().positive().optional(),
          plannedDurationDays: z.number().int().positive().optional(),
          source: z.string().trim().max(80).optional(),
          referencePeriod: z.string().trim().max(20).optional(),
          wbsNodeId: z.number().int().positive().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [version] = await db
          .select({ id: budgetVersions.id, status: budgetVersions.status })
          .from(budgetVersions)
          .where(
            and(
              eq(budgetVersions.id, input.budgetVersionId),
              eq(budgetVersions.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!version) throw notFound("Versão de orçamento não encontrada.");
        if (version.status === "aprovado" || version.status === "arquivado")
          throw conflict("Esta versão não aceita novos itens.");
        await assertCurrentPlanWbsLinks(
          db,
          input.projectId,
          input.wbsNodeId == null ? [] : [input.wbsNodeId],
        );
        let effectiveUnitPrice = input.unitPrice;
        let compositionNote: string | null = null;
        if (input.compositionId) {
          const [composition] = await db
            .select()
            .from(serviceCompositions)
            .where(eq(serviceCompositions.id, input.compositionId))
            .limit(1);
          if (!composition) throw notFound("Composição não encontrada.");
          const components = await db
            .select()
            .from(compositionComponents)
            .where(eq(compositionComponents.compositionId, input.compositionId));
          if (!components.length) throw badRequest("A composição não possui componentes.");
          effectiveUnitPrice = components.reduce(
            (sum, component) =>
              sum + Number(component.coefficient) * Number(component.unitPriceSnapshot),
            0
          );
          compositionNote = `${composition.code} · ${composition.description}`;
        }
        const calculatedDuration = input.productivity
          ? Math.max(1, Math.ceil(input.quantity / input.productivity))
          : input.plannedDurationDays;
        const [createdId] = await db
          .insert(budgetItems)
          .values({
            budgetVersionId: input.budgetVersionId,
            wbsNodeId: input.wbsNodeId,
            code: input.code,
            description: input.description,
            unit: input.unit,
            quantity: input.quantity.toFixed(3),
            unitPrice: effectiveUnitPrice.toFixed(2),
            compositionId: input.compositionId,
            compositionUnitCost: input.compositionId
              ? effectiveUnitPrice.toFixed(2)
              : null,
            productivity: input.productivity?.toFixed(3),
            plannedDurationDays: calculatedDuration,
            source: input.source || null,
            referencePeriod: input.referencePeriod || null,
            compositionNote,
          })
          .returning({ id: budgetItems.id });
        return { id: createdId.id };
      }),
    linkOfficialServiceComposition: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        budgetItemId: z.number().int().positive(),
        unit: z.string().trim().min(1).max(32),
        quantity: z.number().positive(),
        quantityEvidence: z.string().trim().min(4).max(2000),
        quantityEvidenceStatus: z.enum(["cenario", "validada"]),
        components: z.array(z.object({
          officialPriceItemId: z.number().int().positive(),
          coefficient: z.number().positive().refine(value => Number(value.toFixed(6)) === value, "Use até 6 casas decimais no coeficiente."),
        })).min(1).max(50),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const ids = input.components.map(component => component.officialPriceItemId);
        if (new Set(ids).size !== ids.length) throw badRequest("Remova serviços repetidos ou some seus coeficientes.");

        const result = await db.transaction(async tx => {
          const [item] = await tx.select({
            id: budgetItems.id,
            code: budgetItems.code,
            description: budgetItems.description,
            budgetVersionId: budgetItems.budgetVersionId,
            status: budgetVersions.status,
          }).from(budgetItems)
            .innerJoin(budgetVersions, eq(budgetVersions.id, budgetItems.budgetVersionId))
            .where(and(eq(budgetItems.id, input.budgetItemId), eq(budgetVersions.projectId, input.projectId)))
            .limit(1);
          if (!item) throw notFound("Item de orçamento não encontrado.");
          if (item.status === "aprovado" || item.status === "arquivado") throw conflict("Esta versão não aceita edição.");

          const rows = await tx.select({
            id: priceItems.id,
            code: priceItems.code,
            description: priceItems.description,
            unit: priceItems.unit,
            itemType: priceItems.itemType,
            unitPrice: priceItems.unitPrice,
            catalogId: priceCatalogs.id,
            catalogName: priceCatalogs.name,
            sourceType: priceCatalogs.sourceType,
            state: priceCatalogs.state,
            referencePeriod: priceCatalogs.referencePeriod,
            catalogStatus: priceCatalogs.status,
          }).from(priceItems).innerJoin(priceCatalogs, eq(priceCatalogs.id, priceItems.catalogId))
            .where(inArray(priceItems.id, ids));
          if (rows.length !== ids.length || rows.some(row => row.itemType !== "servico" || row.catalogStatus !== "ativo" || !["SEINFRA", "SINAPI", "SICRO"].includes(row.sourceType))) {
            throw badRequest("Selecione somente serviços ativos de catálogo oficial.");
          }
          const catalogId = rows[0]!.catalogId;
          if (rows.some(row => row.catalogId !== catalogId)) throw badRequest("Todos os serviços da composição precisam vir da mesma tabela e período.");
          const [project] = await tx.select({ location: projects.location }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
          const projectState = project?.location.match(/\b([A-Z]{2})\s*$/)?.[1];
          const catalog = rows[0]!;
          if (projectState && catalog.state && catalog.state.toUpperCase() !== projectState) throw badRequest(`Base regional incompatível: obra ${projectState}, catálogo ${catalog.state}.`);
          if (projectState && ["SEINFRA", "SICRO"].includes(catalog.sourceType) && catalog.state?.toUpperCase() !== projectState) throw badRequest(`A base oficial precisa corresponder à UF da obra (${projectState}).`);

          const totalCents = input.components.reduce((sum, component) => {
            const row = rows.find(service => service.id === component.officialPriceItemId)!;
            return sum + Number(row.unitPrice) * Number(component.coefficient.toFixed(6));
          }, 0);
          const unitPrice = totalCents.toFixed(2);
          const code = "QA-" + input.projectId + "-" + input.budgetItemId + "-" + randomUUID().slice(0, 8).toUpperCase();
          const description = `COMPOSIÇÃO ANALÍTICA QA · ${item.description}`.slice(0, 240);
          const [composition] = await tx.insert(serviceCompositions).values({
            code,
            description,
            unit: input.unit,
            sourceCatalogId: catalogId,
            referencePeriod: catalog.referencePeriod,
            status: "validada",
            createdBy: ctx.user.id,
          }).returning({ id: serviceCompositions.id });
          await tx.insert(compositionComponents).values(input.components.map(component => {
            const row = rows.find(service => service.id === component.officialPriceItemId)!;
            return {
              compositionId: composition!.id,
              priceItemId: row.id,
              componentType: "servico" as const,
              coefficient: component.coefficient.toFixed(6),
              unitPriceSnapshot: Number(row.unitPrice).toFixed(2),
            };
          }));
          const [updated] = await tx.update(budgetItems).set({
            unit: input.unit,
            quantity: input.quantity.toFixed(3),
            compositionId: composition!.id,
            compositionUnitCost: unitPrice,
            compositionNote: `${code} · ${description}`.slice(0, 240),
            officialPriceItemId: null,
            unitPrice,
            source: `Composição analítica QA · ${catalog.sourceType} ${catalog.catalogName}`.slice(0, 80),
            referencePeriod: catalog.referencePeriod,
            quantityEvidence: input.quantityEvidence,
            quantityEvidenceStatus: input.quantityEvidenceStatus,
            updatedAt: new Date(),
          }).where(eq(budgetItems.id, input.budgetItemId)).returning({ id: budgetItems.id });
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "budget_item_linked_to_analytic_composition",
            payload: {
              budgetItemId: updated!.id,
              budgetVersionId: item.budgetVersionId,
              compositionId: composition!.id,
              compositionCode: code,
              outputUnit: input.unit,
              quantity: input.quantity,
              unitPrice,
              quantityEvidenceStatus: input.quantityEvidenceStatus,
              components: input.components.map(component => {
                const row = rows.find(service => service.id === component.officialPriceItemId)!;
                return { code: row.code, description: row.description, unit: row.unit, coefficient: component.coefficient, officialUnitPrice: row.unitPrice };
              }),
            },
          });
          return { budgetItemId: updated!.id, compositionId: composition!.id, unitPrice, total: Number((Number(unitPrice) * input.quantity).toFixed(2)) };
        });
        cacheClearPrefix(`reconcilePreview:${input.projectId}:`);
        cacheClearPrefix(`catalog.list:`);
        return result;
      }),
    updateItem: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        budgetItemId: z.number().int().positive(),
        code: z.string().trim().min(1).max(48).optional(),
        description: z.string().trim().min(2).max(240).optional(),
        unit: z.string().trim().min(1).max(32).optional(),
        quantity: z.number().positive().optional(),
        unitPrice: z.number().nonnegative().optional(),
        source: z.string().trim().max(80).nullable().optional(),
        isPriceException: z.boolean().optional(),
        quantityEvidence: z.string().trim().max(2000).nullable().optional(),
        quantityEvidenceStatus: z.enum(["pendente", "cenario", "validada"]).optional(),
        referencePeriod: z.string().trim().max(20).nullable().optional(),
        officialPriceItemId: z.number().int().positive().nullable().optional(),
        productivity: z.number().positive().nullable().optional(),
        plannedDurationDays: z.number().int().positive().nullable().optional(),
        wbsNodeId: z.number().int().positive().nullable().optional(),
        compositionId: z.number().int().positive().nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [item] = await db
          .select({
            id: budgetItems.id,
            budgetVersionId: budgetItems.budgetVersionId,
            unit: budgetItems.unit,
            officialPriceItemId: budgetItems.officialPriceItemId,
            compositionId: budgetItems.compositionId,
            status: budgetVersions.status,
          })
          .from(budgetItems)
          .innerJoin(budgetVersions, eq(budgetVersions.id, budgetItems.budgetVersionId))
          .where(and(eq(budgetItems.id, input.budgetItemId), eq(budgetVersions.projectId, input.projectId)))
          .limit(1);
        if (!item) throw notFound("Item de orçamento não encontrado.");
        if (item.status === "aprovado" || item.status === "arquivado")
          throw conflict("Esta versão não aceita edição.");
        if (input.wbsNodeId != null) {
          await assertCurrentPlanWbsLinks(db, input.projectId, [input.wbsNodeId]);
        }
        const values: Partial<typeof budgetItems.$inferInsert> = { updatedAt: new Date() };
        if (input.officialPriceItemId != null && input.compositionId != null) {
          throw badRequest("Escolha um serviço oficial direto ou uma composição analítica, não os dois.");
        }
        if (input.compositionId !== undefined) {
          if (input.compositionId === null) {
            values.compositionId = null;
            values.compositionUnitCost = null;
            values.compositionNote = null;
            values.officialPriceItemId = null;
            // Removing a catalog composition also removes its catalog reference.
            // A manual/QA reference may be supplied explicitly in this mutation.
            values.referencePeriod = input.referencePeriod ?? null;
          } else {
            const [composition] = await db
              .select()
              .from(serviceCompositions)
              .where(eq(serviceCompositions.id, input.compositionId))
              .limit(1);
            if (!composition) throw notFound("Composição não encontrada.");
            if (composition.status !== "validada" || composition.sourceCatalogId == null)
              throw badRequest("Vincule somente composição validada de catálogo rastreável.");
            const itemUnit = input.unit ?? item.unit;
            if (!unitsCompatible(itemUnit, composition.unit))
              throw badRequest(`Unidade incompatível: item ${itemUnit} e composição ${composition.unit}.`);
            const [catalog] = await db
              .select({ name: priceCatalogs.name, sourceType: priceCatalogs.sourceType, state: priceCatalogs.state, referencePeriod: priceCatalogs.referencePeriod, status: priceCatalogs.status })
              .from(priceCatalogs)
              .where(eq(priceCatalogs.id, composition.sourceCatalogId))
              .limit(1);
            if (!catalog || catalog.status !== "ativo" || !["SINAPI", "SEINFRA", "SICRO"].includes(catalog.sourceType))
              throw badRequest("A composição não pertence a uma base oficial ativa SINAPI, SEINFRA ou SICRO.");
            const [project] = await db
              .select({ location: projects.location })
              .from(projects)
              .where(eq(projects.id, input.projectId))
              .limit(1);
            const projectState = project?.location.match(/\b([A-Z]{2})\s*$/)?.[1];
            if (projectState && catalog.state && catalog.state.toUpperCase() !== projectState)
              throw badRequest(`Base regional incompatível: obra ${projectState}, catálogo ${catalog.state}.`);
            if (projectState && ["SEINFRA", "SICRO"].includes(catalog.sourceType) && catalog.state?.toUpperCase() !== projectState)
              throw badRequest(`A base oficial precisa corresponder à UF da obra (${projectState}).`);
            const components = await db
              .select({
                id: compositionComponents.id,
                coefficient: compositionComponents.coefficient,
                unitPriceSnapshot: compositionComponents.unitPriceSnapshot,
                catalogId: priceItems.catalogId,
              })
              .from(compositionComponents)
              .innerJoin(priceItems, eq(priceItems.id, compositionComponents.priceItemId))
              .where(eq(compositionComponents.compositionId, composition.id));
            if (!components.length) throw badRequest("A composição não possui insumos para formar o preço.");
            if (components.some(component => component.catalogId !== composition.sourceCatalogId))
              throw badRequest("A composição contém insumos de outra base; revise a rastreabilidade antes de vincular.");
            const unitPrice = components.reduce(
              (sum, component) => sum + Number(component.coefficient) * Number(component.unitPriceSnapshot),
              0,
            );
            values.compositionId = composition.id;
            values.officialPriceItemId = null;
            values.compositionUnitCost = unitPrice.toFixed(2);
            values.compositionNote = `${composition.code} · ${composition.description}`;
            values.unitPrice = unitPrice.toFixed(2);
            values.source = `${catalog.sourceType} · ${catalog.name}`;
            values.referencePeriod = composition.referencePeriod ?? catalog.referencePeriod;
          }
        }
        if (input.officialPriceItemId !== undefined) {
          if (input.officialPriceItemId === null) {
            values.officialPriceItemId = null;
          } else {
            const [official] = await db
              .select({
                id: priceItems.id,
                code: priceItems.code,
                description: priceItems.description,
                unit: priceItems.unit,
                itemType: priceItems.itemType,
                unitPrice: priceItems.unitPrice,
                catalogId: priceCatalogs.id,
                catalogName: priceCatalogs.name,
                sourceType: priceCatalogs.sourceType,
                state: priceCatalogs.state,
                referencePeriod: priceCatalogs.referencePeriod,
                catalogStatus: priceCatalogs.status,
              })
              .from(priceItems)
              .innerJoin(priceCatalogs, eq(priceCatalogs.id, priceItems.catalogId))
              .where(eq(priceItems.id, input.officialPriceItemId))
              .limit(1);
            if (!official) throw notFound("Serviço do catálogo não encontrado.");
            if (official.itemType !== "servico" || official.catalogStatus !== "ativo" || !["SINAPI", "SEINFRA", "SICRO"].includes(official.sourceType)) {
              throw badRequest("Vincule somente serviço de catálogo oficial ativo.");
            }
            const itemUnit = input.unit ?? item.unit;
            if (!unitsCompatible(itemUnit, official.unit)) {
              throw badRequest(`Unidade incompatível: item ${itemUnit} e serviço oficial ${official.unit}.`);
            }
            const [project] = await db.select({ location: projects.location }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
            const projectState = project?.location.match(/\b([A-Z]{2})\s*$/)?.[1];
            if (projectState && official.state && official.state.toUpperCase() !== projectState) {
              throw badRequest(`Base regional incompatível: obra ${projectState}, catálogo ${official.state}.`);
            }
            if (projectState && ["SEINFRA", "SICRO"].includes(official.sourceType) && official.state?.toUpperCase() !== projectState) {
              throw badRequest(`A base oficial precisa corresponder à UF da obra (${projectState}).`);
            }
            values.officialPriceItemId = official.id;
            values.compositionId = null;
            values.compositionUnitCost = null;
            values.compositionNote = null;
            values.unitPrice = Number(official.unitPrice).toFixed(2);
            values.source = `${official.sourceType} · ${official.catalogName}`.slice(0, 80);
            values.referencePeriod = official.referencePeriod;
          }
        }
        if (input.code !== undefined) values.code = input.code;
        if (input.description !== undefined) values.description = input.description;
        if (input.unit !== undefined) values.unit = input.unit;
        if (input.quantity !== undefined) values.quantity = input.quantity.toFixed(3);
        if (input.unitPrice !== undefined && !(input.compositionId && input.compositionId > 0) && !(input.officialPriceItemId && input.officialPriceItemId > 0)) values.unitPrice = input.unitPrice.toFixed(2);
        if (input.source !== undefined && !(input.compositionId && input.compositionId > 0) && !(input.officialPriceItemId && input.officialPriceItemId > 0)) values.source = input.source;
        if (input.quantityEvidence !== undefined) values.quantityEvidence = input.quantityEvidence;
        if (input.quantityEvidenceStatus !== undefined) values.quantityEvidenceStatus = input.quantityEvidenceStatus;
        if (input.referencePeriod !== undefined && !(input.compositionId && input.compositionId > 0) && !(input.officialPriceItemId && input.officialPriceItemId > 0)) values.referencePeriod = input.referencePeriod;
        const compositionId = input.compositionId !== undefined ? input.compositionId : item.compositionId;
        const officialPriceItemId = input.officialPriceItemId !== undefined ? input.officialPriceItemId : item.officialPriceItemId;
        if (input.isPriceException === true && (compositionId != null || officialPriceItemId != null)) {
          throw badRequest("A exceção de preço só pode ser marcada quando o item não tem vínculo oficial.");
        }
        if (input.isPriceException !== undefined) values.isPriceException = input.isPriceException;
        if ((input.compositionId != null && input.compositionId > 0) || (input.officialPriceItemId != null && input.officialPriceItemId > 0)) {
          values.isPriceException = false;
        }
        if (input.productivity !== undefined) values.productivity = input.productivity == null ? null : input.productivity.toFixed(3);
        if (input.plannedDurationDays !== undefined) values.plannedDurationDays = input.plannedDurationDays;
        if (input.wbsNodeId !== undefined) values.wbsNodeId = input.wbsNodeId;
        const [updated] = await db.update(budgetItems).set(values).where(eq(budgetItems.id, input.budgetItemId)).returning({ id: budgetItems.id });
        cacheClearPrefix(`reconcilePreview:${input.projectId}:`);
        return { id: updated.id };
      }),
    applyQaPremises: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        budgetVersionId: z.number().int().positive(),
        note: z.string().trim().min(4).max(500).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [version] = await db.select({ id: budgetVersions.id, status: budgetVersions.status })
          .from(budgetVersions)
          .where(and(eq(budgetVersions.id, input.budgetVersionId), eq(budgetVersions.projectId, input.projectId)))
          .limit(1);
        if (!version) throw notFound("Versão de orçamento não encontrada.");
        if (version.status === "aprovado" || version.status === "arquivado") throw conflict("Esta versão não aceita edição.");
        const note = input.note ?? "Premissa QA — item sem composição oficial; valor mantido somente para teste do fluxo, não é preço executivo.";
        const rows = await db.select({ id: budgetItems.id, officialPriceItemId: budgetItems.officialPriceItemId, compositionId: budgetItems.compositionId, isPriceException: budgetItems.isPriceException })
          .from(budgetItems).where(eq(budgetItems.budgetVersionId, input.budgetVersionId));
        const targets = rows.filter(row => row.officialPriceItemId == null && row.compositionId == null && !row.isPriceException);
        for (const row of targets) {
          await db.update(budgetItems).set({
            source: note.slice(0, 80),
            quantityEvidence: note,
            quantityEvidenceStatus: "cenario",
            updatedAt: new Date(),
          }).where(eq(budgetItems.id, row.id));
        }
        await db.insert(projectAuditEvents).values({ projectId: input.projectId, userId: ctx.user.id, action: "budget_qa_premises_applied", payload: { budgetVersionId: input.budgetVersionId, count: targets.length, note } });
        return { updated: targets.length, total: rows.length };
      }),
    createItems: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          budgetVersionId: z.number().int().positive(),
          items: z.array(
            z.object({
              code: z.string().trim().min(1).max(48),
              description: z.string().trim().min(2).max(240),
              unit: z.string().trim().min(1).max(32),
              quantity: z.number().positive(),
              unitPrice: z.number().nonnegative(),
              compositionId: z.number().int().positive().optional(),
              productivity: z.number().positive().optional(),
              plannedDurationDays: z.number().int().positive().optional(),
              source: z.string().trim().max(80).optional(),
              referencePeriod: z.string().trim().max(20).optional(),
              wbsNodeId: z.number().int().positive().optional(),
            })
          ).min(1).max(2000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [version] = await db
          .select({ id: budgetVersions.id, status: budgetVersions.status })
          .from(budgetVersions)
          .where(
            and(
              eq(budgetVersions.id, input.budgetVersionId),
              eq(budgetVersions.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!version) throw notFound("Versão de orçamento não encontrada.");
        if (version.status === "aprovado" || version.status === "arquivado")
          throw conflict("Esta versão não aceita novos itens.");
        await assertCurrentPlanWbsLinks(
          db,
          input.projectId,
          input.items.flatMap(item => item.wbsNodeId == null ? [] : [item.wbsNodeId]),
        );
        const compositionIds = Array.from(
          new Set(
            input.items
              .map(item => item.compositionId)
              .filter((value): value is number => typeof value === "number")
          )
        );
        const compositionMap = new Map<number, { price: number; note: string }>();
        if (compositionIds.length) {
          const compositions = await db
            .select()
            .from(serviceCompositions)
            .where(inArray(serviceCompositions.id, compositionIds));
          const components = await db
            .select()
            .from(compositionComponents)
            .where(inArray(compositionComponents.compositionId, compositionIds));
          for (const composition of compositions) {
            const parts = components.filter(item => item.compositionId === composition.id);
            if (!parts.length) throw badRequest(`A composição ${composition.code} não possui componentes.`);
            const price = parts.reduce(
              (sum, part) => sum + Number(part.coefficient) * Number(part.unitPriceSnapshot),
              0
            );
            compositionMap.set(composition.id, {
              price,
              note: `${composition.code} — ${composition.description}`,
            });
          }
        }
        const rows = input.items.map(item => {
          const composition = item.compositionId ? compositionMap.get(item.compositionId) : undefined;
          if (item.compositionId && !composition) throw notFound("Composição não encontrada.");
          const effectiveUnitPrice = composition ? composition.price : item.unitPrice;
          const calculatedDuration = item.productivity
            ? Math.max(1, Math.ceil(item.quantity / item.productivity))
            : item.plannedDurationDays;
          return {
            budgetVersionId: input.budgetVersionId,
            wbsNodeId: item.wbsNodeId,
            code: item.code,
            description: item.description,
            unit: item.unit,
            quantity: item.quantity.toFixed(3),
            unitPrice: effectiveUnitPrice.toFixed(2),
            compositionId: item.compositionId,
            compositionUnitCost: item.compositionId ? effectiveUnitPrice.toFixed(2) : null,
            productivity: item.productivity?.toFixed(3),
            plannedDurationDays: calculatedDuration,
            source: item.source || null,
            referencePeriod: item.referencePeriod || null,
            compositionNote: composition?.note ?? null,
          };
        });
        await db.insert(budgetItems).values(rows);
        return { created: rows.length };
      }),
    reconcilePreview: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          thresholdPct: z.number().min(0).max(500).optional(),
          minScore: z.number().min(0).max(1).default(0.35),
        })
      )
      .query(async ({ ctx, input }) => {
        const thresholdPct =
          input.thresholdPct ?? ENV.priceVariationThresholdPct;
        const cacheKey = `reconcilePreview:${input.projectId}:${thresholdPct}:${input.minScore}`;
        const cached = cacheGet<
          | {
              catalog: null;
              items: [];
              thresholdPct: number;
              totalBefore: 0;
              totalAfter: 0;
            }
          | {
              catalog: {
                id: number;
                name: string;
                referencePeriod: string | null;
              } | null;
              items: Array<{
                budgetItemId: number;
                code: string;
                description: string;
                unit: string;
                quantity: number;
                manualPrice: number;
                isPriceException: boolean;
                match: {
                  kind: "priceItem" | "composition";
                  id: number;
                  code: string;
                  description: string;
                  unit: string;
                  unitPrice: number;
                  score: number;
                } | null;
                candidates: Array<{
                  kind: "priceItem" | "composition";
                  id: number;
                  code: string;
                  description: string;
                  unit: string;
                  unitPrice: number;
                  score: number;
                }>;
                variation: number | null;
                alert: boolean;
                projectedDelta: number;
              }>;
              thresholdPct: number;
              totalBefore: number;
              totalAfter: number;
            }
        >(cacheKey);
        if (cached) return cached;
        const db = await getDb();
        if (!db)
          return {
            catalog: null,
            items: [] as Array<{
              budgetItemId: number;
              code: string;
              description: string;
              unit: string;
              quantity: number;
              manualPrice: number;
              isPriceException: boolean;
              match: {
                kind: "priceItem" | "composition";
                id: number;
                code: string;
                description: string;
                unit: string;
                unitPrice: number;
                score: number;
              } | null;
              candidates: Array<{
                kind: "priceItem" | "composition";
                id: number;
                code: string;
                description: string;
                unit: string;
                unitPrice: number;
                score: number;
              }>;
              variation: number | null;
              alert: boolean;
              projectedDelta: number;
            }>,
            thresholdPct: ENV.priceVariationThresholdPct,
            totalBefore: 0,
            totalAfter: 0,
          };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db
          .select()
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        const activeVersionId = (
          await db
            .select()
            .from(budgetVersions)
            .where(eq(budgetVersions.projectId, input.projectId))
            .orderBy(desc(budgetVersions.versionNumber))
            .limit(1)
        )[0]?.id;
        if (!project || !activeVersionId)
          return {
            catalog: null,
            items: [] as Array<{
              budgetItemId: number;
              code: string;
              description: string;
              unit: string;
              quantity: number;
              manualPrice: number;
              isPriceException: boolean;
              match: {
                kind: "priceItem" | "composition";
                id: number;
                code: string;
                description: string;
                unit: string;
                unitPrice: number;
                score: number;
              } | null;
              candidates: Array<{
                kind: "priceItem" | "composition";
                id: number;
                code: string;
                description: string;
                unit: string;
                unitPrice: number;
                score: number;
              }>;
              variation: number | null;
              alert: boolean;
              projectedDelta: number;
            }>,
            thresholdPct,
            totalBefore: 0,
            totalAfter: 0,
          };
        const items = await db
          .select()
          .from(budgetItems)
          .where(eq(budgetItems.budgetVersionId, activeVersionId))
          .orderBy(budgetItems.sortOrder);
        const seinfraCatalogs = await db
          .select()
          .from(priceCatalogs)
          .where(eq(priceCatalogs.sourceType, "SEINFRA"))
          .orderBy(desc(priceCatalogs.createdAt));
        const activeCatalog =
          seinfraCatalogs.find(
            row =>
              project.baseReferenciaRef === null ||
              row.referencePeriod === project.baseReferenciaRef
          ) ?? seinfraCatalogs[0];
        const baseCompositions = await db
          .select()
          .from(serviceCompositions)
          .where(eq(serviceCompositions.sourceCatalogId, activeCatalog?.id ?? -1));
        const compositionIds = baseCompositions.map(row => row.id);
        const compositionComponentRows = compositionIds.length
          ? await db
              .select()
              .from(compositionComponents)
              .where(inArray(compositionComponents.compositionId, compositionIds))
          : [];
        const compositionPriceById = new Map<number, number>();
        for (const component of compositionComponentRows) {
          const current = compositionPriceById.get(component.compositionId) ?? 0;
          compositionPriceById.set(
            component.compositionId,
            current +
              Number(component.coefficient) * Number(component.unitPriceSnapshot)
          );
        }
        // Para aprovação financeira, insumo simples não é composição de serviço.
        // Antes ele aparecia como match válido e podia dar a impressão de que o
        // item estava rastreado, embora `compositionId` continuasse vazio.
        // Mantemos a busca restrita a serviços compostos; itens sem composição
        // oficial permanecem pendentes para revisão, sem custo inventado.
        const records: ComparableRecord[] = baseCompositions.map(row => ({
            kind: "composition" as const,
            id: row.id,
            code: row.code,
            description: row.description,
            unit: row.unit,
            unitPrice: compositionPriceById.get(row.id) ?? 0,
          }));
        // A base oficial grande torna a busca fuzzy O(obra x catálogo) muito
        // cara. Unidade é uma restrição de engenharia segura: não comparamos
        // m² com m³, vb ou un. Mantemos fallback para a base completa quando
        // a unidade do item não estiver normalizada no catálogo.
        const recordsByUnit = new Map<string, ComparableRecord[]>();
        for (const record of records) {
          const key = normalizeForMatch(record.unit);
          const bucket = recordsByUnit.get(key) ?? [];
          bucket.push(record);
          recordsByUnit.set(key, bucket);
        }
        const preview = items.map(item => {
          // Itens já vinculados não precisam passar pelo casamento fuzzy da
          // base SEINFRA. Além de ser desnecessário, isso multiplicava o custo
          // da consulta e deixava a tela presa em "Consultando" em catálogos
          // grandes.
          if (item.compositionId !== null || item.officialPriceItemId !== null) {
            const quantity = Number(item.quantity);
            const manualPrice = Number(item.unitPrice);
            return {
              budgetItemId: item.id,
              code: item.code,
              description: item.description,
              unit: item.unit,
              quantity,
              manualPrice,
              isPriceException: item.isPriceException,
              match: null,
              candidates: [],
              variation: null,
              alert: false,
              projectedDelta: 0,
            };
          }
          const manualPrice = Number(item.unitPrice);
          const codeCandidates = records.filter(
            record => record.code === item.code && unitsCompatible(item.unit, record.unit)
          );
          const unitRecords = recordsByUnit.get(normalizeForMatch(item.unit));
          // Não sugerir por semelhança textual: uma descrição parecida pode
          // representar serviço, unidade ou escopo diferentes e gerar custo
          // falso. O preview só aceita código exato ou descrição normalizada
          // exata dentro da mesma unidade; os demais ficam pendentes para
          // seleção manual pelo engenheiro.
          const exactDescriptionCandidates = (unitRecords ?? []).filter(
            record => normalizeForMatch(record.description) === normalizeForMatch(item.description)
          );
          const scored = [
            ...codeCandidates.map(record => ({ ...record, score: 1 })),
            ...exactDescriptionCandidates
              .filter(candidate => !codeCandidates.some(existing => existing.kind === candidate.kind && existing.id === candidate.id))
              .map(record => ({ ...record, score: 1 })),
          ].sort((a, b) => b.score - a.score);
          const best = scored[0] ?? null;
          const suggestedPrice = best ? best.unitPrice : null;
          const variation =
            suggestedPrice !== null
              ? priceVariation(manualPrice, suggestedPrice)
              : null;
          const alert =
            suggestedPrice !== null &&
            exceedsPriceThreshold(manualPrice, suggestedPrice, thresholdPct);
          const quantity = Number(item.quantity);
          return {
            budgetItemId: item.id,
            code: item.code,
            description: item.description,
            unit: item.unit,
            quantity,
            manualPrice,
            isPriceException: item.isPriceException,
            match: best
              ? {
                  kind: best.kind,
                  id: best.id,
                  code: best.code,
                  description: best.description,
                  unit: best.unit,
                  unitPrice: best.unitPrice,
                  score: best.score,
                }
              : null,
            candidates: scored.slice(1, 4),
            variation,
            alert,
            projectedDelta:
              suggestedPrice !== null
                ? (suggestedPrice - manualPrice) * quantity
                : 0,
          };
        });
        const totalBefore = preview.reduce(
          (sum, row) => sum + row.quantity * row.manualPrice,
          0
        );
        const totalAfter = preview.reduce((sum, row) => {
          const price = row.match ? row.match.unitPrice : row.manualPrice;
          return sum + row.quantity * price;
        }, 0);
        const result = {
          catalog: activeCatalog
            ? {
                id: activeCatalog.id,
                name: activeCatalog.name,
                referencePeriod: activeCatalog.referencePeriod,
              }
            : null,
          items: preview,
          thresholdPct,
          totalBefore,
          totalAfter,
        };
        cacheSet(cacheKey, result);
        return result;
      }),
    applyReconciliation: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          decisions: z
            .array(
              z.object({
                budgetItemId: z.number().int().positive(),
                action: z.enum(["apply_match", "keep_manual"]),
                matchKind: z.enum(["priceItem", "composition"]).optional(),
                matchId: z.number().int().positive().optional(),
                score: z.number().min(0).max(1).optional(),
              })
            )
            .min(1)
            .max(200),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        let activeVersion = (
          await db
            .select()
            .from(budgetVersions)
            .where(eq(budgetVersions.projectId, input.projectId))
            .orderBy(desc(budgetVersions.versionNumber))
            .limit(1)
        )[0];
        if (!activeVersion) throw badRequest("Nenhuma versão de orçamento ativa.");
        // Versão aprovada/arquivada é imutável. A conciliação, porém, precisa
        // continuar utilizável no fluxo normal: abre uma revisão rastreável,
        // copia os itens sem alterar a referência aprovada e aplica as decisões
        // somente nessa nova versão de trabalho.
        if (activeVersion.status === "aprovado" || activeVersion.status === "arquivado") {
          const [revision] = await db
            .insert(budgetVersions)
            .values({
              projectId: input.projectId,
              name: `${activeVersion.name} — revisão de composições`,
              versionNumber: activeVersion.versionNumber + 1,
              status: "rascunho",
              currency: activeVersion.currency,
              notes: `Revisão criada a partir da v${activeVersion.versionNumber}. A versão aprovada foi preservada; validar composições e incompatibilidades antes de aprovar.`,
              createdBy: ctx.user.id,
            })
            .returning();
          const sourceItems = await db
            .select()
            .from(budgetItems)
            .where(eq(budgetItems.budgetVersionId, activeVersion.id))
            .orderBy(asc(budgetItems.sortOrder), asc(budgetItems.id));
          const clonedItemIds = new Map<number, number>();
          if (sourceItems.length) {
            const cloned = await db.insert(budgetItems).values(
              sourceItems.map(item => ({
                budgetVersionId: revision.id,
                wbsNodeId: item.wbsNodeId,
                code: item.code,
                description: item.description,
                unit: item.unit,
                quantity: item.quantity,
                unitPrice: item.unitPrice,
                compositionId: item.compositionId,
                compositionUnitCost: item.compositionUnitCost,
                productivity: item.productivity,
                plannedDurationDays: item.plannedDurationDays,
                source: item.source,
                referencePeriod: item.referencePeriod,
                compositionNote: item.compositionNote,
                isPriceException: item.isPriceException,
                sortOrder: item.sortOrder,
              }))
            ) .returning({ id: budgetItems.id });
            sourceItems.forEach((source, index) => {
              const clone = cloned[index];
              if (clone) clonedItemIds.set(source.id, clone.id);
            });
          }
          activeVersion = revision;
          input.decisions = input.decisions.map(decision => ({
            ...decision,
            budgetItemId: clonedItemIds.get(decision.budgetItemId) ?? decision.budgetItemId,
          }));
        }
        cacheClearPrefix(`reconcilePreview:${input.projectId}:`);
        const itemIds = input.decisions.map(d => d.budgetItemId);
        const existing = await db
          .select()
          .from(budgetItems)
          .where(
            and(
              eq(budgetItems.budgetVersionId, activeVersion.id),
              inArray(budgetItems.id, itemIds)
            )
          );
        const byId = new Map(existing.map(row => [row.id, row]));
        const thresholdPct = ENV.priceVariationThresholdPct;
        const [projectRow] = await db
          .select({
            baseReferenciaRef: projects.baseReferenciaRef,
          })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        const projectBaseRef = projectRow?.baseReferenciaRef ?? null;
        let applied = 0;
        let kept = 0;
        let exceptions = 0;
        for (const decision of input.decisions) {
          const item = byId.get(decision.budgetItemId);
          if (!item) throw badRequest(`Item ${decision.budgetItemId} não nesta versão.`);
          const manualPrice = Number(item.unitPrice);
          if (decision.action === "keep_manual") {
            await db
              .update(budgetItems)
              .set({ isPriceException: true, source: "manual (fora da base padrão)" })
              .where(eq(budgetItems.id, item.id));
            await db.insert(projectAuditEvents).values({
              projectId: input.projectId,
              userId: ctx.user.id,
              action: "price_match_rejected",
              payload: {
                budgetItemId: item.id,
                manualDescription: item.description,
                manualPrice,
                score: decision.score ?? null,
                at: new Date().toISOString(),
              },
            });
            kept += 1;
            exceptions += 1;
            continue;
          }
          if (!decision.matchKind || !decision.matchId)
            throw badRequest("apply_match exige matchKind e matchId.");
          let suggested: {
            description: string;
            unitPrice: number;
            code: string;
            unit: string;
          } | null = null;
          if (decision.matchKind === "priceItem") {
            const [row] = await db
              .select()
              .from(priceItems)
              .where(eq(priceItems.id, decision.matchId!))
              .limit(1);
            if (row)
              suggested = {
                description: row.description,
                unitPrice: Number(row.unitPrice),
                code: row.code,
                unit: row.unit,
              };
          } else {
            const [row] = await db
              .select()
              .from(serviceCompositions)
              .where(eq(serviceCompositions.id, decision.matchId!))
              .limit(1);
            if (row) {
              const components = await db
                .select()
                .from(compositionComponents)
                .where(
                  eq(compositionComponents.compositionId, row.id)
                );
              const computed = components.length
                ? components.reduce(
                    (sum, component) =>
                      sum +
                      Number(component.coefficient) *
                        Number(component.unitPriceSnapshot),
                    0
                  )
                : null;
              suggested = {
                description: row.description,
                unitPrice: computed ?? 0,
                code: row.code,
                unit: row.unit,
              };
            }
          }
          if (!suggested || suggested.unitPrice <= 0)
            throw notFound(
              `Match ${decision.matchKind}:${decision.matchId} não encontrado ou sem preço.`
            );
          if (!unitsCompatible(item.unit, suggested.unit))
            throw conflict(
              `Unidade incompatível: orçamento ${item.unit} × sugestão SEINFRA ${suggested.unit}. Conversão automática não é permitida.`
            );
          const variation = priceVariation(manualPrice, suggested.unitPrice);
          const alert = exceedsPriceThreshold(
            manualPrice,
            suggested.unitPrice,
            thresholdPct
          );
          // O match de composição também é o vínculo que faltava: sem gravar
          // `compositionId` o item volta para a próxima conciliação como "sem
          // composição", e o custo unitário fica gravado sem origem — foi
          // exatamente assim que a AURORA TESTE acumulou 35 itens compostos no
          // preço e vazios na composição.
          await db
            .update(budgetItems)
            .set({
              unitPrice: suggested.unitPrice.toFixed(2),
              source: `SEINFRA ${suggested.code}`,
              referencePeriod: projectBaseRef,
              isPriceException: false,
              ...(decision.matchKind === "composition"
                ? {
                    compositionId: decision.matchId!,
                    compositionUnitCost: suggested.unitPrice.toFixed(2),
                  }
                : {}),
            })
            .where(eq(budgetItems.id, item.id));
          await db.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "price_match_applied",
            payload: {
              budgetItemId: item.id,
              manualDescription: item.description,
              seinfraDescription: suggested.description,
              seinfraCode: suggested.code,
              matchKind: decision.matchKind,
              matchId: decision.matchId,
              score: decision.score ?? null,
              manualPrice,
              seinfraPrice: suggested.unitPrice,
              variation,
              thresholdPct,
              alert,
              at: new Date().toISOString(),
            },
          });
          applied += 1;
        }
        const items = await db
          .select()
          .from(budgetItems)
          .where(eq(budgetItems.budgetVersionId, activeVersion.id));
        const total = items.reduce(
          (sum, item) => sum + Number(item.quantity) * Number(item.unitPrice),
          0
        );
        return { applied, kept, exceptions, total };
      }),
  }),
  catalog: router({
    // A base SEINFRA-CE tem 12.077 itens e 4.436 composições. Até 22/10/2026 esta
    // consulta devolvia as duas tabelas inteiras (5,29 MB, ~11 s por abertura): o
    // navegador montava 12 mil linhas e dois <select> com 12 mil e 4,4 mil <option>.
    // Agora `q` busca no servidor e as listas voltam paginadas, com o total ao lado.
    list: protectedProcedure
      .input(
        z.object({
          catalogId: z.number().int().positive().optional(),
          compositionId: z.number().int().positive().optional(),
          q: z.string().trim().max(120).optional(),
          qCompositions: z.string().trim().max(120).optional(),
          limitItems: z.number().int().min(1).max(500).optional(),
          limitCompositions: z.number().int().min(1).max(500).optional(),
        })
      )
      .query(async ({ input }) => {
        const termo = (input.q ?? "").trim();
        const termoComposicoes = (input.qCompositions ?? "").trim();
        const limiteItens = input.limitItems ?? 60;
        const limiteComposicoes = input.limitCompositions ?? 60;
        // `%` e `_` digitados pelo usuário valem como texto, não como curinga.
        const padrao = escaparCuringaLike(termo);
        const padraoComposicoes = escaparCuringaLike(termoComposicoes);
        const cacheKey = `catalog.list:${input.catalogId ?? "auto"}:${input.compositionId ?? "auto"}:${termo.toLowerCase()}:${termoComposicoes.toLowerCase()}:${limiteItens}:${limiteComposicoes}`;
        const cached = cacheGet<{
          catalogs: typeof priceCatalogs.$inferSelect[];
          priceItems: typeof priceItems.$inferSelect[];
          compositions: typeof serviceCompositions.$inferSelect[];
          selectedComposition: typeof serviceCompositions.$inferSelect | null;
          components: (typeof compositionComponents.$inferSelect & {
            itemCode: string;
            itemDescription: string;
            itemUnit: string;
          })[];
          total: number;
          totalItems: number;
          totalCompositions: number;
          search: string;
          limitItems: number;
          limitCompositions: number;
        }>(cacheKey);
        if (cached) return cached;
        const db = await getDb();
        if (!db)
          return {
            catalogs: [],
            priceItems: [],
            compositions: [],
            selectedComposition: null,
            components: [],
            total: 0,
            totalItems: 0,
            totalCompositions: 0,
            search: termo,
            limitItems: limiteItens,
            limitCompositions: limiteComposicoes,
          };
        const catalogs = await db.select().from(priceCatalogs).orderBy(desc(priceCatalogs.createdAt));
        const selectedCatalogId = input.catalogId ?? catalogs[0]?.id;
        const filtroItens = selectedCatalogId
          ? termo
            ? and(
                eq(priceItems.catalogId, selectedCatalogId),
                or(sql`${priceItems.code} ILIKE ${padrao}`, sql`${priceItems.description} ILIKE ${padrao}`)
              )
            : eq(priceItems.catalogId, selectedCatalogId)
          : undefined;
        const filtroComposicoes = termoComposicoes
          ? or(
              sql`${serviceCompositions.code} ILIKE ${padraoComposicoes}`,
              sql`${serviceCompositions.description} ILIKE ${padraoComposicoes}`
            )
          : undefined;
        // As quatro consultas vão juntas: cada ida ao Supabase custa ~200 ms e em
        // série isso somava ~1 s antes da primeira linha aparecer na tela.
        const [items, contagemItens, compositions, contagemComposicoes] = await Promise.all([
          selectedCatalogId
            ? db
                .select()
                .from(priceItems)
                .where(filtroItens)
                .orderBy(priceItems.code)
                .limit(limiteItens)
            : Promise.resolve([]),
          selectedCatalogId
            ? db
                .select({ total: sql<number>`count(*)::int` })
                .from(priceItems)
                .where(filtroItens)
                .then(([linha]) => linha)
            : Promise.resolve({ total: 0 }),
          db
            .select()
            .from(serviceCompositions)
            .where(filtroComposicoes)
            .orderBy(desc(serviceCompositions.updatedAt))
            .limit(limiteComposicoes),
          db
            .select({ total: sql<number>`count(*)::int` })
            .from(serviceCompositions)
            .where(filtroComposicoes)
            .then(([linha]) => linha),
        ]);
        // Com busca ativa não auto-seleciona: a primeira linha da busca mudaria a
        // composição aberta a cada tecla digitada.
        const selectedCompositionId =
          input.compositionId ?? (termoComposicoes ? undefined : compositions[0]?.id);
        const selectedCompositionOutsideSearch = selectedCompositionId != null &&
          !compositions.some(composition => composition.id === selectedCompositionId)
          ? await db.select().from(serviceCompositions)
              .where(eq(serviceCompositions.id, selectedCompositionId))
              .limit(1)
          : [];
        const selectedComposition = selectedCompositionOutsideSearch[0] ??
          compositions.find(composition => composition.id === selectedCompositionId) ?? null;
        const components = selectedCompositionId
          ? await db.select({
              id: compositionComponents.id,
              compositionId: compositionComponents.compositionId,
              priceItemId: compositionComponents.priceItemId,
              componentType: compositionComponents.componentType,
              coefficient: compositionComponents.coefficient,
              unitPriceSnapshot: compositionComponents.unitPriceSnapshot,
              createdAt: compositionComponents.createdAt,
              itemCode: priceItems.code,
              itemDescription: priceItems.description,
              itemUnit: priceItems.unit,
            })
              .from(compositionComponents)
              .innerJoin(priceItems, eq(compositionComponents.priceItemId, priceItems.id))
              .where(eq(compositionComponents.compositionId, selectedCompositionId))
              .orderBy(priceItems.code)
          : [];
        const total = components.reduce(
          (sum, component) => sum + Number(component.coefficient) * Number(component.unitPriceSnapshot),
          0
        );
        const result = {
          catalogs,
          priceItems: items,
          compositions,
          selectedComposition,
          components,
          total,
          totalItems: contagemItens?.total ?? items.length,
          totalCompositions: contagemComposicoes?.total ?? compositions.length,
          search: termo,
          limitItems: limiteItens,
          limitCompositions: limiteComposicoes,
        };
        // Busca livre geraria uma chave por termo digitado; o cache fica só para a
        // listagem padrão (sem busca), que é o que abre com a tela.
        if (!termo && !termoComposicoes) cacheSet(cacheKey, result);
        return result;
      }),
    searchOfficialServices: protectedProcedure
      .input(z.object({ q: z.string().trim().min(2).max(120), limit: z.number().int().min(1).max(50).optional() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return { items: [] };
        const pattern = escaparCuringaLike(input.q.trim());
        const rows = await db
          .select({
            id: priceItems.id,
            code: priceItems.code,
            description: priceItems.description,
            unit: priceItems.unit,
            unitPrice: priceItems.unitPrice,
            itemType: priceItems.itemType,
            catalogId: priceCatalogs.id,
            catalogName: priceCatalogs.name,
            sourceType: priceCatalogs.sourceType,
            state: priceCatalogs.state,
            referencePeriod: priceCatalogs.referencePeriod,
          })
          .from(priceItems)
          .innerJoin(priceCatalogs, eq(priceCatalogs.id, priceItems.catalogId))
          .where(and(
            eq(priceItems.itemType, "servico"),
            eq(priceCatalogs.status, "ativo"),
            inArray(priceCatalogs.sourceType, ["SINAPI", "SEINFRA", "SICRO"]),
            or(sql`${priceItems.code} ILIKE ${pattern}`, sql`${priceItems.description} ILIKE ${pattern}`),
          ))
          .orderBy(desc(priceCatalogs.createdAt), asc(priceItems.code))
          .limit(input.limit ?? 25);
        return { items: rows };
      }),
    createCatalog: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(160),
          sourceType: z.enum(["propria", "SINAPI", "SEINFRA", "SICRO", "fornecedor"]),
          state: z.string().trim().length(2).optional(),
          referencePeriod: z.string().trim().min(2).max(20),
          notes: z.string().trim().max(2000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [createdId] = await db.insert(priceCatalogs).values({
          name: input.name,
          sourceType: input.sourceType,
          state: input.state?.toUpperCase() || null,
          referencePeriod: input.referencePeriod,
          notes: input.notes || null,
          createdBy: ctx.user.id,
        }).returning({ id: priceCatalogs.id });
        return { id: createdId.id };
      }),
    createPriceItem: protectedProcedure
      .input(
        z.object({
          catalogId: z.number().int().positive(),
          code: z.string().trim().min(1).max(64),
          description: z.string().trim().min(2).max(240),
          unit: z.string().trim().min(1).max(32),
          itemType: z.enum(["material", "mao_de_obra", "equipamento", "servico"]),
          unitPrice: z.number().nonnegative(),
          notes: z.string().trim().max(2000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [catalog] = await db.select({ id: priceCatalogs.id }).from(priceCatalogs).where(eq(priceCatalogs.id, input.catalogId)).limit(1);
        if (!catalog) throw notFound("Catálogo não encontrado.");
        const [createdId] = await db.insert(priceItems).values({
          catalogId: input.catalogId,
          code: input.code,
          description: input.description,
          unit: input.unit,
          itemType: input.itemType,
          unitPrice: input.unitPrice.toFixed(2),
          notes: input.notes || null,
        }).returning({ id: priceItems.id });
        cacheClearPrefix("catalog.list:");
        cacheClearPrefix("reconcilePreview:");
        void ctx.user.id;
        return { id: createdId.id };
      }),
    createPriceItems: protectedProcedure
      .input(
        z.object({
          catalogId: z.number().int().positive(),
          items: z.array(
            z.object({
              code: z.string().trim().min(1).max(64),
              description: z.string().trim().min(2).max(240),
              unit: z.string().trim().min(1).max(32),
              itemType: z.enum(["material", "mao_de_obra", "equipamento", "servico"]),
              unitPrice: z.number().nonnegative(),
              notes: z.string().trim().max(2000).optional(),
            })
          ).min(1).max(5000),
        })
      )
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [catalog] = await db
          .select({ id: priceCatalogs.id })
          .from(priceCatalogs)
          .where(eq(priceCatalogs.id, input.catalogId))
          .limit(1);
        if (!catalog) throw notFound("Catálogo não encontrado.");
        await db.insert(priceItems).values(
          input.items.map(item => ({
            catalogId: input.catalogId,
            code: item.code,
            description: item.description,
            unit: item.unit,
            itemType: item.itemType,
            unitPrice: item.unitPrice.toFixed(2),
            notes: item.notes ?? null,
          }))
        );
        return { created: input.items.length };
      }),
    importPriceSheet: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(160).optional(),
          sourceType: z.enum(["SEINFRA"]),
          fileName: z.string().trim().min(1).max(240),
          fileDataBase64: z.string().min(1).max(40_000_000),
          referencePeriod: z.string().trim().min(2).max(20),
          state: z.string().trim().length(2).optional(),
          notes: z.string().trim().max(2000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const bytes = Buffer.from(input.fileDataBase64, "base64");
        if (!bytes.length) throw badRequest("Arquivo vazio ou base64 inválido.");
        const uint8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const planilha = reconhecerPlanilhaSeinfra(await lerPrimeiraAba(uint8));
        if (planilha === "composicoes") throw badRequest("O arquivo enviado é o Relatório de Composições; use o Planos-de-Serviços para importar serviços e gerar a estrutura da EAP.");
        if (!seinfraAdapter.canParse(input.fileName, uint8)) {
          throw badRequest("Formato não suportado. Envie .xls ou .xlsx da SEINFRA (download manual do site).");
        }
        const parsed = await seinfraAdapter.parse(input.fileName, uint8);
        if (!parsed.records.length) {
          throw badRequest("Nenhum preço reconhecido na planilha (cabeçalho não identificado).");
        }
        const consolidado = consolidarRegistrosSeinfra(parsed.records);
        if (consolidado.conflictingCodes.length) {
          throw badRequest(
            `A planilha repete códigos com descrição, unidade, tipo ou preço divergente: ${consolidado.conflictingCodes.slice(0, 10).join(", ")}. Revise a fonte antes de importar.`
          );
        }
        const referencePeriod = input.referencePeriod || parsed.referenceHint || "s/ ref";
        const catalogName = input.name ?? `SEINFRA-CE ${referencePeriod}`;
        const catalogState = (input.state ?? "CE").toUpperCase();

        let catalogId: number;
        let imported = 0;
        let alreadyPresent = 0;
        try {
          // Cada import cria uma versão; reenvio da mesma planilha pode retomar
          // com segurança um catálogo parcial se todos os registros existentes
          // coincidirem com a fonte. Divergências abortam sem gravar.
          catalogId = await db.transaction(async tx => {
            const candidatos = await tx
              .select()
              .from(priceCatalogs)
              .where(and(
                eq(priceCatalogs.name, catalogName),
                eq(priceCatalogs.sourceType, "SEINFRA"),
                eq(priceCatalogs.state, catalogState),
                eq(priceCatalogs.referencePeriod, referencePeriod),
                eq(priceCatalogs.createdBy, ctx.user.id),
              ));
            if (candidatos.length > 1) {
              throw badRequest("Há mais de um catálogo com esta identificação. Renomeie a nova referência para evitar ambiguidade.");
            }
            const candidato = candidatos[0];
            let id: number;
            let faltantes = consolidado.records;
            if (candidato) {
              const existentes = await tx.select().from(priceItems).where(eq(priceItems.catalogId, candidato.id));
              const fontePorCodigo = new Map(consolidado.records.map(record => [record.code, record]));
              for (const item of existentes) {
                const fonte = fontePorCodigo.get(item.code);
                if (!fonte || fonte.description !== item.description || fonte.unit !== item.unit ||
                    fonte.itemType !== item.itemType || Number(item.unitPrice) !== fonte.unitPrice) {
                  throw badRequest(`O catálogo ${catalogName} já contém o código ${item.code} com dados diferentes da planilha. Nada foi alterado.`);
                }
              }
              const codigosExistentes = new Set(existentes.map(item => item.code));
              faltantes = consolidado.records.filter(record => !codigosExistentes.has(record.code));
              id = candidato.id;
              alreadyPresent = existentes.length;
            } else {
              const [created] = await tx
                .insert(priceCatalogs)
                .values({
                  name: catalogName,
                  sourceType: "SEINFRA",
                  state: catalogState,
                  referencePeriod,
                  notes: parsed.referenceHint
                    ? `ref arquivo: ${parsed.referenceHint}; ${parsed.skipped} linha(s) ignoradas; ${consolidado.duplicateRows} linha(s) duplicadas idênticas consolidadas`
                    : `${parsed.skipped} linha(s) ignoradas; ${consolidado.duplicateRows} linha(s) duplicadas idênticas consolidadas`,
                  createdBy: ctx.user.id,
                })
                .returning({ id: priceCatalogs.id });
              id = created.id;
              alreadyPresent = 0;
            }
            const chunkSize = 500;
            for (let i = 0; i < faltantes.length; i += chunkSize) {
              const chunk = faltantes.slice(i, i + chunkSize);
              await tx.insert(priceItems).values(
                chunk.map(record => ({
                  catalogId: id,
                  code: record.code,
                  description: record.description,
                  unit: record.unit,
                  itemType: record.itemType,
                  unitPrice: record.unitPrice.toFixed(2),
                  notes: record.notes ?? null,
                }))
              );
            }
            imported = faltantes.length;
            return id;
          });
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          const dbError = error as { name?: unknown; code?: unknown; constraint?: unknown };
          console.error("[catalog.importPriceSheet] gravação transacional revertida", {
            name: typeof dbError?.name === "string" ? dbError.name : "unknown",
            code: typeof dbError?.code === "string" ? dbError.code : undefined,
            constraint: typeof dbError?.constraint === "string" ? dbError.constraint : undefined,
          });
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "A importação não foi concluída e nenhuma versão parcial foi mantida. Confira a planilha e tente novamente.",
          });
        }
        cacheClearPrefix("catalog.list:");
        cacheClearPrefix("reconcilePreview:");
        return {
          catalogId,
          referencePeriod,
          imported,
          alreadyPresent,
          total: consolidado.records.length,
          duplicateRows: consolidado.duplicateRows,
          skipped: parsed.skipped,
          referenceHint: parsed.referenceHint,
          aviso: planilha === "insumos" ? "Tabela de Insumos importada corretamente; ela não contém serviços e, portanto, não gera EAP." : null,
        };
      }),
    importSicroSheet: protectedProcedure
      .input(z.object({
        name: z.string().trim().min(2).max(160),
        state: z.string().trim().length(2),
        referencePeriod: z.string().trim().min(2).max(20),
        fileName: z.string().trim().min(1).max(240),
        fileDataBase64: z.string().min(1).max(40_000_000),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const bytes = Buffer.from(input.fileDataBase64, "base64");
        const rows = await lerPrimeiraAba(new Uint8Array(bytes));
        const normalize = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
        const header = rows.findIndex(row => normalize(row[0]) === "codigo" && normalize(row[1]) === "descricao do servico" && normalize(row[2]) === "unidade" && normalize(row[3]).startsWith("custo unitario"));
        if (header < 0) throw badRequest("Envie o Relatório Sintético de Composições de Custos SICRO em XLSX.");
        const records = rows.slice(header + 1).filter(row => row[0] != null).map(row => {
          const code = String(row[0]).trim();
          const description = String(row[1] ?? "").trim();
          const unit = String(row[2] ?? "").trim();
          const price = Number(row[3]);
          if (!/^\d{7}$/.test(code) || description.length < 2 || description.length > 240 || !unit || unit.length > 32 || row[3] == null || !Number.isFinite(price) || price < 0)
            throw badRequest(`Linha SICRO inválida para código ${code}; confira a planilha.`);
          return { code, description, unit, itemType: "servico" as const, unitPrice: price.toFixed(2) };
        });
        if (!records.length || new Set(records.map(record => record.code)).size !== records.length)
          throw badRequest("Planilha SICRO vazia ou com códigos duplicados.");
        const fileHash = createHash("sha256").update(bytes).digest("hex");
        const result = await db.transaction(async tx => {
          const lockKey = JSON.stringify(["SICRO", input.name, input.state.toUpperCase(), input.referencePeriod]);
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
          const matches = await tx.select().from(priceCatalogs).where(and(eq(priceCatalogs.sourceType, "SICRO"), eq(priceCatalogs.name, input.name), eq(priceCatalogs.state, input.state.toUpperCase()), eq(priceCatalogs.referencePeriod, input.referencePeriod)));
          if (matches.length > 1) throw conflict("Há mais de um catálogo SICRO com este nome, UF e período.");
          if (matches.length === 1) {
            const catalog = matches[0]!;
            if (!catalog.notes?.includes(`SHA-256: ${fileHash}`)) throw conflict("Este catálogo já existe com outro arquivo. Nada foi alterado.");
            const stored = await tx.select().from(priceItems).where(eq(priceItems.catalogId, catalog.id));
            const byCode = new Map(stored.map(item => [item.code, item]));
            if (stored.length !== records.length || records.some(record => {
              const item = byCode.get(record.code);
              return !item || item.description !== record.description || item.unit !== record.unit || item.itemType !== record.itemType || Number(item.unitPrice) !== Number(record.unitPrice);
            })) throw conflict("O catálogo existente diverge da planilha. Nada foi alterado.");
            return { catalogId: catalog.id, imported: 0, alreadyPresent: stored.length };
          }
          const [catalog] = await tx.insert(priceCatalogs).values({name: input.name, sourceType: "SICRO", state: input.state.toUpperCase(), referencePeriod: input.referencePeriod, notes: `Arquivo: ${input.fileName}; SHA-256: ${fileHash}`, createdBy: ctx.user.id}).returning({id: priceCatalogs.id});
          for (let i = 0; i < records.length; i += 500) {
            await tx.insert(priceItems).values(records.slice(i, i + 500).map(record => ({...record, catalogId: catalog!.id})));
          }
          return { catalogId: catalog!.id, imported: records.length, alreadyPresent: 0 };
        });
        cacheClearPrefix("catalog.list:");
        cacheClearPrefix("reconcilePreview:");
        return result;
      }),
    inspectPriceSheet: protectedProcedure
      .input(z.object({
        fileName: z.string().trim().min(1).max(240),
        fileDataBase64: z.string().min(1).max(40_000_000),
      }))
      .mutation(async ({ input }) => {
        const bytes = Buffer.from(input.fileDataBase64, "base64");
        if (!bytes.length) throw badRequest("Arquivo vazio ou base64 inválido.");
        const uint8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const planilha = reconhecerPlanilhaSeinfra(await lerPrimeiraAba(uint8));
        if (!seinfraAdapter.canParse(input.fileName, uint8)) {
          throw badRequest("Formato não suportado. Envie um .xls ou .xlsx oficial da SEINFRA-CE.");
        }
        if (planilha === "composicoes") {
          return { planilha, registros: 0, registrosUnicos: 0, duplicados: 0, duplicidadesDivergentes: 0, podeImportar: false, geraEap: false, aviso: "Relatório de Composições não é uma tabela plana de preços. Importe Tabela de Insumos e Planos de Serviços." };
        }
        const parsed = await seinfraAdapter.parse(input.fileName, uint8);
        const consolidado = consolidarRegistrosSeinfra(parsed.records);
        const geraEap = planilha === "servicos";
        return {
          planilha,
          registros: parsed.records.length,
          registrosUnicos: consolidado.records.length,
          duplicados: consolidado.duplicateRows,
          duplicidadesDivergentes: consolidado.conflictingCodes.length,
          podeImportar: parsed.records.length > 0 && consolidado.conflictingCodes.length === 0,
          geraEap,
          aviso: consolidado.conflictingCodes.length
            ? `Há códigos repetidos com dados divergentes (${consolidado.conflictingCodes.slice(0, 10).join(", ")}); revise a planilha antes de importar.`
            : geraEap
            ? "Arquivo de serviços: gera itens de serviço e pode alimentar a EAP."
            : "Arquivo de insumos: importa preços para composições, mas não gera folhas da EAP.",
        };
      }),
    searchPrices: protectedProcedure
      .input(
        z.object({
          query: z.string().trim().min(2).max(240),
          sourceType: z.enum(["propria", "SINAPI", "SEINFRA", "SICRO", "fornecedor"]).optional(),
          limit: z.number().int().min(1).max(10).default(6),
        })
      )
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return { candidates: [] };
        const catalogs = input.sourceType
          ? await db
              .select({ id: priceCatalogs.id })
              .from(priceCatalogs)
              .where(eq(priceCatalogs.sourceType, input.sourceType))
          : await db.select({ id: priceCatalogs.id }).from(priceCatalogs);
        const catalogIds = catalogs.map(row => row.id);
        const baseItems = catalogIds.length
          ? await db
              .select()
              .from(priceItems)
              .where(inArray(priceItems.catalogId, catalogIds))
          : [];
        const compositions = await db
          .select({
            id: serviceCompositions.id,
            code: serviceCompositions.code,
            description: serviceCompositions.description,
            unit: serviceCompositions.unit,
          })
          .from(serviceCompositions);
        const records: ComparableRecord[] = [
          ...baseItems.map(row => ({
            kind: "priceItem" as const,
            id: row.id,
            code: row.code,
            description: row.description,
            unit: row.unit,
            unitPrice: Number(row.unitPrice),
          })),
          ...compositions.map(row => ({
            kind: "composition" as const,
            id: row.id,
            code: row.code,
            description: row.description,
            unit: row.unit,
            unitPrice: 0,
          })),
        ];
        const candidates = findCandidates(input.query, records, {
          limit: input.limit,
          minScore: 0.3,
        });
        return { candidates };
      }),
    createComposition: protectedProcedure
      .input(
        z.object({
          code: z.string().trim().min(1).max(64),
          description: z.string().trim().min(2).max(240),
          unit: z.string().trim().min(1).max(32),
          sourceCatalogId: z.number().int().positive().optional(),
          referencePeriod: z.string().trim().max(20).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [createdId] = await db.insert(serviceCompositions).values({
          code: input.code,
          description: input.description,
          unit: input.unit,
          sourceCatalogId: input.sourceCatalogId,
          referencePeriod: input.referencePeriod || null,
          createdBy: ctx.user.id,
        }).returning({ id: serviceCompositions.id });
        cacheClearPrefix("catalog.list:");
        cacheClearPrefix("reconcilePreview:");
        return { id: createdId.id };
      }),
    addComponent: protectedProcedure
      .input(
        z.object({
          compositionId: z.number().int().positive(),
          priceItemId: z.number().int().positive(),
          componentType: z.enum(["material", "mao_de_obra", "equipamento"]),
          coefficient: z.number().positive(),
        })
      )
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [item] = await db.select({ unitPrice: priceItems.unitPrice }).from(priceItems).where(eq(priceItems.id, input.priceItemId)).limit(1);
        if (!item) throw notFound("Insumo não encontrado.");
        const [composition] = await db.select({ id: serviceCompositions.id }).from(serviceCompositions).where(eq(serviceCompositions.id, input.compositionId)).limit(1);
        if (!composition) throw notFound("Composição não encontrada.");
        const [createdId] = await db.insert(compositionComponents).values({
          compositionId: input.compositionId,
          priceItemId: input.priceItemId,
          componentType: input.componentType,
          coefficient: input.coefficient.toFixed(6),
          unitPriceSnapshot: Number(item.unitPrice).toFixed(2),
        }).returning({ id: compositionComponents.id });
        cacheClearPrefix("catalog.list:");
        cacheClearPrefix("reconcilePreview:");
        return { id: createdId.id };
      }),
    updateComponent: protectedProcedure
      .input(
        z.object({
          componentId: z.number().int().positive(),
          coefficient: z.number().positive(),
        })
      )
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await db.update(compositionComponents)
          .set({ coefficient: input.coefficient.toFixed(6) })
          .where(eq(compositionComponents.id, input.componentId));
        cacheClearPrefix("catalog.list:");
        cacheClearPrefix("reconcilePreview:");
        return { ok: true };
      }),
    removeComponent: protectedProcedure
      .input(z.object({ componentId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await db.delete(compositionComponents).where(eq(compositionComponents.id, input.componentId));
        cacheClearPrefix("catalog.list:");
        cacheClearPrefix("reconcilePreview:");
        return { ok: true };
      }),
    importOfficial0281: protectedProcedure
      .input(z.object({ force: z.boolean().default(false) }))
      .mutation(async () => {
        throw badRequest("A importação automática da base oficial 028.1 não está disponível neste contrato. Use o upload manual da planilha oficial para manter a evidência de origem e o versionamento.");
      }),
  }),
  planning: router({
    readiness: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db.select({ descricao: projects.descricao, location: projects.location, tipoDeObra: projects.tipoDeObra, plannedStart: projects.plannedStart, plannedFinish: projects.plannedFinish })
          .from(projects).where(eq(projects.id, input.projectId)).limit(1);
        const [plan] = await db.select().from(projectPlanVersions)
          .where(eq(projectPlanVersions.projectId, input.projectId))
          .orderBy(desc(projectPlanVersions.versionNumber)).limit(1);
        const nodes = plan ? await db.select({ id: wbsNodes.id, code: wbsNodes.code, nodeType: wbsNodes.nodeType, scopeStatus: wbsNodes.scopeStatus, location: wbsNodes.location })
          .from(wbsNodes).where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, plan.id))) : [];
        const activities = plan ? await db.select({ id: scheduleActivities.id, projectId: scheduleActivities.projectId, wbsNodeId: scheduleActivities.wbsNodeId, wbsCode: scheduleActivities.wbsCode, name: scheduleActivities.name, durationDays: scheduleActivities.durationDays, pavimento: scheduleActivities.pavimento, updatedAt: scheduleActivities.updatedAt, cpmCalculatedAt: scheduleActivities.cpmCalculatedAt, earlyStart: scheduleActivities.earlyStart, earlyFinish: scheduleActivities.earlyFinish, startOffset: scheduleActivities.startOffset, plannedQuantity: scheduleActivities.plannedQuantity })
          .from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, plan.id))) : [];
        const applicabilityByActivity = await loadActivityLobApplicability(db, input.projectId, plan?.id ?? null);
        const activitiesClassifiedOutsideLob = new Set(
          [...applicabilityByActivity.entries()]
            .filter(([, item]) => item.applicability === "fora_lob" && Boolean(item.reason))
            .map(([activityId]) => activityId)
        );
        const dependencies = plan ? await db.select({ id: scheduleDependencies.id, projectId: scheduleDependencies.projectId, predecessorId: scheduleDependencies.predecessorId, successorId: scheduleDependencies.successorId, lag: scheduleDependencies.lag }).from(scheduleDependencies)
          .where(and(eq(scheduleDependencies.projectId, input.projectId), eq(scheduleDependencies.versionId, plan.id))) : [];
        const [budget] = await db.select().from(budgetVersions).where(eq(budgetVersions.projectId, input.projectId)).orderBy(desc(budgetVersions.versionNumber)).limit(1);
        const budgetRows = budget ? await db.select({ code: budgetItems.code, unitPrice: budgetItems.unitPrice, compositionId: budgetItems.compositionId, officialPriceItemId: budgetItems.officialPriceItemId, source: budgetItems.source, isPriceException: budgetItems.isPriceException, quantityEvidence: budgetItems.quantityEvidence, quantityEvidenceStatus: budgetItems.quantityEvidenceStatus }).from(budgetItems).where(eq(budgetItems.budgetVersionId, budget.id)) : [];
        const [baseline] = await db.select({ status: scheduleBaselines.status }).from(scheduleBaselines)
          .where(and(eq(scheduleBaselines.projectId, input.projectId), eq(scheduleBaselines.status, "ativa"))).limit(1);
        const measurementRows = await db.select({ id: measurements.id, status: measurements.status }).from(measurements).where(eq(measurements.projectId, input.projectId));
        const approvedMeasurementRows = measurementRows.filter(item => item.status === "aprovada" || item.status === "faturada" || item.status === "paga");
        const measurementItemRows = approvedMeasurementRows.length ? await db.select({ measurementId: measurementItems.measurementId }).from(measurementItems).where(inArray(measurementItems.measurementId, approvedMeasurementRows.map(row => row.id))) : [];
        // A prontidão considera parcelas persistidas, inclusive as ocultadas pela UI.
        const lobSegments = plan ? await db.select({
          activityId: lobActivityLocations.activityId,
          startDate: lobActivityLocations.startDate,
          finishDate: lobActivityLocations.finishDate,
        }).from(lobActivityLocations).where(and(
          eq(lobActivityLocations.projectId, input.projectId),
          eq(lobActivityLocations.versionId, plan.id)
        )) : [];
        const activityById = new Map(activities.map(activity => [activity.id, activity]));
        const unidadesDaObra = await db.select({
          id: productionUnits.id,
          name: productionUnits.name,
        }).from(productionUnits).where(eq(productionUnits.projectId, input.projectId));
        const nomesUnidadesFisicas = new Set(unidadesDaObra.map(unidade => unidade.name.trim()));
        const nodeByIdForLocation = new Map(nodes.map(node => [node.id, node]));
        const nodeByCodeForLocation = new Map(nodes.map(node => [node.code.trim(), node]));
        const atividadeIdsComUnidadeFisica = new Set(activities.filter(activity => {
          const node = nodeByIdForLocation.get(activity.wbsNodeId) ?? nodeByCodeForLocation.get(activity.wbsCode.trim());
          return [activity.pavimento?.trim(), node?.location?.trim()].some(location => Boolean(location && nomesUnidadesFisicas.has(location)));
        }).map(activity => activity.id));
        const atividadeIdsComParcelaLob = new Set(lobSegments.map(segment => segment.activityId));
        const unidadesDidaticas = new Set(unidadesDaObra
          .filter(unit => /did[aá]tic/i.test(unit.name)).map(unit => unit.id));
        const unidadesPorParcela = lobSegments.length ? await db.select({
          id: lobActivityLocations.id,
          unitId: lobActivityLocations.unitId,
        }).from(lobActivityLocations).where(and(
          eq(lobActivityLocations.projectId, input.projectId),
          eq(lobActivityLocations.versionId, plan!.id)
        )) : [];
        const parcelasEmLocaisDidaticos = unidadesPorParcela.filter(segment =>
          unidadesDidaticas.has(segment.unitId)).length;
        const calendar = project?.plannedStart && lobSegments.length ? (await carregarCalendarioDoPeriodo(
          db, input.projectId, project.plannedStart.getFullYear(),
          Math.max(project.plannedStart.getFullYear(), project.plannedFinish?.getFullYear() ?? project.plannedStart.getFullYear())
        )).calendar : null;
        let lobOrfas = 0;
        let lobForaJanela = 0;
        for (const segment of lobSegments) {
          const activity = activityById.get(segment.activityId);
          if (!activity) { lobOrfas++; continue; }
          // Sem CPM calculado não há janela oficial com que comparar.
          if (!calendar || !project?.plannedStart || !activity.cpmCalculatedAt ||
              activity.earlyStart == null || !activity.durationDays || activity.durationDays < 1) continue;
          const offset = deslocamentoEmDiasUteis(activity);
          const inicioOficial = dateAt(calendar, localIso(project.plannedStart), offset);
          const fimOficial = dateAt(calendar, inicioOficial, duracaoEmDiasUteis(activity) - 1);
          if (segment.startDate < inicioOficial || segment.finishDate > fimOficial ||
              segment.startDate > segment.finishDate) lobForaJanela++;
        }
        const successors = new Map<number, number[]>();
        for (const dependency of dependencies) successors.set(dependency.predecessorId, [...(successors.get(dependency.predecessorId) ?? []), dependency.successorId]);
        const visiting = new Set<number>();
        const visited = new Set<number>();
        let cycles = 0;
        const visit = (id: number) => { if (visiting.has(id)) { cycles += 1; return; } if (visited.has(id)) return; visiting.add(id); for (const next of successors.get(id) ?? []) visit(next); visiting.delete(id); visited.add(id); };
        for (const activity of activities) visit(activity.id);
        const disconnected = validateDependencies(
          activities,
          dependencies
        ).issues.some(issue => issue.code === "disconnected_network");
        const calculated = activities.filter(item => item.cpmCalculatedAt).length;
        // Resultado derivado ausente (e não "updatedAt maior que o cálculo"):
        // confirmar produção reescreve a atividade e o trigger carimba
        // `updatedAt`, o que marcava a obra inteira como desatualizada.
        const alteredAfterCpm = activities.some(cpmResultadoAusente);
        const [versaoAprovada] = await db.select({ id: projectPlanVersions.id }).from(projectPlanVersions).where(and(eq(projectPlanVersions.projectId, input.projectId), eq(projectPlanVersions.status, "approved"))).orderBy(desc(projectPlanVersions.versionNumber)).limit(1); return avaliarProntidaoObra({
          inicioPlanejado: project?.plannedStart != null,
          // A validação do escopo é governada pelo cadastro declarado e pela
          // versão aprovada da EAP. `scopeStatus` dos nós é um detalhe de
          // inspeção/editoração e não pode rebaixar uma EAP já aprovada no
          // próprio fluxo; antes isso gerava um falso bloqueio no Dashboard. A aprovação é persistente: a versão aprovada continua valendo mesmo quando uma edição abre a versão de trabalho seguinte — como a baseline ativa do prazo.
          escopo: { declarado: Boolean(project?.descricao && project.location && project.tipoDeObra), validado: Boolean(project?.descricao && versaoAprovada) },
          eap: { existe: nodes.length > 0, aprovada: Boolean(versaoAprovada), folhas: nodes.filter(item => item.nodeType === "pacote" || item.nodeType === "entrega").length },
          orcamento: { existe: Boolean(budget), aprovado: budget?.status === "aprovado", itens: budgetRows.length, semComposicao: budgetRows.filter(item => !item.compositionId && !item.officialPriceItemId).length, itensComBloqueioDeAprovacao: budgetRows.filter(item => findBudgetApprovalBlockers([item]).length > 0).length },
          atividades: { total: activities.length, semLocal: activities.filter(item => !item.pavimento).length, semDuracao: activities.filter(item => !item.durationDays || item.durationDays < 1).length },
          rede: { totalAtividades: activities.length, totalDependencias: dependencies.length, ciclos: cycles, desconectada: disconnected },
          cpm: { calculadoEm: calculated ? activities.find(item => item.cpmCalculatedAt)?.cpmCalculatedAt?.toISOString() ?? null : null, alteradoDepois: alteredAfterCpm, atividadesCalculadas: calculated },
          baseline: { existe: Boolean(baseline), aprovada: baseline?.status === "ativa" },
          // Linha de Balanço só existe quando há unidade física para repetir.
          // Obra de unidade única (loja, casa, reforma) não tem o que distribuir:
          // cobrar vínculo ali virava a manchete do painel para sempre. Mas se o
          // engenheiro marcou alguma atividade como aplicável à LOB, ele disse
          // que a repetição EXISTE — e aí a falta de unidade física é pendência
          // real, não ausência de escopo.
          lob: (() => {
            const temRepeticaoDeclarada = unidadesDaObra.length > 0
              || activities.some(item => applicabilityByActivity.get(item.id)?.applicability === "aplicavel");
            const semLocal = activities.filter(item =>
              !atividadeIdsComUnidadeFisica.has(item.id) &&
              !atividadeIdsComParcelaLob.has(item.id) &&
              !activitiesClassifiedOutsideLob.has(item.id)
            ).length;
            return {
              parcelas: lobSegments.length,
              foraJanelaCpm: lobForaJanela,
              orfas: lobOrfas,
              parcelasEmLocaisDidaticos,
              unidadesFisicas: unidadesDaObra.length,
              atividadesSemLocalOperacional: temRepeticaoDeclarada ? semLocal : 0,
            };
          })(),
          execucao: { medicoes: approvedMeasurementRows.length, comUnidade: measurementItemRows.length, confirmadas: approvedMeasurementRows.length },
        });
      }),
    /** Reabre o planejamento como uma versão de trabalho sem alterar a versão aprovada. */
    abrirVersaoDeTrabalho: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return ensureWritablePlanVersion(input.projectId, ctx.user.id);
      }),
    /** Parcelas físicas do cronograma; ligadas à versão atual, nunca à baseline. */
    listarDistribuicoesLob: protectedProcedure
      .input(z.object({projectId:z.number().int().positive()}))
      .query(async ({ctx,input})=>{
        const db=await getDb();
        if(!db)throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db,input.projectId,ctx.user.id);
        const versionId=await getCurrentPlanVersionId(db,input.projectId);
        if(!versionId)return [];
        return db.select({
          id:lobActivityLocations.id,activityId:lobActivityLocations.activityId,
          unitId:lobActivityLocations.unitId,plannedQuantity:lobActivityLocations.plannedQuantity,
          startDate:lobActivityLocations.startDate,finishDate:lobActivityLocations.finishDate,
        }).from(lobActivityLocations).where(and(
          eq(lobActivityLocations.projectId,input.projectId),
          eq(lobActivityLocations.versionId,versionId)
        )).orderBy(lobActivityLocations.activityId,lobActivityLocations.startDate,lobActivityLocations.unitId);
      }),
    setActivityLobApplicability: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        activityId: z.number().int().positive(),
        applicability: z.enum(["aplicavel", "fora_lob"]),
        reason: z.string().trim().max(1500).nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        if (input.applicability === "fora_lob" && (input.reason?.trim().length ?? 0) < 12) {
          throw badRequest("Justifique por que esta atividade não se repete por unidade física (mínimo de 12 caracteres).");
        }
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        const [activity] = await db.select({ versionId: scheduleActivities.versionId, wbsCode: scheduleActivities.wbsCode, pavimento: scheduleActivities.pavimento })
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.id, input.activityId), eq(scheduleActivities.projectId, input.projectId)))
          .limit(1);
        if (!activity) throw notFound("Atividade não encontrada nesta obra.");
        if (activity.versionId !== versionId) throw conflict("A classificação de LOB só pode ser alterada na versão operacional atual.");
        if (input.applicability === "fora_lob") {
          const [node] = versionId == null ? [] : await db.select({ location: wbsNodes.location })
            .from(wbsNodes)
            .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, versionId), eq(wbsNodes.code, activity.wbsCode)))
            .limit(1);
          const locaisFisicos = [...new Set([activity.pavimento?.trim(), node?.location?.trim()].filter((value): value is string => Boolean(value)))];
          const units = locaisFisicos.length
            ? await db.select({ id: productionUnits.id }).from(productionUnits)
                .where(and(eq(productionUnits.projectId, input.projectId), inArray(productionUnits.name, locaisFisicos)))
            : [];
          const [segment] = versionId == null ? [] : await db.select({ id: lobActivityLocations.id })
            .from(lobActivityLocations)
            .where(and(eq(lobActivityLocations.projectId, input.projectId), eq(lobActivityLocations.activityId, input.activityId), eq(lobActivityLocations.versionId, versionId)))
            .limit(1);
          if (units.length || segment) throw badRequest("A atividade já tem unidade ou parcela física vinculada. Revise esse vínculo antes de classificá-la fora da LOB.");
        }
        const [event] = await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "activity_lob_applicability_changed",
          payload: {
            activityId: input.activityId,
            versionId,
            applicability: input.applicability,
            reason: input.applicability === "fora_lob" ? input.reason!.trim() : null,
            at: new Date().toISOString(),
          },
        }).returning({ id: projectAuditEvents.id });
        return { id: event.id, applicability: input.applicability, reason: input.applicability === "fora_lob" ? input.reason!.trim() : null };
      }),
    /** Salva um segmento de UMA atividade em UMA unidade.
     * Quantidades por atividade nunca podem exceder o total; nenhuma data do CPM é alterada.
     */
    salvarDistribuicaoLob: protectedProcedure
      .input(z.object({
        projectId:z.number().int().positive(),
        activityId:z.number().int().positive(),
        unitId:z.number().int().positive(),
        plannedQuantity:z.number().finite().positive().max(1000000000000),
        startDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        finishDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }))
      .mutation(async ({ctx,input})=>{
        const db=await getDb();
        if(!db)throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db,input.projectId,ctx.user.id);
        const validDate=(s:string)=>{const d=new Date(s+"T00:00:00.000Z");
          return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===s;};
        if(!validDate(input.startDate)||!validDate(input.finishDate)||input.finishDate<input.startDate)
          throw badRequest("Intervalo da distribuição inválido.");
        const qtdMil=Math.round(input.plannedQuantity*1000);
        if(qtdMil<1||Math.abs(input.plannedQuantity-qtdMil/1000)>1e-7)
          throw badRequest("Informe quantidade positiva com até três casas decimais.");
        /**
         * A VERSÃO É A EM VIGOR, COMO TODA EDIÇÃO DE PLANO (11/12/2026).
         *
         * Aqui a distribuição por local exigia versão em `draft`/`proposed` e
         * recusava "A versão aprovada/histórica não permite distribuir serviços".
         * Só que a regra de 07/12 é UMA VERSÃO SÓ: atividade, duração, peso,
         * local e dependência gravam na versão aprovada, com auditoria. A LOB era
         * a única porta que ainda pedia "crie uma versão nova" — e não havia como
         * declarar parcela por pavimento numa obra aprovada, que é o estado
         * normal da obra em execução.
         *
         * `ensureWritablePlanVersion` devolve a versão existente (nunca cria uma
         * por isso) e adota nós órfãos, igual às demais edições.
         */
        const versaoEditavel = await ensureWritablePlanVersion(input.projectId, ctx.user.id, {
          acao: "distribuição do serviço por local (LOB)",
        });
        return db.transaction(async tx=>{
          const [version]=await tx.select({id:projectPlanVersions.id,status:projectPlanVersions.status})
            .from(projectPlanVersions).where(and(
              eq(projectPlanVersions.id,versaoEditavel.id),
              eq(projectPlanVersions.projectId,input.projectId),
            )).limit(1).for("update");
          if(!version)throw conflict("Versão de planejamento não encontrada.");
          const [activity]=await tx.select({
              id:scheduleActivities.id,quantity:scheduleActivities.plannedQuantity,
              plannedQuantity:scheduleActivities.plannedQuantity,
              exemplo:scheduleActivities.exemplo, earlyStart:scheduleActivities.earlyStart,
              startOffset:scheduleActivities.startOffset, durationDays:scheduleActivities.durationDays,
              cpmCalculatedAt:scheduleActivities.cpmCalculatedAt
            }).from(scheduleActivities).where(and(
              eq(scheduleActivities.id,input.activityId),
              eq(scheduleActivities.projectId,input.projectId),
              eq(scheduleActivities.versionId,version.id)
            )).limit(1).for("update");
          if(!activity||activity.exemplo===1)throw badRequest("Atividade real da versão corrente não encontrada.");
          if(activity.quantity===null||Number(activity.quantity)<=0)
            throw badRequest("Atividade sem quantitativo aprovado para distribuição. Complete a EAP.");
          const [unit]=await tx.select({id:productionUnits.id,name:productionUnits.name}).from(productionUnits)
            .where(and(eq(productionUnits.id,input.unitId),eq(productionUnits.projectId,input.projectId))).limit(1);
          if(!unit)throw forbidden("Local físico não pertence à obra.");
          // Setores de treinamento permanecem em versões históricas para auditoria,
          // mas não podem receber novas parcelas no planejamento que será homologado.
          if(/did[aá]tic/i.test(unit.name))
            throw badRequest("Local didático não é uma frente física comprovada. Cadastre ou selecione o local real da atividade.");
          const [project]=await tx.select({start:projects.plannedStart,finish:projects.plannedFinish})
            .from(projects).where(eq(projects.id,input.projectId)).limit(1);
          const obraInicio=project?.start?.toISOString().slice(0,10);
          const obraFim=project?.finish?.toISOString().slice(0,10);
          if((obraInicio&&input.startDate<obraInicio)||(obraFim&&input.finishDate>obraFim))
            throw badRequest("Trecho fora do período cadastrado da obra.");
          if(!project?.start)throw badRequest("Data inicial da obra indisponível.");
          /**
           * Calendário lido NA MESMA CONEXÃO da transação (11/12/2026).
           *
           * Antes esta consulta saía pela conexão externa com a transação aberta.
           * Num pool de Postgres isso é inofensivo; num único cliente (PGlite dos
           * testes, e qualquer driver de conexão única) vira DEADLOCK — a
           * transação segura a conexão e espera a consulta, que espera a conexão.
           * Efeito prático: distribuir pela LOB travava indefinidamente.
           */
          const cal=(await carregarCalendarioDoPeriodo(
            tx as unknown as Parameters<typeof carregarCalendarioDoPeriodo>[0],
            input.projectId,
            project.start.getFullYear(),
            project.finish?.getFullYear() ?? project.start.getFullYear()
          )).calendar;
          const inicioOficial=dateAt(cal,localIso(project.start),deslocamentoEmDiasUteis(activity));
          const fimOficial=dateAt(cal,inicioOficial,duracaoEmDiasUteis(activity)-1);
          if(input.startDate<inicioOficial||input.finishDate>fimOficial)
            throw badRequest("A parcela deve ficar dentro da janela oficial do CPM: "+inicioOficial+" a "+fimOficial+".");

          const alocacoes=await tx.select({unitId:lobActivityLocations.unitId,quantity:lobActivityLocations.plannedQuantity})
            .from(lobActivityLocations).where(and(
              eq(lobActivityLocations.projectId,input.projectId),
              eq(lobActivityLocations.versionId,version.id),
              eq(lobActivityLocations.activityId,input.activityId)
            ));
          const usado=alocacoes.filter(a=>a.unitId!==input.unitId)
            .reduce((total,a)=>total+Math.round(Number(a.quantity)*1000),0);
          const total=Math.round(Number(activity.quantity)*1000);
          if(usado+qtdMil>total)
            throw badRequest("Soma das parcelas supera o quantitativo total da atividade.");
          await tx.insert(lobActivityLocations).values({
            projectId:input.projectId,versionId:version.id,activityId:input.activityId,
            unitId:input.unitId,plannedQuantity:(qtdMil/1000).toFixed(3),
            startDate:input.startDate,finishDate:input.finishDate,
          }).onConflictDoUpdate({
            target:[lobActivityLocations.activityId,lobActivityLocations.unitId],
            set:{plannedQuantity:(qtdMil/1000).toFixed(3),
              startDate:input.startDate,finishDate:input.finishDate,updatedAt:new Date()}
          });
          return {ok:true as const,versionId:version.id,
            restante:Number(((total-usado-qtdMil)/1000).toFixed(3))};
        });
      }),
    /** Gera todas as parcelas de uma atividade com um único local a partir do
     * quantitativo e da janela oficiais da versão corrente. É idempotente: se a
     * atividade já tiver parcela, atualiza essa parcela e não cria outra.
     */
    gerarDistribuicoesLob: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ctx,input}) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versao = await ensureWritablePlanVersion(input.projectId, ctx.user.id, {
          acao: "gerar distribuição LOB a partir do planejamento",
        });
        return db.transaction(async tx => {
          const [project] = await tx.select({
            start: projects.plannedStart,
            finish: projects.plannedFinish,
          }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
          if (!project?.start) throw badRequest("Data inicial da obra indisponível.");
          const calendario = (await carregarCalendarioDoPeriodo(
            tx as unknown as Parameters<typeof carregarCalendarioDoPeriodo>[0],
            input.projectId,
            project.start.getFullYear(),
            project.finish?.getFullYear() ?? project.start.getFullYear()
          )).calendar;
          const activities = await tx.select({
            id: scheduleActivities.id,
            wbsCode: scheduleActivities.wbsCode,
            name: scheduleActivities.name,
            plannedQuantity: scheduleActivities.plannedQuantity,
            unit: scheduleActivities.unit,
            exemplo: scheduleActivities.exemplo,
            earlyStart: scheduleActivities.earlyStart,
            cpmCalculatedAt: scheduleActivities.cpmCalculatedAt,
            startOffset: scheduleActivities.startOffset,
            durationDays: scheduleActivities.durationDays,
            sortOrder: scheduleActivities.sortOrder,
          }).from(scheduleActivities).where(and(
            eq(scheduleActivities.projectId, input.projectId),
            eq(scheduleActivities.versionId, versao.id),
            ne(scheduleActivities.exemplo, 1),
          )).orderBy(scheduleActivities.startOffset);
          const units = await tx.select({
            id: productionUnits.id,
            code: productionUnits.code,
          }).from(productionUnits).where(eq(productionUnits.projectId, input.projectId));
          const rows = await tx.select({
            id: lobActivityLocations.id,
            activityId: lobActivityLocations.activityId,
            unitId: lobActivityLocations.unitId,
          }).from(lobActivityLocations).where(and(
            eq(lobActivityLocations.projectId, input.projectId),
            eq(lobActivityLocations.versionId, versao.id),
          ));
          const unitByCode = new Map(units.map(unit => [unit.code, unit]));
          const rowByActivity = new Map<number, { id: number; unitId: number }>();
          for (const row of rows) {
            if (!rowByActivity.has(row.activityId)) rowByActivity.set(row.activityId, row);
          }
          let created = 0;
          let atualizados = 0;
          let ignorados = 0;
          for (const activity of activities) {
            const total = Number(activity.plannedQuantity ?? 0);
            if (!(total > 0)) {
              ignorados++;
              continue;
            }
            const code = `LOB-${activity.wbsCode}`.slice(0, 32);
            let unit = unitByCode.get(code);
            if (!unit) {
              const [nova] = await tx.insert(productionUnits).values({
                projectId: input.projectId,
                code,
                name: `${activity.wbsCode} — ${activity.name}`,
                unitType: activity.unit ?? "un",
                sortOrder: activity.sortOrder ?? 0,
              }).returning({ id: productionUnits.id, code: productionUnits.code });
              if (!nova) {
                ignorados++;
                continue;
              }
              unit = nova;
              unitByCode.set(code, unit);
              created++;
            }
            const existing = rowByActivity.get(activity.id);
            if (existing && existing.unitId !== unit.id) {
              ignorados++;
              continue;
            }
            const inicioOficial = dateAt(
              calendario,
              localIso(project.start),
              deslocamentoEmDiasUteis(activity)
            );
            const fimOficial = dateAt(
              calendario,
              inicioOficial,
              duracaoEmDiasUteis(activity) - 1
            );
            const quantidade = total.toFixed(3);
            if (existing) {
              await tx.update(lobActivityLocations).set({
                unitId: unit.id,
                plannedQuantity: quantidade,
                startDate: inicioOficial,
                finishDate: fimOficial,
                updatedAt: new Date(),
              }).where(eq(lobActivityLocations.id, existing.id));
              atualizados++;
            } else {
              await tx.insert(lobActivityLocations).values({
                projectId: input.projectId,
                versionId: versao.id,
                activityId: activity.id,
                unitId: unit.id,
                plannedQuantity: quantidade,
                startDate: inicioOficial,
                finishDate: fimOficial,
              });
              created++;
            }
          }
          const [event] = await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "lob_planning_generated",
            payload: {
              versionId: versao.id,
              atividades: activities.length,
              criadas: created,
              atualizadas: atualizados,
              ignoradas: ignorados,
              at: new Date().toISOString(),
            },
          }).returning({ id: projectAuditEvents.id });
          return { ok: true as const, versionId: versao.id, idEvento: event.id,
            criadas: created, atualizados, ignorados };
        });
      }),
    removerDistribuicaoLob: protectedProcedure
      .input(z.object({projectId:z.number().int().positive(),id:z.number().int().positive()}))
      .mutation(async ({ctx,input})=>{
        const db=await getDb();
        if(!db)throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db,input.projectId,ctx.user.id);
        // Mesma regra da gravação: a parcela vive na versão em vigor, e retirá-la
        // não é motivo para abrir versão nova.
        const versionId=(await ensureWritablePlanVersion(input.projectId, ctx.user.id, {
          acao: "remoção de parcela por local (LOB)",
        })).id;
        const removed=await db.delete(lobActivityLocations).where(and(
          eq(lobActivityLocations.id,input.id),eq(lobActivityLocations.projectId,input.projectId),
          eq(lobActivityLocations.versionId,versionId)
        )).returning({id:lobActivityLocations.id});
        if(!removed.length)throw notFound("Distribuição não encontrada nesta obra e versão.");
        return {ok:true as const};
      }),
    /** Confirma uma ÚNICA localização física por pacote EAP da versão de trabalho.
     * Não mexe em atividade, CPM, datas, quantitativos ou baseline.
     * Pacotes distribuídos em vários locais exigem decomposição prévia.
     */
    definirLocalLob: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        nodeId: z.number().int().positive(),
        unitId: z.number().int().positive().nullable(),
      }))
      .mutation(async ({ctx,input})=>{
        const db=await getDb();
        if(!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db,input.projectId,ctx.user.id);
        // Local do pacote na versão EM VIGOR — a mesma porta das demais edições
        // de plano (regra de 07/12: uma versão só, com auditoria).
        const versionId=(await ensureWritablePlanVersion(input.projectId, ctx.user.id, {
          acao: "local físico do pacote (LOB)",
        })).id;
        const [version]=await db.select({status:projectPlanVersions.status})
          .from(projectPlanVersions).where(and(
            eq(projectPlanVersions.id,versionId),
            eq(projectPlanVersions.projectId,input.projectId)
          )).limit(1);
        if(!version) throw conflict("Versão de planejamento não encontrada.");
        const [node]=await db.select({id:wbsNodes.id,nodeType:wbsNodes.nodeType})
          .from(wbsNodes).where(and(
            eq(wbsNodes.id,input.nodeId),
            eq(wbsNodes.projectId,input.projectId),
            eq(wbsNodes.versionId,versionId)
          )).limit(1);
        if(!node||!isTerminalEapNode(node.nodeType))
          throw badRequest("Escolha uma folha da EAP da versão de trabalho.");
        let location:string|null=null;
        if(input.unitId!==null){
          const [unit]=await db.select({name:productionUnits.name})
            .from(productionUnits).where(and(
              eq(productionUnits.id,input.unitId),
              eq(productionUnits.projectId,input.projectId)
            )).limit(1);
          if(!unit) throw forbidden("Unidade física não pertence a esta obra.");
          location=unit.name;
        }
        // Só o dicionário da EAP é alterado; não invalida o CPM.
        await db.update(wbsNodes).set({location,updatedAt:new Date()}).where(and(
          eq(wbsNodes.id,input.nodeId),
          eq(wbsNodes.projectId,input.projectId),
          eq(wbsNodes.versionId,versionId)
        ));
        return {ok:true as const,versionId,location};
      }),
    /** Confirma várias folhas EAP de uma vez, em uma única atualização. */
    definirLocaisLobEmLote: protectedProcedure
      .input(z.object({
        projectId:z.number().int().positive(),
        nodeIds:z.array(z.number().int().positive()).min(1).max(200).optional(),
        nodeCodes:z.array(z.string().trim().min(1).max(80)).min(1).max(200).optional(),
        unitId:z.number().int().positive().nullable(),
      }))
      .mutation(async ({ctx,input})=>{
        const db=await getDb();
        if(!db)throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db,input.projectId,ctx.user.id);
        const versionId=await getCurrentPlanVersionId(db,input.projectId);
        if(versionId==null)throw conflict("Sem versão de trabalho do planejamento.");
        const [version]=await db.select({status:projectPlanVersions.status}).from(projectPlanVersions)
          .where(and(eq(projectPlanVersions.id,versionId),eq(projectPlanVersions.projectId,input.projectId))).limit(1);
        if(!version||!["draft","proposed"].includes(version.status))throw conflict("A versão aprovada/histórica está congelada. Crie uma versão de trabalho.");
        let location:string|null=null;
        if(input.unitId!==null){
          const [unit]=await db.select({name:productionUnits.name}).from(productionUnits)
            .where(and(eq(productionUnits.id,input.unitId),eq(productionUnits.projectId,input.projectId))).limit(1);
          if(!unit)throw forbidden("Unidade física não pertence a esta obra.");
          location=unit.name;
        }
        const ids=[...new Set(input.nodeIds??[])];
        const codes=[...new Set(input.nodeCodes??[])];
        if(!ids.length&&!codes.length)throw badRequest("Informe as folhas EAP a vincular.");
        const nodes=await db.select({id:wbsNodes.id,nodeType:wbsNodes.nodeType}).from(wbsNodes)
          .where(and(eq(wbsNodes.projectId,input.projectId),eq(wbsNodes.versionId,versionId),
            codes.length?inArray(wbsNodes.code,codes):inArray(wbsNodes.id,ids)));
        // Um lote vindo da LOB pode misturar códigos de nós agregadores e folhas
        // enquanto a EAP ainda está sendo desdobrada. Um item inválido não deve
        // abortar as vinculações válidas do restante do lote.
        const folhas=nodes.filter(node=>isTerminalEapNode(node.nodeType));
        if(folhas.length===0)throw badRequest("Nenhuma atividade elegível (folha da EAP) foi encontrada para vinculação.");
        const resolvedIds=folhas.map(node=>node.id);
        await db.update(wbsNodes).set({location,updatedAt:new Date()})
          .where(and(eq(wbsNodes.projectId,input.projectId),eq(wbsNodes.versionId,versionId),inArray(wbsNodes.id,resolvedIds)));
        return {ok:true as const,versionId,location,updated:resolvedIds.length,skipped:nodes.length-resolvedIds.length};
      }),
    // ---------------------------------------------------------- calendário
    // A ESCRITA do calendário vive em server/construction/calendario-obra.ts,
    // junto da leitura. Este router é só a porta tRPC: não toca
    // `work_calendars` nem `calendar_exceptions` diretamente — há um teste que
    // trava isso, porque duas fontes para a mesma verdade no mesmo arquivo já
    // foi defeito real uma vez.
    // Mesma fonte do EVM: calendário real da obra, incluindo exceções
    // dos anos atravessados pelo planejamento. Não criar 5x2 no cliente.
    getCalendarForCurve: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), startYear: z.number().int().min(2000).max(2100) }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [projetoCurva] = await db.select({ plannedFinish: projects.plannedFinish }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
        const yearEnd = Math.max(Math.min(2102, input.startYear + 2), projetoCurva?.plannedFinish?.getFullYear() ?? input.startYear);
        const carregado = await carregarCalendarioDoPeriodo(
          db, input.projectId, input.startYear, yearEnd
        );
        return {
          weekPattern: carregado.calendar.weekPattern,
          exceptions: carregado.calendar.exceptions,
          origem: carregado.origem,
          nome: carregado.nome,
        };
      }),
    getCalendar: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db
          .select({ plannedStart: projects.plannedStart })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        const ano = project?.plannedStart?.getFullYear?.() ?? new Date().getFullYear();
        const carregado = await carregarCalendarioDaObra(db, input.projectId, ano);
        const calendarId = await idDoCalendarioDaObra(db, input.projectId);
        return {
          calendarId,
          nome: carregado.nome,
          origem: carregado.origem,
          ano: carregado.ano,
          weekPattern: carregado.calendar.weekPattern,
          exceptions: carregado.calendar.exceptions,
        };
      }),

    saveCalendar: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          name: z.string().trim().min(2).max(180),
          workingWeekdays: z
            .array(z.number().int().min(0).max(6))
            .min(1)
            .max(7)
            .refine(dias => new Set(dias).size === dias.length, {
              message: "Dias da semana repetidos.",
            }),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const resultado = await salvarCalendarioDaObra(db, input.projectId, input.name, input.workingWeekdays);
        /**
         * O PRIMEIRO SALVAR NÃO PODE APAGAR OS FERIADOS.
         *
         * Enquanto a obra não tem `work_calendars`, o calendário vem do PADRÃO
         * brasileiro (feriados calculados por ano). No instante em que o
         * engenheiro mexia num dia útil, a linha era criada e o padrão deixava de
         * valer: os feriados sumiam da conta e o término do plano andava para
         * trás sem nenhum aviso. Ao criar o calendário, os feriados do ano de
         * referência são gravados de verdade — continuam iguais e passam a ser
         * editáveis.
         */
        if (resultado.criado) {
          const [projeto] = await db
            .select({ plannedStart: projects.plannedStart })
            .from(projects)
            .where(eq(projects.id, input.projectId))
            .limit(1);
          const ano = projeto?.plannedStart?.getFullYear?.() ?? new Date().getFullYear();
          const semeados = await semearCalendarioPadrao(db, input.projectId, ano);
          return { ...resultado, ano, feriadosSemeados: semeados?.excecoes ?? 0 };
        }
        return resultado;
      }),

    addCalendarException: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato yyyy-mm-dd."),
          type: z.enum(["working", "national_holiday", "facultative", "observance"]),
          name: z.string().trim().max(180).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return salvarExcecaoDoCalendario(db, input.projectId, input.date, input.type, input.name);
      }),

    removeCalendarException: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato yyyy-mm-dd."),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return removerExcecaoDoCalendario(db, input.projectId, input.date);
      }),

    seedCalendarFromDefault: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          ano: z.number().int().min(2000).max(2100),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return semearCalendarioPadrao(db, input.projectId, input.ano);
      }),

    list: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { activities: [], dependencies: [], resources: [], baselines: [], eapApproved: false, hasApprovedEap: false, canCreateActivities: false, approvedVersionId: null as number | null, currentVersionNumber: null as number | null, currentVersionStatus: null as string | null, networkValidation: null, versoes: [] };
        /**
         * UMA LEVA SÓ — O QUE MANDA AQUI É A IDA E VOLTA, NÃO A CONSULTA.
         *
         * Eram treze `await` em fila; cada ida e volta ao Postgres remoto custa
         * ~800 ms medidos, então a lista do plano levava 3,4 s. Ela é relida
         * depois de CADA salvamento — era daí que vinha a sensação de "cada
         * gravação demora meia hora".
         *
         * Tudo aqui lê por OBRA (atividades, nós, dependências de todas as
         * versões) e o recorte para a versão corrente é em memória. A obra tem
         * dezenas de linhas, então trazer tudo custa o mesmo que trazer pouco —
         * e cabe numa única ida e volta, em paralelo com a autorização.
         */
        const [, currentVersion, todasAtividades, todosNos, todasDependencias, physicalUnits, resources, baselines, qaReleaseRows, approvedRows, evidenceRows, parcelasDaObra, lobAuditRows, versoes] = await Promise.all([
          assertAccessibleProject(db, input.projectId, ctx.user.id),
          getCurrentPlanVersion(input.projectId),
          db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, input.projectId)),
          db.select().from(wbsNodes).where(eq(wbsNodes.projectId, input.projectId)),
          db.select().from(scheduleDependencies).where(eq(scheduleDependencies.projectId, input.projectId)),
          db.select({ name: productionUnits.name }).from(productionUnits).where(eq(productionUnits.projectId, input.projectId)),
          db.select().from(planningResources).where(eq(planningResources.projectId, input.projectId)).orderBy(planningResources.name),
          listarBaselinesComMotivo(input.projectId),
          db.select({ id: projectAuditEvents.id, payload: projectAuditEvents.payload })
            .from(projectAuditEvents)
            .where(and(
              eq(projectAuditEvents.projectId, input.projectId),
              eq(projectAuditEvents.action, "physical_weights_qa_released"),
            ))
            .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id)),
          db
            .select({ id: projectPlanVersions.id })
            .from(projectPlanVersions)
            .where(and(eq(projectPlanVersions.projectId, input.projectId), eq(projectPlanVersions.status, "approved")))
            .orderBy(desc(projectPlanVersions.versionNumber))
            .limit(1),
          db.select({ payload: projectAuditEvents.payload })
            .from(projectAuditEvents)
            .where(and(
              eq(projectAuditEvents.projectId, input.projectId),
              eq(projectAuditEvents.action, "activity_planning_evidence_recorded"),
            ))
            .orderBy(desc(projectAuditEvents.createdAt)),
          db.select({ activityId: lobActivityLocations.activityId, versionId: lobActivityLocations.versionId })
            .from(lobActivityLocations).where(eq(lobActivityLocations.projectId, input.projectId)),
          db.select({ id: projectAuditEvents.id, payload: projectAuditEvents.payload })
            .from(projectAuditEvents)
            .where(and(eq(projectAuditEvents.projectId, input.projectId), eq(projectAuditEvents.action, "activity_lob_applicability_changed")))
            .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id)),
    listPlanVersionDetails(input.projectId),
        ]);
        const daVersaoCorrente = (item: { versionId: number | null }) =>
          currentVersion ? item.versionId === currentVersion.id : item.versionId == null;
        const activities = todasAtividades
          .filter(atividade => daVersaoCorrente(atividade) && Number(atividade.exemplo ?? 0) === 0)
          .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) || a.id - b.id);
        const versionNodes = todosNos.filter(daVersaoCorrente);
        const dependencies = todasDependencias.filter(daVersaoCorrente);
        const applicabilityByActivity = aplicarAplicabilidadeLob(lobAuditRows, currentVersion?.id ?? null);
        const nodeById = new Map(versionNodes.map(node => [node.id, node]));
        const nodeByWbs = new Map(versionNodes.map(node => [node.code.trim(), node]));
        const physicalUnitNames = new Set(physicalUnits.map(unit => unit.name.trim()));
        const operational = selectOperationalPlanning(activities, dependencies);
        const networkValidation = operational.activities.length > 0
          ? validateDependencies(operational.activities, operational.dependencies)
          : { valid: false, issues: [{ code: "empty_network", severity: "error" as const, message: "Cadastre atividades antes de validar a rede." }] };
        const approved = approvedRows[0];
        const approvedNodes = approved
          ? todosNos.filter(node => node.versionId === approved.id)
          : ([] as typeof todosNos);
        const qaRelease = currentVersion ? qaReleaseRows.find(row => Number((row.payload as Record<string, unknown> | null)?.versionId) === currentVersion.id) : undefined;
        const qaPayload = qaRelease?.payload as Record<string, unknown> | undefined;
        const qaUnresolved = qaPayload?.lobUnresolvedActivityIds ?? qaPayload?.lobExcludedActivityIds;
        const lobQaUnresolvedIds = new Set(Array.isArray(qaUnresolved) ? qaUnresolved.map(Number).filter(Number.isInteger) : []);
        const qaSegmentActivityIds = new Set(
          (currentVersion && lobQaUnresolvedIds.size
            ? parcelasDaObra.filter(parcela => parcela.versionId === currentVersion.id)
            : []
          ).map(parcela => parcela.activityId)
        );
        const evidenceByActivity = new Map<number, Record<string, unknown>>();
        for (const row of evidenceRows) {
          const payload = row.payload as Record<string, unknown> | null;
          const activityId = Number(payload?.activityId);
          if (Number.isInteger(activityId) && !evidenceByActivity.has(activityId)) {
            evidenceByActivity.set(activityId, payload ?? {});
          }
        }
        const activitiesWithEvidence = activities.map(activity => {
          // Atividades podem conservar o ID da folha de uma versão anterior da EAP.
          // Só usamos o WBS exato da versão atual quando o ID não pertence a ela.
          const node = (activity.wbsNodeId == null ? undefined : nodeById.get(activity.wbsNodeId))
            ?? nodeByWbs.get(activity.wbsCode.trim());
          const wbsLocation = node?.location?.trim() || null;
          return {
            ...activity,
            wbsLocation,
            wbsLocationIsProductionUnit: node != null && physicalUnitNames.has(wbsLocation ?? ""),
            pavimentoIsProductionUnit: physicalUnitNames.has(activity.pavimento?.trim() ?? ""),
            lobQaNonrepetitive: false,
            lobQaUnresolved: lobQaUnresolvedIds.has(activity.id) && !qaSegmentActivityIds.has(activity.id) && !physicalUnitNames.has(activity.pavimento?.trim() ?? "") && !physicalUnitNames.has(wbsLocation ?? "") && applicabilityByActivity.get(activity.id)?.applicability !== "fora_lob",
            lobApplicability: applicabilityByActivity.get(activity.id)?.applicability ?? null,
            lobApplicabilityReason: applicabilityByActivity.get(activity.id)?.reason ?? null,
            planningEvidence: evidenceByActivity.get(activity.id) ?? null,
          };
        });
        let canCreateActivities = Boolean(approved && validateEap(approvedNodes).valid);
        // A tela de Atividades auto-dispara `generateFromEap` ao montar. Sem o
        // `canCreateActivities`, uma obra ainda não aprovada recebia o erro "A
        // EAP precisa estar aprovada antes de gerar atividades" como se fosse
        // falha do usuário. O gate do servidor está certo — o que faltava era o
        // cliente saber antes de chamar.
        if (canCreateActivities && currentVersion && currentVersion.id !== approved?.id) {
          const currentNodes = await db.select().from(wbsNodes)
            .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, currentVersion.id)));
          canCreateActivities = sameEapContent(currentNodes, approvedNodes);
        }
        // `eapApproved` indica que a versão atual do plano pode virar baseline.
        // A proposta de atividades usa a EAP aprovada como fonte mesmo depois
        // de aberta uma versão de trabalho; por isso expomos também
        // `hasApprovedEap`, sem enfraquecer o gate da baseline.
        return {
          activities: activitiesWithEvidence,
          dependencies,
          resources,
          baselines,
          eapApproved: currentVersion?.status === "approved",
          hasApprovedEap: approved != null,
          canCreateActivities,
          approvedVersionId: approved?.id ?? null,
          currentVersionNumber: currentVersion?.versionNumber ?? null,
          currentVersionStatus: currentVersion?.status ?? null,
          lobQaExcludedCount: 0,
          lobQaUnresolvedCount: activitiesWithEvidence.filter(activity => activity.lobQaUnresolved).length,
          lobQaExclusionJustification: null,
          lobQaUnresolvedNote: "Local não confirmado no cenário QA; a ausência de unidade não comprova que o serviço seja não repetitivo.",
          networkValidation,
        versoes,
        };
      }),
    grade: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { hoje: new Date().toISOString().slice(0,10), inicioObra: null, linhas: [], datas: [], grade: {}, porAtividade: {}, totalGeral: "0.000", agregado: undefined, pesosFisicosAprovados: false, exemploPorCodigo: {}, producaoSemAlocacao: [] };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const versionScope = currentVersion ? eq(scheduleActivities.versionId, currentVersion.id) : isNull(scheduleActivities.versionId);
        const hoje = hojeNoBrasil();
        const [project, activities, todasAtividades, entries] = await Promise.all([
          db.select({ plannedStart: projects.plannedStart, plannedFinish: projects.plannedFinish }).from(projects).where(eq(projects.id,input.projectId)).limit(1),
          db.select().from(scheduleActivities).where(and(eq(scheduleActivities.projectId,input.projectId), versionScope)).orderBy(scheduleActivities.sortOrder),
          // Todas as versões: o lançamento de produção aponta para a linha do dia
          // em que foi digitado. Sem isso, medição de versão anterior virava
          // "executado 0" no cronograma (o caso dos 10 lançamentos da AURORA).
          db.select({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode, unit: scheduleActivities.unit }).from(scheduleActivities).where(eq(scheduleActivities.projectId,input.projectId)),
          coletarLancamentosExecutados(db, input.projectId, hoje),
        ]);
        const projetoAtual = project[0];
        const inicio = projetoAtual?.plannedStart;
        if (!inicio) return {
          hoje,
          inicioObra: null,
          linhas: [],
          datas: [],
          grade: {},
          porAtividade: {},
          totalGeral: "0.000",
          agregado: undefined,
          pesosFisicosAprovados: false,
          exemploPorCodigo: {},
          producaoSemAlocacao: [],
          aviso: "Defina o início planejado da obra para exibir datas civis. EAP, atividades, durações e dependências podem ser estruturadas antes disso.",
        };
        const inicioIso = localIso(inicio);
        const maiorIndiceDoPlano = Math.max(0, ...activities.map(a =>
          deslocamentoEmDiasUteis(a) + duracaoEmDiasUteis(a) - 1
        ));
        // Mesmo no calendário semanal mais restritivo (um dia de trabalho por
        // semana), o índice CPM não pode avançar mais que sete dias corridos
        // por dia útil. Incluímos também o término cadastrado da obra.
        const horizonteCivil = new Date(inicio);
        horizonteCivil.setDate(horizonteCivil.getDate() + maiorIndiceDoPlano * 7);
        const anoFinalDaGrade = Math.max(
          projetoAtual?.plannedFinish?.getFullYear() ?? inicio.getFullYear(),
          horizonteCivil.getFullYear()
        );
        // Calendário e classificação de LOB são independentes entre si: uma ida e
        // volta ao banco em vez de duas em fila.
        const [calendarioCarregado, applicabilityByActivity] = await Promise.all([
          carregarCalendarioDoPeriodo(db, input.projectId, inicio.getFullYear(), anoFinalDaGrade),
          loadActivityLobApplicability(db, input.projectId, currentVersion?.id ?? null),
        ]);
        const calendarioDaGrade = calendarioCarregado.calendar;
        const { executadoPorAtividade, producaoSemAlocacao, lancamentosAlocados } = alocarProducaoNaVersaoAtual(
          activities,
          todasAtividades,
          entries,
        );
        const entradas = activities.map(a => {
          // A régua é o CPM (dias úteis). Antes, `startOffset` zerado em todas as
          // atividades empilhava as 53 barras no primeiro dia e fazia o painel
          // anunciar 120 dias de prazo enquanto a Curva S mostrava 580.
          return { activityId:a.id, codigo:a.wbsCode, atividade:a.name, frente:a.phase, pavimento:a.pavimento??null, inicio:dateAt(calendarioDaGrade,inicioIso,deslocamentoEmDiasUteis(a)), duracao:duracaoEmDiasUteis(a), quantidade:a.plannedQuantity==null?null:Number(a.plannedQuantity), unidade:a.unit??null, executado:executadoPorAtividade.get(a.id)??0, medicaoConfirmada:executadoPorAtividade.has(a.id), pesoFisico:a.physicalWeight==null?null:Number(a.physicalWeight), pesoFisicoAprovado:a.physicalWeightApprovedAt!=null, marco:a.isMilestone,
            // A classificação de aplicabilidade viaja com a linha: a Linha de
            // Balanço precisa distinguir "aguardando localização" (pendência)
            // de "fora da LOB por decisão" (serviço global). Sem isso, as 5
            // atividades globais apareciam como pendentes de vínculo.
            lobApplicability:applicabilityByActivity.get(a.id)?.applicability??null,
            lobApplicabilityReason:applicabilityByActivity.get(a.id)?.reason??null };
        });
        const linhasDerivadas = gradeDoCronograma(calendarioDaGrade,hoje,entradas);
        const linhas = linhasDerivadas;
        const grade:Record<string,Record<string,string>>={}; const porAtividade:Record<string,string>={};
        for(const entry of lancamentosAlocados){if(!entry.productionDate) continue; const day=new Date(entry.productionDate).toISOString().slice(0,10); const codigo=entry.wbsCode; grade[day]??={}; grade[day][codigo]=(Number(grade[day][codigo]??0)+Number(entry.quantity)).toFixed(3); porAtividade[codigo]=(Number(porAtividade[codigo]??0)+Number(entry.quantity)).toFixed(3);}
        const datas=Object.keys(grade).sort(); const totalGeral=lancamentosAlocados.reduce((sum,e)=>sum+Number(e.quantity),0).toFixed(3);
        const exemploPorCodigo = Object.fromEntries(
          activities.filter(a => a.exemplo === 1).map(a => [a.wbsCode, true])
        );
        const idsExemplo = new Set(activities.filter(a => a.exemplo === 1).map(a => a.id));
        const agregado = agregadoDoCronograma(linhasDerivadas.filter(linha => !idsExemplo.has(linha.activityId)));
        return { hoje, inicioObra:inicio.toISOString().slice(0,10), linhas, datas, grade, porAtividade, totalGeral, agregado, pesosFisicosAprovados:agregado.pesosFisicosAprovados, exemploPorCodigo, producaoSemAlocacao };
      }),
    criarAtividadeDaFolha: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        wbsNodeId: z.number().int().positive(),
        durationDays: z.number().int().positive().optional(),
        plannedQuantity: z.number().positive().optional(),
        productivity: z.number().positive().optional(),
        unit: z.string().trim().min(1).max(32).optional(),
        /**
         * Início declarado (AAAA-MM-DD) — para o serviço que aparece HOJE.
         *
         * Sem isto a atividade criada no meio da obra herda o início da fase
         * (na obra 26, "Tratamento de fissuras" nascia em 13/11, o primeiro dia
         * do plano, quando a fissura foi vista em dezembro). O engenheiro tinha
         * de abrir a grade e editar "início" num segundo passo.
         */
        inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD.").optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const approved = await requireApprovedEapVersion(db, input.projectId);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const allowedVersions = [...new Set([approved.id, currentVersion?.id ?? approved.id])];
        const [selectedNode] = await db
          .select()
          .from(wbsNodes)
          .where(
            and(
              eq(wbsNodes.id, input.wbsNodeId),
              eq(wbsNodes.projectId, input.projectId),
              inArray(wbsNodes.versionId, allowedVersions)
            )
          )
          .limit(1);
        if (!selectedNode) throw notFound("Folha da EAP aprovada ou da versão de trabalho não encontrada.");
        // A primeira atividade abre um fork da EAP aprovada. As próximas
        // escolhas da tela já chegam com os IDs desse fork, não do histórico.
        // Só reconciliamos pelo código quando o conteúdo integral é idêntico.
        let node = selectedNode;
        if (currentVersion && currentVersion.id !== approved.id) {
          const [currentNodes, approvedNodes] = await Promise.all([
            db.select().from(wbsNodes).where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, currentVersion.id))),
            db.select().from(wbsNodes).where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, approved.id))),
          ]);
          if (!sameEapContent(currentNodes, approvedNodes)) {
            throw badRequest("A EAP em elaboração difere da aprovada. Aprove esta versão antes de criar atividades.");
          }
          const approvedNode = approvedNodes.find(item => item.code === selectedNode.code);
          if (!approvedNode) throw notFound("Pacote correspondente não encontrado na EAP aprovada.");
          node = approvedNode;
        }
        if (!isTerminalEapNode(node.nodeType)) {
          throw badRequest("Somente uma folha terminal da EAP pode virar atividade.");
        }
        const [child] = await db.select({ id: wbsNodes.id }).from(wbsNodes)
          .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, approved.id), eq(wbsNodes.parentId, node.id)))
          .limit(1);
        if (child) throw badRequest("Somente uma folha sem filhos da EAP pode virar atividade.");

        let durationDays: number;
        try {
          durationDays = resolveActivityDuration({
            durationDays: input.durationDays,
            plannedQuantity: input.plannedQuantity,
            productivity: input.productivity,
          });
        } catch (error) {
          throw badRequest(error instanceof Error ? error.message : "Duração inválida para a atividade.");
        }

        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id);
        const [writableNode] = await db
          .select()
          .from(wbsNodes)
          .where(
            and(
              eq(wbsNodes.projectId, input.projectId),
              eq(wbsNodes.versionId, writable.id),
              eq(wbsNodes.code, node.code)
            )
          )
          .limit(1);
        if (!writableNode) {
          throw badRequest("Não foi possível preparar a versão de trabalho da EAP para a atividade.");
        }
        const nosDaVersao = await db
          .select({ id: wbsNodes.id, parentId: wbsNodes.parentId, name: wbsNodes.name })
        .from(wbsNodes)
        .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id)));
    // Fase de execução é o nó-pai na EAP (mesma regra do #6), nunca "Execução" fixo.
        const faseDaAtividade = nomeDaFasePai(nosDaVersao, writableNode) ?? writableNode.name;
        const unidadesFisicas = await db.select({ name: productionUnits.name }).from(productionUnits).where(eq(productionUnits.projectId, input.projectId));
        const localOperacional = writableNode.location?.trim() && unidadesFisicas.some(unit => unit.name.trim() === writableNode.location!.trim())
          ? writableNode.location.trim()
          : null;

        const [existing] = await db
          .select({ id: scheduleActivities.id })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.wbsNodeId, writableNode.id),
              eq(scheduleActivities.versionId, writable.id)
            )
          )
          .limit(1);
        if (existing) return { id: existing.id, created: false as const };

        /**
         * INÍCIO DECLARADO PARA O SERVIÇO QUE APARECE HOJE (09/12/2026).
         *
         * Sem isto a atividade criada no meio da obra herda o início da fase: na
         * obra 26 o "Tratamento de fissuras" nascia em 13/11 — o primeiro dia do
         * plano — quando a fissura foi vista em dezembro. O engenheiro tinha de
         * abrir a grade e corrigir o início num segundo passo. Mesma regra da
         * edição de "início" na grade: offset em dias desde o início da obra.
         */
        let startOffset = 0;
        if (input.inicio) {
          const [projeto] = await db
            .select({ plannedStart: projects.plannedStart })
            .from(projects)
            .where(eq(projects.id, input.projectId))
            .limit(1);
          if (!projeto?.plannedStart) throw badRequest("Defina o início planejado da obra antes de informar início para a atividade.");
          const inicioDeclarado = new Date(`${input.inicio}T00:00:00Z`);
          if (Number.isNaN(inicioDeclarado.getTime())) throw badRequest("Data de início inválida.");
          startOffset = Math.max(0, Math.floor((inicioDeclarado.getTime() - projeto.plannedStart.getTime()) / 86400000));
        }

        const externalId = `ACT-${input.projectId}-${randomUUID()}`;
        const activityValues: typeof scheduleActivities.$inferInsert = {
          projectId: input.projectId,
          wbsNodeId: writableNode.id,
          externalId,
          wbsCode: writableNode.code,
          eapRef: writableNode.code,
          name: writableNode.name,
          // Só transportar a localização da EAP para o campo operacional
          // quando ela coincidir exatamente com uma unidade física cadastrada.
          // Textos amplos (ex.: "por torre/local") permanecem como escopo EAP.
          pavimento: localOperacional,
          phase: faseDaAtividade,
          startOffset,
          durationDays: Number(durationDays),
          plannedQuantity: input.plannedQuantity != null ? input.plannedQuantity.toFixed(3) : writableNode.plannedQuantity ?? null,
          productivity: input.productivity != null ? input.productivity.toFixed(3) : null,
          unit: normalizarUnidadeDaAtividade(input.unit, writableNode),
          sortOrder: writableNode.sortOrder * 1000 + writableNode.id,
          versionId: writable.id,
        };

        const result = await db.transaction(async tx => {
          const [created] = await tx
            .insert(scheduleActivities)
            .values(activityValues)
            .returning({ id: scheduleActivities.id });

          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "activity_created",
            payload: {
              activityId: created.id,
              externalId,
              wbsNodeId: writableNode.id,
              eapRef: writableNode.code,
              wbsCode: writableNode.code,
              name: writableNode.name,
              phase: faseDaAtividade,
              startOffset: 0,
              durationDays: Number(durationDays),
              durationSource: input.durationDays != null ? "explicit" : "derived",
              plannedQuantity: input.plannedQuantity ?? (writableNode.plannedQuantity != null ? Number(writableNode.plannedQuantity) : null),
              productivity: input.productivity ?? null,
              budgetItemId: null,
              planVersionId: writable.id,
              createdAt: new Date().toISOString(),
            },
          });

          return created.id;
        });

        /**
         * SERVIÇO NOVO ENTRA NA REDE (09/12/2026).
         *
         * Criar a atividade não a ligava em nada: ela nascia sem predecessora nem
         * sucessora, o CPM passava a acusar "rede desconectada" e a obra perdia
         * datas, previsão e curva — no meio da execução, que é exatamente quando
         * aparece serviço não previsto. Medido na obra 26: abrir "Tratamento de
         * fissuras na fachada" quebrou o CPM na hora.
         *
         * A semeadura é idempotente (só insere vínculo que não existe) e usa a
         * mesma regra de fase e frente — então o serviço novo cai na sequência
         * certa em vez de virar exceção.
         */
        await semearRedeDePrecedencias(db, input.projectId, writable.id).catch(() => null);

        /**
         * O SERVIÇO NOVO ENTRA SEM PESO — E ISSO PRECISA SER DITO AQUI.
         *
         * Se a obra já tinha pesos aprovados, a atividade nova nasce fora da
         * conta: o avanço físico passa a cobrir 87 de 88 serviços e a curva
         * encolhe sem aviso — o engenheiro só descobre olhando "sem peso" na
         * grade. O aviso volta na resposta para a tela mostrar junto do "criado".
         */
        const [comPeso] = await db
          .select({ total: sql<string>`count(*)` })
          .from(scheduleActivities)
          .where(and(
            eq(scheduleActivities.projectId, input.projectId),
            eq(scheduleActivities.versionId, writable.id),
            isNotNull(scheduleActivities.physicalWeightApprovedAt),
          ));
        const avisoPesos = Number(comPeso?.total ?? 0) > 0
          ? "O serviço entrou sem peso físico: reaprove os pesos da obra (aba Atividades) para ele contar no avanço e na curva."
          : null;

        return {
          id: result,
          externalId,
          wbsNodeId: writableNode.id,
          eapRef: writableNode.code,
          durationDays,
          startOffset,
          planVersionId: writable.id,
          avisoPesos,
          created: true as const,
        };
      }),
    /**
     * Cria as atividades da proposta de uma vez.
     *
     * Por que existe: a proposta de 19 serviços era adicionada linha a linha, e
     * a PRIMEIRA criação abre um fork da versão de trabalho — depois disso os
     * ids da proposta envelhecem e as linhas seguintes falhavam em silêncio
     * (obra 33: 2 de 19 criadas, com a segunda duração errada). Aqui a lista é
     * resolvida pelo CÓDIGO do pacote dentro da versão gravável, na mesma
     * transação, e o resultado diz o que entrou e o que ficou de fora, com
     * motivo.
     */
    criarAtividadesDaProposta: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        itens: z.array(z.object({
          codigo: z.string().trim().min(1).max(32),
          durationDays: z.number().int().positive().optional(),
          plannedQuantity: z.number().positive().optional(),
          productivity: z.number().positive().optional(),
          unit: z.string().trim().min(1).max(32).optional(),
        })).min(1).max(500),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        await requireApprovedEapVersion(db, input.projectId);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, { acao: "criação de atividades da proposta" });

        const nodes = await db.select().from(wbsNodes)
          .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, writable.id)));
        const porCodigo = new Map(nodes.map(node => [node.code, node]));
        const existentes = await db.select({ wbsCode: scheduleActivities.wbsCode }).from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, writable.id)));
        const codigosComAtividade = new Set(existentes.map(item => item.wbsCode));
        const unidades = await db.select({ name: productionUnits.name }).from(productionUnits)
          .where(eq(productionUnits.projectId, input.projectId));
        const nomesUnidades = new Set(unidades.map(unidade => unidade.name.trim()));

        const criadas: Array<{ codigo: string; wbsNodeId: number; activityId: number; durationDays: number }> = [];
        const ignoradas: Array<{ codigo: string; motivo: string }> = [];

        for (const item of input.itens) {
          const node = porCodigo.get(item.codigo);
          if (!node) { ignoradas.push({ codigo: item.codigo, motivo: "Pacote não encontrado na versão de trabalho." }); continue; }
          if (!isTerminalEapNode(node.nodeType)) { ignoradas.push({ codigo: item.codigo, motivo: "Não é folha terminal da EAP." }); continue; }
          if (codigosComAtividade.has(item.codigo)) { ignoradas.push({ codigo: item.codigo, motivo: "Já existe atividade para este pacote." }); continue; }

          let durationDays: number;
          try {
            durationDays = resolveActivityDuration({
              durationDays: item.durationDays,
              plannedQuantity: item.plannedQuantity,
              productivity: item.productivity,
            });
          } catch (error) {
            ignoradas.push({ codigo: item.codigo, motivo: error instanceof Error ? error.message : "Duração inválida." });
            continue;
          }

          const localOperacional = node.location?.trim() && nomesUnidades.has(node.location.trim()) ? node.location.trim() : null;
          const externalId = `ACT-${input.projectId}-${randomUUID()}`;
          const plannedQuantity = item.plannedQuantity != null
            ? item.plannedQuantity.toFixed(3)
            : node.plannedQuantity ?? null;

          const created = await db.transaction(async tx => {
            const [row] = await tx.insert(scheduleActivities).values({
              projectId: input.projectId,
              wbsNodeId: node.id,
              externalId,
              wbsCode: node.code,
              eapRef: node.code,
              name: node.name,
              pavimento: localOperacional,
              phase: nomeDaFasePai(nodes, node) ?? node.name,
              startOffset: 0,
              durationDays,
              plannedQuantity,
              productivity: item.productivity != null ? item.productivity.toFixed(3) : null,
              unit: item.unit ?? node.unit ?? null,
              sortOrder: node.sortOrder * 1000 + node.id,
              versionId: writable.id,
            }).returning({ id: scheduleActivities.id });
            await tx.insert(projectAuditEvents).values({
              projectId: input.projectId,
              userId: ctx.user.id,
              action: "activity_created",
              payload: {
                activityId: row.id,
                externalId,
                eapRef: node.code,
                wbsCode: node.code,
                name: node.name,
                durationDays,
                durationSource: item.durationDays != null ? "explicit" : "derived",
                planVersionId: writable.id,
                origem: "proposta_em_lote",
                createdAt: new Date().toISOString(),
              },
            });
            return row.id;
          });

          codigosComAtividade.add(item.codigo);
          criadas.push({ codigo: item.codigo, wbsNodeId: node.id, activityId: created, durationDays });
        }

        if (criadas.length) {
          // A rede de precedências nasce junto com as atividades — antes ela não
          // nascia e a obra ficava com 19 blocos soltos, CPM de 0 dia e inválido.
          const sequenciamento = await semearRedeDePrecedencias(db, input.projectId, writable.id);
          await recalcularAvancoReal(db, input.projectId);
          await recomputeProjectProgress(db, input.projectId);
          return {
            criadas,
            ignoradas,
            versionId: writable.id,
            versionNumber: writable.versionNumber,
            dependenciasCriadas: sequenciamento.vinculos,
            fases: sequenciamento.fases,
            semFase: sequenciamento.semFase, coberturaCompleta: sequenciamento.cobertura.completa, alertaCobertura: sequenciamento.cobertura.alerta,
          };
        }
        return {
          criadas,
          ignoradas,
          versionId: writable.id,
          versionNumber: writable.versionNumber,
          dependenciasCriadas: 0,
          fases: [],
          semFase: [],
      coberturaCompleta: false,
      alertaCobertura: "Nenhuma atividade foi criada a partir da proposta.",
        };
      }),
    /**
     * Cria a rede de precedências que falta, pela fase de execução do serviço.
     *
     * Existe porque a obra que nasceu sem rede (ou com uma cadeia única na ordem
     * dos códigos) não tinha como se recuperar sem digitar vínculo por vínculo.
     * Não apaga vínculo existente: só acrescenta o que falta, e `substituir`
     * precisa ser explícito para trocar a rede inteira.
     */
    gerarRedeDePrecedencias: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        substituir: z.boolean().default(false),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, { acao: "geração da rede de precedências" });
        if (input.substituir) {
          await db.delete(scheduleDependencies).where(and(
            eq(scheduleDependencies.projectId, input.projectId),
            eq(scheduleDependencies.versionId, writable.id),
          ));
        }
        const resultado = await semearRedeDePrecedencias(db, input.projectId, writable.id);
        if (resultado.vinculos > 0) {
          await db.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "schedule_precedence_generated",
            payload: {
              versionId: writable.id,
              versionNumber: writable.versionNumber,
              vinculos: resultado.vinculos,
              substituiu: input.substituir,
              fases: resultado.fases.map(fase => fase.chave),
              semFase: resultado.semFase,
              createdAt: new Date().toISOString(),
            },
          });
        }
        return {
          ...resultado,
          versionId: writable.id,
          versionNumber: writable.versionNumber,
    coberturaCompleta: resultado.cobertura.completa,
    alertaCobertura: resultado.cobertura.alerta,
        };
      }),
    atualizarAtividade: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        atividadeId: z.number().int().positive(),
        campo: z.enum(["atividade","frente","pavimento","inicio","inicio_obrigatorio","duracao","otimista","pessimista","quantidade","produtividade","unidade","peso_fisico","marco"]),
        valor: z.string().max(500),
        evidenciaPesoFisico: z.string().trim().max(2000).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [linhaEditada] = await db.select().from(scheduleActivities).where(and(eq(scheduleActivities.id, input.atividadeId), eq(scheduleActivities.projectId, input.projectId))).limit(1);
        if (!linhaEditada) throw notFound("Atividade não encontrada nesta obra.");
        let activity = linhaEditada;

        // Atividade sem versão (nó adotado na criação da obra) é reconciliada
        // antes de qualquer decisão: sem `versionId` não há versão para editar.
        if (activity.versionId == null) {
          await ensureWritablePlanVersion(input.projectId, ctx.user.id);
          const [reconciliada] = await db.select().from(scheduleActivities).where(eq(scheduleActivities.id, input.atividadeId)).limit(1);
          if (!reconciliada) throw notFound("Atividade não encontrada nesta obra.");
          activity = reconciliada;
        }

        /**
         * A IDENTIDADE DA ATIVIDADE É O CÓDIGO DA EAP, NÃO O ID DA LINHA.
         *
         * Id muda a cada geração do plano. A tela pode estar mostrando a linha de
         * uma versão anterior (bastidor aberto, cache de 3 s, aprovação feita em
         * outra aba): em vez de recusar por "id não pertence à versão atual", a
         * edição é aplicada na atividade do MESMO CÓDIGO na versão corrente.
         */
        const versaoCorrente = await getCurrentPlanVersion(input.projectId);
        if (!versaoCorrente) {
          throw conflict("A obra não tem versão de planejamento. Gere a EAP antes de editar atividades.");
        }
        if (activity.versionId !== versaoCorrente.id) {
          const [naCorrente] = await db.select().from(scheduleActivities).where(and(
            eq(scheduleActivities.projectId, input.projectId),
            eq(scheduleActivities.versionId, versaoCorrente.id),
            eq(scheduleActivities.wbsCode, activity.wbsCode),
          )).limit(1);
          if (!naCorrente) {
            throw conflict(`A atividade ${activity.wbsCode} não existe na versão corrente do plano (v${versaoCorrente.versionNumber}). Recarregue a tela.`);
          }
          activity = naCorrente;
        }

        // Produção confirmada deste SERVIÇO, em qualquer geração do plano.
        const [producaoDoServico] = await db.select({ id: productionEntries.id })
          .from(productionEntries)
          .innerJoin(scheduleActivities, eq(productionEntries.activityId, scheduleActivities.id))
          .where(and(
            eq(productionEntries.projectId, input.projectId),
            eq(productionEntries.status, "confirmada"),
            eq(scheduleActivities.wbsCode, activity.wbsCode),
          ))
          .limit(1);

        /**
         * Onde esta edição cai (`construction/edicao-em-vigor`) — regra de
         * 07/12/2026: UMA VERSÃO SÓ. Toda correção é gravada na versão em vigor.
         * A única "rota" é a linha que veio de uma versão histórica: ela é
         * reencontrada na versão corrente pelo código da EAP. Nenhum ramo aqui
         * cria versão.
         */
        const decisaoDeEdicao = decidirEdicaoDaAtividade({
          campo: input.campo,
          statusDaVersao: versaoCorrente.status,
          temProducaoConfirmada: Boolean(producaoDoServico),
          versaoEmVigor: versaoCorrente.versionNumber,
        });
        let versaoDeTrabalho: number | null = null;
        if (decisaoDeEdicao.destino === "versao_vigente") {
          // A linha é de uma geração anterior: acha a gêmea na versão em vigor
          // pelo códigO da EAP. `ensureWritablePlanVersion` aqui REUSA a versão
          // existente (nunca cria) e ainda adota eventuais nós órfãos.
          const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id, {
            acao: `correção de ${input.campo} em ${activity.wbsCode}`,
          });
          const [naVersaoEmVigor] = await db.select().from(scheduleActivities).where(and(
            eq(scheduleActivities.projectId, input.projectId),
            eq(scheduleActivities.versionId, writable.id),
            eq(scheduleActivities.wbsCode, activity.wbsCode),
          )).limit(1);
          if (!naVersaoEmVigor) {
            throw conflict(`Não foi possível localizar ${activity.wbsCode} na versão em vigor v${writable.versionNumber}.`);
          }
          activity = naVersaoEmVigor;
          versaoDeTrabalho = writable.versionNumber;
        }
        const editadoNaVersaoAprovada =
          decisaoDeEdicao.destino === "em_vigor" && versaoCorrente.status === "approved";
        const patch: Record<string, unknown> = {};
        if (input.campo !== "peso_fisico" && input.evidenciaPesoFisico !== undefined) {
          throw badRequest("A evidência de peso só pode ser enviada ao editar o peso físico.");
        }
        /**
         * A faixa otimista/pessimista tem de conter a duração mais provável —
         * é o que o CHECK do banco e a triangular da simulação exigem.
         *
         * Quando o planejador muda a duração para fora da faixa, alargar o lado
         * curto é a única saída que não mente: recusar a edição travaria quem
         * só queria corrigir a duração, e apagar a faixa jogaria fora o risco já
         * estudado. O valor digitado permanece; o lado que ficou curto acompanha.
         */
        const alargarFaixaPara = (duration: number) => {
          if (activity.durationOptimisticDays != null && activity.durationOptimisticDays > duration) {
            patch.durationOptimisticDays = duration;
          }
          if (activity.durationPessimisticDays != null && activity.durationPessimisticDays < duration) {
            patch.durationPessimisticDays = duration;
          }
        };
        if (input.campo === "atividade") patch.name = input.valor.trim();
        if (input.campo === "frente") patch.phase = input.valor.trim();
        if (input.campo === "pavimento") patch.pavimento = input.valor.trim() || null;
        if (input.campo === "duracao") {
          const duration = Number(input.valor);
          if (!Number.isInteger(duration) || duration < 1) throw badRequest("A duração deve ser um número inteiro maior que zero.");
          patch.durationDays = duration;
          alargarFaixaPara(duration);
        }
        if (input.campo === "otimista" || input.campo === "pessimista") {
          const otimista = input.campo === "otimista";
          const coluna = otimista ? "durationOptimisticDays" : "durationPessimisticDays";
          const rotulo = otimista ? "otimista" : "pessimista";
          const texto = input.valor.trim();
          if (!texto) {
            // Vazio = "não declarado", que devolve a atividade ao percentual de
            // incerteza do painel. Não é o mesmo que zero.
            patch[coluna] = null;
          } else {
            const days = Number(texto);
            if (!Number.isInteger(days) || days < 1) {
              throw badRequest(`O prazo ${rotulo} deve ser um número inteiro de dias maior que zero.`);
            }
            if (otimista && days > activity.durationDays) {
              throw badRequest(`O prazo otimista (${days} dias) não pode ser maior que a duração mais provável (${activity.durationDays} dias). Ajuste a duração antes de mexer na faixa.`);
            }
            if (!otimista && days < activity.durationDays) {
              throw badRequest(`O prazo pessimista (${days} dias) não pode ser menor que a duração mais provável (${activity.durationDays} dias). Ajuste a duração antes de mexer na faixa.`);
            }
            patch[coluna] = days;
          }
        }
        let quantityChangedDuration = false;
        if (input.campo === "quantidade") {
          if (input.valor.trim() && (!Number.isFinite(Number(input.valor)) || Number(input.valor) < 0)) {
            throw badRequest("A quantidade deve ser numérica e não negativa.");
          }
          let quantity: number | null;
          try {
            quantity = input.valor.trim() ? normalizePlanningDecimal(Number(input.valor), true) : null;
          } catch (error) {
            throw badRequest(error instanceof Error ? error.message : "Quantidade inválida.");
          }
          patch.plannedQuantity = quantity == null ? null : quantity.toFixed(3);
          const productivity = Number(activity.productivity ?? 0);
          if (quantity != null && quantity > 0 && productivity > 0) {
            try {
              const duration = resolveActivityDuration({ plannedQuantity: quantity, productivity });
              patch.durationDays = duration;
              quantityChangedDuration = duration !== activity.durationDays;
              alargarFaixaPara(duration);
            } catch (error) {
              throw badRequest(error instanceof Error ? error.message : "Duração calculada inválida.");
            }
          }
        }
        if (input.campo === "produtividade") {
          try {
            const productivity = normalizePlanningDecimal(Number(input.valor));
            patch.productivity = productivity.toFixed(3);
            const quantity = Number(activity.plannedQuantity ?? 0);
            if (quantity > 0) {
              patch.durationDays = resolveActivityDuration({ plannedQuantity: quantity, productivity });
              alargarFaixaPara(patch.durationDays as number);
            }
          } catch (error) {
            throw badRequest(error instanceof Error ? error.message : "Produtividade inválida.");
          }
        }
        if (input.campo === "unidade") {
          // Mesma porta do vocabulário: `"null"` entrou por aqui (String(null) de
          // um script) e o lançamento de 6.938 m² foi aceito como compatível.
          const validada = validarUnidadeDoPlano(input.valor);
          if (validada.erro) throw badRequest(validada.erro);
          patch.unit = validada.unidade;
        }
        if (input.campo === "peso_fisico") {
          const peso = Number(input.valor);
          if (!Number.isFinite(peso) || peso <= 0 || peso > 100) throw badRequest("O peso físico deve ser maior que zero e no máximo 100%.");
          const evidencia = input.evidenciaPesoFisico?.trim() ?? "";
          if (evidencia.length < 12) throw badRequest("Informe a evidência rastreável do peso físico (documento, revisão/localização e critério de medição) com pelo menos 12 caracteres.");
          patch.physicalWeight = peso.toFixed(6);
          patch.physicalWeightEvidence = evidencia;
          // Qualquer revisão invalida o conjunto inteiro até nova aprovação.
          patch.physicalWeightApprovedAt = null;
        }
        if (input.campo === "marco") {
          // O banco continua com duração >= 1 (CHECK), mas o CPM passa a receber
          // 0 dia para marco — por isso a marcação invalida o CPM (abaixo) e o
          // cronograma precisa ser recalculado para as sucessoras andarem.
          if (!["0", "1", "true", "false", "sim", "não", "nao"].includes(input.valor.trim().toLowerCase())) {
            throw badRequest('Marco aceita apenas "1" (é marco) ou "0" (atividade normal).');
          }
          patch.isMilestone = ["1", "true", "sim"].includes(input.valor.trim().toLowerCase());
        }
        if (input.campo === "inicio") {
          const [project] = await db.select({ plannedStart: projects.plannedStart }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
          const startDate = new Date(input.valor);
          if (!project?.plannedStart) throw badRequest("Defina o início planejado da obra antes de informar início civil para a atividade.");
          if (Number.isNaN(startDate.getTime())) throw badRequest("Data de início inválida.");
          patch.startOffset = Math.max(0, Math.floor((startDate.getTime() - project.plannedStart.getTime()) / 86400000));
        }
        /**
         * INÍCIO OBRIGATÓRIO (11/12/2026).
         *
         * A coluna `mustStartOn` existia desde o começo, o CPM já a lia — e não
         * havia nenhuma porta para escrevê-la. Resultado: num serviço declarado
         * para 09/12 o cronograma mostrava 2027 e ninguém conseguia dizer por
         * quê, porque a data digitada era descartada.
         *
         * Vazio limpa a restrição (volta a valer só a rede). Data anterior ao
         * início da obra é recusada: não é "começar antes", é data inválida.
         */
        if (input.campo === "inicio_obrigatorio") {
          const texto = input.valor.trim();
          if (!texto) {
            patch.mustStartOn = null;
          } else {
            const [project] = await db.select({ plannedStart: projects.plannedStart }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
            if (!project?.plannedStart) throw badRequest("Defina o início planejado da obra antes de fixar um início obrigatório.");
            const data = new Date(`${texto.slice(0, 10)}T00:00:00Z`);
            if (Number.isNaN(data.getTime())) throw badRequest("Data de início obrigatório inválida.");
            const diaCivil = texto.slice(0, 10);
            const inicioCivil = localIso(project.plannedStart);
            if (diaCivil < inicioCivil) {
              throw badRequest(`O início obrigatório (${diaCivil}) é anterior ao início da obra (${inicioCivil}).`);
            }
            // Meia-noite LOCAL, não UTC: a leitura do CPM usa `localIso`
            // (getFullYear/getMonth/getDate). Gravar 00:00Z e ler em UTC−3
            // devolvia o dia anterior e a atividade começava um dia antes do
            // que o planejador digitou — o teste pegou 19/10 para 20/10.
            patch.mustStartOn = isoToLocalDate(diaCivil);
          }
        }

        const invalidatesCpm = ["duracao", "inicio", "inicio_obrigatorio", "produtividade", "marco"].includes(input.campo) || quantityChangedDuration;
        const before = {
          name: activity.name,
          phase: activity.phase,
          startOffset: activity.startOffset,
          mustStartOn: activity.mustStartOn,
          durationDays: activity.durationDays,
          durationOptimisticDays: activity.durationOptimisticDays,
          durationPessimisticDays: activity.durationPessimisticDays,
          plannedQuantity: activity.plannedQuantity,
          physicalWeight: activity.physicalWeight,
          physicalWeightApprovedAt: activity.physicalWeightApprovedAt,
          unit: activity.unit,
          isMilestone: activity.isMilestone,
          cpmCalculatedAt: activity.cpmCalculatedAt,
        };

        await db.transaction(async tx => {
          const schedulePatch = invalidatesCpm
            ? { ...patch, critical: 0, earlyStart: 0, earlyFinish: 0, lateStart: 0, lateFinish: 0, totalFloat: 0, cpmCalculatedAt: null }
            : patch;

          if (input.campo === "peso_fisico") {
            await tx.update(scheduleActivities).set({ physicalWeightApprovedAt: null }).where(and(
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.versionId, activity.versionId!),
            ));
          }
          await tx.update(scheduleActivities).set(schedulePatch).where(and(
            eq(scheduleActivities.id, activity.id),
            eq(scheduleActivities.projectId, input.projectId),
             activity.versionId == null ? isNull(scheduleActivities.versionId) : eq(scheduleActivities.versionId, activity.versionId)
          ));
          if (invalidatesCpm) {
            await tx.update(projects).set({ plannedFinish: null, updatedAt: new Date() }).where(eq(projects.id, input.projectId));
          }

          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: editadoNaVersaoAprovada ? "activity_updated_in_approved_version" : "activity_updated",
            payload: {
              activityId: activity.id,
              externalId: activity.externalId,
              wbsNodeId: activity.wbsNodeId,
              eapRef: activity.eapRef,
              wbsCode: activity.wbsCode,
              planVersionId: activity.versionId,
              field: input.campo,
              value: input.valor,
              before,
              after: { ...before, ...patch, cpmInvalidated: invalidatesCpm },
              cpmInvalidated: invalidatesCpm,
              // Por que gravou aqui e em qual versão: a trilha tem de responder
              // "o que mudou e em que versão" sem depender de quem olhava a tela.
              alterouVersaoAprovada: editadoNaVersaoAprovada,
              versaoDeTrabalhoAberta: versaoDeTrabalho,
              versaoEmVigor: versaoCorrente.versionNumber,
              motivoDaDecisao: decisaoDeEdicao.motivo,
              resumoDaMudanca: decisaoDeEdicao.resumo,
              updatedAt: new Date().toISOString(),
            },
          });
        });

        await recomputeProjectProgress(db, input.projectId);
        return {
          updated: true as const,
          cpmInvalidated: invalidatesCpm,
          // A tela repete isto: o que mudou, em qual versão, e o que isso faz
          // com a produção já confirmada e com a baseline.
          motivo: decisaoDeEdicao.motivo,
          resumo: decisaoDeEdicao.resumo,
          avisoDeProducaoConfirmada: decisaoDeEdicao.avisoDeProducaoConfirmada,
          alteraReferenciaDaBaseline: decisaoDeEdicao.alteraReferenciaDaBaseline,
          versaoEmVigor: versaoCorrente.versionNumber,
          // Quantidade tem produtividade informada? Então a duração foi
          // recalculada junto. A tela precisa dizer isso: mudar a quantidade e
          // ver o prazo mudar sozinho, sem aviso, parece defeito.
          duracaoRecalculada: quantityChangedDuration
            ? { antes: activity.durationDays, depois: patch.durationDays as number }
            : null,
          editadoNaVersaoAprovada,
          versaoDeTrabalhoAberta: versaoDeTrabalho,
          versaoDaEdicao: activity.versionId,
        };
      }),
    /**
     * Propõe o peso físico de cada atividade a partir de QUANTIDADE × ESFORÇO.
     *
     * Peso é participação no trabalho: quantidade medida vezes homem-hora por
     * unidade, normalizado em 100%. O que não tem quantidade ou não tem índice
     * fica de fora — e o retorno diz exatamente quem ficou. A proposta NÃO
     * aprova: quem aprova é o engenheiro, e qualquer ajuste posterior volta a
     * exigir aprovação.
     */
    proporPesosFisicos: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        /**
         * BASE DO PESO — uma por obra, nunca misturada.
         *
         * `hh`: quantidade × homem-hora por unidade (precisa de índice do serviço).
         * `duracao`: dias da atividade ÷ dias da obra (serve para fase macro).
         *
         * Antes existia `pesoPorDuracao` como remendo: calculava esforço onde dava
         * e duração no resto, no MESMO 100%. A soma fechava e a medida não existia.
         */
        basis: z.enum(["hh", "duracao"]).default("hh"),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versao = await getCurrentPlanVersion(input.projectId);
        if (!versao) throw conflict("A obra não tem versão de planejamento para calcular os pesos físicos.");
        const atividades = await db.select({
          id: scheduleActivities.id,
          wbsCode: scheduleActivities.wbsCode,
          name: scheduleActivities.name,
          unidade: scheduleActivities.unit,
          quantidade: scheduleActivities.plannedQuantity, durationDays: scheduleActivities.durationDays,
        }).from(scheduleActivities).where(and(
          eq(scheduleActivities.projectId, input.projectId),
          eq(scheduleActivities.versionId, versao.id),
          eq(scheduleActivities.exemplo, 0),
        )).orderBy(asc(scheduleActivities.sortOrder), asc(scheduleActivities.id));

        const semQuantidade: string[] = [];
        const semIndice: string[] = [];
        const calculaveis: Array<{ id: number; codigo: string; nome: string; unidade: string; quantidade: number; hhPorUnidade: number; esforco: number }> = [];

        for (const atividade of atividades) {
          const quantidade = Number(atividade.quantidade ?? 0);
          if (!(quantidade > 0)) { semQuantidade.push(atividade.wbsCode ?? String(atividade.id)); continue; }
          if (input.basis === "duracao") {
            const dias = Number(atividade.durationDays ?? 0);
            if (!(dias > 0)) { semIndice.push(atividade.wbsCode ?? String(atividade.id)); continue; }
            calculaveis.push({
              id: atividade.id,
              codigo: atividade.wbsCode ?? String(atividade.id),
              nome: atividade.name,
              unidade: "dia",
              quantidade: dias,
              hhPorUnidade: HH_POR_DIA_PESO_POR_DURACAO,
              esforco: esforcoPorDuracao(dias),
            });
            continue;
          }
          const indice = esforcoProvisorioDoServico(atividade.name, atividade.unidade);
          if (!indice) { semIndice.push(atividade.wbsCode ?? String(atividade.id)); continue; }
          calculaveis.push({
            id: atividade.id,
            codigo: atividade.wbsCode ?? String(atividade.id),
            nome: atividade.name,
            unidade: indice.unidade,
            quantidade,
            hhPorUnidade: indice.hhPorUnidade,
            esforco: quantidade * indice.hhPorUnidade,
          });
        }

        if (!calculaveis.length) {
          throw badRequest(
            input.basis === "duracao"
              ? `Nenhuma atividade tem duração válida para o peso por duração. Sem quantidade: ${semQuantidade.length}; sem duração: ${semIndice.length}.`
              : "Nenhuma atividade tem quantidade e índice de esforço ao mesmo tempo. "
                + `Sem quantidade: ${semQuantidade.length}; sem índice: ${semIndice.length}. `
                + "Serviços sem índice de esforço entram pelo peso por duração — escolha essa base, mas ela vale para a obra inteira.",
          );
        }

        const pesos = pesosProporcionaisAoEsforco(calculaveis.map(item => ({ id: item.id, esforco: item.esforco })));
        const esforcoTotal = calculaveis.reduce((soma, item) => soma + item.esforco, 0);
        const porDuracao = calculaveis.filter(item => item.unidade === "dia").map(item => item.codigo);

        await db.transaction(async tx => {
          for (const item of calculaveis) {
            const peso = pesos.get(item.id) ?? 0;
            const evidencia = item.unidade === "dia"
              ? memoriaDoPesoPorDuracao({ duracaoDias: item.quantidade, esforco: item.esforco, esforcoTotal, peso })
              : memoriaDoPeso({
                quantidade: item.quantidade,
                unidade: item.unidade,
                hhPorUnidade: item.hhPorUnidade,
                esforco: item.esforco,
                esforcoTotal,
                peso,
              });
            await tx.update(scheduleActivities)
              .set({
                physicalWeight: peso.toFixed(6),
                physicalWeightEvidence: evidencia,
                physicalWeightBasis: input.basis,
                physicalWeightApprovedAt: null,
              })
              .where(and(eq(scheduleActivities.id, item.id), eq(scheduleActivities.projectId, input.projectId)));
          }
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "physical_weights_proposed",
            payload: {
              versionId: versao.id,
              esforcoTotal,
              basis: input.basis,
              propostos: calculaveis.length,
              semQuantidade, porDuracao,
              semIndice,
              pesos: calculaveis.map(item => ({ activityId: item.id, wbsCode: item.codigo, peso: pesos.get(item.id) ?? 0 })),
              createdAt: new Date().toISOString(),
            },
          });
        });

        return {
          basis: input.basis,
          propostos: calculaveis.length,
          totalAtividades: atividades.length,
          esforcoTotal: Number(esforcoTotal.toFixed(2)),
          somaPesos: Number([...pesos.values()].reduce((soma, peso) => soma + peso, 0).toFixed(6)),
          semQuantidade, porDuracao,
          semIndice,
        };
      }),
    /**
     * Define o local de execução de todos os serviços de uma vez.
     *
     * Obra de unidade única (loja, casa, galpão) tem UM local para todos os
     * serviços. Sem esta ação, o engenheiro abria a ficha de cada atividade para
     * digitar "Térreo" — e deixava "Local a definir" em 19 linhas, o que trava a
     * Linha de Balanço e a leitura operacional do cronograma.
     *
     * Escreve nos dois lugares que a tela lê: `schedule_activities.pavimento`
     * (campo operacional, usado pela LOB e pelo avanço) e `wbs_nodes.location`
     * (dicionário da EAP). A unidade física é cadastrada se ainda não existir —
     * sem unidade cadastrada, o local não é reconhecido como operacional.
     */
    definirLocalDosServicos: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        local: z.string().trim().min(2).max(180),
        sobrescrever: z.boolean().default(false),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versao = await getCurrentPlanVersion(input.projectId);
        if (!versao) throw conflict("A obra não tem versão de planejamento para receber o local dos serviços.");
        const local = input.local.trim();

        const existentes = await db.select({ id: productionUnits.id, name: productionUnits.name, code: productionUnits.code })
          .from(productionUnits).where(eq(productionUnits.projectId, input.projectId));
        const jaExiste = existentes.find(unidade => unidade.name.trim().toLowerCase() === local.toLowerCase());
        let unidadeId = jaExiste?.id ?? null;
        let unidadeCriada = false;
        if (!unidadeId) {
          const proximoIndice = existentes.length + 1;
          const [criada] = await db.insert(productionUnits).values({
            projectId: input.projectId,
            code: `U${proximoIndice}`.slice(0, 32),
            name: local,
            unitType: "Local de execução",
            sortOrder: proximoIndice,
          }).returning({ id: productionUnits.id });
          unidadeId = criada.id;
          unidadeCriada = true;
        }

        const atividades = await db.select({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode, pavimento: scheduleActivities.pavimento })
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, versao.id)));
        const alvo = atividades.filter(atividade => input.sobrescrever || !atividade.pavimento?.trim());

        const nos = await db.select({ id: wbsNodes.id, code: wbsNodes.code, location: wbsNodes.location })
          .from(wbsNodes)
          .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, versao.id)));
        const alvoNos = nos.filter(no => input.sobrescrever || !no.location?.trim());

        await db.transaction(async tx => {
          for (const atividade of alvo) {
            await tx.update(scheduleActivities).set({ pavimento: local }).where(eq(scheduleActivities.id, atividade.id));
          }
          for (const no of alvoNos) {
            await tx.update(wbsNodes).set({ location: local }).where(eq(wbsNodes.id, no.id));
          }
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "activity_location_bulk_set",
            payload: {
              versionId: versao.id,
              local,
              unidadeId,
              unidadeCriada,
              atividadesAtualizadas: alvo.length,
              eapAtualizadas: alvoNos.length,
              sobrescrever: input.sobrescrever,
              at: new Date().toISOString(),
            },
          });
        });

        return {
          unidadeId,
          unidadeCriada,
          atividadesAtualizadas: alvo.length,
          eapAtualizadas: alvoNos.length,
          totalAtividades: atividades.length,
        };
      }),
    aprovarPesosFisicos: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versao = await getCurrentPlanVersion(input.projectId);
        if (!versao) throw conflict("A obra não tem versão de planejamento para aprovar os pesos físicos.");
        const atividades = await db.select({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode, peso: scheduleActivities.physicalWeight, quantidade: scheduleActivities.plannedQuantity, durationDays: scheduleActivities.durationDays, evidencia: scheduleActivities.physicalWeightEvidence, base: scheduleActivities.physicalWeightBasis }).from(scheduleActivities).where(and(
          eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, versao.id), eq(scheduleActivities.exemplo, 0),
        ));
        if (atividades.some(atividade => isPhysicalWeightQaEvidence(atividade.evidencia))) {
          throw badRequest("Premissa QA não pode ser aprovada como evidência de medição real. Use a liberação de cenário QA ou registre a memória rastreável de cada peso.");
        }
        // UMA BASE POR OBRA: somar esforço com duração fecha 100% e não mede nada.
        const baseDoPeso = validarBaseDoPeso(atividades.map(item => ({
          codigo: item.wbsCode,
          base: item.base,
          peso: Number(item.peso ?? 0),
        })));
        if (!baseDoPeso.ok) throw badRequest(baseDoPeso.problema ?? "Base do peso indefinida.");
        const soma = atividades.reduce((total, atividade) => total + Number(atividade.peso ?? 0), 0);
        if (!atividades.length || atividades.some(atividade => Number(atividade.quantidade ?? 0) <= 0) || atividades.some(atividade => Number(atividade.peso ?? 0) <= 0) || atividades.some(atividade => (atividade.evidencia?.trim().length ?? 0) < 12) || Math.abs(soma - 100) > 0.01) {
          throw badRequest(`Revise pesos, evidências e quantitativos: cada atividade precisa de quantidade mensurável, peso positivo, evidência rastreável com no mínimo 12 caracteres e a soma deve ser 100% (atual: ${soma.toFixed(2)}%).`);
        }
        const aprovadoEm = new Date();
        await db.transaction(async tx => {
          await tx.update(scheduleActivities).set({ physicalWeightApprovedAt: aprovadoEm }).where(and(
            eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, versao.id), eq(scheduleActivities.exemplo, 0),
          ));
          await tx.insert(projectAuditEvents).values({ projectId: input.projectId, userId: ctx.user.id, action: "physical_weights_approved", payload: { versionId: versao.id, basis: baseDoPeso.base, activityCount: atividades.length, total: soma, pesos: atividades.map(atividade => ({ activityId: atividade.id, peso: Number(atividade.peso), evidencia: atividade.evidencia })), approvedAt: aprovadoEm.toISOString() } });
        });
        return { approved: true as const, total: soma, activityCount: atividades.length };
      }),
    aprovarPesosFisicosQa: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), confirmarPremissasQa: z.literal(true) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versao = await getCurrentPlanVersion(input.projectId);
        if (!versao || versao.status !== "approved") {
          throw conflict("A liberação de cenário QA exige a versão aprovada atual. Nenhuma nova versão será criada.");
        }
        const [orcamento] = await db.select({ id: budgetVersions.id, versionNumber: budgetVersions.versionNumber })
          .from(budgetVersions)
          .where(and(eq(budgetVersions.projectId, input.projectId), eq(budgetVersions.status, "aprovado")))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);
        if (!orcamento) throw conflict("Aprove primeiro o orçamento de referência existente para liberar o cenário QA.");
        const itensOrcamentarios = await db.select({
          quantityEvidence: budgetItems.quantityEvidence,
          quantityEvidenceStatus: budgetItems.quantityEvidenceStatus,
        }).from(budgetItems).where(eq(budgetItems.budgetVersionId, orcamento.id));
        if (!itensOrcamentarios.length || itensOrcamentarios.some(item =>
          item.quantityEvidenceStatus !== "cenario" || !item.quantityEvidence?.trim()
        )) {
          throw conflict("A liberação QA exige que todos os quantitativos do orçamento aprovado estejam classificados e justificados como cenário QA.");
        }

        const atividades = await db.select().from(scheduleActivities).where(and(
          eq(scheduleActivities.projectId, input.projectId),
          eq(scheduleActivities.versionId, versao.id),
          eq(scheduleActivities.exemplo, 0),
        )).orderBy(asc(scheduleActivities.sortOrder), asc(scheduleActivities.id));
        if (!atividades.length) throw badRequest("A versão aprovada não tem atividades operacionais para ponderar.");
        if (atividades.some(atividade => Number(atividade.plannedQuantity ?? 0) <= 0)) {
          throw badRequest("Cada atividade operacional precisa de quantidade positiva e identificada como cenário QA antes da liberação dos pesos.");
        }
        if (atividades.some(atividade => atividade.physicalWeightEvidence?.trim() && !isPhysicalWeightQaEvidence(atividade.physicalWeightEvidence))) {
          throw conflict("Há evidência de peso registrada em uma ou mais atividades. Revise-a pelo fluxo normal antes de aplicar premissas QA; nenhum valor existente foi substituído.");
        }

        const nosEap = await db.select({ id: wbsNodes.id, code: wbsNodes.code, location: wbsNodes.location }).from(wbsNodes)
          .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, versao.id)));
        const unidades = await db.select({ name: productionUnits.name }).from(productionUnits)
          .where(eq(productionUnits.projectId, input.projectId));
        const parcelasExistentes = await db.select({ activityId: lobActivityLocations.activityId }).from(lobActivityLocations)
          .where(and(eq(lobActivityLocations.projectId, input.projectId), eq(lobActivityLocations.versionId, versao.id)));
        const atividadesComParcelas = new Set(parcelasExistentes.map(parcela => parcela.activityId));
        const nomesUnidades = new Set(unidades.map(unidade => unidade.name.trim()));
        const noPorId = new Map(nosEap.map(no => [no.id, no]));
        const noPorWbs = new Map(nosEap.map(no => [no.code.trim(), no]));
        const pesoBase = Math.floor((100 / atividades.length) * 1_000_000) / 1_000_000;
        if (pesoBase <= 0) throw badRequest("O número de atividades excede a precisão suportada pelo peso percentual QA.");
        const pesos = atividades.map((_, index) => index === atividades.length - 1
          ? Number((100 - pesoBase * (atividades.length - 1)).toFixed(6))
          : pesoBase);
        const somaPesosQa = Number(pesos.reduce((sum, peso) => sum + peso, 0).toFixed(6));
        const aprovadoEm = new Date();
        const justificativaLob = "Premissa QA: atividade sem unidade física confirmada permanece a revisar. Não classificar como serviço sem repetição nem distribuir automaticamente.";
        const linksEapExatos: { activityId: number; unit: string; wbsCode: string }[] = [];
        const foraDaLob: { activityId: number; wbsCode: string; name: string }[] = [];

        await db.transaction(async tx => {
          for (const [index, atividade] of atividades.entries()) {
            const no = (atividade.wbsNodeId == null ? undefined : noPorId.get(atividade.wbsNodeId))
              ?? noPorWbs.get(atividade.wbsCode.trim());
            const localEap = no?.location?.trim() ?? "";
            const localAtual = atividade.pavimento?.trim() ?? "";
            const unidadeAtualValida = nomesUnidades.has(localAtual);
            const unidadeEapValida = nomesUnidades.has(localEap);
            const unidadeVinculada = unidadeAtualValida ? localAtual : unidadeEapValida ? localEap : null;
            if (!unidadeVinculada && !atividadesComParcelas.has(atividade.id)) foraDaLob.push({ activityId: atividade.id, wbsCode: atividade.wbsCode, name: atividade.name });
            if (!unidadeAtualValida && unidadeEapValida) {
              linksEapExatos.push({ activityId: atividade.id, unit: localEap, wbsCode: atividade.wbsCode });
            }
            await tx.update(scheduleActivities).set({
              physicalWeight: pesos[index]!.toFixed(6),
              physicalWeightEvidence: physicalWeightQaEvidence(pesos[index]!, atividades.length),
              physicalWeightApprovedAt: aprovadoEm,
              ...(!unidadeAtualValida && unidadeEapValida ? { pavimento: localEap } : {}),
            }).where(and(
              eq(scheduleActivities.id, atividade.id),
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.versionId, versao.id),
            ));
          }
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "physical_weights_qa_released",
            payload: {
              versionId: versao.id,
              versionNumber: versao.versionNumber,
              budgetVersionId: orcamento.id,
              budgetVersionNumber: orcamento.versionNumber,
              activityCount: atividades.length,
              total: somaPesosQa,
              mode: "premissa_qa_uniforme",
              justification: "Obra de teste sem documentos de medição. Rateio igualitário sintético para validar os indicadores; não representa avanço físico real.",
              weights: atividades.map((atividade, index) => ({ activityId: atividade.id, wbsCode: atividade.wbsCode, peso: pesos[index] })),
              eapUnitLinks: linksEapExatos,
              lobUnresolvedActivityIds: foraDaLob.map(atividade => atividade.activityId),
              lobUnresolvedNote: justificativaLob,
              approvedAt: aprovadoEm.toISOString(),
            },
          });
        });
        await recomputeProjectProgress(db, input.projectId);
        return {
          approved: true as const,
          total: somaPesosQa,
          activityCount: atividades.length,
          scenario: "premissa_qa" as const,
          versionId: versao.id,
          budgetVersionId: orcamento.id,
          unitLinksFromEap: linksEapExatos.length,
          classifiedOutsideLob: 0,
          unresolvedLobActivities: foraDaLob.length,
        };
      }),
    control: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), asOf: z.coerce.date().optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { asOf: new Date(), activities: [], totals: consolidateControlProgress([], null) };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const versionScope = currentVersion ? eq(scheduleActivities.versionId, currentVersion.id) : isNull(scheduleActivities.versionId);
        const [project] = await db.select({ plannedStart: projects.plannedStart }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
        const activities = await db.select().from(scheduleActivities).where(and(
          eq(scheduleActivities.projectId, input.projectId),
          versionScope,
          eq(scheduleActivities.exemplo, 0),
        )).orderBy(scheduleActivities.sortOrder);
        const asOf = input.asOf ?? new Date();
        // Corte pela DATA, não pelo instante. `productionDate` é uma data (o
        // formulário manda "2026-12-02" e o RDO aponta o dia), então um
        // lançamento de hoje gravado às 15:00 não pode desaparecer de um
        // indicador consultado hoje às 11:00 — era o que acontecia: a atividade
        // aparecia "Concluído" no banco e com executado zero no Controle.
        const corteDoDia = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate(), 23, 59, 59, 999));
        // Mesmo corte histórico e reconciliação entre versões aplicados pelo EVM:
        // um lançamento posterior ao asOf não pode alterar o passado, e o
        // activityId antigo precisa reencontrar a atividade atual pelo código EAP.
        const entries = await db
          .select({
            activityId: productionEntries.activityId,
            quantity: productionEntries.quantity,
            measurementUnit: productionEntries.measurementUnit,
            codigoEap: scheduleActivities.wbsCode,
          })
          .from(productionEntries)
          .leftJoin(scheduleActivities, and(
            eq(productionEntries.activityId, scheduleActivities.id),
            eq(scheduleActivities.exemplo, 0),
          ))
          .where(and(
            eq(productionEntries.projectId, input.projectId),
            eq(productionEntries.status, "confirmada"),
            eq(productionEntries.exemplo, 0),
            lte(productionEntries.productionDate, corteDoDia),
          ));
        const idsAtuais = new Set(activities.map(activity => activity.id));
        const idPorCodigo = indexarAtividadesPorCodigo(activities);
        const atividadeAtualPorId = new Map(activities.map(activity => [activity.id, activity]));
        const actualByActivity = new Map<number, number>();
        for (const entry of entries) {
          const id = resolverAtividadeDaProducao(
            entry.activityId, entry.codigoEap, idsAtuais, idPorCodigo
          );
          const atividade = id == null ? undefined : atividadeAtualPorId.get(id);
          if (id != null && atividade && unitsCompatible(entry.measurementUnit, atividade.unit)) {
            actualByActivity.set(id, (actualByActivity.get(id) ?? 0) + Number(entry.quantity));
          }
        }
        // O planejado é medido em DIAS ÚTEIS: `earlyStart` e `durationDays` são
        // índices do calendário da obra, não dias corridos. Dividir dias
        // corridos por dias úteis inflava o planejado em ~40% (a obra 27
        // aparecia com 48,3% de planejado numa atividade em que o plano indicava
        // 38,3%, enquanto a Curva S da mesma obra dizia 24,7%).
        let indiceDeHoje: number | null = null;
        if (project?.plannedStart) {
          const calendarioObra = await carregarCalendarioDoPeriodo(
            db,
            input.projectId,
            project.plannedStart.getFullYear(),
            Math.max(project.plannedStart.getFullYear(), asOf.getFullYear()),
          );
          indiceDeHoje = Math.max(
            0,
            calendarIndexOf(calendarioObra.calendar, localIso(project.plannedStart), localIso(asOf)),
          );
        }
        const rows = activities.map(activity => {
          const plannedQuantity = Number(activity.plannedQuantity ?? 0);
          const actualQuantity = actualByActivity.get(activity.id) ?? 0;
          // `planejadoNoDia` é a mesma função que desenha a Curva S: uma régua só
          // para planejado em todo o sistema.
          const plannedProgress = indiceDeHoje == null ? null : planejadoNoDia([activity], indiceDeHoje);
          const actualProgress = plannedQuantity > 0 ? Math.max(0, Math.min(100, (actualQuantity / plannedQuantity) * 100)) : 0;
          return { id: activity.id, wbsCode: activity.wbsCode, name: activity.name, phase: activity.phase, plannedQuantity, actualQuantity, plannedProgress: plannedProgress == null ? null : Math.round(plannedProgress * 10) / 10, actualProgress: Math.round(actualProgress * 10) / 10, variance: plannedProgress == null ? null : Math.round((actualProgress - plannedProgress) * 10) / 10, critical: activity.critical === 1, status: activity.status };
        });
        // Somar m², m³ e unidades para calcular peso da obra é incorreto.
        // Sem orçamento aprovado e cobertura integral, o agregado declara
        // ausência de base ao invés de apresentar um percentual enganoso.
        const [approvedBudget] = await db.select({ id: budgetVersions.id })
          .from(budgetVersions)
          .where(and(eq(budgetVersions.projectId, input.projectId), eq(budgetVersions.status, "aprovado")))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);
        const approvedItems = approvedBudget
          ? await db.select({ id: budgetItems.id, unitPrice: budgetItems.unitPrice })
              .from(budgetItems)
              .where(eq(budgetItems.budgetVersionId, approvedBudget.id))
          : null;
        const totals = consolidateControlProgress(
          rows.map(row => {
            const atividade = activities.find(activity => activity.id === row.id);
            return {
              ...row,
              budgetItemId: atividade?.budgetItemId ?? null,
              // Peso físico só entra no consolidado com aprovação explícita —
              // é a base alternativa para obra planejada sem orçamento.
              physicalWeight: atividade?.physicalWeight == null ? null : Number(atividade.physicalWeight),
              physicalWeightApproved: atividade?.physicalWeightApprovedAt != null,
            };
          }),
          approvedItems,
        );
        return { asOf, activities: rows, totals };
      }),
    // Aprovar a versão de trabalho é um ato de governança, não um efeito
    // colateral de uma etapa do agente. Enquanto isso morava só dentro do
    // `agent.recordDecision` de EAP_REVISAO, quem já tinha avançado de etapa
    // ficava sem saída: o botão da EAP desabilitava (stage !== EAP_REVISAO) e a
    // baseline recusava ("Só uma versão aprovada pode virar baseline") — o
    // planejamento existia, passava em todas as validações, e não podia ser
    // congelado. Descoberto na AURORA TESTE em 22/10/2026.
    aprovarVersaoDeTrabalho: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const versao = await getCurrentPlanVersion(input.projectId);
        if (!versao) throw badRequest("Este projeto ainda não tem versão de planejamento para aprovar.");
        if (versao.status === "approved") {
          return {
            versionNumber: versao.versionNumber,
            jaEstavaAprovada: true as const,
            revinculo: { jaNaVersao: 0, relinked: 0, unresolved: 0 },
          };
        }

        // Mesmas condições que a tela da EAP exige, checadas no servidor.
        const [padrao] = await db
          .select({ decision: agentDecisions.decision, scopeJson: agentDecisions.scopeJson })
          .from(agentDecisions)
          .where(and(eq(agentDecisions.projectId, input.projectId), eq(agentDecisions.stage, "EAP_DICIONARIO")))
          .orderBy(desc(agentDecisions.createdAt))
          .limit(1);
        if (!padrao || padrao.decision === "rejected") {
          throw conflict(
            "Aprove o padrão do dicionário de escopo antes de aprovar a versão de trabalho."
          );
        }

        const nos = await db
          .select()
          .from(wbsNodes)
          .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, versao.id)))
          .orderBy(wbsNodes.sortOrder, wbsNodes.id);
        const dicionario = parseJsonValue(padrao.scopeJson) as { requiredFields?: unknown } | null;
        const bloqueios = validateEapForApproval(nos, dicionario?.requiredFields).issues.filter(
          issue => issue.severity === "error" || issue.code === "eap_leaf_not_ready"
        );
        if (bloqueios.length > 0) {
          throw badRequest(
            `A EAP ainda tem ${bloqueios.length} bloqueio(s) e não pode ser aprovada: ${bloqueios.map(issue => issue.message).join(" ")}`
          );
        }

        // A aprovação fica registrada com autor e motivo: congelar prazo sem
        // rastro de quem aprovou é o tipo de registro que não serve depois.
        const [decisao] = await db
          .insert(agentDecisions)
          .values({
            projectId: input.projectId,
            userId: ctx.user.id,
            stage: "EAP_REVISAO",
            decision: "approved",
            scopeJson: JSON.stringify({
              origem: "aba_baseline",
              versionNumber: versao.versionNumber,
              nosNaEap: nos.length,
            }),
            reason: `Versão v${versao.versionNumber} aprovada pela tela de baseline (${nos.length} nós na EAP).`,
          })
          .returning({ id: agentDecisions.id });
        const aprovada = await approveCurrentPlanVersion(input.projectId, decisao.id, ctx.user.id);
        return {
          versionNumber: aprovada.versionNumber,
          jaEstavaAprovada: false as const,
          revinculo: aprovada.revinculo,
        };
      }),
    captureBaseline: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), name: z.string().trim().min(2).max(160), motivo: z.string().trim().max(500).optional() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const versionScope = currentVersion ? eq(scheduleActivities.versionId, currentVersion.id) : isNull(scheduleActivities.versionId);
        const dependencyScope = currentVersion ? eq(scheduleDependencies.versionId, currentVersion.id) : isNull(scheduleDependencies.versionId);
        const allActivities = await db.select().from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), versionScope));
        const activities = allActivities.filter(activity => Number(activity.exemplo ?? 0) !== 1);
        if (!activities.length) throw badRequest("Não há atividades operacionais para congelar como baseline.");
        // Esta fotografia contém prazo, não preços. Pendências financeiras são
        // reportadas sem impedir a referência do cronograma; não validam EV.
        const avisosOrcamento: string[] = [];
        const [budgetApproved] = await db
          .select({ id: budgetVersions.id })
          .from(budgetVersions)
          .where(and(eq(budgetVersions.projectId, input.projectId), eq(budgetVersions.status, "aprovado")))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);
        if (budgetApproved) {
          const approvedItems = await db
            .select({ id: budgetItems.id, code: budgetItems.code, unitPrice: budgetItems.unitPrice, source: budgetItems.source, officialPriceItemId: budgetItems.officialPriceItemId, compositionId: budgetItems.compositionId, isPriceException: budgetItems.isPriceException, quantityEvidence: budgetItems.quantityEvidence, quantityEvidenceStatus: budgetItems.quantityEvidenceStatus })
            .from(budgetItems)
            .where(eq(budgetItems.budgetVersionId, budgetApproved.id));
          const itemIds = new Set(approvedItems.map(item => item.id));
          const semOrcamento = activities.filter(activity => activity.budgetItemId == null || !itemIds.has(activity.budgetItemId));
          if (semOrcamento.length) {
            avisosOrcamento.push(`${semOrcamento.length} atividade(s) sem item do orçamento aprovado. A baseline registra somente prazo; a cobertura financeira continua pendente.`);
          }
          const bloqueiosOrcamento = findBudgetApprovalBlockers(approvedItems);
          if (bloqueiosOrcamento.length) {
            avisosOrcamento.push("O orçamento contém preço ou quantitativo sem rastreabilidade completa. A captura do prazo não aprova custos nem habilita valor agregado real.");
          }
        }
        const semCpm = activities.filter(activity => !activity.cpmCalculatedAt);
        if (semCpm.length) {
          throw badRequest(`O CPM precisa ser calculado para todas as atividades antes da baseline; ${semCpm.length} ainda não possuem resultado.`);
        }
        // `cpmResultadoAusente` em vez de comparar `updatedAt` com
        // `cpmCalculatedAt`: o trigger de updated_at carimba qualquer update,
        // então lançamento de produção fazia a baseline recusar a captura sem
        // que duração, data ou dependência tivessem mudado.
        const cpmDesatualizado = activities.filter(cpmResultadoAusente);
        if (cpmDesatualizado.length) {
          throw badRequest(`O CPM está desatualizado em ${cpmDesatualizado.length} atividade(s). Recalcule o CPM antes de congelar a baseline.`);
        }
        const semDuracao = activities.filter(activity => Number(activity.durationDays) < 1);
        if (semDuracao.length) {
          throw badRequest(`A baseline exige duração válida em todas as atividades; ${semDuracao.length} ainda estão inválidas.`);
        }
        // A captura não pode fotografar um cronograma inviável, mesmo quando
        // o cálculo CPM foi concluído com sucesso e persiste folgas negativas.
        const inviaveis = activities.filter(activity =>
          activity.totalFloat != null && Number(activity.totalFloat) < 0
        );
        if (inviaveis.length) {
          throw badRequest(
            `O cronograma tem ${inviaveis.length} atividade(s) com folga total negativa. Revise as restrições antes de capturar a baseline.`
          );
        }
        // Uma baseline congela uma decisão de prazo. Congelar a versão errada é
        // pior que não congelar: o registro fica ativo, o Gantt o usa como
        // referência, e ninguém consegue dizer depois qual versão ele mede.
        //
        // `getCurrentPlanVersion` devolve a versão de MAIOR número sem filtrar
        // status (plan-versions.ts:398-404). Aprovação e baseline são etapas
        // distintas: a EAP pode estar aprovada em v2 e a obra seguir planejando
        // em v3, ainda rascunho. Congelar v3 "para não perder tempo" produz uma
        // baseline de um rascunho — exatamente o caso de OB-ZFSIJO, que tem 1
        // baseline salva com a v1 ainda em `draft`.
        if (!currentVersion) {
          throw badRequest("A obra não possui versão de plano para congelar. Crie a versão de trabalho antes da baseline.");
        }
        const [frozenVersion] = await db
          .select({ status: projectPlanVersions.status })
          .from(projectPlanVersions)
          .where(and(eq(projectPlanVersions.id, currentVersion.id), eq(projectPlanVersions.projectId, input.projectId)))
          .limit(1);
        if (frozenVersion?.status !== "approved") {
          throw badRequest(
            `A versão de trabalho v${currentVersion.versionNumber} está em "${frozenVersion?.status ?? "desconhecido"}". ` +
              `Só uma versão aprovada pode virar baseline — aprove a EAP primeiro.`
          );
        }
        const [padraoDicionario] = await db
          .select({ decision: agentDecisions.decision, scopeJson: agentDecisions.scopeJson })
          .from(agentDecisions)
          .where(and(eq(agentDecisions.projectId, input.projectId), eq(agentDecisions.stage, "EAP_DICIONARIO")))
          .orderBy(desc(agentDecisions.createdAt))
          .limit(1);
        if (!padraoDicionario || padraoDicionario.decision === "rejected") {
          throw badRequest("Aprove o padrão do dicionário de escopo antes de capturar a baseline.");
        }
        const dicionarioBaseline = parseJsonValue(padraoDicionario.scopeJson) as { requiredFields?: unknown } | null;
        const eapNodes = await db
          .select()
          .from(wbsNodes)
          .where(and(eq(wbsNodes.projectId, input.projectId), eq(wbsNodes.versionId, currentVersion.id)))
          .orderBy(wbsNodes.sortOrder, wbsNodes.id);
        const readiness = validateEapForBaseline(eapNodes, {
          requiredDictionaryFields: normalizeEapDictionaryFields(dicionarioBaseline?.requiredFields),
        });
        if (!readiness.readyForBaseline) {
          const blockers = getEapBaselineBlockers(readiness.issues);
          throw badRequest(
            `EAP não está pronta para a baseline: ${blockers.map(issue => issue.message).join(" ")}`
          );
        }
        // A vigência do CPM acima é medida por atividade. Dependência não entra
        // nessa contagem: `calculateCpm` filtra por `versionId` e uma dependência
        // órfã (versionId nulo) simplesmente não participa do cálculo — o CPM fica
        // "fresco" sem nunca ter visto a ligação. Validar a rede operacional aqui
        // fecha essa janela sem deixar atividades de QA interferirem na captura.
        const networkActivities = await db
          .select()
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), versionScope));
        const networkDependencies = await db
          .select()
          .from(scheduleDependencies)
          .where(and(eq(scheduleDependencies.projectId, input.projectId), dependencyScope));
        const planejamentoOperacional = selectOperationalPlanning(networkActivities, networkDependencies);
        const networkValidation = validateDependencies(
          planejamentoOperacional.activities as ScheduleEvidenceActivity[],
          planejamentoOperacional.dependencies as ScheduleEvidenceDependency[]
        );
        if (!networkValidation.valid) {
          const blocking = networkValidation.issues.find(issue => issue.severity === "error");
          throw badRequest(blocking?.message ?? "A rede de dependências é inválida para congelar uma baseline.");
        }
        const [projetoBaseline] = await db.select({ plannedStart: projects.plannedStart })
          .from(projects).where(eq(projects.id, input.projectId)).limit(1);
        if (!projetoBaseline?.plannedStart) throw badRequest("Defina o início planejado da obra antes de capturar a baseline.");
        const calendarioDaCaptura = await carregarCalendarioDoPeriodo(
          db, input.projectId, projetoBaseline.plannedStart.getFullYear(),
          anoFinalCalendarioCpm(projetoBaseline.plannedStart, activities),
        );
        const calendarioCompletoBaseline = estenderCalendarioAteIndice(
          calendarioDaCaptura, anoFinalCalendarioCpm(projetoBaseline.plannedStart, activities),
          localIso(projetoBaseline.plannedStart),
          Math.max(0, ...activities.map(a => Math.max(a.earlyStart ?? 0, a.earlyFinish ?? 0))),
        );
        const datasCapturadas = congelarDatasBaseline(activities, localIso(projetoBaseline.plannedStart), calendarioCompletoBaseline.calendar);
        // Cabeçalho e itens formam uma única fotografia: falha em qualquer
        // item reverte também o registro da baseline.
        return db.transaction(async tx => {
          // Apenas UMA baseline vigente por obra: as antigas permanecem no
          // banco, mas deixam de ser referência ativa. O índice parcial garante
          // o mesmo invariante mesmo em capturas simultâneas.
          await tx.update(scheduleBaselines)
            .set({ status: "arquivada" })
            .where(and(
              eq(scheduleBaselines.projectId, input.projectId),
              eq(scheduleBaselines.status, "ativa"),
            ));
          const [created] = await tx.insert(scheduleBaselines).values({
            projectId: input.projectId, versionId: currentVersion.id,
            name: input.name, status: "ativa", createdBy: ctx.user.id,
          }).returning({ id: scheduleBaselines.id });
          await tx.insert(scheduleBaselineItems).values(activities.map(activity => ({
            baselineId: created.id,
            activityId: activity.id,
            startOffset: activity.startOffset,
            durationDays: activity.durationDays,
            earlyStart: activity.earlyStart,
            earlyFinish: activity.earlyFinish,
          })));
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId, userId: ctx.user.id, action: "schedule_baseline_captured",
            payload: { baselineId: created.id, name: input.name, motivo: input.motivo ?? null, versionId: currentVersion.id, versionNumber: currentVersion.versionNumber, snapshotVersion: 1, activityDates: datasCapturadas, avisosOrcamento },
          });
          return {
            id: created.id, activityCount: activities.length,
            versionId: currentVersion.id, versionNumber: currentVersion.versionNumber,
            avisosOrcamento,
          };
        });
      }),
    // "O que mudou desde que eu aprovei isto?" — a pergunta que justifica a
    // baseline existir. Sem isto a captura é só um arquivo morto: o engenheiro
    // guarda a fotografia e continua sem saber quanto do atraso de hoje é
    // desvio do que foi aprovado e quanto é trabalho novo que entrou depois.
    compararComBaseline: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          baselineId: z.number().int().positive().optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const [baseline] = input.baselineId
          ? await db
              .select()
              .from(scheduleBaselines)
              .where(
                and(
                  eq(scheduleBaselines.id, input.baselineId),
                  eq(scheduleBaselines.projectId, input.projectId)
                )
              )
              .limit(1)
          : await db
              .select()
              .from(scheduleBaselines)
              .where(and(
                eq(scheduleBaselines.projectId, input.projectId),
                eq(scheduleBaselines.status, "ativa"),
              ))
              .orderBy(desc(scheduleBaselines.createdAt), desc(scheduleBaselines.id))
              .limit(1);
        // Sem baseline vigente não se presume que a última arquivada seja oficial.
        // Uma baseline histórica continua consultável por baselineId explícito.
        if (!baseline) return null;

        const versao = await getCurrentPlanVersion(input.projectId);
        const atuais = versao
          ? await db
              .select({
                id: scheduleActivities.id,
                wbsCode: scheduleActivities.wbsCode,
                name: scheduleActivities.name,
                earlyStart: scheduleActivities.earlyStart,
                earlyFinish: scheduleActivities.earlyFinish,
                durationDays: scheduleActivities.durationDays,
                exemplo: scheduleActivities.exemplo,
              })
              .from(scheduleActivities)
              .where(
                and(
                  eq(scheduleActivities.projectId, input.projectId),
                  eq(scheduleActivities.versionId, versao.id)
                )
              )
              .orderBy(scheduleActivities.sortOrder, scheduleActivities.id)
          : [];

        // O código da EAP vem da atividade fotografada, não do item: é ele que
        // sobrevive ao refazer da EAP (os ids não sobrevivem).
        const itens = await db
          .select({
            activityId: scheduleBaselineItems.activityId,
            wbsCode: scheduleActivities.wbsCode,
            name: scheduleActivities.name,
            earlyStart: scheduleBaselineItems.earlyStart,
            earlyFinish: scheduleBaselineItems.earlyFinish,
            durationDays: scheduleBaselineItems.durationDays,
            exemplo: scheduleActivities.exemplo,
          })
          .from(scheduleBaselineItems)
          .innerJoin(scheduleActivities, eq(scheduleActivities.id, scheduleBaselineItems.activityId))
          .where(eq(scheduleBaselineItems.baselineId, baseline.id));

        // A baseline operacional exclui atividades marcadas como exemplo/QA.
        // Aplicar a mesma regra na comparação evita que os registros de QA
        // apareçam como "escopo novo" em uma obra real.
        const atuaisOperacionais = atuais.filter(activity => Number(activity.exemplo ?? 0) !== 1);
        const itensOperacionais = itens.filter(item => Number(item.exemplo ?? 0) !== 1);
        const comparacao = compararComBaseline(itensOperacionais, atuaisOperacionais);
        const [fotografiaCivil] = await db.select({ payload: projectAuditEvents.payload })
          .from(projectAuditEvents)
          .where(and(
            eq(projectAuditEvents.projectId, input.projectId),
            eq(projectAuditEvents.action, "schedule_baseline_captured"),
            sql`${projectAuditEvents.payload}->>'baselineId' = ${String(baseline.id)}`,
          ))
          .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id)).limit(1);
        const payloadFotografia = fotografiaCivil?.payload as { avisosOrcamento?: unknown } | undefined;
        return {
          baseline: {
            id: baseline.id,
            name: baseline.name,
            createdAt: baseline.createdAt,
            versionId: baseline.versionId ?? null,
            datasCapturadas: lerDatasCapturadasBaseline(fotografiaCivil?.payload, baseline.id),
            avisosOrcamento: Array.isArray(payloadFotografia?.avisosOrcamento)
              ? payloadFotografia.avisosOrcamento.filter((aviso): aviso is string => typeof aviso === "string") : [],
          },
          ...comparacao,
        };
      }),
    calculateCpmLocal: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const versionScope = currentVersion
          ? eq(scheduleActivities.versionId, currentVersion.id)
          : isNull(scheduleActivities.versionId);
        const dependencyScope = currentVersion
          ? eq(scheduleDependencies.versionId, currentVersion.id)
          : isNull(scheduleDependencies.versionId);

        const allActivities = await db
          .select()
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), versionScope));
        const allDependencies = await db
          .select()
          .from(scheduleDependencies)
          .where(and(eq(scheduleDependencies.projectId, input.projectId), dependencyScope));
        const planejamentoOperacional = selectOperationalPlanning(allActivities, allDependencies);
        const activities = planejamentoOperacional.activities;

        const [project] = await db.select({ plannedStart: projects.plannedStart }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
        if (!project?.plannedStart) throw badRequest("Defina o início planejado da obra antes de calcular o CPM.");
        const inicioProjeto = project.plannedStart;
        const inicioCalendario = localIso(inicioProjeto);
        const calendarioObra = await carregarCalendarioDoPeriodo(
          db,
          input.projectId,
          inicioProjeto.getFullYear(),
          anoFinalCalendarioCpm(inicioProjeto, activities)
        );
        const enrichedActivities = activities.map(activity => {
          const dataInicioCivil = new Date(inicioProjeto);
          dataInicioCivil.setDate(dataInicioCivil.getDate() + Number(activity.startOffset ?? 0));
          return {
            ...activity,
            startOffsetDay: calendarIndexOf(calendarioObra.calendar, inicioCalendario, localIso(dataInicioCivil)),
            mustStartOnDay: activity.mustStartOn ? calendarIndexOf(calendarioObra.calendar, inicioCalendario, localIso(new Date(activity.mustStartOn))) : null,
            finishNoLaterThanDay: activity.finishNoLaterThan ? calendarIndexOf(calendarioObra.calendar, inicioCalendario, localIso(new Date(activity.finishNoLaterThan))) : null,
          };
        });
        const result = calculateDeterministicCpm(
          enrichedActivities as ScheduleEvidenceActivity[],
          planejamentoOperacional.dependencies as ScheduleEvidenceDependency[]
        );

        if (!result.valid || !result.schedule) {
          await db.transaction(async tx => {
            await tx.update(scheduleActivities).set({ critical: 0, earlyStart: null, earlyFinish: null, lateStart: null, lateFinish: null, totalFloat: null, freeFloat: null })
              .where(and(eq(scheduleActivities.projectId, input.projectId), versionScope));
            await tx.update(projects).set({ plannedFinish: null, updatedAt: new Date() }).where(eq(projects.id, input.projectId));
          });
          return {
            valid: false,
            schedule: null,
            issues: result.issues,
            persisted: 0,
            atividadesExemploExcluidas: planejamentoOperacional.excludedExampleActivities,
            dependenciasExemploExcluidas: planejamentoOperacional.excludedExampleDependencies,
          };
        }

        const calendarioCompleto = estenderCalendarioAteIndice(
          calendarioObra, anoFinalCalendarioCpm(inicioProjeto, activities), inicioCalendario,
          Math.max(0, result.schedule.projectDuration - 1),
        );
        const terminoPlanejado = dateAt(
          calendarioCompleto.calendar,
          inicioCalendario,
          Math.max(0, result.schedule.projectDuration - 1),
        );
        const persisted = await db.transaction(async tx => {
          const count = await persistCpmResult(tx as any, input.projectId, currentVersion?.id ?? null, result.schedule!);
          await tx.update(projects).set({ plannedFinish: isoToLocalDate(terminoPlanejado), updatedAt: new Date() }).where(eq(projects.id, input.projectId));
          return count;
        });

        return {
          valid: true,
          schedule: result.schedule,
          issues: result.issues,
          infeasible: result.infeasible,
          persisted,
          violacoesDeRestricao: result.schedule.constraintViolations,
          atividadesExemploExcluidas: planejamentoOperacional.excludedExampleActivities,
          dependenciasExemploExcluidas: planejamentoOperacional.excludedExampleDependencies,
        };
      }),
    calculateCpm: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const versionScope = currentVersion ? eq(scheduleActivities.versionId, currentVersion.id) : isNull(scheduleActivities.versionId);
        const dependencyScope = currentVersion ? eq(scheduleDependencies.versionId, currentVersion.id) : isNull(scheduleDependencies.versionId);
        const allActivities = await db.select().from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), versionScope));
        const planejamentoOperacional = selectOperationalPlanning(
          allActivities,
          await db.select().from(scheduleDependencies).where(and(eq(scheduleDependencies.projectId, input.projectId), dependencyScope))
        );
        const activities = planejamentoOperacional.activities;
        if (!activities.length) {
          throw badRequest("Não é possível calcular o CPM: a versão atual não possui atividades operacionais.");
        }
        // Id interno → código da EAP. O motor fala em id; a mensagem de aviso e a
        // resposta falam em código, porque é o que existe na tela do engenheiro.
        const atividadePorId = new Map(activities.map(activity => [String(activity.id), activity]));
        const [project] = await db.select({ plannedStart: projects.plannedStart }).from(projects).where(eq(projects.id,input.projectId)).limit(1);
        if (!project?.plannedStart) throw badRequest("Defina o início planejado da obra antes de calcular o CPM.");
        const inicioProjeto = project.plannedStart;
        const ano = inicioProjeto.getFullYear();
        const inicioCalendario = localIso(inicioProjeto);
        const calendarioObra = await carregarCalendarioDoPeriodo(
          db,
          input.projectId,
          ano,
          anoFinalCalendarioCpm(inicioProjeto, activities)
        );
        const enrichedActivities = activities.map(activity => {
          const dataInicioCivil = new Date(inicioProjeto);
          dataInicioCivil.setDate(dataInicioCivil.getDate() + Number(activity.startOffset ?? 0));
          return {
            ...activity,
            startOffsetDay: calendarIndexOf(calendarioObra.calendar, inicioCalendario, localIso(dataInicioCivil)),
            mustStartOnDay: activity.mustStartOn ? calendarIndexOf(calendarioObra.calendar, inicioCalendario, localIso(new Date(activity.mustStartOn))) : null,
            finishNoLaterThanDay: activity.finishNoLaterThan ? calendarIndexOf(calendarioObra.calendar, inicioCalendario, localIso(new Date(activity.finishNoLaterThan))) : null,
          };
        });
        const restricoesDeclaradas = enrichedActivities.filter(activity => activity.mustStartOnDay != null || activity.finishNoLaterThanDay != null).length;
        const rotularAtividade = (id: string) => atividadePorId.get(id)?.wbsCode ?? id;
        const result = calculateDeterministicCpm(enrichedActivities, planejamentoOperacional.dependencies, { rotular: rotularAtividade });
        if (!result.valid || !result.schedule) {
          await db.transaction(async tx => {
            await tx.update(scheduleActivities).set({ critical: 0, earlyStart: null, earlyFinish: null, lateStart: null, lateFinish: null, totalFloat: null, freeFloat: null })
              .where(and(eq(scheduleActivities.projectId, input.projectId), versionScope));
            await tx.update(projects).set({ plannedFinish: null, updatedAt: new Date() }).where(eq(projects.id, input.projectId));
          });
          return { valid:false as const, projectDuration:0, criticalPath:[], issues:result.issues, restricoes:{ declaradas:restricoesDeclaradas, aplicadas:0, violadas:[] }, atividadesExemploExcluidas:planejamentoOperacional.excludedExampleActivities, dependenciasExemploExcluidas:planejamentoOperacional.excludedExampleDependencies, calendario: { origem: calendarioObra.origem, nome: calendarioObra.nome, ano: calendarioObra.ano } };
        }
        const calculatedAt = new Date();
        const schedule = result.schedule;
        const items = schedule.activities;
        const calendarioCompleto = estenderCalendarioAteIndice(
          calendarioObra, anoFinalCalendarioCpm(inicioProjeto, activities), inicioCalendario,
          Math.max(0, schedule.projectDuration - 1),
        );
        const terminoPlanejado = dateAt(
          calendarioCompleto.calendar,
          inicioCalendario,
          Math.max(0, schedule.projectDuration - 1),
        );
        if (items.length) {
          await db.transaction(async tx => {
            for (const item of items) {
              const activityId = Number(item.id);
              await tx
                .update(scheduleActivities)
                .set({
                  critical: item.critical ? 1 : 0,
                  earlyStart: item.earlyStart ?? 0,
                  earlyFinish: item.earlyFinish ?? 0,
                  lateStart: item.lateStart ?? 0,
                  lateFinish: item.lateFinish ?? 0,
                  totalFloat: item.totalFloat ?? 0,
                  freeFloat: item.freeFloat ?? 0,
                  cpmCalculatedAt: sql`CURRENT_TIMESTAMP`,
                })
                .where(
                  and(
                    eq(scheduleActivities.id, activityId),
                    eq(scheduleActivities.projectId, input.projectId),
                    currentVersion
                      ? eq(scheduleActivities.versionId, currentVersion.id)
                      : isNull(scheduleActivities.versionId)
                  )
                );
            }
            await tx.update(projects).set({ plannedFinish: isoToLocalDate(terminoPlanejado), updatedAt: calculatedAt }).where(eq(projects.id, input.projectId));
          });
        }
        /**
         * Início obrigatório que a rede não sustenta, em DATA (não em índice de
         * dia útil): o planejador digitou uma data e precisa reconhecer essa
         * data na resposta. O motor já respeitou o declarado; aqui só se conta
         * onde ele briga com a sequência.
         */
        const violacoesDeRestricao = schedule.constraintViolations.map(violacao => {
          const atividade = atividadePorId.get(violacao.id);
          return {
            activityId: Number(violacao.id),
            codigo: atividade?.wbsCode ?? violacao.id,
            nome: atividade?.name ?? "",
            inicioDeclarado: dateAt(calendarioCompleto.calendar, inicioCalendario, Math.max(0, violacao.declarado)),
            inicioPelaRede: dateAt(calendarioCompleto.calendar, inicioCalendario, Math.max(0, violacao.redeStart)),
            diasDeConflito: violacao.diasDeConflito,
            // Código da EAP, não id de linha: o id muda a cada geração do plano e
            // a resposta existe para o engenheiro achar a atividade na tela.
            predecessoras: violacao.predecessoras.map(id => atividadePorId.get(id)?.wbsCode ?? id),
          };
        });
        return {valid:true as const,projectDuration:schedule.projectDuration,criticalPath:schedule.criticalPath.map(Number),issues:result.issues,restricoes:{declaradas:restricoesDeclaradas,aplicadas:restricoesDeclaradas,violadas:violacoesDeRestricao},atividadesExemploExcluidas:planejamentoOperacional.excludedExampleActivities,dependenciasExemploExcluidas:planejamentoOperacional.excludedExampleDependencies,calendario: { origem: calendarioObra.origem, nome: calendarioObra.nome, ano: calendarioObra.ano }};
      }),
    /**
     * Risco de prazo (Monte Carlo).
     *
     * O `calculateCpm` responde UM prazo: o que acontece se tudo sair como
     * planejado. Este responde a pergunta que o cliente faz de verdade — "qual a
     * chance de terminar até a data que prometi" — devolvendo p10/p50/p80/p90,
     * criticidade e tornado das atividades que empurram o prazo.
     *
     * Não grava nada: é leitura pura. Por isso recebe as atividades no payload
     * em vez de reconsultar versão, calendário e EAP — a tela já tem esse dado do
     * `planning.list`, e reconsultar abriria espaço para a simulação divergir do
     * cronograma que o usuário está vendo.
     */
    simulateScheduleRisk: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          activities: z
            .array(
              z.object({
                id: z.number().int().positive(),
                wbsCode: z.string().default(""),
                name: z.string().default(""),
                durationDays: z.number(),
                // Faixa declarada na obra. Opcional: sem ela vale a incerteza
                // percentual do painel.
                durationOptimisticDays: z.number().int().positive().nullish(),
                durationPessimisticDays: z.number().int().positive().nullish(),
              })
            )
            .min(1),
          dependencies: z
            .array(
              z.object({
                predecessorId: z.number().int().positive(),
                successorId: z.number().int().positive(),
                type: z.enum(["FS", "SS", "FF", "SF"]).default("FS"),
                lag: z.number().int().default(0),
              })
            )
            .default([]),
          iterations: z.number().int().min(100).max(20000).default(5000),
          uncertainty: z.number().min(0).max(1).default(0.25),
          seed: z.number().int().positive().optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return simulateScheduleRisk(input.activities, input.dependencies, {
          iterations: input.iterations,
          uncertainty: input.uncertainty,
          seed: input.seed,
        });
      }),
    /**
     * Conciliação cronograma ↔ orçamento.
     *
     * Responde "quanto do orçamento já está preso a uma atividade". Sem esse
     * vínculo não existe valor planejado por atividade, e sem valor planejado
     * não existe curva S física, SPI nem CPI — o EVM fica no papel.
     *
     * Devolve, para cada atividade solta, os itens candidatos com o motivo da
     * sugestão. Não grava nada.
     */
    conciliacao: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        limite: z.number().int().min(1).max(5).default(3),
      }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        // Mesma versão que o orçamento mostra na tela: a mais recente.
        const [versao] = await db
          .select({ id: budgetVersions.id, numero: budgetVersions.versionNumber })
          .from(budgetVersions)
          .where(eq(budgetVersions.projectId, input.projectId))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);

        const planVersionId = await getCurrentPlanVersionId(db, input.projectId);

        const itensDb = versao
          ? await db
              .select({
                id: budgetItems.id,
                code: budgetItems.code,
                wbsCode: wbsNodes.code,
                description: budgetItems.description,
                unit: budgetItems.unit,
                quantity: budgetItems.quantity,
                unitPrice: budgetItems.unitPrice,
                compositionId: budgetItems.compositionId,
                officialPriceItemId: budgetItems.officialPriceItemId,
                source: budgetItems.source,
                isPriceException: budgetItems.isPriceException,
                quantityEvidence: budgetItems.quantityEvidence,
                quantityEvidenceStatus: budgetItems.quantityEvidenceStatus,
              })
              .from(budgetItems)
              .leftJoin(wbsNodes, eq(wbsNodes.id, budgetItems.wbsNodeId))
              .where(eq(budgetItems.budgetVersionId, versao.id))
          : [];

        const atividadesDb = await db
          .select({
            id: scheduleActivities.id,
            wbsCode: scheduleActivities.wbsCode,
            name: scheduleActivities.name,
            unit: scheduleActivities.unit,
            plannedQuantity: scheduleActivities.plannedQuantity,
            budgetItemId: scheduleActivities.budgetItemId,
          })
          .from(scheduleActivities)
          .where(and(
            eq(scheduleActivities.projectId, input.projectId),
            planVersionId == null
              ? isNull(scheduleActivities.versionId)
              : eq(scheduleActivities.versionId, planVersionId),
          ));

        const itens: ItemOrcamento[] = itensDb.map(item => ({
          id: item.id,
          code: item.code ?? "",
          wbsCode: item.wbsCode ?? null,
          description: item.description ?? "",
          unit: item.unit ?? "",
          quantity: Number(item.quantity ?? 0),
          unitPrice: Number(item.unitPrice ?? 0),
          compositionId: item.compositionId ?? null,
          officialPriceItemId: item.officialPriceItemId ?? null,
          source: item.source ?? null,
          isPriceException: item.isPriceException ?? false,
          quantityEvidence: item.quantityEvidence ?? null,
          quantityEvidenceStatus: item.quantityEvidenceStatus ?? null,
        }));

        const atividades: AtividadeConciliacao[] = atividadesDb.map(atividade => ({
          id: atividade.id,
          wbsCode: atividade.wbsCode ?? "",
          name: atividade.name ?? "",
          unit: atividade.unit ?? null,
          plannedQuantity: atividade.plannedQuantity == null ? null : Number(atividade.plannedQuantity),
          budgetItemId: atividade.budgetItemId ?? null,
        }));
        const itemIds = new Set(itens.map(item => item.id));

        return {
          versao: versao ?? null,
          cobertura: resumirCobertura(atividades, itens),
          pendencias: atividades
            .filter(atividade => atividade.budgetItemId == null || !itemIds.has(atividade.budgetItemId))
            .map(atividade => ({
              ...atividade,
              sugestoes: sugerirVinculos(atividade, itens, input.limite),
            })),
        };
      }),
    /**
     * Aplica vínculos escolhidos na tela de conciliação.
     *
     * A quantidade prevista é a da atividade: quando o usuário não informa,
     * assume-se a quantidade inteira do item. É a leitura padrão — a atividade
     * "Pilares" executa os 100 m3 dos pilares — e evita que o vínculo nasça sem
     * peso no EVM.
     */
    aplicarConciliacao: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        vinculos: z.array(z.object({
          activityId: z.number().int().positive(),
          budgetItemId: z.number().int().positive(),
          plannedQuantity: z.number().positive().nullish(),
        })).min(1).max(500),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const [versao] = await db
          .select({ id: budgetVersions.id })
          .from(budgetVersions)
          .where(eq(budgetVersions.projectId, input.projectId))
          .orderBy(desc(budgetVersions.versionNumber))
          .limit(1);
        if (!versao) throw badRequest("Esta obra não tem orçamento para vincular.");

        const currentPlanVersionId = await getCurrentPlanVersionId(db, input.projectId);
        const activityScope = currentPlanVersionId == null
          ? and(eq(scheduleActivities.projectId, input.projectId), isNull(scheduleActivities.versionId))
          : and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, currentPlanVersionId));

        // Um item de OUTRA obra não pode entrar por payload forjado.
        const itens = await db
          .select({ id: budgetItems.id, quantity: budgetItems.quantity })
          .from(budgetItems)
          .where(eq(budgetItems.budgetVersionId, versao.id));
        const porId = new Map(itens.map(item => [item.id, item]));

        const atividades = await db
          .select({ id: scheduleActivities.id, name: scheduleActivities.name })
          .from(scheduleActivities)
          .where(activityScope);
        const atividadesPorId = new Map(atividades.map(atividade => [atividade.id, atividade]));
        if (new Set(input.vinculos.map(vinculo => vinculo.activityId)).size !== input.vinculos.length) {
          throw badRequest("Cada atividade só pode receber um vínculo por aplicação.");
        }
        const preparados = input.vinculos.map(vinculo => {
          const item = porId.get(vinculo.budgetItemId);
          if (!item) throw badRequest("Item de orçamento não pertence a esta obra.");
          if (!atividadesPorId.has(vinculo.activityId)) {
            throw badRequest("Atividade não pertence à versão de trabalho atual desta obra.");
          }
          const quantidade = vinculo.plannedQuantity ?? Number(item.quantity ?? 0);
          return { activityId: vinculo.activityId, budgetItemId: item.id, quantidade };
        });

        return db.transaction(async tx => {
          for (const vinculo of preparados) {
            await tx
              .update(scheduleActivities)
              .set({ budgetItemId: vinculo.budgetItemId, plannedQuantity: vinculo.quantidade.toFixed(3) })
              .where(and(
                eq(scheduleActivities.id, vinculo.activityId),
                eq(scheduleActivities.projectId, input.projectId),
                currentPlanVersionId == null ? isNull(scheduleActivities.versionId) : eq(scheduleActivities.versionId, currentPlanVersionId),
              ));
          }

          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "schedule_budget_linked",
            payload: {
              versaoId: versao.id,
              aplicados: preparados.length,
              vinculos: preparados.map(({ activityId, budgetItemId }) => ({ activityId, budgetItemId })),
              at: new Date().toISOString(),
            },
          });

          return { aplicados: preparados.length };
        });
      }),
    /**
     * Coerencia de engenharia.
     *
     * As validacoes acima checam FORMA (estrutura da EAP, rede, cobertura de
     * custo). Esta checa ENGENHARIA: se a composicao vinculada corresponde ao
     * servico, se a ordem de execucao e construtivamente possivel, se o
     * quantitativo faz sentido para a escala da obra.
     *
     * Motivo concreto: a AURORA TESTE tinha "Drenagem externa" vinculada a um
     * servico de CADASTRO EM MEIO MAGNETICO (plotter, desenhista CAD) a
     * R$ 4.137,19/m — R$ 1,45 milhao, 28% do orcamento. Passou por todas as
     * validacoes de forma porque e um dado valido. So nao e engenharia.
     */
    /**
     * O PLANO AUDITA A SI MESMO (11/12/2026).
     *
     * Sete defeitos que já aconteceram nesta plataforma e só foram descobertos
     * por acidente: unidade fora do vocabulário, lançamento em unidade diferente
     * da atividade (fica fora do avanço), medição acima do planejado, produção
     * sem unidade, relato de prazo duplicado no mesmo dia, pesos fora de 100% e
     * CPM inválido.
     *
     * Somente leitura: aponta o que está inconsistente, não corrige sozinho. A
     * régua está em `shared/integridade-do-plano.ts`, com teste por caso.
     */
    integridade: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { achados: [], total: 0, criticos: 0, resumo: null };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versao = await getCurrentPlanVersion(input.projectId);
        const escopo = versao
          ? eq(scheduleActivities.versionId, versao.id)
          : isNull(scheduleActivities.versionId);

        const [atividades, lancamentos, relatos] = await Promise.all([
          db.select({
            id: scheduleActivities.id,
            wbsCode: scheduleActivities.wbsCode,
            name: scheduleActivities.name,
            unit: scheduleActivities.unit,
            plannedQuantity: scheduleActivities.plannedQuantity,
            physicalWeight: scheduleActivities.physicalWeight,
            physicalWeightApprovedAt: scheduleActivities.physicalWeightApprovedAt,
            exemplo: scheduleActivities.exemplo,
            // CPM: o auditor checa se o resultado derivado existe e é posterior.
            durationDays: scheduleActivities.durationDays,
            cpmCalculatedAt: scheduleActivities.cpmCalculatedAt,
            earlyStart: scheduleActivities.earlyStart,
            earlyFinish: scheduleActivities.earlyFinish,
          }).from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), escopo)),
          db.select({
            activityId: productionEntries.activityId,
            measurementUnit: productionEntries.measurementUnit,
            quantity: productionEntries.quantity,
            status: productionEntries.status,
            exemplo: productionEntries.exemplo,
          }).from(productionEntries).where(eq(productionEntries.projectId, input.projectId)),
          db.select({
            id: activityScheduleUpdates.id,
            activityId: activityScheduleUpdates.activityId,
            positionDate: activityScheduleUpdates.positionDate,
            status: activityScheduleUpdates.status,
            supersedesId: activityScheduleUpdates.supersedesId,
          }).from(activityScheduleUpdates).where(eq(activityScheduleUpdates.projectId, input.projectId)),
        ]);

        // Vigente = não foi invalidado e ninguém o corrigiu (nenhum outro relato
        // aponta para ele em `supersedesId`).
        const corrigidos = new Set(relatos.map(relato => relato.supersedesId).filter((id): id is number => id != null));
        /**
         * SÓ O PLANO EM VIGOR ENTRA NA AUDITORIA.
         *
         * Relato de atividade de versão histórica não muda o que a obra vê hoje:
         * ele é histórico de consulta e a API nem permite invalidá-lo. A primeira
         * rodada acusou dois dias duplicados na obra 35 que eram exatamente isso —
         * achado que o engenheiro não teria como resolver, e por isso ruído.
         */
        const idsEmVigor = new Set(atividades.map(atividade => atividade.id));
        const vigentes = relatos
          .filter(relato => relato.status !== "relato_invalidado" && !corrigidos.has(relato.id))
          .filter(relato => idsEmVigor.has(relato.activityId))
          .map(relato => ({ activityId: relato.activityId, positionDate: relato.positionDate, vigente: true }));

        const auditoria = avaliarIntegridade({
          atividades: atividades.map(atividade => ({
            ...atividade,
            plannedQuantity: atividade.plannedQuantity == null ? null : Number(atividade.plannedQuantity),
            physicalWeight: atividade.physicalWeight == null ? null : Number(atividade.physicalWeight),
          })),
          lancamentos: lancamentos.map(lancamento => ({
            ...lancamento,
            quantity: Number(lancamento.quantity),
          })),
          relatos: vigentes,
          // A MESMA régua que o Gantt e o painel usam para dizer "CPM válido":
          // resultado derivado presente e calculado depois da última alteração.
          cpmValido: atividades.length > 0 && avaliarCpmGantt(atividades.filter(atividade =>
            Number(atividade.exemplo ?? 0) !== 1,
          )).valido,
        });
        return auditoria;
      }),

    validateEngineeringCoherence: protectedProcedure.input(z.object({projectId:z.number().int().positive()})).query(async({ctx,input})=>{
      const db=await getDb();
      if(!db) return {valid:true,issues:[],resumo:RESUMO_COERENCIA_VAZIO};
      await assertAccessibleProject(db,input.projectId,ctx.user.id);
      const versionId=await getCurrentPlanVersionId(db,input.projectId);

      const [projeto]=await db.select().from(projects).where(eq(projects.id,input.projectId)).limit(1);
      if(!projeto) throw notFound("Obra nao encontrada.");

      // Versao de orcamento mais recente da obra.
      const [orcamento]=await db.select({id:budgetVersions.id}).from(budgetVersions)
        .where(eq(budgetVersions.projectId,input.projectId)).orderBy(desc(budgetVersions.versionNumber)).limit(1);

      const itens = orcamento
        ? await db.select({
            code:budgetItems.code, description:budgetItems.description, unit:budgetItems.unit,
            quantity:budgetItems.quantity, unitPrice:budgetItems.unitPrice,
            compositionId:budgetItems.compositionId,
          }).from(budgetItems).where(eq(budgetItems.budgetVersionId,orcamento.id))
        : [];

      // Composicoes citadas + soma dos componentes (coeficiente x snapshot).
      const idsComposicao=[...new Set(itens.map(i=>i.compositionId).filter((x):x is number=>typeof x==="number"))];
      const comps = idsComposicao.length
        ? await db.select({id:serviceCompositions.id,code:serviceCompositions.code,description:serviceCompositions.description,unit:serviceCompositions.unit,status:serviceCompositions.status})
            .from(serviceCompositions).where(inArray(serviceCompositions.id,idsComposicao))
        : [];
      const componentes = idsComposicao.length
        ? await db.select({compositionId:compositionComponents.compositionId,coefficient:compositionComponents.coefficient,unitPriceSnapshot:compositionComponents.unitPriceSnapshot,description:priceItems.description})
            .from(compositionComponents).leftJoin(priceItems,eq(priceItems.id,compositionComponents.priceItemId)).where(inArray(compositionComponents.compositionId,idsComposicao))
        : [];

      const somaPorComp=new Map<number,number>();
      const comPrecoPorComp=new Map<number,number>();
      const totalPorComp=new Map<number,number>();
      const descricoesPorComp=new Map<number,string[]>();
      for(const c of componentes){
        const id=c.compositionId;
        somaPorComp.set(id,(somaPorComp.get(id)??0)+Number(c.coefficient)*Number(c.unitPriceSnapshot));
        totalPorComp.set(id,(totalPorComp.get(id)??0)+1);
        if(Number(c.unitPriceSnapshot)>0) comPrecoPorComp.set(id,(comPrecoPorComp.get(id)??0)+1);
        if(c.description?.trim()) {
          const descricoes=descricoesPorComp.get(id)??[];
          descricoes.push(c.description);
          descricoesPorComp.set(id,descricoes);
        }
      }
      const compPorId=new Map(comps.map(c=>[c.id,c]));

      const atividades = await db.select({
          id:scheduleActivities.id, wbsCode:scheduleActivities.wbsCode, name:scheduleActivities.name,
          durationDays:scheduleActivities.durationDays, unit:scheduleActivities.unit,
          plannedQuantity:scheduleActivities.plannedQuantity,
          earlyStart:scheduleActivities.earlyStart, earlyFinish:scheduleActivities.earlyFinish,
          critical:scheduleActivities.critical,
          // Local da atividade: alimenta a regra 8 (ciclo de pavimento), que
          // sem ele so' enxergava decomposicao pelo quarto segmento do codigo.
          pavimento:scheduleActivities.pavimento,
        }).from(scheduleActivities).where(
          versionId == null
            ? and(eq(scheduleActivities.projectId,input.projectId),isNull(scheduleActivities.versionId))
            : and(eq(scheduleActivities.projectId,input.projectId),eq(scheduleActivities.versionId,versionId))
        );
      const deps = await db.select({successorId:scheduleDependencies.successorId}).from(scheduleDependencies).where(
        versionId == null
          ? and(eq(scheduleDependencies.projectId,input.projectId),isNull(scheduleDependencies.versionId))
          : and(eq(scheduleDependencies.projectId,input.projectId),eq(scheduleDependencies.versionId,versionId))
      );
      const comPredecessor=new Set(deps.map(d=>d.successorId));

      // Pavimentos: SO o que o dado declara.
      //
      // A versao anterior inferia 6 quando tipoDeObra === "edificio". O efeito era
      // perverso: a contagem por subnivel "1.4.N.M" so existe quando HA subnivel, e
      // a regra de superestrutura so roda quando NAO ha. As duas condicoes eram
      // mutuamente exclusivas — ver o dado desligava a regra, e o numero que a
      // mensagem afirmava era sempre fabricado. Agora: se o subnivel existe, a
      // contagem e real; se nao existe, nao afirmamos numero nenhum.
      const pavimentosDeclarados=[...new Set(atividades.map(a=>/^1\.4\.\d+\.(\d+)/.exec(a.wbsCode)?.[1]).filter(Boolean))];
      const pavimentos = pavimentosDeclarados.length > 1 ? pavimentosDeclarados.length : null;

      // Area construida.
      //
      // A verificacao (R6-03) mostrou que usar o MAX de um item de piso esta
      // errado: com 2 pavimentos de 1.200 m2 a area virava 1.200 em vez de 2.400,
      // a obra aparecia 2x mais cara por m2 e a regra acusava de MENOS. Mesmo
      // vicio do numero de pavimentos fabricado.
      //
      // Agora soma as areas de piso de cada NIVEL distinto. Quando a obra nao
      // tem decomposicao por nivel, soma os itens de piso que nao se repetem
      // (contrapiso e revestimento de piso sao o MESMO piso: somar os dois
      // dobraria). Por isso o calculo prefere um tipo so e, se houver niveis,
      // soma por nivel.
      const itensDePiso = atividades.filter(
        a => a.unit && /m2|m²/.test(String(a.unit)) && Number(a.plannedQuantity) > 0 &&
             /contrapis|revestiment.*pis|revestiment.*piso/i.test(a.name)
      );
      const porNivel = new Map<string, number>();
      const semNivel: number[] = [];
      for (const a of itensDePiso) {
        const nivel = /^1\.[\d.]+?\.(\d+)$/.exec(a.wbsCode)?.[1];
        const qtd = Number(a.plannedQuantity);
        if (nivel) porNivel.set(nivel, Math.max(porNivel.get(nivel) ?? 0, qtd));
        else semNivel.push(qtd);
      }
      const somaPorNivel = [...porNivel.values()].reduce((s, v) => s + v, 0);
      const areaConstruida = somaPorNivel > 0
        ? somaPorNivel
        : (semNivel.length ? Math.max(...semNivel) : null);
      const areaConstruidaFonte = areaConstruida == null
        ? null
        : somaPorNivel > 0
          ? "soma das areas de piso por nivel, declaradas nas atividades da obra"
          : "area de piso declarada nas atividades (a obra nao tem decomposicao por nivel)";

      // Colunas numericas vem do driver como string; normaliza para numero|null.
      // NaN nao pode virar parametro: silenciaria a regra em vez de declara-la.
      const numOuNull=(v:unknown):number|null=>{
        if(v==null)return null;
        const n=Number(v);
        return Number.isFinite(n)?n:null;
      };

      return validarCoerenciaEngenharia({
        obra:{
          projectId:input.projectId, nome:projeto.name, tipoDeObra:projeto.tipoDeObra,
          descricao:projeto.descricao, pavimentos, areaConstruida, areaConstruidaFonte,
          cubValor:numOuNull(projeto.cubValor), cubUf:projeto.cubUf, cubMes:projeto.cubMes,
          bdiDeclarado:numOuNull(projeto.bdiDeclarado),
        },
        itens:itens.map(i=>({
          code:i.code, description:i.description, unit:i.unit,
          quantity:Number(i.quantity), unitPrice:Number(i.unitPrice),
          compositionId:i.compositionId,
          compositionCode:i.compositionId?(compPorId.get(i.compositionId)?.code??null):null,
          compositionDescription:i.compositionId?(compPorId.get(i.compositionId)?.description??null):null,
          compositionUnit:i.compositionId?(compPorId.get(i.compositionId)?.unit??null):null,
          somaComponentes:i.compositionId?(somaPorComp.get(i.compositionId)??0):null,
          // Classificacao explicita de custo direto.
          //
          // A verificacao (R6-04) mostrou que este campo era declarado no contrato e
          // NENHUM chamador preenchia — mesmo padrao de campo morto que ja tinha
          // acontecido com compositionUnit. Sem ele, o validador caia no fallback por
          // TEXTO e classificava "Sinalizacao viaria" como nao-custo-direto.
          //
          // O criterio: item que entrega SERVICO DE GESTAO/PROJETO/LICENCA nao e custo
          // direto de construcao. Servico de CAMPO e, mesmo que o nome comece com
          // "sinalizacao".
          custoDireto: !/^1\.1(\.|$)/.test(i.code) && !/administrac|licenc|projeto|as built|comissionament|mobilizac|desmobilizac|documentac/i.test(i.description),
        })),
        composicoes:comps.map(c=>({
          id:c.id, code:c.code, description:c.description, unit:c.unit, status:c.status,
          somaComponentes:somaPorComp.get(c.id)??0,
          componentesComPreco:comPrecoPorComp.get(c.id)??0,
          totalComponentes:totalPorComp.get(c.id)??0,
          componentDescriptions:descricoesPorComp.get(c.id)??[],
        })),
        atividades:atividades.map(a=>({
          id:a.id, wbsCode:a.wbsCode, name:a.name, durationDays:a.durationDays,
          unit:a.unit, plannedQuantity:a.plannedQuantity==null?null:Number(a.plannedQuantity),
          earlyStart:a.earlyStart, earlyFinish:a.earlyFinish, critical:Number(a.critical)===1,
          semPredecessor:!comPredecessor.has(a.id),
          pavimento:a.pavimento,
        })),
      });
    }),
    createResource: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), name: z.string().trim().min(2).max(180), resourceType: z.enum(["mao_de_obra", "equipamento", "material"]), unit: z.string().trim().min(1).max(32), capacityPerDay: z.number().positive().optional(), costPerDay: z.number().nonnegative().optional() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [createdId] = await db.insert(planningResources).values({ projectId: input.projectId, name: input.name, resourceType: input.resourceType, unit: input.unit, capacityPerDay: input.capacityPerDay?.toFixed(3), costPerDay: input.costPerDay?.toFixed(2) }).returning({ id: planningResources.id });
        return { id: createdId.id };
      }),
    activityScheduleUpdates: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), activityId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [activity] = await db
          .select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId })
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.id, input.activityId)))
          .limit(1);
        if (!activity) throw notFound("Atividade não encontrada nesta obra.");

        const [currentPlanId, rows] = await Promise.all([
          getCurrentPlanVersionId(db, input.projectId),
          db.select({
            id: activityScheduleUpdates.id,
            versionId: activityScheduleUpdates.versionId,
            positionDate: activityScheduleUpdates.positionDate,
            status: activityScheduleUpdates.status,
            actualStartDate: activityScheduleUpdates.actualStartDate,
            actualFinishDate: activityScheduleUpdates.actualFinishDate,
            remainingDurationDays: activityScheduleUpdates.remainingDurationDays,
            forecastFinishDate: activityScheduleUpdates.forecastFinishDate,
            note: activityScheduleUpdates.note,
            blockerReason: activityScheduleUpdates.blockerReason,
            evidenceRef: activityScheduleUpdates.evidenceRef,
            supersedesId: activityScheduleUpdates.supersedesId,
            authorUserId: activityScheduleUpdates.authorUserId,
            authorName: users.name,
            createdAt: activityScheduleUpdates.createdAt,
          })
            .from(activityScheduleUpdates)
            .leftJoin(users, eq(activityScheduleUpdates.authorUserId, users.id))
            .where(and(
              eq(activityScheduleUpdates.projectId, input.projectId),
              eq(activityScheduleUpdates.activityId, input.activityId),
            ))
            .orderBy(desc(activityScheduleUpdates.positionDate), desc(activityScheduleUpdates.createdAt), desc(activityScheduleUpdates.id)),
        ]);
        const currentVersionMatches = activity.versionId === currentPlanId;
        const supersededIds = new Set(rows.flatMap(row => row.supersedesId == null ? [] : [row.supersedesId]));
        const current = rows.find(row => !supersededIds.has(row.id) && row.status !== "relato_invalidado") ?? null;
        return {
          canUpdate: currentVersionMatches,
          current,
          history: rows.map(row => ({
            ...row,
            vigente: !supersededIds.has(row.id) && row.status !== "relato_invalidado",
            corrigivel: currentVersionMatches && !supersededIds.has(row.id) && row.status !== "relato_invalidado",
          })),
        };
      }),
    activityScheduleForecast: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const asOf = input.asOf ?? hojeNoBrasil();
        const dataAsOf = new Date(`${asOf}T00:00:00.000Z`);
        if (Number.isNaN(dataAsOf.getTime()) || dataAsOf.toISOString().slice(0, 10) !== asOf) {
          throw badRequest("Informe uma data de corte válida.");
        }
        if (asOf > hojeNoBrasil()) throw badRequest("A data de corte não pode estar no futuro.");

        const [project] = await db.select({ plannedStart: projects.plannedStart })
          .from(projects).where(eq(projects.id, input.projectId)).limit(1);
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        const activityScope = versionId == null
          ? isNull(scheduleActivities.versionId)
          : eq(scheduleActivities.versionId, versionId);
        const dependencyScope = versionId == null
          ? isNull(scheduleDependencies.versionId)
          : eq(scheduleDependencies.versionId, versionId);
        const activities = await db.select({
          id: scheduleActivities.id,
          wbsCode: scheduleActivities.wbsCode,
          name: scheduleActivities.name,
          durationDays: scheduleActivities.durationDays,
          isMilestone: scheduleActivities.isMilestone,
          startOffset: scheduleActivities.startOffset,
          earlyStart: scheduleActivities.earlyStart,
          earlyFinish: scheduleActivities.earlyFinish,
          mustStartOn: scheduleActivities.mustStartOn,
          finishNoLaterThan: scheduleActivities.finishNoLaterThan,
          cpmCalculatedAt: scheduleActivities.cpmCalculatedAt,
          updatedAt: scheduleActivities.updatedAt,
          exemplo: scheduleActivities.exemplo,
        }).from(scheduleActivities).where(and(
          eq(scheduleActivities.projectId, input.projectId),
          activityScope,
          eq(scheduleActivities.exemplo, 0),
        )).orderBy(scheduleActivities.sortOrder);
        const activityIds = activities.map(activity => activity.id);
        const dependencies = activityIds.length
          ? await db.select({ predecessorId: scheduleDependencies.predecessorId, successorId: scheduleDependencies.successorId, type: scheduleDependencies.type, lag: scheduleDependencies.lag })
              .from(scheduleDependencies).where(and(
                eq(scheduleDependencies.projectId, input.projectId),
                dependencyScope,
                inArray(scheduleDependencies.predecessorId, activityIds),
                inArray(scheduleDependencies.successorId, activityIds),
              ))
          : [];
        // Relato de versão anterior conta para a atividade ATUAL do mesmo código,
        // mas só como HERANÇA: relato da versão corrente manda sempre. Sem essa
        // ordem, um "bloqueado" antigo (mesma posição, versão morta) engolia o
        // relato atual e derrubava a previsão.
        const mapaDeIds = await mapaDeIdsPorCodigoDaEap(db, input.projectId, versionId);
        const updateRows = activityIds.length
          ? await db.select({
              id: activityScheduleUpdates.id,
              activityId: activityScheduleUpdates.activityId,
              versionId: activityScheduleUpdates.versionId,
              positionDate: activityScheduleUpdates.positionDate,
              status: activityScheduleUpdates.status,
              actualStartDate: activityScheduleUpdates.actualStartDate,
              actualFinishDate: activityScheduleUpdates.actualFinishDate,
              remainingDurationDays: activityScheduleUpdates.remainingDurationDays,
              forecastFinishDate: activityScheduleUpdates.forecastFinishDate,
              blockerReason: activityScheduleUpdates.blockerReason,
              supersedesId: activityScheduleUpdates.supersedesId,
              createdAt: activityScheduleUpdates.createdAt,
            }).from(activityScheduleUpdates).where(and(
              eq(activityScheduleUpdates.projectId, input.projectId),
              lte(activityScheduleUpdates.positionDate, asOf),
            )).orderBy(desc(activityScheduleUpdates.positionDate), desc(activityScheduleUpdates.createdAt), desc(activityScheduleUpdates.id))
          : [];
        const updatesDaVersao = updateRows
          .map(update => ({ ...update, activityId: mapaDeIds.get(update.activityId) ?? update.activityId }))
          .filter(update => activityIds.includes(update.activityId));
        const ehDaVersaoAtual = (update: { versionId: number | null }) =>
          versionId == null ? update.versionId == null : update.versionId === versionId;
        const supersededIds = new Set(updatesDaVersao.flatMap(update => update.supersedesId == null ? [] : [update.supersedesId]));
        const currentByActivity = new Map<number, typeof updateRows[number]>();
        const definirSeVigente = (update: typeof updateRows[number]) => {
          if (update.status === "relato_invalidado" || supersededIds.has(update.id)) return;
          if (!currentByActivity.has(update.activityId)) currentByActivity.set(update.activityId, update);
        };
        for (const update of updatesDaVersao) if (ehDaVersaoAtual(update)) definirSeVigente(update);
        for (const update of updatesDaVersao) if (!ehDaVersaoAtual(update)) definirSeVigente(update);
        const totalActivities = activities.length;
        const activitiesWithUpdate = currentByActivity.size;
        const activitiesWithoutUpdate = Math.max(0, totalActivities - activitiesWithUpdate);
        const responseBase = {
          projectId: input.projectId,
          versionId,
          asOf,
          totalActivities,
          activitiesWithUpdate,
          activitiesWithoutUpdate,
          plannedFinishOffset: null as number | null,
          plannedFinishDate: null as string | null,
          projectFinishOffset: null as number | null,
          forecastFinishDate: null as string | null,
          activities: [] as ReturnType<typeof calcularPrevisaoDePrazo>["activities"],
          outOfSequenceActivityIds: [] as string[],
          warnings: [] as ReturnType<typeof calcularPrevisaoDePrazo>["warnings"],
          calendarName: null as string | null,
          calendarOrigin: null as string | null,
        };
        if (!project?.plannedStart) {
          return { ...responseBase, available: false, unavailableReason: "Defina a data inicial planejada da obra na aba Escopo para converter o CPM em datas civis." };
        }
        if (totalActivities === 0) {
          return { ...responseBase, available: false, unavailableReason: "Cadastre atividades executáveis na versão atual antes de projetar o término." };
        }
        const cpmIncomplete = activities.find(activity => cpmResultadoAusente(activity));
        if (cpmIncomplete) {
          return {
            ...responseBase,
            available: false,
            unavailableReason: `Recalcule o CPM da versão atual; ${cpmIncomplete.wbsCode ?? cpmIncomplete.name} está sem resultado atual.`,
          };
        }

        const plannedStartIso = localIso(project.plannedStart);
        const plannedFinishOffset = Math.max(0, ...activities.map(activity => Number(activity.earlyFinish)));
        const horizonOffset = plannedFinishOffset + activities.reduce((sum, activity) => sum + Number(activity.durationDays), 0);
        const anosLimite = activities.flatMap(activity => [
          activity.mustStartOn?.getFullYear(),
          activity.finishNoLaterThan?.getFullYear(),
        ]).filter((year): year is number => year != null);
        const anosDePrevisao = updateRows
          .map(update => update.forecastFinishDate ? Number(update.forecastFinishDate.slice(0, 4)) : null)
          .filter((year): year is number => year != null);
        const anoFim = Math.min(2102, Math.max(
          project.plannedStart.getFullYear() + Math.ceil(horizonOffset / 245) + 1,
          Number(asOf.slice(0, 4)),
          ...anosLimite,
          ...anosDePrevisao,
        ));
        const carregado = await carregarCalendarioDoPeriodo(db, input.projectId, project.plannedStart.getFullYear(), anoFim);
        const calendario = carregado.calendar;
        const inicioCivil = dateAt(calendario, plannedStartIso, 0);
        const primeiroDiaAposCorte = nextWorkingDay(calendario, asOf);
        const cutoffOffset = Math.max(0, calendarIndexOf(calendario, inicioCivil, primeiroDiaAposCorte));
        const plannedFinishDate = dateAt(calendario, inicioCivil, Math.max(0, plannedFinishOffset - 1));
        const activityById = new Map(activities.map(activity => [activity.id, activity]));
        const updates = [...currentByActivity.values()].map(update => {
          const activity = activityById.get(update.activityId)!;
          const actualStartOffset = update.actualStartDate == null
            ? null
            : Math.max(0, calendarIndexOf(calendario, inicioCivil, update.actualStartDate));
          const actualFinishOffset = update.actualFinishDate == null
            ? null
            : Math.max(0, calendarIndexOf(calendario, inicioCivil, update.actualFinishDate) +
              (isWorkingDay(calendario, isoToLocalDate(update.actualFinishDate)) ? 1 : 0));
          let forecastRemainingDays: number | null = null;
          if (update.forecastFinishDate != null) {
            const finishOffset = calendarIndexOf(calendario, inicioCivil, update.forecastFinishDate) +
              (isWorkingDay(calendario, isoToLocalDate(update.forecastFinishDate)) ? 1 : 0);
            const startOffset = update.status === "em_andamento" ||
              (update.status === "bloqueada" && update.actualStartDate != null)
              ? cutoffOffset
              : Math.max(cutoffOffset, Number(activity.earlyStart));
            forecastRemainingDays = finishOffset - startOffset;
          }
          return {
            activityId: String(update.activityId),
            status: update.status as (typeof ACTIVITY_SCHEDULE_STATUSES)[number],
            actualStartOffset,
            actualFinishOffset,
            remainingDurationDays: update.remainingDurationDays,
            forecastRemainingDays,
            forecastFinishDate: update.forecastFinishDate,
            blockerReason: update.blockerReason,
          };
        });
        const previsao = calcularPrevisaoDePrazo({
          cutoffOffset,
          activities: activities.map(activity => ({
            id: String(activity.id),
            name: activity.name,
            duration: activity.isMilestone ? 0 : activity.durationDays,
            isMilestone: activity.isMilestone,
            startOffsetDay: Number(activity.earlyStart),
            mustStartOn: activity.mustStartOn
              ? calendarIndexOf(calendario, inicioCivil, localIso(new Date(activity.mustStartOn)))
              : undefined,
            finishNoLaterThan: activity.finishNoLaterThan
              ? calendarIndexOf(calendario, inicioCivil, localIso(new Date(activity.finishNoLaterThan)))
              : undefined,
          })),
          dependencies: dependencies.map(dependency => ({
            predecessorId: String(dependency.predecessorId),
            successorId: String(dependency.successorId),
            type: dependency.type,
            lag: dependency.lag,
          })),
          updates,
        });
        return {
          ...responseBase,
          plannedFinishOffset,
          plannedFinishDate,
          projectFinishOffset: previsao.projectFinishOffset,
          forecastFinishDate: previsao.projectFinishOffset == null
            ? null
            : dateAt(calendario, inicioCivil, Math.max(0, previsao.projectFinishOffset - 1)),
          activities: previsao.activities,
          outOfSequenceActivityIds: previsao.outOfSequenceActivityIds,
          warnings: previsao.warnings,
          calendarName: carregado.nome,
          calendarOrigin: carregado.origem,
          available: previsao.unavailableReason == null,
          unavailableReason: previsao.unavailableReason,
        };
      }),
    activityScheduleStatusSummary: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        const scope = versionId == null
          ? isNull(scheduleActivities.versionId)
          : eq(scheduleActivities.versionId, versionId);
        const activities = await db.select({ id: scheduleActivities.id, exemplo: scheduleActivities.exemplo })
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), scope, eq(scheduleActivities.exemplo, 0)));
        const activityIds = activities.map(activity => activity.id);
        const updates = activityIds.length
          ? await db.select({
              id: activityScheduleUpdates.id,
              activityId: activityScheduleUpdates.activityId,
              versionId: activityScheduleUpdates.versionId,
              positionDate: activityScheduleUpdates.positionDate,
              status: activityScheduleUpdates.status,
              actualStartDate: activityScheduleUpdates.actualStartDate,
              actualFinishDate: activityScheduleUpdates.actualFinishDate,
              remainingDurationDays: activityScheduleUpdates.remainingDurationDays,
              forecastFinishDate: activityScheduleUpdates.forecastFinishDate,
              blockerReason: activityScheduleUpdates.blockerReason,
              supersedesId: activityScheduleUpdates.supersedesId,
              createdAt: activityScheduleUpdates.createdAt,
            }).from(activityScheduleUpdates).where(and(
              eq(activityScheduleUpdates.projectId, input.projectId),
            )).orderBy(desc(activityScheduleUpdates.positionDate), desc(activityScheduleUpdates.createdAt), desc(activityScheduleUpdates.id))
          : [];
        // Relato de versão anterior vale para a atividade atual do mesmo código,
        // mas como HERANÇA: o relato da versão corrente tem prioridade.
        const mapaDeIdsDoResumo = versionId === null ? new Map<number, number>() : await mapaDeIdsPorCodigoDaEap(db, input.projectId, versionId);
        const updatesDaVersao = updates
          .map(update => ({ ...update, activityId: mapaDeIdsDoResumo.get(update.activityId) ?? update.activityId }))
          .filter(update => activityIds.includes(update.activityId));
        const daVersaoCorrente = updatesDaVersao.filter(update =>
          versionId == null ? update.versionId == null : update.versionId === versionId);
        const herdados = updatesDaVersao.filter(update => !daVersaoCorrente.includes(update));
        const supersededIds = new Set(updatesDaVersao.flatMap(update => update.supersedesId == null ? [] : [update.supersedesId]));
        const currentByActivity = new Map<number, typeof updates[number]>();
        const definirSeVigente = (update: typeof updates[number]) => {
          if (update.status === "relato_invalidado" || supersededIds.has(update.id)) return;
          if (!currentByActivity.has(update.activityId)) currentByActivity.set(update.activityId, update);
        };
        for (const update of daVersaoCorrente) definirSeVigente(update);
        for (const update of herdados) definirSeVigente(update);
        const statusCounts = { nao_iniciada: 0, em_andamento: 0, concluida: 0, bloqueada: 0 };
        for (const update of currentByActivity.values()) {
          if (update.status in statusCounts) statusCounts[update.status as keyof typeof statusCounts] += 1;
        }
        const latest = [...currentByActivity.values()].sort((a, b) =>
          b.positionDate.localeCompare(a.positionDate) || b.createdAt.getTime() - a.createdAt.getTime()
        )[0] ?? null;
        const asOf = input.asOf ?? hojeNoBrasil();
        return {
          projectId: input.projectId,
          versionId,
          totalActivities: activities.length,
          activitiesWithUpdate: currentByActivity.size,
          activitiesWithoutUpdate: Math.max(0, activities.length - currentByActivity.size),
          statusCounts,
          overdueCount: [...currentByActivity.values()].filter(update =>
            update.status !== "concluida" && update.forecastFinishDate != null && update.forecastFinishDate < asOf
          ).length,
          currentStates: [...currentByActivity.values()].map(update => ({
            activityId: update.activityId,
            status: update.status,
            positionDate: update.positionDate,
            actualStartDate: update.actualStartDate,
            actualFinishDate: update.actualFinishDate,
            forecastFinishDate: update.forecastFinishDate,
            remainingDurationDays: update.remainingDurationDays,
            blockerReason: update.blockerReason,
          })),
          lastPositionDate: latest?.positionDate ?? null,
          lastRecordedAt: latest?.createdAt ?? null,
        };
      }),
    registerActivityScheduleUpdate: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        activityId: z.number().int().positive(),
        positionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        status: z.enum(ACTIVITY_SCHEDULE_STATUSES),
        actualStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        actualFinishDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        remainingDurationDays: z.number().int().positive().nullable().optional(),
        forecastFinishDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        note: z.string().trim().max(4000).nullable().optional(),
        blockerReason: z.string().trim().max(2000).nullable().optional(),
        evidenceRef: z.string().trim().max(500).nullable().optional(),
        correctsUpdateId: z.number().int().positive().nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const erroValidacao = validarAtualizacaoDePrazo(input);
        if (erroValidacao) throw badRequest(erroValidacao);
        if (input.positionDate > hojeNoBrasil()) {
          throw badRequest("A data de posição não pode estar no futuro.");
        }

        const [activity] = await db
          .select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId })
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.id, input.activityId)))
          .limit(1);
        if (!activity) throw notFound("Atividade não encontrada nesta obra.");
        const currentVersionId = await getCurrentPlanVersionId(db, input.projectId);
        if (activity.versionId !== currentVersionId) {
          throw conflict("Atualizações de prazo só podem ser registradas na versão operacional atual; versões substituídas ficam somente para consulta.");
        }
        if (currentVersionId != null) {
          const [version] = await db.select({ status: projectPlanVersions.status })
            .from(projectPlanVersions)
            .where(and(eq(projectPlanVersions.id, currentVersionId), eq(projectPlanVersions.projectId, input.projectId)))
            .limit(1);
          if (!version || version.status === "superseded") {
            throw conflict("A versão do plano foi substituída e está somente para consulta.");
          }
        }

        const created = await db.transaction(async tx => {
          if (input.correctsUpdateId != null) {
            const [original] = await tx.select({ id: activityScheduleUpdates.id })
              .from(activityScheduleUpdates)
              .where(and(
                eq(activityScheduleUpdates.id, input.correctsUpdateId),
                eq(activityScheduleUpdates.projectId, input.projectId),
                eq(activityScheduleUpdates.activityId, input.activityId),
                currentVersionId == null
                  ? isNull(activityScheduleUpdates.versionId)
                  : eq(activityScheduleUpdates.versionId, currentVersionId),
              ))
              .limit(1);
            if (!original) throw badRequest("O registro a corrigir não pertence à atividade e versão atuais.");
            const [alreadyCorrected] = await tx.select({ id: activityScheduleUpdates.id })
              .from(activityScheduleUpdates)
              .where(eq(activityScheduleUpdates.supersedesId, input.correctsUpdateId))
              .limit(1);
            if (alreadyCorrected) throw conflict("Este registro já foi corrigido. Corrija a versão vigente para manter o histórico linear.");
          }
          const [row] = await tx.insert(activityScheduleUpdates).values({
            projectId: input.projectId,
            activityId: input.activityId,
            versionId: currentVersionId,
            positionDate: input.positionDate,
            status: input.status,
            actualStartDate: input.actualStartDate ?? null,
            actualFinishDate: input.actualFinishDate ?? null,
            remainingDurationDays: input.remainingDurationDays ?? null,
            forecastFinishDate: input.forecastFinishDate ?? null,
            note: input.note || null,
            blockerReason: input.blockerReason || null,
            evidenceRef: input.evidenceRef || null,
            supersedesId: input.correctsUpdateId ?? null,
            authorUserId: ctx.user.id,
          }).returning({ id: activityScheduleUpdates.id });
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: input.correctsUpdateId == null ? "activity_schedule_updated" : "activity_schedule_update_corrected",
            payload: {
              activityId: input.activityId,
              versionId: currentVersionId,
              updateId: row.id,
              correctsUpdateId: input.correctsUpdateId ?? null,
              positionDate: input.positionDate,
              status: input.status,
              at: new Date().toISOString(),
            },
          });
          return row;
        });
        return { id: created.id, recorded: true as const };
      }),
    invalidateActivityScheduleUpdate: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        activityId: z.number().int().positive(),
        updateId: z.number().int().positive(),
        reason: z.string().trim().min(12).max(2000),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [activity] = await db
          .select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId })
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.id, input.activityId)))
          .limit(1);
        if (!activity) throw notFound("Atividade não encontrada nesta obra.");
        const currentVersionId = await getCurrentPlanVersionId(db, input.projectId);
        if (activity.versionId !== currentVersionId) {
          throw conflict("Relatos de versões substituídas ficam somente para consulta.");
        }
        if (currentVersionId != null) {
          const [version] = await db.select({ status: projectPlanVersions.status })
            .from(projectPlanVersions)
            .where(and(eq(projectPlanVersions.id, currentVersionId), eq(projectPlanVersions.projectId, input.projectId)))
            .limit(1);
          if (!version || version.status === "superseded") {
            throw conflict("A versão do plano foi substituída e está somente para consulta.");
          }
        }

        const invalidation = await db.transaction(async tx => {
          const [original] = await tx.select({ id: activityScheduleUpdates.id, status: activityScheduleUpdates.status })
            .from(activityScheduleUpdates)
            .where(and(
              eq(activityScheduleUpdates.id, input.updateId),
              eq(activityScheduleUpdates.projectId, input.projectId),
              eq(activityScheduleUpdates.activityId, input.activityId),
              currentVersionId == null
                ? isNull(activityScheduleUpdates.versionId)
                : eq(activityScheduleUpdates.versionId, currentVersionId),
            ))
            .limit(1);
          if (!original) throw badRequest("O relato a invalidar não pertence à atividade e versão atuais.");
          if (original.status === "relato_invalidado") throw conflict("Este evento de invalidação não é um relato de andamento.");
          const [alreadySuperseded] = await tx.select({ id: activityScheduleUpdates.id })
            .from(activityScheduleUpdates)
            .where(eq(activityScheduleUpdates.supersedesId, input.updateId))
            .limit(1);
          if (alreadySuperseded) throw conflict("Somente o relato vigente pode ser invalidado.");

          const [row] = await tx.insert(activityScheduleUpdates).values({
            projectId: input.projectId,
            activityId: input.activityId,
            versionId: currentVersionId,
            positionDate: hojeNoBrasil(),
            status: "relato_invalidado",
            note: input.reason,
            supersedesId: input.updateId,
            authorUserId: ctx.user.id,
          }).returning({ id: activityScheduleUpdates.id });
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "activity_schedule_update_invalidated",
            payload: {
              activityId: input.activityId,
              versionId: currentVersionId,
              updateId: row.id,
              invalidatedUpdateId: input.updateId,
              reason: input.reason,
              at: new Date().toISOString(),
            },
          });
          return row;
        });
        return { id: invalidation.id, invalidated: true as const };
      }),
    createActivity: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), wbsCode: z.string().trim().min(1).max(32), name: z.string().trim().min(2).max(220), phase: z.string().trim().min(2).max(80), startOffset: z.number().int().min(0), plannedQuantity: z.number().positive().optional(), productivity: z.number().positive().optional(), durationDays: z.number().int().positive().optional(), budgetItemId: z.number().int().positive().optional() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const approved = await requireApprovedEapVersion(db, input.projectId);
        const [approvedNode] = await db
          .select({ id: wbsNodes.id, code: wbsNodes.code, nodeType: wbsNodes.nodeType })
          .from(wbsNodes)
          .where(
            and(
              eq(wbsNodes.projectId, input.projectId),
              eq(wbsNodes.versionId, approved.id),
              eq(wbsNodes.code, input.wbsCode)
            )
          )
          .limit(1);
        if (!approvedNode) throw badRequest("O código informado não corresponde à EAP aprovada desta obra.");
        if (approvedNode.nodeType !== "entrega" && approvedNode.nodeType !== "pacote") {
          throw badRequest("A atividade deve partir de uma folha terminal da EAP.");
        }
        let durationDays: number;
        try {
          durationDays = resolveActivityDuration({
            durationDays: input.durationDays,
            plannedQuantity: input.plannedQuantity,
            productivity: input.productivity,
          });
        } catch (error) {
          throw badRequest(error instanceof Error ? error.message : "Duração inválida para a atividade.");
        }
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id);
        const [writableNode] = await db
          .select({ id: wbsNodes.id, sortOrder: wbsNodes.sortOrder })
          .from(wbsNodes)
          .where(
            and(
              eq(wbsNodes.projectId, input.projectId),
              eq(wbsNodes.versionId, writable.id),
              eq(wbsNodes.code, input.wbsCode)
            )
          )
          .limit(1);
        if (!writableNode) throw badRequest("Não foi possível preparar a versão de trabalho da EAP para a atividade.");
        const externalId = `ACT-${input.projectId}-${randomUUID()}`;
        const sortOrder = writableNode.sortOrder * 1000 + writableNode.id;
        const result = await db.transaction(async tx => {
          const [createdId] = await tx.insert(scheduleActivities).values({
            projectId: input.projectId,
            wbsNodeId: writableNode.id,
            externalId,
            wbsCode: input.wbsCode,
            eapRef: input.wbsCode,
            name: input.name,
            phase: input.phase,
            startOffset: input.startOffset,
            durationDays,
            plannedQuantity: input.plannedQuantity?.toFixed(3),
            productivity: input.productivity?.toFixed(3),
            budgetItemId: input.budgetItemId,
            sortOrder,
            versionId: writable.id,
          }).returning({ id: scheduleActivities.id });
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "activity_created",
            payload: {
              activityId: createdId.id,
              externalId,
              wbsNodeId: writableNode.id,
              eapRef: input.wbsCode,
              wbsCode: input.wbsCode,
              name: input.name,
              phase: input.phase,
              startOffset: input.startOffset,
              durationDays,
              durationSource: input.durationDays != null ? "explicit" : "derived",
              plannedQuantity: input.plannedQuantity ?? null,
              productivity: input.productivity ?? null,
              budgetItemId: input.budgetItemId ?? null,
              planVersionId: writable.id,
              createdAt: new Date().toISOString(),
            },
          });
          return createdId.id;
        });
        return { id: result, externalId, wbsNodeId: writableNode.id, eapRef: input.wbsCode, durationDays, planVersionId: writable.id };
      }),
    generateFromEap: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const [approvedVersion] = await db.select().from(projectPlanVersions)
          .where(and(eq(projectPlanVersions.projectId, input.projectId), eq(projectPlanVersions.status, "approved")))
          .orderBy(desc(projectPlanVersions.versionNumber)).limit(1);
        // A prévia acompanha a EAP exibida ao engenheiro. Se uma versão de
        // trabalho foi aberta apenas para atividades, sua EAP continua igual à
        // aprovada e pode originar novas atividades. Uma EAP alterada aguarda
        // aprovação antes de qualquer gravação.
        const sourceVersion = currentVersion ?? approvedVersion;
        if (!sourceVersion) throw badRequest("Crie uma EAP antes de gerar a prévia de atividades.");
        const sourceApproved = sourceVersion.status === "approved";
        const activityVersionScope = currentVersion
          ? eq(scheduleActivities.versionId, currentVersion.id)
          : isNull(scheduleActivities.versionId);
        const allNodes = await db.select().from(wbsNodes).where(and(eq(wbsNodes.projectId,input.projectId),eq(wbsNodes.versionId,sourceVersion.id))).orderBy(wbsNodes.sortOrder,wbsNodes.id);
        const approvedNodes = approvedVersion && !sourceApproved
          ? await db.select().from(wbsNodes).where(and(eq(wbsNodes.projectId,input.projectId),eq(wbsNodes.versionId,approvedVersion.id)))
          : allNodes;
        const canCreateFromApprovedEap = Boolean(approvedVersion && (sourceApproved || sameEapContent(allNodes, approvedNodes)));
        if (canCreateFromApprovedEap) await requireApprovedEapVersion(db, input.projectId);
        const approvedNodeByCode = new Map(approvedNodes.map(node => [node.code, node]));
        const parentIds = new Set(allNodes.map(node=>node.parentId).filter((id): id is number=>id != null));
        const nodes = allNodes.filter(node=>!parentIds.has(node.id) && isTerminalEapNode(node.nodeType));
        const existing = await db.select({wbsCode:scheduleActivities.wbsCode}).from(scheduleActivities).where(and(eq(scheduleActivities.projectId,input.projectId),activityVersionScope));
        const existingCodes = new Set(existing.map(row=>row.wbsCode));
        // Nome do nó pai por código: é o que a proposta mostra como frente.
        const nomePorCodigo = new Map(allNodes.map(item => [item.code, item.name]));
        const nomeDaEtapaPorCodigo = (node: { code: string; parentId: number | null }) => {
          const doPai = allNodes.find(item => item.id === node.parentId)?.name?.trim();
          if (doPai) return doPai;
          const codigoDaEtapa = node.code.split(".").slice(0, 2).join(".");
          return nomePorCodigo.get(codigoDaEtapa)?.trim() || null;
        };
        const pending = nodes.filter(node=>!existingCodes.has(node.code)).map(node=>{
          const quantidade = node.plannedQuantity == null ? null : Number(node.plannedQuantity);
          // Planta e planilha entregam QUANTIDADE; o cronograma precisa de
          // DURAÇÃO. Três origens, nesta ordem de autoridade:
          // 1. prazo lido no documento da obra (planilha, memorial);
          // 2. índice provisório de produtividade por serviço;
          // 3. nada — a linha fica em branco e diz por quê.
          const prazoDoDocumento = node.plannedDurationDays != null && Number(node.plannedDurationDays) > 0
            ? Math.max(1, Math.round(Number(node.plannedDurationDays)))
            : null;
          const indice = prazoDoDocumento == null ? produtividadeProvisoriaDoServico(node.name, node.unit) : null;
          const duracao = prazoDoDocumento ?? (indice ? duracaoProvisoria(quantidade, indice.porDia) : null);
          const notaIndice = prazoDoDocumento != null
            ? ` Duração lida no documento da obra: ${prazoDoDocumento} dia(s).`
            : indice && duracao != null
              ? ` Duração provisória: ${duracao} dia(s) para ${quantidade} ${indice.unidade} a ${indice.porDia} ${indice.unidade}/dia por equipe (${indice.faixa} — ${indice.referencia})`
              : indice == null
                ? " Sem índice de produtividade para este serviço: informe a duração."
                : " Sem quantidade medida: informe a duração.";
          return {
            eapNodeId:canCreateFromApprovedEap ? approvedNodeByCode.get(node.code)?.id ?? node.id : node.id,
            wbsCode:node.code,
            name:node.name,
            // Frente/disciplina é o NOME da etapa que contém o serviço. Antes
            // vinha o código da EAP ("1.1"), que o engenheiro lê como número de
            // item, não como frente de trabalho.
            phase:nomeDaEtapaPorCodigo(node),
            requiresDecompositionReview:true,
            duration:duracao,
            // Sem quantidade não há conta: mostrar "6 pt/dia" numa linha que não
            // tem duração sugerida faria parecer que o cálculo foi feito.
            productivity:indice && duracao != null ? indice.porDia : null,
            productivityProvisional:Boolean(indice && duracao != null),
            durationSource:prazoDoDocumento != null ? "documento" as const : indice && duracao != null ? "indice_provisorio" as const : null,
            plannedQuantity:quantidade,
            unit:node.unit,
            location:node.location??null,
            rationale:"Proposta inicial derivada da folha EAP; o engenheiro deve confirmar se o pacote representa uma única atividade ou se precisa ser decomposto em múltiplas atividades." + notaIndice
          };
        });
        return {
          created:0,
          skipped:nodes.length-pending.length,
          pending:pending.length,
          versionId:currentVersion?.id ?? null,
          versionNumber:currentVersion?.versionNumber ?? null,
          sourceVersionId:sourceVersion.id,
          sourceVersionNumber:sourceVersion.versionNumber,
          sourceApproved,
          canCreateFromApprovedEap,
          sourceApprovedVersionId:canCreateFromApprovedEap?approvedVersion?.id ?? null:null,
          proposal:pending,
          message:pending.length
            ? canCreateFromApprovedEap
              ? "Proposta de atividades criada para revisão do engenheiro; nenhuma atividade foi persistida."
              : "A EAP em elaboração tem folhas sem atividade. Revise a proposta; a criação depende da aprovação desta EAP."
            : "Todas as folhas da EAP exibida possuem ao menos uma atividade nesta versão; nenhuma nova proposta foi criada."
        };
      }),
    createDependency: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), predecessorId: z.number().int().positive(), successorId: z.number().int().positive(), type: z.enum(["FS", "SS", "FF", "SF"]).default("FS"), lag: z.number().int().default(0) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        if (input.predecessorId === input.successorId) throw badRequest("Uma atividade não pode depender dela mesma.");
        const rows = await db
          .select({
            id: scheduleActivities.id,
            versionId: scheduleActivities.versionId,
            wbsCode: scheduleActivities.wbsCode,
          })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              inArray(scheduleActivities.id, [input.predecessorId, input.successorId])
            )
          );
        if (rows.length !== 2) throw forbidden("As duas atividades precisam pertencer à obra.");
        const versions = new Set(rows.map(row => row.versionId));
        if (versions.size !== 1 || rows.some(row => row.versionId == null)) {
          throw conflict("As duas atividades precisam pertencer à mesma versão de trabalho.");
        }
        const [version] = await db
          .select({ status: projectPlanVersions.status })
          .from(projectPlanVersions)
          .where(
            and(
              eq(projectPlanVersions.id, rows[0].versionId!),
              eq(projectPlanVersions.projectId, input.projectId)
            )
          )
          .limit(1);
        /**
         * Dependência é COMPROMISSO de prazo: muda a rede, então vive numa
         * versão de trabalho. Quando a versão corrente está aprovada, o sistema
         * abre a versão de trabalho sozinho e resolve as duas pontas pelo CÓDIGO
         * da EAP — o engenheiro não precisa saber que ela existe, e a versão
         * aprovada (com a baseline) continua congelada.
         */
        let versaoDaEdicao = rows[0].versionId!;
        let predecessorId = input.predecessorId;
        let successorId = input.successorId;
        let versaoDeTrabalho: number | null = null;
        if (!version || !["draft", "proposed"].includes(version.status)) {
          const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id);
          const codigos = rows.map(row => row.wbsCode);
          const novas = await db
            .select({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode })
            .from(scheduleActivities)
            .where(and(
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.versionId, writable.id),
              inArray(scheduleActivities.wbsCode, codigos),
            ));
          const idPorCodigo = new Map(novas.map(item => [item.wbsCode, item.id]));
          const predecessor = idPorCodigo.get(rows.find(row => row.id === input.predecessorId)!.wbsCode);
          const successor = idPorCodigo.get(rows.find(row => row.id === input.successorId)!.wbsCode);
          if (!predecessor || !successor) {
            throw conflict(`A versão de trabalho v${writable.versionNumber} não tem as duas atividades por código da EAP. Recarregue a tela.`);
          }
          predecessorId = predecessor;
          successorId = successor;
          versaoDaEdicao = writable.id;
          versaoDeTrabalho = writable.versionNumber;
        }
        const writable = { id: versaoDaEdicao, versionNumber: versaoDeTrabalho ?? 0, status: (version?.status ?? "draft") as "draft" | "proposed" };
        const activities = await db
          .select()
          .from(scheduleActivities)
          .where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.versionId, writable.id)));
        const selected = activities.filter(activity => [predecessorId, successorId].includes(activity.id));
        if (selected.some(activity => Number(activity.durationDays) < 1)) {
          throw badRequest("Todas as atividades da rede precisam ter duração válida antes de criar dependências.");
        }
        const current = await db
          .select()
          .from(scheduleDependencies)
          .where(and(eq(scheduleDependencies.projectId, input.projectId), eq(scheduleDependencies.versionId, writable.id)));
        const duplicate = current.some(item =>
          item.predecessorId === predecessorId &&
          item.successorId === successorId &&
          item.type === input.type &&
          Number(item.lag ?? 0) === input.lag
        );
        if (duplicate) throw conflict("Esta dependência já existe na versão de trabalho.");
        const candidate = {
          id: "candidate",
          projectId: input.projectId,
          externalId: null,
          predecessorId: String(predecessorId),
          successorId: String(successorId),
          type: input.type,
          lag: input.lag,
        };
        const validation = validateDependencies(activities, [
          ...current,
          candidate,
        ], { allowIncomplete: true });
        if (!validation.valid) {
          throw badRequest(validation.issues.find(issue => issue.severity === "error")?.message ?? "A dependência criaria uma rede inválida.");
        }
        const [createdId] = await db.insert(scheduleDependencies).values({ projectId: input.projectId, predecessorId, successorId, type: input.type, lag: input.lag, versionId: writable.id }).returning({ id: scheduleDependencies.id });
        await markCpmStaleForVersion(db, input.projectId, writable.id);
        const warning = validation.issues.find(issue => issue.code === "disconnected_network")?.message ?? null;
        return {
          id: createdId.id,
          warning,
          versaoDeTrabalhoAberta: versaoDeTrabalho,
          motivo: versaoDeTrabalho
            ? `Dependência é compromisso de prazo: a versão de trabalho v${versaoDeTrabalho} foi aberta e a versão aprovada anterior continua congelada para comparação.`
            : "Dependência registrada na versão de trabalho já aberta.",
        };
      }),
    deleteDependency: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), dependencyId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        if (versionId == null) throw conflict("Não há versão de trabalho ativa para editar dependências.");
        const [version] = await db
          .select({ status: projectPlanVersions.status })
          .from(projectPlanVersions)
          .where(and(eq(projectPlanVersions.id, versionId), eq(projectPlanVersions.projectId, input.projectId)))
          .limit(1);
        let versaoDaRemocao = versionId;
        let dependencyId = input.dependencyId;
        let versaoDeTrabalho: number | null = null;
        // Remover vínculo também é mudança de compromisso: na versão aprovada a
        // versão de trabalho é aberta automaticamente. O vínculo é reencontrado
        // lá pelos CÓDIGOS das duas pontas, porque o fork recria as dependências
        // com ids novos.
        if (!version || !["draft", "proposed"].includes(version.status)) {
          const [original] = await db
            .select({
              predecessorId: scheduleDependencies.predecessorId,
              successorId: scheduleDependencies.successorId,
              type: scheduleDependencies.type,
              lag: scheduleDependencies.lag,
            })
            .from(scheduleDependencies)
            .where(and(
              eq(scheduleDependencies.id, input.dependencyId),
              eq(scheduleDependencies.projectId, input.projectId),
            ));
          if (!original) throw notFound("Dependência não encontrada nesta obra.");
          const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id);
          const pontas = await db
            .select({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode, versionId: scheduleActivities.versionId })
            .from(scheduleActivities)
            .where(and(
              eq(scheduleActivities.projectId, input.projectId),
              inArray(scheduleActivities.id, [original.predecessorId, original.successorId]),
            ));
          const codigoDe = (id: number) => pontas.find(item => item.id === id)?.wbsCode ?? null;
          const novasPontas = await db
            .select({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode })
            .from(scheduleActivities)
            .where(and(
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.versionId, writable.id),
              inArray(scheduleActivities.wbsCode, [codigoDe(original.predecessorId), codigoDe(original.successorId)].filter((codigo): codigo is string => codigo != null)),
            ));
          const idPorCodigo = new Map(novasPontas.map(item => [item.wbsCode, item.id]));
          const predecessor = idPorCodigo.get(codigoDe(original.predecessorId) ?? "");
          const successor = idPorCodigo.get(codigoDe(original.successorId) ?? "");
          const [equivalente] = predecessor && successor
            ? await db.select({ id: scheduleDependencies.id }).from(scheduleDependencies).where(and(
                eq(scheduleDependencies.projectId, input.projectId),
                eq(scheduleDependencies.versionId, writable.id),
                eq(scheduleDependencies.predecessorId, predecessor),
                eq(scheduleDependencies.successorId, successor),
                eq(scheduleDependencies.type, original.type),
                eq(scheduleDependencies.lag, original.lag),
              )).limit(1)
            : [];
          if (!equivalente) {
            return {
              deleted: false as const,
              versaoDeTrabalhoAberta: writable.versionNumber,
              dependency: null,
              motivo: `A versão de trabalho v${writable.versionNumber} foi aberta, mas o vínculo equivalente não existe nela. Recarregue a tela e remova na versão de trabalho.`,
            };
          }
          versaoDaRemocao = writable.id;
          dependencyId = equivalente.id;
          versaoDeTrabalho = writable.versionNumber;
        }
        const result = await db.transaction(async tx => {
          const [removed] = await tx
            .delete(scheduleDependencies)
            .where(and(
              eq(scheduleDependencies.id, dependencyId),
              eq(scheduleDependencies.projectId, input.projectId),
              eq(scheduleDependencies.versionId, versaoDaRemocao),
            ))
            .returning({
              id: scheduleDependencies.id,
              predecessorId: scheduleDependencies.predecessorId,
              successorId: scheduleDependencies.successorId,
              type: scheduleDependencies.type,
              lag: scheduleDependencies.lag,
            });
          if (!removed) throw notFound("Dependência não encontrada na versão de trabalho desta obra.");
          await tx.insert(projectAuditEvents).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "schedule_dependency_removed",
            payload: {
              dependencyId: removed.id,
              predecessorId: removed.predecessorId,
              successorId: removed.successorId,
              type: removed.type,
              lag: removed.lag,
              versionId: versaoDaRemocao,
              at: new Date().toISOString(),
            },
          });
          return removed;
        });
        await markCpmStaleForVersion(db, input.projectId, versaoDaRemocao);
        return {
          deleted: true as const,
          dependency: result,
          versaoDeTrabalhoAberta: versaoDeTrabalho,
          motivo: versaoDeTrabalho
            ? `Remover dependência é mudança de compromisso: a versão de trabalho v${versaoDeTrabalho} foi aberta e o vínculo foi removido nela. A versão aprovada e a baseline continuam congeladas.`
            : "Dependência removida da versão de trabalho aberta.",
        };
      }),
    createDependencies: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          dependencies: z.array(
            z.object({
              predecessorId: z.number().int().positive(),
              successorId: z.number().int().positive(),
              type: z.enum(["FS", "SS", "FF", "SF"]).default("FS"),
              lag: z.number().int().default(0),
            })
          ).min(1).max(5000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        for (const dependency of input.dependencies) {
          if (dependency.predecessorId === dependency.successorId)
            throw badRequest("Uma atividade não pode depender dela mesma.");
        }
        const ids = Array.from(
          new Set(input.dependencies.flatMap(item => [item.predecessorId, item.successorId]))
        );
        const found = await db
          .select({ id: scheduleActivities.id })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              inArray(scheduleActivities.id, ids)
            )
          );
        if (found.length !== ids.length)
          throw forbidden("Uma ou mais atividades não pertencem à obra.");
        const foundWithVersions = await db
          .select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              inArray(scheduleActivities.id, ids)
            )
          );
        const versions = new Set(foundWithVersions.map(row => row.versionId));
        if (
          versions.size !== 1 ||
          foundWithVersions.some(row => row.versionId == null)
        ) {
          throw conflict("Todas as atividades da rede precisam pertencer à mesma versão de trabalho.");
        }
        const [version] = await db
          .select({ status: projectPlanVersions.status })
          .from(projectPlanVersions)
          .where(
            and(
              eq(projectPlanVersions.id, foundWithVersions[0].versionId!),
              eq(projectPlanVersions.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!version || !["draft", "proposed"].includes(version.status)) {
          throw conflict("A versão aprovada/histórica está congelada. Crie uma versão de trabalho antes de criar dependências.");
        }
        const writable = { id: foundWithVersions[0].versionId!, versionNumber: 0, status: version.status as "draft" | "proposed" };
        // O caminho de par único valida a rede inteira antes de gravar; este
        // caminho em lote não validava nada além de auto-dependência e
        // pertencimento à versão. Era por aqui que uma rede fragmentada entrava
        // sem erro: 5.000 dependências gravadas de uma vez, nenhuma verificação
        // de ciclo, referência cruzada ou conectividade. A validação roda sobre
        // a rede JÁ EXISTENTE + o lote novo, porque é a rede resultante que tem
        // que ser conexa — validar só o lote novo não diria nada sobre o todo.
        const existingDependencies = await db
          .select()
          .from(scheduleDependencies)
          .where(
            and(
              eq(scheduleDependencies.projectId, input.projectId),
              eq(scheduleDependencies.versionId, writable.id)
            )
          );
        const networkActivities = await db
          .select()
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.versionId, writable.id)
            )
          );
        const batchValidation = validateDependencies(networkActivities as ScheduleEvidenceActivity[], [
          ...existingDependencies,
          ...input.dependencies.map((item, index) => ({
            id: `batch-${index}`,
            projectId: input.projectId,
            externalId: null,
            predecessorId: item.predecessorId,
            successorId: item.successorId,
            type: item.type,
            lag: item.lag,
          })),
        ] as ScheduleEvidenceDependency[]);
        if (!batchValidation.valid) {
          const blocking = batchValidation.issues.find(issue => issue.severity === "error");
          throw badRequest(blocking?.message ?? "O lote criaria uma rede de dependências inválida.");
        }
        await db.insert(scheduleDependencies).values(
          input.dependencies.map(item => ({
            projectId: input.projectId,
            predecessorId: item.predecessorId,
            successorId: item.successorId,
            type: item.type,
            lag: item.lag,
            versionId: writable.id,
          }))
        );
        await markCpmStaleForVersion(db, input.projectId, writable.id);
        return { created: input.dependencies.length };
      }),
    updateActivities: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          updates: z.array(
            z.object({
              activityId: z.number().int().positive(),
              name: z.string().trim().min(2).max(220).optional(),
              phase: z.string().trim().min(2).max(80).optional(),
              startOffset: z.number().int().min(0).optional(),
              durationDays: z.number().int().positive().optional(),
              plannedQuantity: z.number().positive().optional(),
              productivity: z.number().positive().optional(),
              progress: z.number().int().min(0).max(100).optional(),
              status: z.enum(["Não iniciado", "Em andamento", "Concluído", "Em risco"]).optional(),
            })
          ).min(1).max(2000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const activityIds = input.updates.map(item => item.activityId);
        const found = await db
          .select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              inArray(scheduleActivities.id, activityIds)
            )
          );
        if (found.length !== new Set(activityIds).size)
          throw forbidden("Uma ou mais atividades não pertencem à obra.");
        const versionIds = [...new Set(found.map(row => row.versionId))];
        if (versionIds.length !== 1 || versionIds[0] == null)
          throw conflict("As atividades precisam pertencer a uma única versão de trabalho.");
        const [version] = await db
          .select({ id: projectPlanVersions.id, status: projectPlanVersions.status })
          .from(projectPlanVersions)
          .where(and(eq(projectPlanVersions.id, versionIds[0]), eq(projectPlanVersions.projectId, input.projectId)))
          .limit(1);
        if (!version || !["draft", "proposed"].includes(version.status))
          throw conflict("A versão aprovada/histórica está congelada. Crie uma versão de trabalho antes de editar.");
        await db.transaction(async tx => {
          for (const item of input.updates) {
            const patch: Record<string, unknown> = {
              // Preserve the last CPM timestamp for auditability; the updatedAt
              // trigger makes that result stale until the network is recalculated.
              critical: 0,
              earlyStart: null,
              earlyFinish: null,
              lateStart: null,
              lateFinish: null,
              totalFloat: null,
              freeFloat: null,
            };
            if (item.name !== undefined) patch.name = item.name;
            if (item.phase !== undefined) patch.phase = item.phase;
            if (item.startOffset !== undefined) patch.startOffset = item.startOffset;
            if (item.durationDays !== undefined) patch.durationDays = item.durationDays;
            if (item.plannedQuantity !== undefined)
              patch.plannedQuantity = item.plannedQuantity.toFixed(3);
            if (item.productivity !== undefined)
              patch.productivity = item.productivity.toFixed(3);
            if (item.progress !== undefined) patch.progress = item.progress;
            if (item.status !== undefined) patch.status = item.status;

            await tx
              .update(scheduleActivities)
              .set(patch)
              .where(
                and(
                  eq(scheduleActivities.projectId, input.projectId),
                  eq(scheduleActivities.versionId, versionIds[0]!),
                  eq(scheduleActivities.id, item.activityId)
                )
              );
          }
        });
        await markCpmStaleForVersion(db, input.projectId, versionIds[0]!);
        return { updated: input.updates.length };
      }),
    allocateResource: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), activityId: z.number().int().positive(), resourceId: z.number().int().positive(), quantity: z.number().positive().default(1), productivity: z.number().positive().optional() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [activity] = await db.select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId }).from(scheduleActivities).where(and(eq(scheduleActivities.id, input.activityId), eq(scheduleActivities.projectId, input.projectId))).limit(1);
        const [resource] = await db.select({ id: planningResources.id }).from(planningResources).where(and(eq(planningResources.id, input.resourceId), eq(planningResources.projectId, input.projectId))).limit(1);
        if (!activity || !resource) throw forbidden("Atividade ou recurso não pertence à obra.");
        if (activity.versionId == null) throw conflict("A atividade está sem versão de plano.");
        const [activityVersion] = await db.select({ status: projectPlanVersions.status }).from(projectPlanVersions).where(and(eq(projectPlanVersions.id, activity.versionId), eq(projectPlanVersions.projectId, input.projectId))).limit(1);
        if (!activityVersion || !["draft", "proposed"].includes(activityVersion.status)) throw conflict("A versão aprovada/histórica está congelada. Crie uma versão de trabalho antes de alocar recursos.");
        const [createdId] = await db.insert(activityResourceAllocations).values({ activityId: input.activityId, resourceId: input.resourceId, quantity: input.quantity.toFixed(3), productivity: input.productivity?.toFixed(3) }).returning({ id: activityResourceAllocations.id });
        return { id: createdId.id };
      }),
    allocateResources: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          resourceId: z.number().int().positive(),
          allocations: z.array(
            z.object({
              activityId: z.number().int().positive(),
              quantity: z.number().positive().default(1),
              productivity: z.number().positive().optional(),
            })
          ).min(1).max(5000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [resource] = await db
          .select({ id: planningResources.id })
          .from(planningResources)
          .where(
            and(
              eq(planningResources.id, input.resourceId),
              eq(planningResources.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!resource) throw forbidden("Recurso não pertence à obra.");
        const activityIds = Array.from(new Set(input.allocations.map(item => item.activityId)));
        const validActivities = await db
          .select({ id: scheduleActivities.id, versionId: scheduleActivities.versionId })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              inArray(scheduleActivities.id, activityIds)
            )
          );
        if (validActivities.length !== activityIds.length)
          throw forbidden("Uma ou mais atividades não pertencem à obra.");
        const versionIds = [...new Set(validActivities.map(activity => activity.versionId))];
        if (versionIds.length !== 1 || versionIds[0] == null)
          throw conflict("As atividades precisam pertencer a uma única versão de trabalho.");
        const [activityVersion] = await db.select({ status: projectPlanVersions.status }).from(projectPlanVersions).where(and(eq(projectPlanVersions.id, versionIds[0]), eq(projectPlanVersions.projectId, input.projectId))).limit(1);
        if (!activityVersion || !["draft", "proposed"].includes(activityVersion.status))
          throw conflict("A versão aprovada/histórica está congelada. Crie uma versão de trabalho antes de alocar recursos.");
        await db
          .insert(activityResourceAllocations)
          .values(
            input.allocations.map(item => ({
              activityId: item.activityId,
              resourceId: input.resourceId,
              quantity: item.quantity.toFixed(3),
              productivity: item.productivity?.toFixed(3) ?? null,
            }))
          )
          .onConflictDoUpdate({
            target: [activityResourceAllocations.activityId, activityResourceAllocations.resourceId],
            set: {
              quantity: sql`excluded.quantity`,
              productivity: sql`excluded.productivity`,
            },
          });
        return { created: input.allocations.length };
      }),
    evm: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), asOf: z.coerce.date().optional() }))
      .query(async ({ ctx, input }) => {
        // O EVM é um cálculo puro (`construction/evm.ts`) alimentado por uma
        // leitura (`construction/evm-dados.ts`). Nada da aritmética mora aqui:
        // o corpo deste procedure tinha cerca de cem linhas e continha os
        // defeitos A2–A5, que só foram achados quando o cálculo ganhou teste.
        //
        // Duas coisas este procedure ainda decide:
        //   1. `available` — o cliente distingue "sem banco" de "sem baseline",
        //      e os dois estados têm telas diferentes.
        //   2. `asOf` — a data de referência é passada adiante, não recalculada,
        //      para PV e EV nascerem do MESMO instante.
        const asOf = input.asOf ?? new Date();
        const semBanco = {
          available: false as const,
          asOf,
          baselineStatus: "pendente" as const,
          baselineVersionId: null,
          bac: 0,
          scopeBac: 0,
          outOfScopeItems: 0,
          outOfScopeValue: 0,
          pv: 0,
          ev: 0,
          ac: null as number | null,
          acOutOfScope: 0,
          acUnallocated: 0,
          acTotal: 0,
          costCoveragePct: 0,
          costEntryCount: 0,
          custoPlanejadoDoExecutado: 0,
          spi: null as number | null,
          cpi: null as number | null,
          tcpi: null as number | null,
          sv: 0,
          cv: null as number | null,
          eac: null as number | null,
          vac: null as number | null,
          etc: null as number | null,
          plannedPct: 0,
          actualPct: 0,
          acLinked: false,
          costSource: "sem_custo" as const,
          note: "Banco de dados não configurado.",
        };
        const db = await getDb();
        if (!db) return semBanco;
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db
          .select({ plannedStart: projects.plannedStart })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        if (!project?.plannedStart) {
          return {
            ...semBanco,
            note: "Defina o início planejado da obra para calcular o Valor Ganho por período.",
          };
        }
        const currentPlanVersionId = await getCurrentPlanVersionId(db, input.projectId);
        const dados = await coletarDadosEvms(
          db,
          input.projectId,
          asOf,
          currentPlanVersionId
        );
        const resultado = computeEvm({
          asOfIso: dados.asOfIso,
          plannedStartIso: dados.plannedStartIso,
          calendar: dados.calendar,
          baseline: dados.baseline,
          items: dados.items,
          activities: dados.activities,
          actualByActivity: dados.actualByActivity,
          costByActivity: dados.costByActivity,
          costByItem: dados.costByItem,
          costUnallocated: dados.costUnallocated,
          costEntryCount: dados.costEntryCount,
        });
        return { available: true as const, asOf: dados.asOf, ...resultado };
      }),

    /*
     * CUSTO REAL — a fonte do AC.
     *
     * O EVM calculava AC como `quantidade executada × preço unitário`, que é
     * exatamente o EV. Resultado: CPI ≡ 1,000 e nenhum estouro de custo podia
     * aparecer. Estas três rotas são o que permite ao AC ser dinheiro gasto.
     *
     * O lançamento aponta para a atividade (caso ideal, porque dá para comparar
     * custo com avanço) ou para o item de orçamento (nota de material que
     * atende várias atividades). Nenhum dos dois = custo da obra (mobilização);
     * fica fora do CPI e é reportado.
     */
    custos: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          asOf: z.coerce.date().optional(),
          incluirCancelados: z.boolean().default(false),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db)
          return {
            available: false as const,
            itens: [],
            note: "Banco de dados não configurado.",
          };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const filtros = [eq(costEntries.projectId, input.projectId)];
        if (input.asOf) filtros.push(lte(costEntries.competenceDate, input.asOf));
        if (!input.incluirCancelados) filtros.push(ne(costEntries.status, "cancelado"));

        const linhas = await db
          .select({
            id: costEntries.id,
            activityId: costEntries.activityId,
            budgetItemId: costEntries.budgetItemId,
            competenceDate: costEntries.competenceDate,
            amount: costEntries.amount,
            category: costEntries.category,
            supplier: costEntries.supplier,
            document: costEntries.document,
            notes: costEntries.notes,
            status: costEntries.status,
            wbsCode: scheduleActivities.wbsCode,
            activityName: scheduleActivities.name,
            itemDescription: budgetItems.description,
          })
          .from(costEntries)
          .leftJoin(
            scheduleActivities,
            eq(scheduleActivities.id, costEntries.activityId)
          )
          .leftJoin(budgetItems, eq(budgetItems.id, costEntries.budgetItemId))
          .where(and(...filtros))
          .orderBy(desc(costEntries.competenceDate), desc(costEntries.id))
          .limit(500);

        return { available: true as const, itens: linhas, note: null };
      }),

    registrarCusto: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          activityId: z.number().int().positive().nullish(),
          budgetItemId: z.number().int().positive().nullish(),
          competenceDate: z.coerce.date(),
          amount: z.number().positive().max(1_000_000_000),
          category: z
            .enum([
              "material",
              "mao_de_obra",
              "equipamento",
              "servico",
              "administrativo",
              "outro",
            ])
            .default("material"),
          supplier: z.string().trim().max(160).nullish(),
          document: z.string().trim().max(64).nullish(),
          notes: z.string().trim().max(2000).nullish(),
          status: z.enum(["rascunho", "confirmado"]).default("confirmado"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        // Falha de infraestrutura continua 500 (ver `server/_core/errors.ts`).
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        // Vínculo cruzado entre obras é o erro mais fácil de cometer e o mais
        // difícil de perceber: o custo apareceria no EVM de outra obra.
        if (input.activityId != null) {
          const [atividade] = await db
            .select({ id: scheduleActivities.id })
            .from(scheduleActivities)
            .where(
              and(
                eq(scheduleActivities.id, input.activityId),
                eq(scheduleActivities.projectId, input.projectId)
              )
            )
            .limit(1);
          if (!atividade)
            throw badRequest("Atividade não pertence a esta obra.");
        }

        if (input.budgetItemId != null) {
          const [item] = await db
            .select({ id: budgetItems.id })
            .from(budgetItems)
            .innerJoin(
              budgetVersions,
              eq(budgetVersions.id, budgetItems.budgetVersionId)
            )
            .where(
              and(
                eq(budgetItems.id, input.budgetItemId),
                eq(budgetVersions.projectId, input.projectId)
              )
            )
            .limit(1);
          if (!item)
            throw badRequest("Item de orçamento não pertence a esta obra.");
        }

        const [criado] = await db
          .insert(costEntries)
          .values({
            projectId: input.projectId,
            activityId: input.activityId ?? null,
            budgetItemId: input.budgetItemId ?? null,
            competenceDate: input.competenceDate,
            amount: input.amount.toFixed(2),
            category: input.category,
            supplier: input.supplier ?? null,
            document: input.document ?? null,
            notes: input.notes ?? null,
            status: input.status,
            createdBy: ctx.user.id,
          })
          .returning({ id: costEntries.id });

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "cost_entry_created",
          payload: {
            costEntryId: criado.id,
            amount: input.amount,
            category: input.category,
            activityId: input.activityId ?? null,
            budgetItemId: input.budgetItemId ?? null,
            at: new Date().toISOString(),
          },
        });

        return { id: criado.id };
      }),

    /**
     * Estorno, não exclusão: o lançamento errado continua visível com o status
     * `cancelado` e sai do AC a partir daí. Apagar a linha destruiria o rastro
     * de que ele existiu — e é justamente isso que uma auditoria de custo
     * precisa.
     */
    cancelarCusto: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          costEntryId: z.number().int().positive(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        // Falha de infraestrutura continua 500 (ver `server/_core/errors.ts`).
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const [linha] = await db
          .update(costEntries)
          .set({ status: "cancelado", updatedAt: new Date() })
          .where(
            and(
              eq(costEntries.id, input.costEntryId),
              eq(costEntries.projectId, input.projectId)
            )
          )
          .returning({ id: costEntries.id });
        if (!linha) throw notFound("Lançamento de custo não encontrado.");

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "cost_entry_cancelled",
          payload: {
            costEntryId: input.costEntryId,
            at: new Date().toISOString(),
          },
        });

        return { ok: true as const };
      }),

    /*
     * LOOKAHEAD DE 4 SEMANAS + PPC (Last Planner).
     *
     * O EVM diz se a obra está indo bem; o lookahead diz o que fazer segunda de
     * manhã. São perguntas diferentes e por isso são telas diferentes:
     *
     *   - `lookahead` (leitura) monta as 4 semanas, marca o que está pronto
     *     (sem restrição aberta) e calcula o PPC das semanas já avaliadas;
     *   - `restricoes` / `criarRestricao` / `removerRestricao` controlam o que
     *     trava a frente;
     *   - `salvarCompromisso` / `avaliarCompromisso` registram o que foi
     *     assumido e o que aconteceu.
     *
     * A conta mora em `construction/lookahead.ts` (puro, testado). Aqui só
     * ficam validação de vínculo com a obra, data e auditoria.
     *
     * Todas as datas trafegam como `YYYY-MM-DD` e são convertidas para meia-noite
     * UTC. Texto, não `Date`: `new Date("2026-10-19")` é UTC, mas
     * `new Date("2026-10-19T00:00:00")` é local — misturar os dois muda a semana
     * de lugar dependendo de quem chama.
     */
    lookahead: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          semanaBase: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD.")
            .optional(),
          hoje: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD.")
            .optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        // O navegador manda `hoje` no fuso do usuário. Se não mandar, usa o
        // fuso de Brasília — no Render o servidor é UTC, três horas à frente.
        const hojeIso = input.hoje ?? hojeNoBrasil();
        const semanaBaseIso = input.semanaBase ?? hojeIso;

        const db = await getDb();
        if (!db) {
          return {
            available: false as const,
            note: "Banco de dados não configurado.",
            restricoes: [],
            atividadesSemData: 0,
            ...computeLookahead({
              atividades: [],
              compromissos: [],
              semanaBaseIso,
              hojeIso,
            }),
          };
        }
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const [project] = await db
          .select({ plannedStart: projects.plannedStart })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        if (!project?.plannedStart) {
          return {
            available: false as const,
            note: "Defina o início planejado da obra para converter as durações em datas do lookahead.",
            restricoes: [],
            atividadesSemData: 0,
            ...computeLookahead({ atividades: [], compromissos: [], semanaBaseIso, hojeIso }),
          };
        }
        const currentPlanVersionId = await getCurrentPlanVersionId(db, input.projectId);
        const dados = await coletarDadosLookahead(
          db,
          input.projectId,
          semanaBaseIso,
          hojeIso,
          currentPlanVersionId
        );

        return {
          available: true as const,
          note: null,
          ...computeLookahead(dados.input),
          restricoes: dados.restricoesAbertas,
          atividadesSemData: dados.atividadesSemData,
        };
      }),

    fechamentoSemana: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          semanaBase: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD."),
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { fechada: false as const, closing: null };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const semanaBase = segundaFeira(input.semanaBase);
        const eventos = await db
          .select({
            id: projectAuditEvents.id,
            payload: projectAuditEvents.payload,
            createdAt: projectAuditEvents.createdAt,
            userId: projectAuditEvents.userId,
          })
          .from(projectAuditEvents)
          .where(
            and(
              eq(projectAuditEvents.projectId, input.projectId),
              eq(projectAuditEvents.action, "weekly_closing"),
            ),
          )
          .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id))
          .limit(20);
        const evento = eventos.find(item => {
          const payload = item.payload as { weekStart?: string } | null;
          return payload?.weekStart === semanaBase;
        });
        if (!evento) return { fechada: false as const, closing: null };
        return {
          fechada: true as const,
          closing: {
            id: evento.id,
            weekStart: semanaBase,
            resumo: (evento.payload as { resumo?: unknown }).resumo ?? evento.payload,
            fechadoEm: evento.createdAt,
            por: evento.userId,
          },
        };
      }),

    fecharSemana: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          semanaBase: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD."),
          confirmarPendentes: z.boolean().default(false),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db
          .select({ plannedStart: projects.plannedStart })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        if (!project?.plannedStart) {
          throw badRequest("Defina o início planejado da obra para usar o lookahead.");
        }
        const semanaBase = segundaFeira(input.semanaBase);
        const hojeIso = hojeNoBrasil();
        const currentPlanVersionId = await getCurrentPlanVersionId(db, input.projectId);
        const dados = await coletarDadosLookahead(
          db,
          input.projectId,
          semanaBase,
          hojeIso,
          currentPlanVersionId,
        );
        const lookahead = computeLookahead(dados.input);
        const semana = lookahead.semanas.find(item => item.inicio === semanaBase);
        if (!semana) throw badRequest("Semana não encontrada no lookahead.");
        if (semana.situacao === "futura") {
          throw badRequest("Só é possível fechar a semana corrente ou já encerrada.");
        }

        const eventos = await db
          .select({
            id: projectAuditEvents.id,
            payload: projectAuditEvents.payload,
            createdAt: projectAuditEvents.createdAt,
            userId: projectAuditEvents.userId,
          })
          .from(projectAuditEvents)
          .where(
            and(
              eq(projectAuditEvents.projectId, input.projectId),
              eq(projectAuditEvents.action, "weekly_closing"),
            ),
          )
          .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id))
          .limit(20);
        const existente = eventos.find(item => {
          const payload = item.payload as { weekStart?: string } | null;
          return payload?.weekStart === semanaBase;
        });
        if (existente) {
          return {
            jaFechada: true as const,
            closing: {
              id: existente.id,
              weekStart: semanaBase,
              resumo: (existente.payload as { resumo?: unknown }).resumo ?? existente.payload,
              fechadoEm: existente.createdAt,
              por: existente.userId,
            },
          };
        }

        if ((semana.pendentes > 0 || semana.bloqueadas > 0) && !input.confirmarPendentes) {
          throw badRequest(
            `A semana tem ${semana.pendentes} compromisso(s) pendente(s) e ${semana.bloqueadas} atividade(s) bloqueada(s). Confirme para fechar com ressalva.`,
          );
        }

        const atividadePorId = new Map(semana.atividades.map(item => [item.id, item]));
        const resumo = {
          compromissos: semana.compromissos.length,
          concluidos: semana.concluidos,
          naoConcluidos: semana.naoConcluidos,
          pendentes: semana.pendentes,
          ppc: semana.ppc,
          ppcQuantidade: semana.ppcQuantidade,
          bloqueadas: semana.bloqueadas,
          causas: semana.causas,
          acoes: semana.compromissos
            .filter(item => item.status === "nao_concluido")
            .map(item => {
              const atividade = atividadePorId.get(item.activityId);
              return {
                id: item.id,
                activityId: item.activityId,
                wbsCode: atividade?.wbsCode ?? "",
                activityName: atividade?.name ?? `Atividade ${item.activityId}`,
                reason: item.reason,
                plannedQuantity: item.plannedQuantity,
                executedQuantity: item.executedQuantity,
                teamName: item.teamName,
                frontName: item.frontName,
              };
            }),
        };
        const payload = {
          weekStart: semanaBase,
          weekEnd: semana.fim,
          situacao: semana.situacao,
          resumo,
          at: new Date().toISOString(),
        };
        const [evento] = await db
          .insert(projectAuditEvents)
          .values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "weekly_closing",
            payload,
          })
          .returning({ id: projectAuditEvents.id });
        if (!evento) throw badRequest("Não foi possível registrar o fechamento.");
        return {
          jaFechada: false as const,
          closing: {
            id: evento.id,
            weekStart: semanaBase,
            resumo: payload.resumo,
            fechadoEm: new Date(),
            por: ctx.user.id,
          },
        };
      }),

    /**
     * Replanejamento a partir de não cumprimento. A sugestão é um evento de
     * auditoria append-only: não há tabela de estados mutável, não há edição
     * silenciosa e a aplicação é a aprovação. O histórico continua no log.
     *
     * Regra de ouro: compromisso avaliado não volta para planejado. O que sai
     * de um não cumprimento é uma nova previsão (nova semana/quantidade), uma
     * restrição ou uma mudança de plano com reavaliação — nunca sobrescrever
     * o resultado já medido. Quantidade só atende compromisso ainda `planejado`.
     */
    sugerirReplanejamento: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          proposalId: z.string().uuid(),
          tipo: z.enum(TIPOS_REPLANEJAMENTO),
          commitmentId: z.number().int().positive().optional(),
          activityId: z.number().int().positive().optional(),
          proposta: z.record(z.string(), z.unknown()),
          motivo: z.string().trim().min(3).max(400),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const existente = await db
          .select({
            id: projectAuditEvents.id,
            payload: projectAuditEvents.payload,
            createdAt: projectAuditEvents.createdAt,
          })
          .from(projectAuditEvents)
          .where(
            and(
              eq(projectAuditEvents.projectId, input.projectId),
              eq(projectAuditEvents.action, "replanning_suggested"),
              sql`${projectAuditEvents.payload}->>'proposalId' = ${input.proposalId}`
            )
          )
          .orderBy(desc(projectAuditEvents.id))
          .limit(1);
        if (existente[0]) {
          const payload = existente[0].payload as {
            impacto?: unknown;
            motivo?: string;
          };
          return {
            proposalId: input.proposalId,
            status: "sugerida" as const,
            impacto: payload.impacto ?? null,
            motivo: payload.motivo ?? null,
            auditId: existente[0].id,
          };
        }

        const contexto = await carregarContextoReplanejamento(
          db,
          input.projectId,
          input.commitmentId,
          input.activityId
        );
        const proposta = normalizarPropostaReplanejamento(
          input.tipo,
          input.proposta,
          contexto.commitment,
          contexto.activity
        );
        if (proposta.tipo === "nova_previsao") {
          const semanaAtual = segundaFeira(hojeNoBrasil());
          if (proposta.semanaAlvo < semanaAtual) {
            throw badRequest("A nova previsão não pode ficar na semana passada.");
          }
        }
        const impacto = await preverReplanejamento(
          db,
          input.projectId,
          contexto,
          proposta
        );
        const [evento] = await db
          .insert(projectAuditEvents)
          .values({
            projectId: input.projectId,
            userId: ctx.user.id,
            action: "replanning_suggested",
            payload: {
              proposalId: input.proposalId,
              tipo: input.tipo,
              commitmentId: input.commitmentId ?? null,
              activityId: contexto.activity?.id ?? null,
              base: baseReplanejamento(contexto),
              proposta,
              impacto,
              motivo: input.motivo,
              status: "sugerida",
              at: new Date().toISOString(),
            },
          })
          .returning({ id: projectAuditEvents.id });
        if (!evento) throw badRequest("Não foi possível registrar a sugestão.");
        return {
          proposalId: input.proposalId,
          status: "sugerida" as const,
          impacto,
          motivo: input.motivo,
          auditId: evento.id,
        };
      }),

    aplicarReplanejamento: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          proposalId: z.string().uuid(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const eventos = await db
          .select({
            id: projectAuditEvents.id,
            action: projectAuditEvents.action,
            payload: projectAuditEvents.payload,
            createdAt: projectAuditEvents.createdAt,
          })
          .from(projectAuditEvents)
          .where(
            and(
              eq(projectAuditEvents.projectId, input.projectId),
              inArray(projectAuditEvents.action, [
                "replanning_suggested",
                "replanning_applied",
                "replanning_rejected",
              ]),
              sql`${projectAuditEvents.payload}->>'proposalId' = ${input.proposalId}`
            )
          )
          .orderBy(desc(projectAuditEvents.id))
          .limit(20);
        const sugerida = eventos.find(item => item.action === "replanning_suggested");
        const aplicada = eventos.find(item => item.action === "replanning_applied");
        const rejeitada = eventos.find(item => item.action === "replanning_rejected");
        if (!sugerida) throw notFound("Sugestão de replanejamento não encontrada.");
        if (aplicada) {
          const payload = aplicada.payload as { appliedAt?: string | Date };
          return {
            jaAplicada: true as const,
            proposalId: input.proposalId,
            status: "aplicada" as const,
            aplicadoEm: payload.appliedAt ?? aplicada.createdAt,
          };
        }
        if (rejeitada) {
          throw conflict("Sugestão rejeitada. Gere uma nova proposta para replanejar.");
        }

        const proposta = sugerida.payload as {
          tipo: TipoReplanejamento;
          base: ReturnType<typeof baseReplanejamento>;
          proposta: PropostaReplanejamentoNormalizada;
          commitmentId: number | null;
          activityId: number | null;
        };
        const tipo = proposta.tipo;
        const base = proposta.base;
        const commitmentBase = base.commitment;
        const activityBase = base.activity;
        if (!commitmentBase || !activityBase) {
          throw badRequest("Sugestão de replanejamento sem compromisso ou atividade.");
        }
        const atual = proposta.proposta;
        const propostaNova = atual as Extract<
          PropostaReplanejamentoNormalizada,
          { tipo: "nova_previsao" }
        >;
        const propostaQuantidade = atual as Extract<
          PropostaReplanejamentoNormalizada,
          { tipo: "quantidade" }
        >;
        const propostaRestricao = atual as Extract<
          PropostaReplanejamentoNormalizada,
          { tipo: "restricao" }
        >;
        const propostaDuracao = atual as Extract<
          PropostaReplanejamentoNormalizada,
          { tipo: "duracao" }
        >;
        const propostaReordenacao = atual as Extract<
          PropostaReplanejamentoNormalizada,
          { tipo: "reordenacao" }
        >;
        const currentVersionId = await getCurrentPlanVersionId(db, input.projectId);

        const resultado = await db.transaction(async tx => {
          type CompromissoAtual = {
            id: number;
            activityId: number;
            weekStart: Date;
            plannedQuantity: string | null;
            executedQuantity: string | null;
            status: "planejado" | "concluido" | "nao_concluido" | "cancelado";
            reason: string | null;
            teamId: number | null;
            frontId: number | null;
            responsible: string | null;
          };
          type AtividadeAtual = {
            id: number;
            wbsCode: string | null;
            name: string;
            durationDays: number | null;
            startOffset: number | null;
            earlyStart: number | null;
            earlyFinish: number | null;
            plannedQuantity: string | null;
            exemplo: number | null;
          };
          let commitAtual: CompromissoAtual | null = null;
          let activityAtual: AtividadeAtual | null = null;
          if (proposta.commitmentId != null) {
            const [linha] = await tx
              .select({
                id: weeklyCommitments.id,
                status: weeklyCommitments.status,
                plannedQuantity: weeklyCommitments.plannedQuantity,
                activityId: weeklyCommitments.activityId,
              })
              .from(weeklyCommitments)
              .where(
                and(
                  eq(weeklyCommitments.id, proposta.commitmentId),
                  eq(weeklyCommitments.projectId, input.projectId)
                )
              )
              .limit(1);
            commitAtual = linha
              ? {
                  id: linha.id,
                  activityId: linha.activityId,
                  weekStart: new Date(),
                  plannedQuantity: linha.plannedQuantity,
                  executedQuantity: null,
                  status: linha.status,
                  reason: null,
                  teamId: null,
                  frontId: null,
                  responsible: null,
                }
              : null;
          }
          if (proposta.activityId != null) {
            const [linha] = await tx
              .select({
                id: scheduleActivities.id,
                durationDays: scheduleActivities.durationDays,
                startOffset: scheduleActivities.startOffset,
                plannedQuantity: scheduleActivities.plannedQuantity,
              })
              .from(scheduleActivities)
              .where(
                and(
                  eq(scheduleActivities.id, proposta.activityId),
                  eq(scheduleActivities.projectId, input.projectId)
                )
              )
              .limit(1);
            activityAtual = linha
              ? {
                  id: linha.id,
                  wbsCode: null,
                  name: "",
                  durationDays: linha.durationDays,
                  startOffset: linha.startOffset,
                  earlyStart: null,
                  earlyFinish: null,
                  plannedQuantity: linha.plannedQuantity,
                  exemplo: null,
                }
              : null;
          }

          let depois: Record<string, unknown>;

          if (tipo === "nova_previsao") {
            if (!base.commitment) throw badRequest("Sugestão sem compromisso de origem.");
            const weekStart = new Date(`${(atual as Extract<PropostaReplanejamentoNormalizada, { tipo: "nova_previsao" }>).semanaAlvo}T00:00:00Z`);
            const [existente] = await tx
              .select({ id: weeklyCommitments.id })
              .from(weeklyCommitments)
              .where(
                and(
                  eq(weeklyCommitments.activityId, base.commitment.activityId),
                  eq(weeklyCommitments.weekStart, weekStart),
                  base.commitment.teamId == null
                    ? isNull(weeklyCommitments.teamId)
                    : eq(weeklyCommitments.teamId, base.commitment.teamId),
                  base.commitment.frontId == null
                    ? isNull(weeklyCommitments.frontId)
                    : eq(weeklyCommitments.frontId, base.commitment.frontId),
                  ne(weeklyCommitments.status, "cancelado")
                )
              )
              .limit(1);
            if (existente) {
              throw conflict(
                "Já existe compromisso nesta semana para a mesma equipe/frente. A nova previsão não pode duplicar o escopo."
              );
            }
            const [nova] = await tx
              .insert(weeklyCommitments)
              .values({
                projectId: input.projectId,
                activityId: base.commitment.activityId,
                weekStart,
                plannedQuantity: propostaNova.plannedQuantity.toFixed(3),
                responsible: base.commitment.responsible,
                teamId: base.commitment.teamId,
                frontId: base.commitment.frontId,
                status: "planejado",
                createdBy: ctx.user.id,
              })
              .returning({ id: weeklyCommitments.id });
            if (!nova) throw badRequest("Não foi possível criar a nova previsão.");
            depois = {
              novoCompromissoId: nova.id,
              semanaAlvo: propostaNova.semanaAlvo,
              plannedQuantity: propostaNova.plannedQuantity,
            };
          } else if (tipo === "quantidade") {
            if (!base.commitment) throw badRequest("Sugestão sem compromisso de origem.");
            if (!commitAtual || commitAtual.status !== "planejado") {
              throw conflict(
                "Compromisso avaliado não volta para planejado. Use nova previsão para o não cumprimento."
              );
            }
            const quantidadeAtual =
              commitAtual.plannedQuantity == null
                ? null
                : Number(commitAtual.plannedQuantity);
            if (quantidadeAtual !== base.commitment.plannedQuantity) {
              throw conflict(
                "A quantidade mudou desde a sugestão. Gere uma nova proposta para aplicar a mudança atual."
              );
            }
            const [atualizado] = await tx
              .update(weeklyCommitments)
              .set({
                plannedQuantity: propostaQuantidade.plannedQuantity.toFixed(3),
                updatedAt: new Date(),
              })
              .where(eq(weeklyCommitments.id, base.commitment.id))
              .returning({ id: weeklyCommitments.id });
            if (!atualizado) throw notFound("Compromisso não encontrado.");
            depois = {
              compromissoId: base.commitment.id,
              plannedQuantity: propostaQuantidade.plannedQuantity,
            };
          } else if (tipo === "restricao") {
            if (!base.activity) throw badRequest("Sugestão sem atividade de origem.");
            const [nova] = await tx
              .insert(planningConstraints)
              .values({
                projectId: input.projectId,
                activityId: base.activity.id,
                type: propostaRestricao.constraint.type as
                  | "material"
                  | "mao_de_obra"
                  | "equipamento"
                  | "projeto"
                  | "permissao"
                  | "frente_trabalho"
                  | "seguranca"
                  | "outro",
                description: propostaRestricao.constraint.description,
                responsible: propostaRestricao.constraint.responsible,
                neededBy: propostaRestricao.constraint.neededBy
                  ? new Date(`${propostaRestricao.constraint.neededBy}T00:00:00Z`)
                  : null,
                createdBy: ctx.user.id,
              })
              .returning({ id: planningConstraints.id });
            if (!nova) throw badRequest("Não foi possível registrar a restrição.");
            depois = {
              restricaoId: nova.id,
              constraint: propostaRestricao.constraint,
            };
          } else {
            if (!base.activity) throw badRequest("Sugestão sem atividade de origem.");
            if (
              !activityAtual ||
              activityAtual.durationDays !== base.activity.durationDays ||
              activityAtual.startOffset !== base.activity.startOffset
            ) {
              throw conflict(
                "A atividade mudou desde a sugestão. Gere uma nova proposta para aplicar a mudança atual."
              );
            }
            const update: { durationDays?: number; startOffset?: number } = {};
            if (tipo === "duracao") update.durationDays = propostaDuracao.durationDays;
            else {
              update.startOffset = propostaReordenacao.startOffset;
              if (propostaReordenacao.durationDays != null) {
                update.durationDays = propostaReordenacao.durationDays;
              }
            }
            const [atualizado] = await tx
              .update(scheduleActivities)
              .set({ ...update, updatedAt: new Date() })
              .where(
                and(
                  eq(scheduleActivities.id, base.activity.id),
                  eq(scheduleActivities.projectId, input.projectId),
                  currentVersionId == null
                    ? isNull(scheduleActivities.versionId)
                    : eq(scheduleActivities.versionId, currentVersionId)
                )
              )
              .returning({
                id: scheduleActivities.id,
                durationDays: scheduleActivities.durationDays,
                startOffset: scheduleActivities.startOffset,
              });
            if (!atualizado) throw notFound("Atividade não encontrada.");
            if (currentVersionId != null) {
              await markCpmStaleForVersion(tx, input.projectId, currentVersionId);
            }
            depois = {
              atividadeId: base.activity.id,
              durationDays: atualizado.durationDays,
              startOffset: atualizado.startOffset,
              cpmDesatualizado: true,
            };
          }

          const [aplicado] = await tx
            .insert(projectAuditEvents)
            .values({
              projectId: input.projectId,
              userId: ctx.user.id,
              action: "replanning_applied",
              payload: {
                proposalId: input.proposalId,
                tipo: proposta.tipo,
                commitmentId: commitmentBase.id,
                activityId: activityBase.id,
                motivo:
                  (sugerida.payload as { motivo?: string }).motivo ??
                  "Replanejamento aplicado.",
                proposta,
                impacto:
                  (sugerida.payload as { impacto?: unknown }).impacto ?? depois,
                status: "aplicada",
                aplicadaAt: new Date().toISOString(),
                sugeridaEm:
                  (sugerida.payload as { at?: string | Date }).at ??
                  new Date().toISOString(),
                cpmDesatualizado:
                  tipo === "duracao" || tipo === "reordenacao",
              },
            })
            .returning({ id: projectAuditEvents.id });
          if (!aplicado) throw badRequest("Não foi possível registrar a aplicação.");
          return { auditId: aplicado.id, depois };
        });

        return {
          jaAplicada: false as const,
          proposalId: input.proposalId,
          status: "aplicada" as const,
          aplicadoEm: new Date().toISOString(),
          auditId: resultado.auditId,
          impacto: resultado.depois,
        };
      }),

    rejeitarReplanejamento: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          proposalId: z.string().uuid(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const eventos = await db
          .select({
            id: projectAuditEvents.id,
            action: projectAuditEvents.action,
            payload: projectAuditEvents.payload,
          })
          .from(projectAuditEvents)
          .where(
            and(
              eq(projectAuditEvents.projectId, input.projectId),
              inArray(projectAuditEvents.action, [
                "replanning_suggested",
                "replanning_applied",
                "replanning_rejected",
              ]),
              sql`${projectAuditEvents.payload}->>'proposalId' = ${input.proposalId}`
            )
          )
          .orderBy(desc(projectAuditEvents.id))
          .limit(20);
        const sugerida = eventos.find(item => item.action === "replanning_suggested");
        const aplicada = eventos.find(item => item.action === "replanning_applied");
        const rejeitada = eventos.find(item => item.action === "replanning_rejected");
        if (!sugerida) throw notFound("Sugestão de replanejamento não encontrada.");
        if (aplicada) throw conflict("Sugestão já foi aplicada; não é possível rejeitar.");
        if (rejeitada) return { jaRejeitada: true as const, status: "rejeitada" as const };

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "replanning_rejected",
          payload: {
            proposalId: input.proposalId,
            status: "rejeitada",
            at: new Date().toISOString(),
          },
        });
        return { jaRejeitada: false as const, status: "rejeitada" as const };
      }),

    replanejamentos: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { available: false as const, itens: [] };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const eventos = await db
          .select({
            id: projectAuditEvents.id,
            action: projectAuditEvents.action,
            payload: projectAuditEvents.payload,
            createdAt: projectAuditEvents.createdAt,
            userId: projectAuditEvents.userId,
          })
          .from(projectAuditEvents)
          .where(
            and(
              eq(projectAuditEvents.projectId, input.projectId),
              inArray(projectAuditEvents.action, [
                "replanning_suggested",
                "replanning_applied",
                "replanning_rejected",
              ])
            )
          )
          .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id))
          .limit(300);

        const mapa = new Map<
          string,
          {
            proposalId: string;
            tipo: TipoReplanejamento;
            commitmentId: number | null;
            activityId: number | null;
            motivo: string;
            proposta: unknown;
            impacto: unknown;
            status: "sugerida" | "aplicada" | "rejeitada";
            sugeridaEm: Date;
            aplicadaEm: Date | null;
            rejeitadaEm: Date | null;
            por: number | null;
          }
        >();
        for (const evento of eventos) {
          const payload = evento.payload as {
            proposalId?: string;
            tipo?: TipoReplanejamento;
            commitmentId?: number | null;
            activityId?: number | null;
            motivo?: string;
            proposta?: unknown;
            impacto?: unknown;
            appliedAt?: string | Date;
            aplicadaAt?: string | Date;
            sugeridaEm?: string | Date;
            at?: string | Date;
          };
          if (!payload.proposalId || !payload.tipo) continue;
          const item = mapa.get(payload.proposalId) ?? {
            proposalId: payload.proposalId,
            tipo: payload.tipo,
            commitmentId: payload.commitmentId ?? null,
            activityId: payload.activityId ?? null,
            motivo: payload.motivo ?? "",
            proposta: payload.proposta ?? null,
            impacto: payload.impacto ?? null,
            status: "sugerida" as const,
            sugeridaEm:
              payload.sugeridaEm instanceof Date
                ? payload.sugeridaEm
                : payload.sugeridaEm
                  ? new Date(payload.sugeridaEm)
                  : evento.createdAt,
            aplicadaEm: null,
            rejeitadaEm: null,
            por: evento.userId,
          };
          if (evento.action === "replanning_applied") {
            item.status = "aplicada";
            item.aplicadaEm =
              payload.aplicadaAt instanceof Date
                ? payload.aplicadaAt
                : payload.aplicadaAt
                  ? new Date(payload.aplicadaAt)
                  : payload.appliedAt instanceof Date
                    ? payload.appliedAt
                    : payload.appliedAt
                      ? new Date(payload.appliedAt)
                      : evento.createdAt;
            item.impacto = payload.impacto ?? item.impacto;
          }
          if (evento.action === "replanning_rejected") {
            item.status = "rejeitada";
            item.rejeitadaEm =
              payload.at instanceof Date
                ? payload.at
                : payload.at
                  ? new Date(payload.at)
                  : evento.createdAt;
          }
          mapa.set(payload.proposalId, item);
        }
        return {
          available: true as const,
          itens: [...mapa.values()].sort((a, b) =>
            b.sugeridaEm.getTime() - a.sugeridaEm.getTime()
          ),
        };
      }),

    restricoes: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          incluirResolvidas: z.boolean().default(false),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db)
          return {
            available: false as const,
            itens: [],
            note: "Banco de dados não configurado.",
          };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const filtros = [eq(planningConstraints.projectId, input.projectId)];
        if (!input.incluirResolvidas) {
          filtros.push(
            inArray(planningConstraints.status, ["aberta", "em_andamento"])
          );
        }

        const linhas = await db
          .select({
            id: planningConstraints.id,
            activityId: planningConstraints.activityId,
            type: planningConstraints.type,
            description: planningConstraints.description,
            responsible: planningConstraints.responsible,
            neededBy: planningConstraints.neededBy,
            status: planningConstraints.status,
            removedAt: planningConstraints.removedAt,
            createdAt: planningConstraints.createdAt,
            wbsCode: scheduleActivities.wbsCode,
            activityName: scheduleActivities.name,
          })
          .from(planningConstraints)
          .leftJoin(
            scheduleActivities,
            eq(scheduleActivities.id, planningConstraints.activityId)
          )
          .where(and(...filtros))
          .orderBy(desc(planningConstraints.createdAt))
          .limit(500);

        return { available: true as const, itens: linhas, note: null };
      }),

    criarRestricao: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          activityId: z.number().int().positive(),
          type: z
            .enum([
              "material",
              "mao_de_obra",
              "equipamento",
              "projeto",
              "permissao",
              "frente_trabalho",
              "seguranca",
              "outro",
            ])
            .default("material"),
          description: z.string().trim().min(3).max(400),
          responsible: z.string().trim().max(160).nullish(),
          neededBy: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD.")
            .nullish(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const [atividade] = await db
          .select({ id: scheduleActivities.id })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.id, input.activityId),
              eq(scheduleActivities.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!atividade) throw badRequest("Atividade não pertence a esta obra.");

        const [criada] = await db
          .insert(planningConstraints)
          .values({
            projectId: input.projectId,
            activityId: input.activityId,
            type: input.type,
            description: input.description,
            responsible: input.responsible ?? null,
            neededBy: input.neededBy ? new Date(`${input.neededBy}T00:00:00Z`) : null,
            createdBy: ctx.user.id,
          })
          .returning({ id: planningConstraints.id });

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "planning_constraint_created",
          payload: {
            constraintId: criada.id,
            activityId: input.activityId,
            type: input.type,
            at: new Date().toISOString(),
          },
        });

        return { id: criada.id };
      }),

    /**
     * Remover restrição é marcar como resolvida, não apagar. O histórico de
     * "esta frente já ficou travada por isto" é o que alimenta a reunião de
     * planejamento seguinte.
     */
    removerRestricao: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          constraintId: z.number().int().positive(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const [linha] = await db
          .update(planningConstraints)
          .set({
            status: "removida",
            removedAt: new Date(),
            removedBy: ctx.user.id,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(planningConstraints.id, input.constraintId),
              eq(planningConstraints.projectId, input.projectId)
            )
          )
          .returning({ id: planningConstraints.id });
        if (!linha) throw notFound("Restrição não encontrada.");

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "planning_constraint_removed",
          payload: {
            constraintId: input.constraintId,
            at: new Date().toISOString(),
          },
        });

        return { ok: true as const };
      }),

    /**
     * Compromisso semanal — "eu entrego isto nesta semana".
     *
     * A mesma atividade é comprometida uma vez por semana (índice único no
     * banco). Salvar de novo ATUALIZA o compromisso, mas só enquanto ele não
     * foi avaliado: sobrescrever um resultado já medido apagaria histórico de
     * PPC, e histórico apagado é PPC inventado.
     */
    salvarCompromisso: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          activityId: z.number().int().positive(),
          weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD."),
          plannedQuantity: z.number().min(0).max(1_000_000_000).nullish(),
          responsible: z.string().trim().max(160).nullish(),
          /** Equipe que assumiu o compromisso. Opcional; lotes antigos podem vir sem. */
          teamId: z.number().int().positive().nullish(),
          /** Frente que assumiu o compromisso. Opcional. */
          frontId: z.number().int().positive().nullish(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        // O CHECK do banco exige segunda-feira; recusar aqui dá mensagem clara
        // em vez de erro de constraint.
        const semanaNormalizada = segundaFeira(input.weekStart);
        if (semanaNormalizada !== input.weekStart)
          throw badRequest(
            `A semana começa na segunda-feira (${semanaNormalizada}), não em ${input.weekStart}.`
          );

        const [atividade] = await db
          .select({ id: scheduleActivities.id })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.id, input.activityId),
              eq(scheduleActivities.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!atividade) throw badRequest("Atividade não pertence a esta obra.");

        if (input.teamId != null) {
          const [equipe] = await db
            .select({ id: productionTeams.id })
            .from(productionTeams)
            .where(
              and(
                eq(productionTeams.id, input.teamId),
                eq(productionTeams.projectId, input.projectId)
              )
            )
            .limit(1);
          if (!equipe) throw badRequest("A equipe informada não pertence a esta obra.");
        }
        if (input.frontId != null) {
          const [frente] = await db
            .select({ id: productionFronts.id })
            .from(productionFronts)
            .where(
              and(
                eq(productionFronts.id, input.frontId),
                eq(productionFronts.projectId, input.projectId)
              )
            )
            .limit(1);
          if (!frente) throw badRequest("A frente informada não pertence a esta obra.");
        }

        const weekStart = new Date(`${input.weekStart}T00:00:00Z`);
        const condicoes = [
          eq(weeklyCommitments.activityId, input.activityId),
          eq(weeklyCommitments.weekStart, weekStart),
          input.teamId == null
            ? isNull(weeklyCommitments.teamId)
            : eq(weeklyCommitments.teamId, input.teamId),
          input.frontId == null
            ? isNull(weeklyCommitments.frontId)
            : eq(weeklyCommitments.frontId, input.frontId),
        ];
        const [existente] = await db
          .select({
            id: weeklyCommitments.id,
            status: weeklyCommitments.status,
          })
          .from(weeklyCommitments)
          .where(and(...condicoes))
          .limit(1);

        if (existente && ["concluido", "nao_concluido"].includes(existente.status))
          throw conflict(
            "Este compromisso já foi avaliado. Use a avaliação para corrigir o resultado."
          );

        const [salvo] = await db
          .insert(weeklyCommitments)
          .values({
            projectId: input.projectId,
            activityId: input.activityId,
            weekStart,
            plannedQuantity:
              input.plannedQuantity == null ? null : input.plannedQuantity.toFixed(3),
            responsible: input.responsible ?? null,
            teamId: input.teamId ?? null,
            frontId: input.frontId ?? null,
            createdBy: ctx.user.id,
          })
          .onConflictDoNothing()
          .returning({ id: weeklyCommitments.id });

        const salvoId = salvo?.id ?? existente?.id;
        if (!salvoId) throw conflict("Não foi possível salvar o compromisso.");

        if (!salvo) {
          // Corrida: a chave única ganhou outra requisição. Atualiza a linha existente.
          await db
            .update(weeklyCommitments)
            .set({
              plannedQuantity:
                input.plannedQuantity == null ? null : input.plannedQuantity.toFixed(3),
              responsible: input.responsible ?? null,
              teamId: input.teamId ?? null,
              frontId: input.frontId ?? null,
              status: "planejado",
              reason: null,
              executedQuantity: null,
              updatedAt: new Date(),
            })
            .where(eq(weeklyCommitments.id, salvoId));
        }

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: existente
            ? "weekly_commitment_updated"
            : "weekly_commitment_created",
          payload: {
            commitmentId: salvoId,
            activityId: input.activityId,
            weekStart: input.weekStart,
            teamId: input.teamId ?? null,
            frontId: input.frontId ?? null,
            at: new Date().toISOString(),
          },
        });

        return { id: salvoId };
      }),

    /**
     * Assumir várias atividades da semana de uma vez. Cada compromisso nasce
     * com a quantidade planejada da atividade; compromisso já avaliado não é
     * sobrescrito, e rodar de novo não duplica por causa da chave única.
     */
    assumirSemana: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD."),
          activityIds: z.array(z.number().int().positive()).min(1).max(200),
          teamId: z.number().int().positive().nullish(),
          frontId: z.number().int().positive().nullish(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const semanaNormalizada = segundaFeira(input.weekStart);
        if (semanaNormalizada !== input.weekStart)
          throw badRequest(
            `A semana começa na segunda-feira (${semanaNormalizada}), não em ${input.weekStart}.`
          );

        const weekStart = new Date(`${input.weekStart}T00:00:00Z`);
        const versionId = await getCurrentPlanVersionId(db, input.projectId);
        if (!versionId) throw badRequest("Obra sem versão de plano ativa.");

        const atividades = await db
          .select({
            id: scheduleActivities.id,
            plannedQuantity: scheduleActivities.plannedQuantity,
          })
          .from(scheduleActivities)
          .where(
            and(
              eq(scheduleActivities.projectId, input.projectId),
              eq(scheduleActivities.versionId, versionId),
              inArray(scheduleActivities.id, input.activityIds),
            ),
          );

        if (atividades.length !== input.activityIds.length)
          throw badRequest("Uma ou mais atividades não pertencem à versão vigente.");

        const existentes = await db
          .select({
            id: weeklyCommitments.id,
            activityId: weeklyCommitments.activityId,
            status: weeklyCommitments.status,
            teamId: weeklyCommitments.teamId,
            frontId: weeklyCommitments.frontId,
          })
          .from(weeklyCommitments)
          .where(
            and(
              eq(weeklyCommitments.projectId, input.projectId),
              eq(weeklyCommitments.weekStart, weekStart),
              inArray(weeklyCommitments.activityId, input.activityIds),
            ),
          );

        const existentesPorAtividade = new Map(existentes.map(commitment => [commitment.activityId, commitment]));
        let criados = 0;
        let atualizados = 0;
        let ignorados = 0;
        const ids: number[] = [];

        for (const atividade of atividades) {
          const existente = existentesPorAtividade.get(atividade.id);
          if (existente && ["concluido", "nao_concluido"].includes(existente.status)) {
            ignorados++;
            continue;
          }

          const valores = {
            projectId: input.projectId,
            activityId: atividade.id,
            weekStart,
            plannedQuantity:
              atividade.plannedQuantity == null
                ? null
                : Number(atividade.plannedQuantity).toFixed(3),
            teamId: input.teamId ?? existente?.teamId ?? null,
            frontId: input.frontId ?? existente?.frontId ?? null,
            responsible: null,
            createdBy: ctx.user.id,
          };

          if (existente) {
            const [salvo] = await db
              .update(weeklyCommitments)
              .set({
                ...valores,
                status: "planejado",
                reason: null,
                executedQuantity: null,
                updatedAt: new Date(),
              })
              .where(eq(weeklyCommitments.id, existente.id))
              .returning({ id: weeklyCommitments.id });
            if (salvo) {
              ids.push(salvo.id);
              atualizados++;
            } else {
              ignorados++;
            }
          } else {
            const [salvo] = await db
              .insert(weeklyCommitments)
              .values(valores)
              .onConflictDoNothing()
              .returning({ id: weeklyCommitments.id });
            if (salvo) {
              ids.push(salvo.id);
              criados++;
            } else {
              ignorados++;
            }
          }
        }

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "weekly_commitments_bulk_created",
          payload: {
            weekStart: input.weekStart,
            solicitados: input.activityIds.length,
            criados,
            atualizados,
            ignorados,
            ids,
            at: new Date().toISOString(),
          },
        });

        return { criados, atualizados, ignorados, ids };
      }),

    /**
     * Avaliação do compromisso — é aqui que o PPC nasce.
     *
     * `nao_concluido` sem motivo é recusado tanto aqui quanto no CHECK do banco.
     * Um indicador que só diz "não deu" não muda nada na semana seguinte; o
     * motivo é o que vira ação (comprar o material, cobrar o projeto, liberar a
     * frente).
     */
    avaliarCompromisso: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          commitmentId: z.number().int().positive(),
          status: z.enum(["planejado", "concluido", "nao_concluido", "cancelado"]),
          reason: z
            .enum([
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
            ])
            .nullish(),
          executedQuantity: z.number().min(0).max(1_000_000_000).nullish(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        if (input.status === "nao_concluido" && !input.reason)
          throw badRequest("Informe o motivo de não ter cumprido o compromisso.");

        const [anterior] = await db
          .select({
            id: weeklyCommitments.id,
            status: weeklyCommitments.status,
            activityId: weeklyCommitments.activityId,
            teamId: weeklyCommitments.teamId,
            frontId: weeklyCommitments.frontId,
            weekStart: weeklyCommitments.weekStart,
            plannedQuantity: weeklyCommitments.plannedQuantity,
          })
          .from(weeklyCommitments)
          .where(
            and(
              eq(weeklyCommitments.id, input.commitmentId),
              eq(weeklyCommitments.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!anterior) throw notFound("Compromisso não encontrado.");

        // Avaliação feita não volta para "planejado": isso apagaria o histórico
        // do que não deu e deixaria o PPC refazer a semana sem base. Correção
        // de resultado (concluído/não cumprido) continua permitida, com auditoria
        // do `from` para o `to`.
        if (anterior.status !== "planejado" && input.status === "planejado")
          throw conflict(
            "Compromisso já avaliado. Não é possível reabrir para planejado; registre a correção como nova avaliação."
          );

        // O PPC de quantidade só existe se a avaliação trouxer o executado.
        // O fluxo rápido ("marcar como não cumprido") não tem o número na mão:
        // calcula da produção confirmada da semana, para não gravar nulo e
        // esconder o avanço do PPC. A correção explícita continua valendo.
        const inicioSemana = anterior.weekStart instanceof Date
          ? new Date(anterior.weekStart)
          : new Date(`${anterior.weekStart}T00:00:00Z`);
        const fimSemana = new Date(inicioSemana);
        fimSemana.setUTCDate(fimSemana.getUTCDate() + 6);
        fimSemana.setUTCHours(23, 59, 59, 999);
        const conds = [
          eq(productionEntries.projectId, input.projectId),
          eq(productionEntries.activityId, anterior.activityId),
          eq(productionEntries.status, "confirmada"),
          eq(productionEntries.exemplo, 0),
          gte(productionEntries.productionDate, inicioSemana),
          lte(productionEntries.productionDate, fimSemana),
        ];
        if (anterior.teamId) conds.push(eq(productionEntries.teamId, anterior.teamId));
        if (anterior.frontId) conds.push(eq(productionEntries.frontId, anterior.frontId));
        const [executadoRow] = await db
          .select({ total: sql<string>`coalesce(sum(${productionEntries.quantity}), 0)` })
          .from(productionEntries)
          .where(and(...conds));
        const executado = input.executedQuantity == null
          ? Number(executadoRow?.total ?? 0)
          : input.executedQuantity;
        const planejado = Number(anterior.plannedQuantity ?? 0);
        if (input.status === "concluido" && executado + 0.0001 < planejado)
          throw badRequest(
            `Executado (${executado}) está abaixo do planejado (${planejado}); avalie como não cumprido com motivo.`
          );

        const [linha] = await db
          .update(weeklyCommitments)
          .set({
            status: input.status,
            // Motivo só existe em não conformidade. Guardar um motivo antigo
            // num compromisso cumprido contaminaria a leitura das causas.
            reason: input.status === "nao_concluido" ? (input.reason ?? null) : null,
            executedQuantity: executado.toFixed(3),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(weeklyCommitments.id, input.commitmentId),
              eq(weeklyCommitments.projectId, input.projectId)
            )
          )
          .returning({ id: weeklyCommitments.id });
        if (!linha) throw notFound("Compromisso não encontrado.");

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "weekly_commitment_evaluated",
          payload: {
            commitmentId: input.commitmentId,
            from: anterior.status,
            to: input.status,
            reason: input.status === "nao_concluido" ? (input.reason ?? null) : null,
            at: new Date().toISOString(),
          },
        });

        return { ok: true as const };
      }),

    scurve: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), asOf: z.coerce.date().optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { available: false as const, points: [] as { date: string; plannedPct: number; actualPct: number }[], note: "Banco de dados não configurado." };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [project] = await db.select({ plannedStart: projects.plannedStart }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
        const activities = await db.select().from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), eq(scheduleActivities.exemplo, 0)));
        const entries = await db.select({ productionDate: productionEntries.productionDate, quantity: productionEntries.quantity, activityId: productionEntries.activityId, codigoEap: scheduleActivities.wbsCode }).from(productionEntries)
          .innerJoin(scheduleActivities, and(
            eq(productionEntries.activityId, scheduleActivities.id),
            eq(scheduleActivities.exemplo, 0),
          ))
          .where(and(eq(productionEntries.projectId, input.projectId), eq(productionEntries.status, "confirmada"), eq(productionEntries.exemplo, 0)));
        if (!activities.length) return { available: true as const, points: [] as { date: string; plannedPct: number; actualPct: number }[], note: "Sem atividades no cronograma." };
        const asOf = input.asOf ?? new Date();
        if (!project?.plannedStart) {
          return {
            available: false as const,
            points: [] as { date: string; plannedPct: number; actualPct: number }[],
            note: "Defina o início planejado da obra para converter o cronograma em datas da Curva S.",
          };
        }
        const inicioProjeto = project.plannedStart;
        const inicioIso = localIso(inicioProjeto);
        const calendario = (await carregarCalendarioDaObra(db, input.projectId, inicioProjeto.getFullYear())).calendar;
        const ultimoDiaDoPlano = fimDoPlanoEmDias(activities);
        const hojeNoEixo = Math.max(0, calendarIndexOf(calendario, inicioIso, localIso(asOf)));
        const ultimoLancamento = entries.reduce(
          (maior, e) => Math.max(maior, calendarIndexOf(calendario, inicioIso, localIso(new Date(e.productionDate)))),
          0
        );
        const ultimoOffset = Math.max(ultimoDiaDoPlano, hojeNoEixo, ultimoLancamento);
        const step = Math.max(1, Math.ceil((ultimoOffset + 1) / 90));
        const totalPlannedQty = activities.reduce((sum, a) => sum + Number(a.plannedQuantity ?? 0), 0);
        // Base da Curva S: peso físico aprovado quando existir.
        //
        // Somar quantidade de unidades diferentes (m², m³, un, pt, vb) dava um
        // "realizado" incompatível com o consolidado do Controle: na obra 27 a
        // curva dizia 13,6% e o consolidado 45,2% no mesmo dia — dois números
        // para o mesmo realizado. Com peso aprovado em todas as atividades, a
        // curva passa a usar a mesma régua do consolidado.
        // A base do peso é a versão CORRENTE. `activities` traz todas as versões
        // (inclusive histórico superseded, sem peso aprovado), então exigir
        // aprovação em `activities` nunca daria verdadeiro e a curva cairia
        // sempre na quantidade.
        const versaoCorrente = await getCurrentPlanVersion(input.projectId);
        const atividadesDaBase = versaoCorrente
          ? activities.filter(atividade => atividade.versionId === versaoCorrente.id)
          : activities;
        const comPesoAprovado = atividadesDaBase.length > 0 && atividadesDaBase.every(atividade =>
          atividade.physicalWeightApprovedAt != null && Number(atividade.physicalWeight ?? 0) > 0);
        const totalPeso = comPesoAprovado
          ? atividadesDaBase.reduce((soma, atividade) => soma + Number(atividade.physicalWeight), 0)
          : 0;
        const usarPesoFisico = comPesoAprovado && totalPeso > 0;
        const basis = usarPesoFisico ? "approved_physical_weight" as const : "planned_quantity" as const;
        const pesoPorAtividade = new Map(atividadesDaBase.map(atividade => [atividade.id, Number(atividade.physicalWeight ?? 0)]));
        const execucaoPorCodigo = new Map<string, { day: string; qty: number }[]>();
        for (const entry of entries) {
          // A execução é encontrada pelo CÓDIGO da EAP, não pelo id: o lançamento
          // pode estar preso a uma atividade de versão anterior (o fork troca os
          // ids) e some da curva se o vínculo for por id — foi o que dava
          // "realizado 0%" com 28 apontamentos confirmados na obra 27.
          const codigo = entry.codigoEap ?? String(entry.activityId);
          const day = localIso(new Date(entry.productionDate));
          const lista = execucaoPorCodigo.get(codigo) ?? [];
          lista.push({ day, qty: Number(entry.quantity) });
          execucaoPorCodigo.set(codigo, lista);
        }
        for (const lista of execucaoPorCodigo.values()) lista.sort((a, b) => a.day.localeCompare(b.day));
        const percentualPonderadoPorPeso = (dayKey: string, tipo: "planejado" | "realizado") => {
          let soma = 0;
          for (const atividade of atividadesDaBase) {
            const peso = pesoPorAtividade.get(atividade.id) ?? 0;
            if (peso <= 0) continue;
            const planejada = Number(atividade.plannedQuantity ?? 0);
            let fracao = 0;
            if (tipo === "planejado") {
              const inicio = deslocamentoEmDiasUteis(atividade);
              const duracao = duracaoEmDiasUteis(atividade);
              const indice = calendarIndexOf(calendario, inicioIso, dayKey);
              fracao = Math.max(0, Math.min(1, (indice - inicio + 1) / duracao));
            } else if (planejada > 0) {
              let executado = 0;
              for (const item of execucaoPorCodigo.get(atividade.wbsCode ?? String(atividade.id)) ?? []) {
                if (item.day > dayKey) break;
                executado += item.qty;
              }
              fracao = Math.max(0, Math.min(1, executado / planejada));
            }
            soma += peso * fracao;
          }
          return Math.round((soma / totalPeso) * 1000) / 10;
        };
        const actualByDay = new Map<string, number>();
        for (const entry of entries) {
          const key = localIso(new Date(entry.productionDate));
          actualByDay.set(key, (actualByDay.get(key) ?? 0) + Number(entry.quantity));
        }
        const sortedActualDays = [...actualByDay.keys()].sort();
        const points: { date: string; plannedPct: number; actualPct: number }[] = [];
        let cumActual = 0;
        let actualCursor = 0;
        // Eixo em DIAS ÚTEIS, convertido pelo calendário da obra. O `earlyStart`
        // do CPM é um índice de dia útil; somá-lo a uma duração de calendário
        // esticava a obra de 120 para 580 dias e derrubava o planejado de 67%
        // para 29%. Agora painel, Curva S e Gantt contam a mesma obra.
        const registrar = (offset: number) => {
          const dayKey = dateAt(calendario, inicioIso, offset);
          while (actualCursor < sortedActualDays.length && sortedActualDays[actualCursor]! <= dayKey) {
            cumActual += actualByDay.get(sortedActualDays[actualCursor]!) ?? 0;
            actualCursor += 1;
          }
          if (usarPesoFisico) {
            points.push({
              date: dayKey,
              plannedPct: percentualPonderadoPorPeso(dayKey, "planejado"),
              actualPct: percentualPonderadoPorPeso(dayKey, "realizado"),
            });
            return;
          }
          const actualPct = totalPlannedQty ? Math.min(100, (cumActual / totalPlannedQty) * 100) : 0;
          points.push({
            date: dayKey,
            plannedPct: planejadoNoDia(activities, offset),
            actualPct: Math.round(actualPct * 10) / 10,
          });
        };
        for (let offset = 0; offset <= ultimoOffset; offset += step) {
          registrar(offset);
        }
        const dataFinal = dateAt(calendario, inicioIso, ultimoOffset);
        if (points[points.length - 1]!.date !== dataFinal) {
          registrar(ultimoOffset);
        }
        return { available: true as const, points, basis, note: null as string | null };
      }),
    leveling: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { available: false as const, capacity: 0, histogram: [] as { offset: number; demand: number }[], peaks: [] as { offset: number; demand: number }[], suggestions: [] as { activityId: number; wbsCode: string; name: string; fromOffset: number; toOffset: number; float: number }[], note: "Banco de dados não configurado." };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const activities = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, input.projectId)).orderBy(scheduleActivities.sortOrder);
        const resources = await db.select().from(planningResources).where(and(eq(planningResources.projectId, input.projectId), eq(planningResources.resourceType, "mao_de_obra"), eq(planningResources.active, 1)));
        if (!activities.length) return { available: true as const, capacity: 0, histogram: [] as { offset: number; demand: number }[], peaks: [] as { offset: number; demand: number }[], suggestions: [] as { activityId: number; wbsCode: string; name: string; fromOffset: number; toOffset: number; float: number }[], note: "Sem atividades no cronograma." };
        const capacity = resources.reduce((sum, resource) => sum + Number(resource.capacityPerDay ?? 0), 0);
        const activityIds = activities.map(activity => activity.id);
        const allocations = activityIds.length
          ? await db.select().from(activityResourceAllocations).where(inArray(activityResourceAllocations.activityId, activityIds))
          : [];
        const allocByActivity = new Map<number, number>();
        for (const allocation of allocations) {
          allocByActivity.set(allocation.activityId, (allocByActivity.get(allocation.activityId) ?? 0) + Number(allocation.quantity));
        }
        const span = Math.max(1, ...activities.map(a => (a.earlyStart ?? a.startOffset) + a.durationDays));
        const demandByDay = new Array<number>(span).fill(0);
        for (const activity of activities) {
          const start = activity.earlyStart ?? activity.startOffset;
          const duration = Math.max(1, activity.durationDays);
          const demand = allocByActivity.get(activity.id) ?? 0;
          if (demand <= 0) continue;
          for (let day = start; day < start + duration && day < span; day += 1) {
            if (day >= 0) demandByDay[day] = (demandByDay[day] ?? 0) + demand;
          }
        }
        const histogram = demandByDay.map((demand, offset) => ({ offset, demand: Math.round(demand * 1000) / 1000 }));
        const peaks = capacity > 0
          ? histogram.filter(point => point.demand > capacity)
          : [];
        const suggestions: { activityId: number; wbsCode: string; name: string; fromOffset: number; toOffset: number; float: number }[] = [];
        if (peaks.length && capacity > 0) {
          const peakSet = new Set(peaks.map(peak => peak.offset));
          for (const activity of activities) {
            const float = activity.totalFloat ?? 0;
            if (float <= 0 || activity.critical === 1) continue;
            const start = activity.earlyStart ?? activity.startOffset;
            const duration = Math.max(1, activity.durationDays);
            let overlaps = false;
            for (let day = start; day < start + duration; day += 1) {
              if (peakSet.has(day)) {
                overlaps = true;
                break;
              }
            }
            if (!overlaps) continue;
            const toOffset = Math.min(start + float, span - duration);
            if (toOffset <= start) continue;
            suggestions.push({
              activityId: activity.id,
              wbsCode: activity.wbsCode,
              name: activity.name,
              fromOffset: start,
              toOffset,
              float,
            });
            if (suggestions.length >= 12) break;
          }
        }
        const note = !capacity
          ? "Cadastre capacidade/dia nos recursos de mão de obra para detectar picos."
          : !allocations.length
            ? "Aloque recursos nas atividades (allocateResource) para montar a demanda diária."
            : peaks.length
              ? `${peaks.length} dia(s) acima da capacidade de ${capacity}/dia.`
              : "Demanda dentro da capacidade nos dias calculados.";
        return {
          available: true as const,
          capacity: Math.round(capacity * 1000) / 1000,
          histogram,
          peaks,
          suggestions,
          note,
        };
      }),
    applyLevelShift: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), activityId: z.number().int().positive(), newStartOffset: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const currentVersion = await getCurrentPlanVersion(input.projectId);
        const versionId = currentVersion?.id ?? null;
        const [activity] = await db.select().from(scheduleActivities).where(and(eq(scheduleActivities.id, input.activityId), eq(scheduleActivities.projectId, input.projectId), versionId == null ? isNull(scheduleActivities.versionId) : eq(scheduleActivities.versionId, versionId))).limit(1);
        if (!activity) throw notFound("Atividade não encontrada.");
        const [project] = await db.select({ plannedStart: projects.plannedStart }).from(projects).where(eq(projects.id, input.projectId)).limit(1);
        if (!project?.plannedStart) throw badRequest("Defina o início planejado da obra antes de aplicar o nivelamento por datas.");
        const float = activity.totalFloat ?? 0;
        const current = activity.earlyStart ?? activity.startOffset;
        if (activity.critical === 1 && input.newStartOffset !== current) {
          throw badRequest("Atividade crítica não pode ser deslocada no nivelamento.");
        }
        if (input.newStartOffset < current || input.newStartOffset > current + float) {
          throw badRequest(`Deslocamento fora da folga total (${float} dia(s)).`);
        }
        const dependencies = await db.select().from(scheduleDependencies).where(and(eq(scheduleDependencies.projectId, input.projectId), versionId == null ? isNull(scheduleDependencies.versionId) : eq(scheduleDependencies.versionId, versionId)));
        const all = (await db.select().from(scheduleActivities).where(and(eq(scheduleActivities.projectId, input.projectId), versionId == null ? isNull(scheduleActivities.versionId) : eq(scheduleActivities.versionId, versionId))).orderBy(scheduleActivities.sortOrder))
          .filter(activity => Number(activity.exemplo ?? 0) !== 1);
        const shifted = all.map(item => item.id === activity.id
          ? { ...item, startOffset: input.newStartOffset, earlyStart: input.newStartOffset }
          : item);
        const operationalIds = new Set(all.map(activity => activity.id));
        const operationalDependencies = dependencies.filter(dependency => operationalIds.has(dependency.predecessorId) && operationalIds.has(dependency.successorId));
        const result = calculateDeterministicCpm(shifted, operationalDependencies);
        let finishIso: string | null = null;
        if (result.valid && result.schedule) {
          const startIso = localIso(project.plannedStart);
          const anoFim = anoFinalCalendarioCpm(project.plannedStart, shifted);
          const calendar = await carregarCalendarioDoPeriodo(db, input.projectId, project.plannedStart.getFullYear(), anoFim);
          const indiceFim = Math.max(0, result.schedule.projectDuration - 1);
          finishIso = dateAt(estenderCalendarioAteIndice(calendar, anoFim, startIso, indiceFim).calendar, startIso, indiceFim);
        }
        const calculatedAt = new Date();
        await db.transaction(async tx => {
          await tx.update(scheduleActivities).set({ startOffset: input.newStartOffset, ...(result.valid ? { earlyStart: input.newStartOffset } : {}) }).where(and(eq(scheduleActivities.id, activity.id), eq(scheduleActivities.projectId, input.projectId), versionId == null ? isNull(scheduleActivities.versionId) : eq(scheduleActivities.versionId, versionId)));
          if (result.valid && result.schedule) {
            for (const item of result.schedule.activities) {
              await tx.update(scheduleActivities).set({ critical: item.critical ? 1 : 0, earlyStart: item.earlyStart, earlyFinish: item.earlyFinish, lateStart: item.lateStart, lateFinish: item.lateFinish, totalFloat: item.totalFloat, freeFloat: item.freeFloat, cpmCalculatedAt: calculatedAt }).where(and(eq(scheduleActivities.id, Number(item.id)), eq(scheduleActivities.projectId, input.projectId), versionId == null ? isNull(scheduleActivities.versionId) : eq(scheduleActivities.versionId, versionId)));
            }
            await tx.update(projects).set({ plannedFinish: isoToLocalDate(finishIso!), updatedAt: calculatedAt }).where(eq(projects.id, input.projectId));
          } else {
            await tx.update(scheduleActivities).set({ critical: 0, earlyStart: null, earlyFinish: null, lateStart: null, lateFinish: null, totalFloat: null, freeFloat: null }).where(and(eq(scheduleActivities.projectId, input.projectId), versionId == null ? isNull(scheduleActivities.versionId) : eq(scheduleActivities.versionId, versionId)));
            await tx.update(projects).set({ plannedFinish: null, updatedAt: calculatedAt }).where(eq(projects.id, input.projectId));
          }
        });
        return { ok: true as const, newStartOffset: input.newStartOffset, cpmValid: result.valid };
              }),
          }),
          resources: router({
            list: protectedProcedure
              .input(z.object({ projectId: z.number().int().positive() }))
              .query(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) return [];
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                return db.select().from(planningResources).where(eq(planningResources.projectId, input.projectId)).orderBy(planningResources.name);
              }),
            create: protectedProcedure
              .input(z.object({
                projectId: z.number().int().positive(),
                name: z.string().trim().min(2).max(180),
                resourceType: z.enum(["mao_de_obra", "equipamento", "material"]),
                unit: z.string().trim().min(1).max(32),
                capacityPerDay: z.number().positive().optional(),
                costPerDay: z.number().min(0).optional(),
              }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const [created] = await db.insert(planningResources).values({
                  projectId: input.projectId,
                  name: input.name,
                  resourceType: input.resourceType,
                  unit: input.unit,
                  capacityPerDay: input.capacityPerDay?.toString() ?? "0",
                  costPerDay: input.costPerDay?.toString() ?? "0",
                  active: 1,
                }).returning({ id: planningResources.id });
                return created;
              }),
            update: protectedProcedure
                  .input(z.object({
                    id: z.number().int().positive(),
                    projectId: z.number().int().positive(),
                    name: z.string().trim().min(2).max(180).optional(),
                    resourceType: z.enum(["mao_de_obra", "equipamento", "material"]).optional(),
                    unit: z.string().trim().min(1).max(32).optional(),
                    capacityPerDay: z.number().positive().optional(),
                    costPerDay: z.number().min(0).optional(),
                    active: z.number().int().min(0).max(1).optional(),
                  }))
                  .mutation(async ({ ctx, input }) => {
                    const db = await getDb();
                    if (!db) throw new Error("Banco de dados não configurado.");
                    await assertAccessibleProject(db, input.projectId, ctx.user.id);
                    const { id, projectId, ...data } = input;
                    const updateData: Record<string, unknown> = { ...data };
                    if (data.capacityPerDay !== undefined) updateData.capacityPerDay = data.capacityPerDay.toString();
                    if (data.costPerDay !== undefined) updateData.costPerDay = data.costPerDay.toString();
                    const [updated] = await db.update(planningResources).set(updateData).where(and(eq(planningResources.id, id), eq(planningResources.projectId, projectId))).returning({ id: planningResources.id });
                    if (!updated) throw notFound("Recurso não encontrado.");
                    return updated;
                  }),
            delete: protectedProcedure
              .input(z.object({ id: z.number().int().positive(), projectId: z.number().int().positive() }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const [deleted] = await db.delete(planningResources).where(and(eq(planningResources.id, input.id), eq(planningResources.projectId, input.projectId))).returning({ id: planningResources.id });
                if (!deleted) throw notFound("Recurso não encontrado.");
                return { success: true };
              }),
          }),
          teams: router({
            list: protectedProcedure
              .input(z.object({ projectId: z.number().int().positive() }))
              .query(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) return [];
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                return db.select().from(productionTeams).where(eq(productionTeams.projectId, input.projectId)).orderBy(productionTeams.name);
              }),
            create: protectedProcedure
              .input(z.object({
                projectId: z.number().int().positive(),
                name: z.string().trim().min(2).max(180),
                trade: z.string().trim().min(2).max(120),
                memberCount: z.number().int().min(0).default(0),
              }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const [created] = await db.insert(productionTeams).values({
                  projectId: input.projectId,
                  name: input.name,
                  trade: input.trade,
                  memberCount: input.memberCount,
                  active: 1,
                }).returning({ id: productionTeams.id });
                return created;
              }),
            update: protectedProcedure
              .input(z.object({
                id: z.number().int().positive(),
                projectId: z.number().int().positive(),
                name: z.string().trim().min(2).max(180).optional(),
                trade: z.string().trim().min(2).max(120).optional(),
                memberCount: z.number().int().min(0).optional(),
                active: z.number().int().min(0).max(1).optional(),
              }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const { id, projectId, ...data } = input;
                const [updated] = await db.update(productionTeams).set(data).where(and(eq(productionTeams.id, id), eq(productionTeams.projectId, projectId))).returning({ id: productionTeams.id });
                if (!updated) throw notFound("Equipe não encontrada.");
                return updated;
              }),
            delete: protectedProcedure
              .input(z.object({ id: z.number().int().positive(), projectId: z.number().int().positive() }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const [deleted] = await db.delete(productionTeams).where(and(eq(productionTeams.id, input.id), eq(productionTeams.projectId, input.projectId))).returning({ id: productionTeams.id });
                if (!deleted) throw notFound("Equipe não encontrada.");
                return { success: true };
              }),
          }),
          fronts: router({
            list: protectedProcedure
              .input(z.object({ projectId: z.number().int().positive() }))
              .query(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) return [];
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                return db.select().from(productionFronts).where(eq(productionFronts.projectId, input.projectId)).orderBy(productionFronts.name);
              }),
            create: protectedProcedure
              .input(z.object({
                projectId: z.number().int().positive(),
                code: z.string().trim().min(1).max(32),
                name: z.string().trim().min(2).max(180),
                location: z.string().trim().max(180).optional(),
              }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const [created] = await db.insert(productionFronts).values({
                  projectId: input.projectId,
                  code: input.code,
                  name: input.name,
                  location: input.location ?? null,
                  status: "ativa",
                }).returning({ id: productionFronts.id });
                return created;
              }),
            update: protectedProcedure
              .input(z.object({
                id: z.number().int().positive(),
                projectId: z.number().int().positive(),
                name: z.string().trim().min(2).max(180).optional(),
                location: z.string().trim().max(180).optional(),
                status: z.enum(["ativa", "pausada", "concluida"]).optional(),
              }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const { id, projectId, ...data } = input;
                const [updated] = await db.update(productionFronts).set(data).where(and(eq(productionFronts.id, id), eq(productionFronts.projectId, projectId))).returning({ id: productionFronts.id });
                if (!updated) throw notFound("Frente não encontrada.");
                return updated;
              }),
            delete: protectedProcedure
              .input(z.object({ id: z.number().int().positive(), projectId: z.number().int().positive() }))
              .mutation(async ({ ctx, input }) => {
                const db = await getDb();
                if (!db) throw new Error("Banco de dados não configurado.");
                await assertAccessibleProject(db, input.projectId, ctx.user.id);
                const [deleted] = await db.delete(productionFronts).where(and(eq(productionFronts.id, input.id), eq(productionFronts.projectId, input.projectId))).returning({ id: productionFronts.id });
                if (!deleted) throw notFound("Frente não encontrada.");
                return { success: true };
              }),
          }),
          agent: router({
    snapshot: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) {
          return {
            stage: "DESCRITIVO" as const,
            blockerCount: 0,
            lastSummary: null,
            nextStage: "EAP_PROPOSTA" as const,
            canAdvance: false,
            gateMessage: "Banco local indisponível; a aprovação está bloqueada.",
            gateChecks: [
              {
                code: "database_available",
                label: "Banco de dados disponível para persistir a decisão",
                valid: false,
              },
            ],
            approvedDecisions: [],
            openFindings: [],
            approvedMemories: [],
          };
        }
        return loadAgentCoordinatorSnapshot(db, input.projectId, ctx.user.id);
      }),
    recordDecision: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          stage: z.enum(coordinatorStages),
          decision: z.enum([
            "approved",
            "partially_approved",
            "rejected",
            "reopen",
          ]),
          scope: z.record(z.string(), z.unknown()).default({}),
          reason: z.string().trim().max(2000).optional(),
          impact: z.record(z.string(), z.unknown()).optional(),
          nextStage: z.enum(coordinatorStages).optional(),
          summary: z.string().trim().max(3000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        let [state] = await db
          .select()
          .from(agentProjectStates)
          .where(eq(agentProjectStates.projectId, input.projectId))
          .limit(1);
        if (!state) {
          await db.insert(agentProjectStates).values({ projectId: input.projectId });
          [state] = await db
            .select()
            .from(agentProjectStates)
            .where(eq(agentProjectStates.projectId, input.projectId))
            .limit(1);
        }
        if (!state) throw new Error("Não foi possível inicializar o estado do coordenador.");
        if (input.stage !== state.stage) {
          throw conflict(
            `Estado desatualizado: a obra está em ${state.stage}, mas a decisão foi enviada para ${input.stage}. Atualize o painel e tente novamente.`
          );
        }

        const targetStage =
          input.nextStage ??
          (input.decision === "approved"
            ? nextCoordinatorStage(state.stage)
            : state.stage) ??
          state.stage;
        const transition = evaluateStageTransition({
          currentStage: state.stage,
          targetStage,
          decision: input.decision,
          evidence: await loadStageGateEvidence(
            db,
            input.projectId,
            ctx.user.id
          ),
        });
        if (!transition.allowed) {
          throw conflict(
            `Transição bloqueada: ${transition.errors.join(" ")}`
          );
        }
        let planVersion: { id: number; versionNumber: number } | null = null;
        if (input.decision === "approved") {
          const [decisionRecord] = await db
            .insert(agentDecisions)
            .values({
              projectId: input.projectId,
              userId: ctx.user.id,
              stage: input.stage,
              decision: input.decision,
              scopeJson: JSON.stringify(input.scope),
              reason: input.reason ?? null,
              impactJson: input.impact ? JSON.stringify(input.impact) : null,
            })
            .returning({ id: agentDecisions.id });
          if (decisionRecord) {
            planVersion = await approveCurrentPlanVersion(
              input.projectId,
              decisionRecord.id,
              ctx.user.id
            );
          }
        } else {
          await db.insert(agentDecisions).values({
            projectId: input.projectId,
            userId: ctx.user.id,
            stage: input.stage,
            decision: input.decision,
            scopeJson: JSON.stringify(input.scope),
            reason: input.reason ?? null,
            impactJson: input.impact ? JSON.stringify(input.impact) : null,
          });
        }
        await db
          .update(agentProjectStates)
          .set({
            stage: transition.nextStage ?? state.stage,
            lastSummary: input.summary ?? state.lastSummary,
            version: state.version + 1,
          })
          .where(eq(agentProjectStates.projectId, input.projectId));
        return loadAgentCoordinatorSnapshot(db, input.projectId, ctx.user.id);
  }),
  agentPlanVersions: protectedProcedure
    .input(z.object({ projectId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Banco de dados não configurado.");
      await assertAccessibleProject(db, input.projectId, ctx.user.id);
      const details = await listPlanVersionDetails(input.projectId);
      return details.map(version => ({
        id: version.id,
        versionNumber: version.versionNumber,
        status: version.status,
        baseVersionId: version.baseVersionId,
        decisionId: version.decisionId,
        approvedAt: version.approvedAt,
        eapNodeCount: version.eapNodeCount,
        activityCount: version.activityCount,
        dependencyCount: version.dependencyCount,
      }));
    }),
  recordFinding: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          stage: z.enum(coordinatorStages),
          classification: z.enum(["blocker", "alert", "recommendation"]),
          entityType: z.string().trim().min(1).max(50),
          entityRef: z.string().trim().max(180).optional(),
          source: z.record(z.string(), z.unknown()).default({}),
          originalValue: z.unknown().optional(),
          proposedValue: z.unknown().optional(),
          description: z.string().trim().min(5).max(3000),
          impact: z.string().trim().max(2000).optional(),
          confidence: z.enum(["high", "medium", "low"]).default("medium"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [created] = await db
          .insert(agentFindings)
          .values({
            projectId: input.projectId,
            stage: input.stage,
            classification: input.classification,
            entityType: input.entityType,
            entityRef: input.entityRef ?? null,
            sourceJson: JSON.stringify(input.source),
            originalValueJson:
              input.originalValue === undefined
                ? null
                : JSON.stringify(input.originalValue),
            proposedValueJson:
              input.proposedValue === undefined
                ? null
                : JSON.stringify(input.proposedValue),
            description: input.description,
            impact: input.impact ?? null,
            confidence: input.confidence,
          })
          .returning({ id: agentFindings.id });
        return { id: created.id };
      }),
    transitionFinding: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          findingId: z.number().int().positive(),
          to: z.enum(["resolved", "open", "obsolete"]),
          note: z.string().trim().max(2000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [finding] = await db
          .select()
          .from(agentFindings)
          .where(
            and(
              eq(agentFindings.id, input.findingId),
              eq(agentFindings.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!finding) throw notFound("Achado não encontrado nesta obra.");
        if (!canTransitionFinding(finding.status, input.to)) {
          throw badRequest(
            `Transição inválida: ${finding.status} → ${input.to}. Permitido a partir de: ${allowedSourcesFor(input.to).join(", ")}.`
          );
        }
        const reopening = input.to === "open";
        await db
          .update(agentFindings)
          .set({
            status: input.to,
            resolvedAt: reopening ? null : new Date(),
            resolvedBy: reopening ? null : ctx.user.id,
            resolutionNote: input.note ?? null,
          })
          .where(eq(agentFindings.id, input.findingId));
        return loadAgentCoordinatorSnapshot(db, input.projectId, ctx.user.id);
      }),
    proposeMemory: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive().optional(),
          scope: z.enum(["project", "client", "library"]),
          category: z.string().trim().min(1).max(80),
          key: z.string().trim().min(1).max(180),
          value: z.unknown(),
          sourceType: z.string().trim().min(1).max(80),
          sourceRef: z.string().trim().max(180).optional(),
          confidence: z.enum(["high", "medium", "low"]).default("medium"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        if (input.scope === "project") {
          if (!input.projectId)
            throw badRequest("Memória de obra exige projectId.");
          await assertAccessibleProject(db, input.projectId, ctx.user.id);
        }
        const [created] = await db
          .insert(agentMemories)
          .values({
            projectId: input.scope === "project" ? input.projectId : null,
            ownerUserId: ctx.user.id,
            scope: input.scope,
            category: input.category,
            memoryKey: input.key,
            valueJson: JSON.stringify(input.value),
            sourceType: input.sourceType,
            sourceRef: input.sourceRef ?? null,
            confidence: input.confidence,
          })
          .returning({ id: agentMemories.id });
        return { id: created.id, status: "proposed" as const };
      }),
    approveMemory: protectedProcedure
      .input(z.object({ memoryId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [memory] = await db
          .select()
          .from(agentMemories)
          .where(
            and(
              eq(agentMemories.id, input.memoryId),
              eq(agentMemories.ownerUserId, ctx.user.id)
            )
          )
          .limit(1);
        if (!memory)
          throw forbidden("Memória não encontrada ou sem permissão.");
        if (memory.projectId)
          await assertAccessibleProject(db, memory.projectId, ctx.user.id);
        await db
          .update(agentMemories)
          .set({
            status: "approved",
            approvedBy: ctx.user.id,
            approvedAt: new Date(),
          })
          .where(eq(agentMemories.id, input.memoryId));
        return { approved: true as const };
      }),
    history: protectedProcedure
      .input(z.object({
        projectId: z.number().int().positive(),
        conversationId: z.string().trim().min(1).max(80).optional(),
      }))
      .query(async ({ ctx, input }) => {
        const conversationId = input.conversationId ?? LEGACY_AGENT_CONVERSATION_ID;
        const db = await getDb();
        if (!db) return { messages: [], requestId: null, status: null as string | null, conversationId };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        await recoverStaleAgentRuns(db, input.projectId, ctx.user.id);
        const runs = await db
          .select({
            requestId: agentRuns.requestId,
            status: agentRuns.status,
            contextJson: agentRuns.contextJson,
            resultJson: agentRuns.resultJson,
            errorMessage: agentRuns.errorMessage,
          })
          .from(agentRuns)
          .where(
            and(
              eq(agentRuns.projectId, input.projectId),
              eq(agentRuns.userId, ctx.user.id)
            )
          )
          .orderBy(desc(agentRuns.createdAt))
          .limit(100);
        const conversationRuns = filterAgentRunsByConversation(runs, conversationId);
        if (conversationRuns.length === 0) {
          return { messages: [], requestId: null, status: null as string | null, conversationId };
        }
        const messages = mergeAgentConversations(conversationRuns);
        const latest = conversationRuns[0];
        return { messages, requestId: latest.requestId, status: latest.status, conversationId };
      }),
    chat: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          conversationId: z.string().trim().min(1).max(80).optional(),
          messages: z
            .array(
              z.object({
                role: z.enum(["user", "assistant"]),
                content: z.string().trim().min(1).max(12000),
              })
            )
            .min(1)
            .max(20),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const conversationId = input.conversationId ?? LEGACY_AGENT_CONVERSATION_ID;
        const db = await getDb();
        let project;
        let activities;
        if (db) {
          const [row] = await db
            .select()
            .from(projects)
            .where(accessibleProjectCondition(input.projectId, ctx.user.id))
            .limit(1);
          if (!row)
            throw forbidden("Obra não encontrada ou sem permissão de acesso.");
          project = row;
          activities = await db
            .select()
            .from(scheduleActivities)
            .where(eq(scheduleActivities.projectId, input.projectId))
            .orderBy(scheduleActivities.sortOrder);
        } else {
          if (!ENV.allowDemoData)
            throw new Error("Banco de dados não configurado.");
          project = demoProjects.find(item => item.id === input.projectId);
          activities = input.projectId === 1 ? demoActivities : [];
          if (!project) throw notFound("Obra não encontrada.");
        }
        const mcpProjectIds: Partial<
          Record<"eap" | "cronograma" | "ganttLob", string>
        > = {};
        if (db) {
          const mappings = await db
            .select({
              provider: projectMcpIntegrations.provider,
              externalProjectId: projectMcpIntegrations.externalProjectId,
            })
            .from(projectMcpIntegrations)
            .where(eq(projectMcpIntegrations.projectId, input.projectId));
          for (const mapping of mappings) {
            if (
              mapping.externalProjectId &&
              mapping.externalProjectId.toLowerCase() !== "default"
            ) {
              mcpProjectIds[mapping.provider] = mapping.externalProjectId;
            }
          }
        }
        const coordinator = db
          ? await loadAgentCoordinatorSnapshot(db, input.projectId, ctx.user.id)
          : undefined;
        if (db) {
          await db
            .update(agentProjectStates)
            .set({ activeSection: "portfolio", activeSubtab: null })
            .where(eq(agentProjectStates.projectId, input.projectId));
        }
        const evidence = db
          ? await (async () => {
              const evidenceSource = new EvidenceSourceRouter(
                localDatabaseEvidenceSource,
                new ConstructionMcpEvidenceSource(mcpProjectIds)
              );
              const [eapResult, activityResult, dependencyResult, dictionaryRows, approvedVersion, currentVersion] =
                await Promise.all([
                  evidenceSource.getEapTree(input.projectId),
                  evidenceSource.listActivities(input.projectId),
                  evidenceSource.listDependencies(input.projectId),
                  db.select({ decision: agentDecisions.decision, scopeJson: agentDecisions.scopeJson })
                    .from(agentDecisions)
                    .where(and(eq(agentDecisions.projectId, input.projectId), eq(agentDecisions.stage, "EAP_DICIONARIO")))
                    .orderBy(desc(agentDecisions.createdAt))
                    .limit(1),
                  db.select({ versionNumber: projectPlanVersions.versionNumber, approvedAt: projectPlanVersions.approvedAt })
                    .from(projectPlanVersions)
                    .where(and(eq(projectPlanVersions.projectId, input.projectId), eq(projectPlanVersions.status, "approved")))
                    .orderBy(desc(projectPlanVersions.versionNumber))
                    .limit(1),
                  db.select({ versionNumber: projectPlanVersions.versionNumber, status: projectPlanVersions.status })
                    .from(projectPlanVersions)
                    .where(eq(projectPlanVersions.projectId, input.projectId))
                    .orderBy(desc(projectPlanVersions.versionNumber))
                    .limit(1),
                ]);
              const results = [eapResult, activityResult, dependencyResult];
              const eapValidation = validateEap(eapResult.data ?? []);
              const eapNodes = eapResult.data ?? [];
              const eapParentIds = new Set(
                eapNodes
                  .map(node => node.parentId)
                  .filter((parentId): parentId is number | string => parentId !== null && parentId !== undefined)
                  .map(String)
              );
              const eapRootCount = eapNodes.filter(node => node.parentId === null || node.parentId === undefined).length;
              const eapLeafCount = eapNodes.filter(node => !eapParentIds.has(String(node.id))).length;
              const dictionaryRow = dictionaryRows[0];
              const dictionarySettings = dictionaryRow
                ? parseJsonValue(dictionaryRow.scopeJson) as { requiredFields?: unknown; conditionalFields?: unknown } | null
                : null;
              const dictionaryStatus = !dictionaryRow
                ? "pending" as const
                : dictionaryRow.decision === "rejected"
                  ? "rejected" as const
                  : "approved" as const;
              const requiredDictionaryFields = normalizeEapDictionaryFields(dictionarySettings?.requiredFields);
              const conditionalDictionaryFields = Array.isArray(dictionarySettings?.conditionalFields)
                ? dictionarySettings.conditionalFields.filter((field): field is string => typeof field === "string")
                : [];
              const dictionaryLeaves = eapNodes.filter(node => !eapParentIds.has(String(node.id)));
              const leavesMissingRequiredFields = dictionaryLeaves.map(node => ({
                code: node.code,
                fields: requiredDictionaryFields.filter(field => {
                  const value = node[field as keyof typeof node];
                  return value === null || value === undefined || String(value).trim().length === 0;
                }),
              })).filter(node => node.fields.length > 0);
              const eapStructuralIssues = eapValidation.issues.map(issue =>
                `${issue.severity} ${issue.code}${issue.entityRef ? ` [${issue.entityRef}]` : ""}: ${issue.message}`
              );
              const cpmResult = calculateDeterministicCpm(
                activityResult.data ?? [],
                dependencyResult.data ?? []
              );
              const evidenceErrors = results.flatMap(result =>
                result.errors.map(error => error.message)
              );
              const validationIssues = [
                ...eapValidation.issues.map(issue => issue.message),
                ...cpmResult.issues.map(issue => issue.message),
              ];
              const blockerCount =
                evidenceErrors.length +
                eapValidation.issues.filter(issue => issue.severity === "error")
                  .length +
                cpmResult.issues.filter(issue => issue.severity === "error")
                  .length;
              const hasEnoughData =
                Boolean(eapResult.data?.length) &&
                Boolean(activityResult.data?.length);
              const validationStatus: "valid" | "blocked" | "insufficient" =
                blockerCount
                  ? "blocked"
                  : hasEnoughData
                    ? "valid"
                    : "insufficient";
              return {
                source: Array.from(
                  new Set(results.map(result => result.source))
                ).join("+"),
                eapNodeCount: eapNodes.length,
                eapStructuralValidation: {
                  status: eapValidation.valid ? "valid" as const : "invalid" as const,
                  nodeCount: eapNodes.length,
                  rootCount: eapRootCount,
                  leafCount: eapLeafCount,
                  blockerCount: eapValidation.issues.filter(issue => issue.severity === "error").length,
                  warningCount: eapValidation.issues.filter(issue => issue.severity === "warning").length,
                  issues: eapStructuralIssues,
                },
                eapDictionaryStandard: {
                  status: dictionaryStatus,
                  requiredFields: requiredDictionaryFields,
                  conditionalFields: conditionalDictionaryFields,
                  compliantLeafCount: dictionaryStatus === "approved"
                    ? dictionaryLeaves.length - leavesMissingRequiredFields.length
                    : null,
                  totalLeafCount: eapLeafCount,
                  leavesMissingRequiredFields: leavesMissingRequiredFields.slice(0, 120),
                },
                eapApproval: {
                  approved: approvedVersion.length > 0,
                  approvedVersionNumber: approvedVersion[0]?.versionNumber ?? null,
                  approvedAt: approvedVersion[0]?.approvedAt?.toISOString() ?? null,
                  currentVersionNumber: currentVersion[0]?.versionNumber ?? null,
                  currentVersionStatus: currentVersion[0]?.status ?? null,
                },
                eapSnapshot: eapNodes.slice(0, 120).map(node => ({
                  id: node.id,
                  code: node.code,
                  name: node.name,
                  parentId: node.parentId,
                  level: node.level,
                  nodeType: node.nodeType,
                  location: node.location ?? null,
                  responsible: node.responsible ?? null,
                  unit: node.unit ?? null,
                  plannedQuantity: node.plannedQuantity ?? null,
                  description: node.description ?? null,
                  inclusions: node.inclusions ?? null,
                  exclusions: node.exclusions ?? null,
                  acceptanceCriteria: node.acceptanceCriteria ?? null,
                  scopeStatus: node.scopeStatus ?? null,
                  decompositionBasis: node.decompositionBasis ?? null,
                })),
                activityCount: activityResult.data?.length ?? null,
                dependencyCount: dependencyResult.data?.length ?? null,
                warnings: results.flatMap(result =>
                  result.warnings.map(warning => warning.message)
                ),
                errors: evidenceErrors,
                validation: {
                  status: validationStatus,
                  blockerCount,
                  issues: validationIssues,
                  projectDuration: cpmResult.schedule?.projectDuration ?? null,
                  criticalPath: cpmResult.schedule?.criticalPath ?? [],
                },
              };
            })()
          : undefined;
        let persistedMessages: Array<{ role: "user" | "assistant"; content: string }> = [];
        if (db) {
          const previousRuns = await db
            .select({
              status: agentRuns.status,
              contextJson: agentRuns.contextJson,
              resultJson: agentRuns.resultJson,
              errorMessage: agentRuns.errorMessage,
            })
            .from(agentRuns)
            .where(
              and(
                eq(agentRuns.projectId, input.projectId),
                eq(agentRuns.userId, ctx.user.id),
              )
            )
            .orderBy(desc(agentRuns.createdAt))
            .limit(100);
          const conversationRuns = filterAgentRunsByConversation(previousRuns.map(run => ({
            requestId: "",
            status: run.status,
            contextJson: run.contextJson,
            resultJson: run.resultJson,
            errorMessage: run.errorMessage,
          })), conversationId);
          persistedMessages = mergeAgentConversations(conversationRuns);
        }
        const messagesWithHistory = mergePersistedWithIncoming(
          persistedMessages,
          input.messages,
          20,
        );
        return startAgentExecution({
          db,
          projectId: input.projectId,
          userId: ctx.user.id,
          userIsAdmin: isAdminUser(ctx.user),
          context: buildAgentProjectContext(
            project,
            activities,
            { activeSection: "portfolio", contextMode: "focused" },
            coordinator,
            evidence
          ),
          messages: messagesWithHistory,
          conversationId,
          mcpProjectIds,
          requestId: requestIdFrom(ctx),
        });
      }),
    status: protectedProcedure
      .input(z.object({ requestId: z.string().trim().min(1).max(128) }))
      .query(async ({ ctx, input }) => {
        const status = await getAgentExecutionStatus(
          await getDb(),
          input.requestId,
          ctx.user.id
        );
        if (!status) throw notFound("Execução do agente não encontrada.");
        return status;
      }),
    runs: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          limit: z.number().int().min(1).max(50).default(20),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        // Autorização por obra: só quem tem acesso à obra vê as execuções dela.
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return listAgentRuns(db, input.projectId, ctx.user.id, input.limit);
      }),
    memory: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        return listArquimedesMemories(ctx.user.id, input.projectId);
      }),
    memorySetStatus: protectedProcedure
      .input(
        z.object({
          memoryId: z.number().int().positive(),
          status: z.enum(["proposed", "approved", "rejected", "obsolete"]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        return setArquimedesMemoryStatus(ctx.user.id, input.memoryId, input.status);
      }),
    orchestrate: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          mcpProjectId: z.string().trim().min(1).max(120).optional(),
          mcpProjectIds: z
            .object({
              eap: z.string().trim().min(1).max(120).optional(),
              cronograma: z.string().trim().min(1).max(120).optional(),
              ganttLob: z.string().trim().min(1).max(120).optional(),
            })
            .partial()
            .optional(),
          context: z
            .object({
              activeSection: z.enum([
                "portfolio",
                "eap",
                "cronograma",
                "producao",
                "medicao",
                "gantt",
                "lob",
                "restricoes",
                "relatorios",
              ]),
              activeSubtab: z.enum(["gantt", "table", "lob"]).optional(),
              selectedActivityId: z.number().int().positive().optional(),
              contextMode: z.enum(["focused", "full"]).default("focused"),
            })
            .default({ activeSection: "portfolio", contextMode: "focused" }),
          messages: z
            .array(
              z.object({
                role: z.enum(["user", "assistant"]),
                content: z.string().trim().min(1).max(12000),
              })
            )
            .min(1)
            .max(20),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        let project;
        let activities;
        if (db) {
          const [row] = await db
            .select()
            .from(projects)
            .where(accessibleProjectCondition(input.projectId, ctx.user.id))
            .limit(1);
          if (!row)
            throw forbidden("Obra não encontrada ou sem permissão de acesso.");
          project = row;
          activities = await db
            .select()
            .from(scheduleActivities)
            .where(eq(scheduleActivities.projectId, input.projectId))
            .orderBy(scheduleActivities.sortOrder);
        } else {
          if (!ENV.allowDemoData)
            throw new Error("Banco de dados não configurado.");
          project = demoProjects.find(item => item.id === input.projectId);
          activities = input.projectId === 1 ? demoActivities : [];
          if (!project) throw notFound("Obra não encontrada.");
        }
        const coordinator = db
          ? await loadAgentCoordinatorSnapshot(db, input.projectId, ctx.user.id)
          : undefined;
        if (db) {
          await db
            .update(agentProjectStates)
            .set({
              activeSection: input.context.activeSection,
              activeSubtab: input.context.activeSubtab ?? null,
            })
            .where(eq(agentProjectStates.projectId, input.projectId));
        }
        return startAgentExecution({
          db,
          projectId: input.projectId,
          userId: ctx.user.id,
          userIsAdmin: isAdminUser(ctx.user),
          context: buildAgentProjectContext(
            project,
            activities,
            input.context,
            coordinator
          ),
          messages: input.messages,
          mcpProjectIds: input.mcpProjectIds ?? {},
          requestId: requestIdFrom(ctx),
        });
      }),
  }),

  /**
   * MEDIÇÃO E DESEMBOLSO — o fim do ciclo: planeja → executa → mede → recebe.
   *
   * Duas perguntas distintas, que o mercado trata em telas distintas e que aqui
   * ficam no mesmo router porque nascem do mesmo dado:
   *
   *   - MEDIÇÃO: quanto da obra executada pode ser cobrado neste período, e
   *     quanto disso já foi cobrado antes. É receita contratual.
   *   - DESEMBOLSO: quando o dinheiro efetivamente sai, mês a mês, e para onde
   *     ele vai se o CPI continuar no ritmo atual. É caixa.
   *
   * A conta da medição NÃO usa peso nem curva S. Ela usa quantidade executada
   * confirmada menos quantidade já medida — que é como o contrato fala. Curva
   * de avanço é para prever; medição é para cobrar.
   *
   * Números são sempre derivados, nunca digitados: o único dado humano na nota
   * é o período e a retenção. Se o engenheiro digitar um valor que não fecha com
   * a produção, em três semanas ninguém sabe qual dos dois está certo.
   */
  financeiro: router({
    /** Notas de medição da obra, da mais recente para a mais antiga. */
    medicoes: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db)
          return {
            available: false as const,
            itens: [],
            note: "Banco de dados não configurado.",
          };
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const notas = await db
          .select({
            id: measurements.id,
            number: measurements.number,
            periodStart: measurements.periodStart,
            periodEnd: measurements.periodEnd,
            status: measurements.status,
            retentionPercent: measurements.retentionPercent,
            notes: measurements.notes,
            approvedAt: measurements.approvedAt,
            invoicedAt: measurements.invoicedAt,
            paidAt: measurements.paidAt,
            createdAt: measurements.createdAt,
          })
          .from(measurements)
          .where(eq(measurements.projectId, input.projectId))
          .orderBy(desc(measurements.number));

        const totais = await db
          .select({
            measurementId: measurementItems.measurementId,
            bruto: sql<number>`coalesce(sum(${measurementItems.amount}), 0)::float8`,
          })
          .from(measurementItems)
          .innerJoin(measurements, eq(measurements.id, measurementItems.measurementId))
          .where(eq(measurements.projectId, input.projectId))
          .groupBy(measurementItems.measurementId);

        const brutoPorNota = new Map(totais.map(t => [t.measurementId, t.bruto]));
        const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

        return {
          available: true as const,
          note: null,
          itens: notas.map(nota => {
            const bruto = brutoPorNota.get(nota.id) ?? 0;
            const retencao = (bruto * Number(nota.retentionPercent)) / 100;
            return {
              ...nota,
              periodStart: dia(nota.periodStart),
              periodEnd: dia(nota.periodEnd),
              bruto,
              retencao,
              liquido: bruto - retencao,
            };
          }),
        };
      }),

    /**
     * Prévia da medição sem gravar nada — é o número que o engenheiro confere
     * antes de assumir compromisso com o cliente.
     */
    simularMedicao: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          retentionPercent: z.number().min(0).max(100).default(0),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const periodoInvalido = validarPeriodo(input.periodStart, input.periodEnd);
        if (periodoInvalido) throw badRequest(periodoInvalido);

        const dados = await coletarDadosMedicao(
          db,
          input.projectId,
          new Date(`${input.periodStart}T00:00:00Z`),
          new Date(`${input.periodEnd}T23:59:59.999Z`)
        );

        return {
          ...calcularMedicao({ ...dados, retentionPercent: input.retentionPercent }),
          baseline: dados.baseline,
          produzidoSemItem: dados.produzidoSemItem,
        };
      }),

    /** Grava a medição com os itens calculados no período. */
    criarMedicao: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          retentionPercent: z.number().min(0).max(100).default(0),
          notes: z.string().max(2000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const periodoInvalido = validarPeriodo(input.periodStart, input.periodEnd);
        if (periodoInvalido) throw badRequest(periodoInvalido);

        const existentes = await db
          .select({
            number: measurements.number,
            periodStart: measurements.periodStart,
            periodEnd: measurements.periodEnd,
            status: measurements.status,
          })
          .from(measurements)
          .where(eq(measurements.projectId, input.projectId));

        // Período repetido é o erro mais fácil de cometer e o mais caro: cobra
        // duas vezes a mesma produção e a conferência só aparece na auditoria.
        const sobreposta = existentes.find(
          nota =>
            nota.status !== "cancelada" &&
            periodosSobrepostos(
              input.periodStart,
              input.periodEnd,
              nota.periodStart.toISOString().slice(0, 10),
              nota.periodEnd.toISOString().slice(0, 10)
            )
        );
        if (sobreposta) {
          throw conflict(
            `O período se sobrepõe à medição ${sobreposta.number} ` +
              `(${sobreposta.periodStart.toISOString().slice(0, 10)} a ` +
              `${sobreposta.periodEnd.toISOString().slice(0, 10)}).`
          );
        }

        const dados = await coletarDadosMedicao(
          db,
          input.projectId,
          new Date(`${input.periodStart}T00:00:00Z`),
          new Date(`${input.periodEnd}T23:59:59.999Z`)
        );
        const medicao = calcularMedicao({ ...dados, retentionPercent: input.retentionPercent });

        if (medicao.itens.length === 0) {
          throw badRequest(
            medicao.avisos[0] ?? "Não há produção a medir neste período."
          );
        }

        // O número da nota é sequencial por obra e nunca reaproveita: se uma
        // nota é cancelada, o número fica com o histórico.
        const proximoNumero =
          existentes.reduce((maior, nota) => Math.max(maior, nota.number), 0) + 1;

        const [salva] = await db
          .insert(measurements)
          .values({
            projectId: input.projectId,
            number: proximoNumero,
            periodStart: new Date(`${input.periodStart}T00:00:00Z`),
            periodEnd: new Date(`${input.periodEnd}T00:00:00Z`),
            status: "rascunho",
            retentionPercent: input.retentionPercent.toFixed(2),
            notes: input.notes ?? null,
            createdBy: ctx.user.id,
          })
          .returning({ id: measurements.id });

        await db.insert(measurementItems).values(
          medicao.itens.map(item => ({
            measurementId: salva.id,
            budgetItemId: item.budgetItemId,
            description: item.description,
            unit: item.unit,
            quantity: item.quantidadeNoPeriodo.toFixed(3),
            unitPrice: item.unitPrice.toFixed(2),
            amount: item.valorNoPeriodo.toFixed(2),
          }))
        );

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: "measurement_created",
          payload: {
            measurementId: salva.id,
            number: proximoNumero,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            bruto: medicao.bruto,
            liquido: medicao.liquido,
            itens: medicao.itens.length,
            at: new Date().toISOString(),
          },
        });

        return {
          id: salva.id,
          number: proximoNumero,
          ...medicao,
        };
      }),

    /**
     * Avança (ou volta) o status da nota.
     *
     * Transição inválida é conflito, não erro de validação: o pedido faz
     * sentido, o estado é que não permite. `paga` e `cancelada` são terminais —
     * dinheiro que entrou ou nota que morreu não se "descancela".
     */
    avancarStatus: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          measurementId: z.number().int().positive(),
          status: z.enum([
            "rascunho",
            "em_aprovacao",
            "aprovada",
            "faturada",
            "paga",
            "cancelada",
          ]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const [nota] = await db
          .select()
          .from(measurements)
          .where(
            and(
              eq(measurements.id, input.measurementId),
              eq(measurements.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!nota) throw notFound("Medição não encontrada.");

        if (nota.status === input.status) {
          return { id: nota.id, status: nota.status };
        }

        const de = nota.status as MedicaoStatus;
        const para = input.status as MedicaoStatus;
        if (!podeTransicionar(de, para)) {
          throw conflict(`Não é possível passar de "${de}" para "${para}".`);
        }
        // Medições de treinamento podem existir como rascunho para QA, mas
        // nunca devem ser atestadas, faturadas ou usadas em controle financeiro.
        if (para === "aprovada" && nota.notes?.includes("[SIMULACAO_QA]")) {
          throw badRequest("Boletim de simulação não pode ser aprovado. Gere medição com produção real, orçamento rastreável e evidências de fiscalização.");
        }

        const agora = new Date();
        await db
          .update(measurements)
          .set({
            status: para,
            updatedAt: agora,
            approvedAt: para === "aprovada" ? agora : nota.approvedAt,
            approvedBy: para === "aprovada" ? ctx.user.id : nota.approvedBy,
            invoicedAt: para === "faturada" ? agora : nota.invoicedAt,
            paidAt: para === "paga" ? agora : nota.paidAt,
          })
          .where(eq(measurements.id, nota.id));

        await db.insert(projectAuditEvents).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          action: `measurement_${para}`,
          payload: {
            measurementId: nota.id,
            number: nota.number,
            de,
            para,
            at: agora.toISOString(),
          },
        });

        return { id: nota.id, status: para };
      }),

    /**
     * Curva de desembolso: o que já saiu, o que está planejado e o que deve sair
     * se o custo continuar no ritmo medido pelo CPI.
     *
     * O CPI vem do EVM de propósito — duas contas de CPI na mesma obra é a
     * receita para o painel de custo e o painel de caixa discordarem.
     */
    desembolso: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const asOfIso = input.asOf ?? hojeNoBrasil();
        const [project] = await db
          .select({ plannedStart: projects.plannedStart })
          .from(projects)
          .where(eq(projects.id, input.projectId))
          .limit(1);
        if (!project?.plannedStart) {
          return {
            available: false as const,
            asOf: asOfIso,
            meses: [],
            alertas: [],
            cpi: null,
            atividadesSemItem: 0,
            note: "Defina o início planejado da obra para calcular a curva de desembolso.",
          };
        }
        const currentPlanVersionId = await getCurrentPlanVersionId(db, input.projectId);

        const dados = await coletarDadosDesembolso(
          db,
          input.projectId,
          asOfIso,
          currentPlanVersionId
        );

        const evmDados = await coletarDadosEvms(
          db,
          input.projectId,
          new Date(`${asOfIso}T23:59:59.999Z`),
          currentPlanVersionId
        );
        const evm = computeEvm({
          asOfIso: evmDados.asOfIso,
          plannedStartIso: evmDados.plannedStartIso,
          calendar: evmDados.calendar,
          baseline: evmDados.baseline,
          items: evmDados.items,
          activities: evmDados.activities,
          actualByActivity: evmDados.actualByActivity,
          costByActivity: evmDados.costByActivity,
          costByItem: evmDados.costByItem,
          costUnallocated: evmDados.costUnallocated,
          costEntryCount: evmDados.costEntryCount,
        });

        // CPI sem arredondar: `evm.cpi` é exibido com 2 casas, e usar o valor
        // exibido para projetar dinheiro real espalha o erro por todo o futuro.
        const cpi = evm.ac && evm.ac > 0 ? evm.ev / evm.ac : null;

        const resultado = computeDesembolso({
          plannedStartIso: dados.plannedStartIso,
          calendar: dados.calendar,
          atividades: dados.atividades,
          custoRealPorMes: dados.custoRealPorMes,
          hojeMes: asOfIso.slice(0, 7),
          cpi,
        });

        const alertas = [...resultado.alertas];
        if (dados.atividadesSemItem > 0) {
          alertas.push(
            `${dados.atividadesSemItem} atividade(s) sem item de orçamento não entram na curva planejada — o desembolso previsto está subestimado.`
          );
        }

        return {
          available: true as const,
          asOf: asOfIso,
          ...resultado,
          alertas,
          cpi,
          atividadesSemItem: dados.atividadesSemItem,
        };
      }),
  }),

  /**
   * Documentos da obra.
   *
   * O arquivo vive no próprio banco (`project_documents.content` é bytea), então
   * não há storage externo a configurar. O tRPC transporta JSON e não tem tipo
   * binário: o upload recebe base64 e o download devolve base64 — mesmo caminho
   * que `catalog.importPriceSheet` já usa com `.xls`.
   *
   * `analysisStatus` nasce 'pending' e quem o move é o extrator de serviços
   * (`documents.extrairServicos`): 'extraida' quando saiu serviço do arquivo,
   * 'nao_suportada' quando o formato não tem leitor — DWG, PDF e imagem entram
   * nessa lista hoje, com o motivo declarado na resposta.
   */
  documents: router({
    /** Metadados dos documentos da obra. Nunca devolve o conteúdo. */
    list: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        // Selecionar `content` aqui arrastaria todos os arquivos da obra para
        // dentro de uma resposta de listagem — é o erro clássico deste desenho.
        return db
          .select({
            id: projectDocuments.id,
            fileName: projectDocuments.fileName,
            mimeType: projectDocuments.mimeType,
            sizeBytes: projectDocuments.sizeBytes,
            analysisStatus: projectDocuments.analysisStatus,
            ownerUserId: projectDocuments.ownerUserId,
            createdAt: projectDocuments.createdAt,
          })
          .from(projectDocuments)
          .where(eq(projectDocuments.projectId, input.projectId))
          .orderBy(desc(projectDocuments.createdAt));
      }),

    upload: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          fileName: z.string().trim().min(1).max(255),
          mimeType: z.string().trim().min(1).max(120),
          // base64 do arquivo. Mesmo teto do importPriceSheet: 40 MB de base64
          // ≈ 30 MB de arquivo.
          contentBase64: z.string().min(1).max(40_000_000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);

        const extensao = (input.fileName.split(".").pop() ?? "").toLowerCase();
        if (!input.fileName.includes(".") || !EXTENSOES_DE_DOCUMENTO.has(extensao)) {
          throw badRequest(
            `Tipo de arquivo não aceito (${input.fileName}). Aceitos: ${[...EXTENSOES_DE_DOCUMENTO]
              .sort()
              .join(", ")}.`
          );
        }
        // `Buffer.from(x, "base64")` ignora caractere inválido em silêncio: sem
        // esta checagem, lixo vira arquivo vazio sem erro.
        if (!/^[A-Za-z0-9+/=\s]+$/.test(input.contentBase64)) {
          throw badRequest("O conteúdo enviado não é base64 válido.");
        }
        const conteudo = Buffer.from(input.contentBase64, "base64");
        if (conteudo.byteLength === 0) throw badRequest("Arquivo vazio.");

        const [criado] = await db
          .insert(projectDocuments)
          .values({
            projectId: input.projectId,
            ownerUserId: ctx.user.id,
            fileName: input.fileName,
            mimeType: input.mimeType,
            sizeBytes: conteudo.byteLength,
            content: conteudo,
            // Sem extrator: o documento entra e permanece pendente.
            analysisStatus: "pending",
            extractedText: null,
          })
          .returning({
            id: projectDocuments.id,
            fileName: projectDocuments.fileName,
            sizeBytes: projectDocuments.sizeBytes,
            analysisStatus: projectDocuments.analysisStatus,
          });
        return criado;
      }),

    /** Conteúdo de um documento, em base64. Um por vez, de propósito. */
    download: protectedProcedure
      .input(z.object({ documentId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [documento] = await db
          .select({
            id: projectDocuments.id,
            projectId: projectDocuments.projectId,
            fileName: projectDocuments.fileName,
            mimeType: projectDocuments.mimeType,
            content: projectDocuments.content,
          })
          .from(projectDocuments)
          .where(eq(projectDocuments.id, input.documentId))
          .limit(1);
        if (!documento) throw notFound("Documento não encontrado.");
        await assertAccessibleProject(db, documento.projectId, ctx.user.id);
        return {
          id: documento.id,
          fileName: documento.fileName,
          mimeType: documento.mimeType,
          contentBase64: documento.content.toString("base64"),
        };
      }),

    /**
     * Extração de serviços a partir do documento.
     *
     * Leitura pura: devolve o que conseguiu medir e o que ficou pendente. Não
     * cria nó de EAP nem grava proposta — quem decide o que entra é o engenheiro,
     * na fila de revisão.
     */
    extrairServicos: protectedProcedure
      .input(z.object({ documentId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [documento] = await db
          .select()
          .from(projectDocuments)
          .where(eq(projectDocuments.id, input.documentId))
          .limit(1);
        if (!documento) throw notFound("Documento não encontrado.");
        await assertAccessibleProject(db, documento.projectId, ctx.user.id);

        const resultado = extrairDeDocumento({
          arquivo: documento.fileName,
          mimeType: documento.mimeType,
          conteudo: Buffer.from(documento.content),
        });
        await db.update(projectDocuments).set({
          // O estado é declarado pelo próprio extrator: 'extraida' só quando
          // saiu serviço, 'nao_suportada' quando o formato não tem leitor.
          analysisStatus: ehRecusa(resultado) ? "nao_suportada" : "extraida",
          extractedText: ehRecusa(resultado)
            ? null
            : resultado.itens.map(item => item.descricao).join("\n").slice(0, 100_000),
          updatedAt: new Date(),
        }).where(eq(projectDocuments.id, documento.id));

        return {
          documento: { id: documento.id, fileName: documento.fileName },
          resultado,
        };
      }),

    /**
     * Extração + proposta de EAP em rascunho, para a fila de revisão que já
     * existe na aba EAP. Nada é aplicado aqui: a proposta fica gravada como
     * 'proposed' e o engenheiro aceita, recusa e confirma confiança baixa.
     */
    proporEapDaExtracao: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), documentId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [documento] = await db
          .select()
          .from(projectDocuments)
          .where(and(eq(projectDocuments.id, input.documentId), eq(projectDocuments.projectId, input.projectId)))
          .limit(1);
        if (!documento) throw notFound("Documento não encontrado nesta obra.");

        const resultado = extrairDeDocumento({
          arquivo: documento.fileName,
          mimeType: documento.mimeType,
          conteudo: Buffer.from(documento.content),
        });
        if (ehRecusa(resultado)) {
          await db.update(projectDocuments).set({
            analysisStatus: "nao_suportada",
            updatedAt: new Date(),
          }).where(eq(projectDocuments.id, documento.id));
          throw badRequest(`${resultado.motivo} ${resultado.comoResolver}`.trim());
        }
        if (resultado.itens.length === 0) {
          throw badRequest(
            resultado.pendencias[0]
              ?? "O documento foi lido, mas nenhum serviço pôde ser reconhecido.",
          );
        }

        const proposal = propostaDaExtracao(resultado, { raiz: `Escopo extraído de ${documento.fileName}` });
        // Mesmo caminho da análise da EAP: a proposta mais nova substitui a
        // anterior, e a revisão mostra sempre uma só.
        await db.update(agentMemories).set({ status: "obsolete", updatedAt: new Date() }).where(and(
          eq(agentMemories.projectId, input.projectId),
          eq(agentMemories.ownerUserId, ctx.user.id),
          eq(agentMemories.category, "eap_proposal"),
          eq(agentMemories.status, "proposed"),
        ));
        await db.insert(agentMemories).values({
          projectId: input.projectId,
          ownerUserId: ctx.user.id,
          scope: "project",
          category: "eap_proposal",
          memoryKey: "latest",
          valueJson: JSON.stringify(proposal),
          sourceType: "arquimedes",
          sourceRef: `extracao:${documento.fileName}`,
          confidence: "medium",
          status: "proposed",
        });
        await db.update(projectDocuments).set({
          analysisStatus: "extraida",
          extractedText: resultado.itens.map(item => item.descricao).join("\n").slice(0, 100_000),
          updatedAt: new Date(),
        }).where(eq(projectDocuments.id, documento.id));

        return {
          proposta: proposal,
          resumo: resultado.resumo,
          pendencias: resultado.pendencias,
          fonte: resultado.fonte,
          arquivo: documento.fileName,
        };
      }),

    remove: protectedProcedure
      .input(z.object({ documentId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const [documento] = await db
          .select({ id: projectDocuments.id, projectId: projectDocuments.projectId })
          .from(projectDocuments)
          .where(eq(projectDocuments.id, input.documentId))
          .limit(1);
        if (!documento) throw notFound("Documento não encontrado.");
        await assertAccessibleProject(db, documento.projectId, ctx.user.id);
        await db.delete(projectDocuments).where(eq(projectDocuments.id, input.documentId));
        return { id: input.documentId, removido: true };
      }),
  }),

  integrations: router({
    projectMappings: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db)
          return mcpProviders.map(provider => ({
            provider,
            externalProjectId: null,
            endpointUrl: mcpEndpoint(provider),
            syncState: "unconfigured" as const,
            lastSyncedAt: null,
            lastError: null,
          }));
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const rows = await db
          .select()
          .from(projectMcpIntegrations)
          .where(eq(projectMcpIntegrations.projectId, input.projectId));
        return mcpProviders.map(provider => {
          const row = rows.find(item => item.provider === provider);
          return row
            ? { ...row, endpointUrl: row.endpointUrl }
            : {
                provider,
                externalProjectId: null,
                endpointUrl: mcpEndpoint(provider),
                syncState: "unconfigured" as const,
                lastSyncedAt: null,
                lastError: null,
              };
        });
      }),
    saveProjectMapping: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          provider: mcpProviderSchema,
          externalProjectId: z
            .string()
            .trim()
            .min(1)
            .max(180)
            .refine(value => value.toLowerCase() !== "default", {
              message: "O project_id default não pode ser usado em obra real.",
            }),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        await db
          .insert(projectMcpIntegrations)
          .values({
            projectId: input.projectId,
            provider: input.provider,
            externalProjectId: input.externalProjectId,
            endpointUrl: mcpEndpoint(input.provider),
            syncState: "pending",
            lastError: null,
          })
          .onConflictDoUpdate({
            target: [projectMcpIntegrations.projectId, projectMcpIntegrations.provider],
            set: {
              externalProjectId: input.externalProjectId,
              endpointUrl: mcpEndpoint(input.provider),
              syncState: "pending",
              lastError: null,
            },
          });
        return {
          saved: true as const,
          provider: input.provider,
          externalProjectId: input.externalProjectId,
        };
      }),
    homologateProject: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const mappings = await db
          .select()
          .from(projectMcpIntegrations)
          .where(eq(projectMcpIntegrations.projectId, input.projectId));
        const externalProjectIds = Object.fromEntries(
          mcpProviders.map(provider => {
            const value = mappings.find(
              item => item.provider === provider
            )?.externalProjectId;
            if (!value || value.toLowerCase() === "default") {
              throw badRequest(
                `Cadastre o project_id externo do MCP ${provider} antes da homologação.`
              );
            }
            return [provider, value] as const;
          })
        ) as Record<McpProvider, string>;
        const endpoints = Object.fromEntries(
          mcpProviders.map(provider => [provider,
            mappings.find(row => row.provider === provider)?.endpointUrl ?? ""])
        ) as Record<McpProvider, string>;
        const clients = createProjectConstructionMcpClients(endpoints);
        const result = await runConstructionMcpHomologation(
          externalProjectIds,
          requestIdFrom(ctx),
          clients
        );
        // Smoke de conexão nunca é suficiente: comparar dados da versão aprovada.
        const snapshot = await approvedSnapshotForMcpAudit(db, input.projectId);
        const audit = await auditApprovedSnapshot(snapshot, clients);
        await Promise.all(
          mcpProviders.map(provider => {
            const server = result.servers[provider];
            const mathematicallyApproved = provider === "eap"
              ? audit.eap.status === "passed"
              : provider === "cronograma" ? audit.cpm.status === "passed" : false;
            const ready = server.status === "passed" && mathematicallyApproved;
            const detail = provider === "eap" ? audit.eap.errors.join("; ")
              : provider === "cronograma" ? audit.cpm.error ??
                (audit.cpm.differences.length ?
                  `Divergências CPM: ${audit.cpm.differences.length} atividades` : "")
                : audit.lob.reason;
            return db
              .update(projectMcpIntegrations)
              .set({
                syncState: ready ? "ready" :
                  server.status === "failed" ? "error" : "pending",
                lastError: server.error ?? (ready ? null : detail),
                // Homologar transporte NÃO é sincronizar dados da obra.
                // Não sobrescrever um timestamp de sincronização anterior.
                lastSyncedAt: undefined,
              })
              .where(
                and(
                  eq(projectMcpIntegrations.projectId, input.projectId),
                  eq(projectMcpIntegrations.provider, provider)
                )
              );
          })
        );
        return { ...result, approvedPlanAudit: audit };
      }),
    phase7PreviewImport: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const plan = await buildPhase7PlanForProject(db, input.projectId);
        return {
          projectId: input.projectId,
          projectExternalId: plan.projectExternalId,
          counts: {
            wbsNodes: plan.wbsNodes.length,
            activities: plan.activities.length,
            dependencies: plan.dependencies.length,
          },
          criticalPath: plan.criticalPath,
          totalDurationDays: plan.totalDurationDays,
          plan,
        };
      }),
    phase7ImportLocal: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          confirmationPhrase: z.literal("CONFIRMAR"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const plan = await buildPhase7PlanForProject(db, input.projectId);
        const writable = await ensureWritablePlanVersion(input.projectId, ctx.user.id);
        const imported = await persistPhase7Plan(db, input.projectId, plan, writable.id);
        return {
          imported: true as const,
          projectId: input.projectId,
          projectExternalId: plan.projectExternalId,
          ...imported,
        };
      }),
    mutationPreview: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          provider: mcpProviderSchema,
          toolName: z.string().min(1).max(100),
          args: z.record(z.string(), z.unknown()).default({}),
          idempotencyKey: z.string().trim().min(8).max(128).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        if (!CONTROLLED_MUTATION_POLICY[input.provider].has(input.toolName)) {
          throw forbidden(
            `A ferramenta ${input.toolName} ainda não está liberada para mutação controlada.`
          );
        }
        const argsJson = JSON.stringify(input.args);
        if (argsJson.length > 16_000) {
          throw badRequest(
            "Os argumentos da mutação excedem o limite permitido."
          );
        }
        const mapping = await db
          .select()
          .from(projectMcpIntegrations)
          .where(
            and(
              eq(projectMcpIntegrations.projectId, input.projectId),
              eq(projectMcpIntegrations.provider, input.provider)
            )
          )
          .limit(1);
        const externalProjectId = mapping[0]?.externalProjectId;
        if (
          !externalProjectId ||
          externalProjectId.toLowerCase() === "default"
        ) {
          throw badRequest(
            "Cadastre um project_id externo válido antes da prévia."
          );
        }
        const idempotencyKey = input.idempotencyKey ?? randomUUID();
        const existing = await db
          .select()
          .from(mcpMutationOperations)
          .where(eq(mcpMutationOperations.idempotencyKey, idempotencyKey))
          .limit(1);
        if (existing[0]) {
          if (existing[0].userId !== ctx.user.id) {
            throw conflict(
              "A chave de idempotência já pertence a outro usuário."
            );
          }
          return existing[0];
        }
        const confirmationToken = randomUUID();
        await db.insert(mcpMutationOperations).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          provider: input.provider,
          toolName: input.toolName,
          externalProjectId,
          idempotencyKey,
          confirmationToken,
          argsJson,
          status: "preview",
        });
        const created = await db
          .select()
          .from(mcpMutationOperations)
          .where(eq(mcpMutationOperations.idempotencyKey, idempotencyKey))
          .limit(1);
        if (!created[0])
          throw new Error("Não foi possível registrar a prévia.");
        return created[0];
      }),
    confirmMutation: protectedProcedure
      .input(
        z.object({
          operationId: z.number().int().positive(),
          confirmationToken: z.string().min(20).max(64),
          confirmationPhrase: z.literal("CONFIRMAR"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        const operations = await db
          .select()
          .from(mcpMutationOperations)
          .where(
            and(
              eq(mcpMutationOperations.id, input.operationId),
              eq(mcpMutationOperations.userId, ctx.user.id)
            )
          )
          .limit(1);
        const operation = operations[0];
        if (!operation) throw notFound("Prévia não encontrada.");
        await assertAccessibleProject(db, operation.projectId, ctx.user.id);
        if (operation.status === "succeeded") {
          return {
            operation,
            replayed: true as const,
            result: operation.resultJson
              ? JSON.parse(operation.resultJson)
              : null,
          };
        }
        if (
          operation.status !== "preview" ||
          operation.confirmationToken !== input.confirmationToken
        ) {
          throw badRequest("A prévia não está aguardando confirmação válida.");
        }
        const claimed = await db
          .update(mcpMutationOperations)
          .set({ status: "executing", confirmedAt: new Date() })
          .where(
            and(
              eq(mcpMutationOperations.id, operation.id),
              eq(mcpMutationOperations.status, "preview")
            )
          );
        if (!("affectedRows" in claimed) || claimed.affectedRows !== 1) {
          throw conflict("A operação já foi confirmada ou está em execução.");
        }
        try {
          const result = await callControlledMcpTool(
            operation.provider,
            operation.toolName,
            JSON.parse(operation.argsJson)
          );
          const resultJson = JSON.stringify(result);
          await db
            .update(mcpMutationOperations)
            .set({
              status: "succeeded",
              resultJson,
              executedAt: new Date(),
              error: null,
            })
            .where(eq(mcpMutationOperations.id, operation.id));
          return {
            operationId: operation.id,
            replayed: false as const,
            result,
          };
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Falha na mutação MCP.";
          await db
            .update(mcpMutationOperations)
            .set({ status: "failed", error: message, executedAt: new Date() })
            .where(eq(mcpMutationOperations.id, operation.id));
          throw new Error(message);
        }
      }),
    runIntegratedHomologation: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          mutationOperationId: z.number().int().positive().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        let mutationEvidence: {
          operationId: number | null;
          status: string;
          toolName: string | null;
        } = { operationId: null, status: "não informado", toolName: null };
        if (input.mutationOperationId) {
          const operation = await db
            .select()
            .from(mcpMutationOperations)
            .where(
              and(
                eq(mcpMutationOperations.id, input.mutationOperationId),
                eq(mcpMutationOperations.projectId, input.projectId),
                eq(mcpMutationOperations.userId, ctx.user.id)
              )
            )
            .limit(1);
          if (!operation[0])
            throw notFound("Mutação de evidência não encontrada.");
          if (operation[0].status !== "succeeded") {
            throw badRequest("A mutação de evidência precisa estar concluída.");
          }
          mutationEvidence = {
            operationId: operation[0].id,
            status: operation[0].status,
            toolName: operation[0].toolName,
          };
        }
        const mappings = await db
          .select()
          .from(projectMcpIntegrations)
          .where(eq(projectMcpIntegrations.projectId, input.projectId));
        const externalProjectIds = Object.fromEntries(
          mcpProviders.map(provider => {
            const value = mappings.find(
              item => item.provider === provider
            )?.externalProjectId;
            if (!value || value.toLowerCase() === "default") {
              throw badRequest(
                `Cadastre o project_id externo do MCP ${provider} antes do E2E.`
              );
            }
            return [provider, value] as const;
          })
        ) as Record<McpProvider, string>;
        const requestId = requestIdFrom(ctx);
        const plan = {
          readOnlyProbe: true,
          mutationEvidence: mutationEvidence.operationId,
          reconciliation: true,
          externalProjectIds,
        };
        await db.insert(mcpHomologationRuns).values({
          projectId: input.projectId,
          userId: ctx.user.id,
          requestId,
          status: "read_only_running",
          planJson: JSON.stringify(plan),
          startedAt: new Date(),
        });
        const projectEndpoints = Object.fromEntries(
          mcpProviders.map(provider => [provider,
            mappings.find(row => row.provider === provider)?.endpointUrl ?? ""])
        ) as Record<McpProvider, string>;
        const result = await runConstructionMcpHomologation(
          externalProjectIds,
          requestId,
          createProjectConstructionMcpClients(projectEndpoints)
        );
        const allPassed = Object.values(result.servers).every(
          server => server.status === "passed"
        );
        const finalStatus = mutationEvidence.operationId
          ? allPassed
            ? "reconciled"
            : "read_only_degraded"
          : allPassed
            ? "read_only_passed"
            : "read_only_degraded";
        const reconciliation = {
          projectId: input.projectId,
          mutation: mutationEvidence,
          checks: [
            "vínculos externos presentes",
            "probes somente leitura executados",
            "mutação de evidência concluída antes da reconciliação",
          ],
        };
        const runRows = await db
          .select({ id: mcpHomologationRuns.id })
          .from(mcpHomologationRuns)
          .where(eq(mcpHomologationRuns.requestId, requestId))
          .limit(1);
        if (!runRows[0]) throw notFound("Execução E2E não foi registrada.");
        await db
          .update(mcpHomologationRuns)
          .set({
            status: finalStatus,
            readOnlyResultJson: JSON.stringify(result),
            reconciliationJson: JSON.stringify(reconciliation),
            finishedAt: new Date(),
          })
          .where(eq(mcpHomologationRuns.id, runRows[0].id));
        return {
          runId: runRows[0].id,
          status: finalStatus,
          requestId,
          mutationEvidence,
          result,
          reconciliation,
        };
      }),
    mcpStatus: protectedProcedure.query(({ ctx }) => {
      return getConstructionMcpStatus(requestIdFrom(ctx));
    }),
    mcpReadOnlyCall: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          domain: z.enum(["eap", "cronograma", "ganttLob"]),
          toolName: z.string().min(1).max(100),
          args: z.record(z.string(), z.unknown()).default({}),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Banco de dados não configurado.");
        await assertAccessibleProject(db, input.projectId, ctx.user.id);
        const [mapping] = await db
          .select({
            externalProjectId: projectMcpIntegrations.externalProjectId,
            endpointUrl: projectMcpIntegrations.endpointUrl,
          })
          .from(projectMcpIntegrations)
          .where(
            and(
              eq(projectMcpIntegrations.projectId, input.projectId),
              eq(projectMcpIntegrations.provider, input.domain)
            )
          )
          .limit(1);
        const externalProjectId = mapping?.externalProjectId;
        if (
          PROJECT_SCOPED_READ_ONLY_TOOLS.has(input.toolName) &&
          (!externalProjectId || externalProjectId.toLowerCase() === "default")
        ) {
          throw forbidden(
            `Nenhum project_id autorizado para o MCP ${input.domain}.`
          );
        }
        const args = { ...input.args };
        if (PROJECT_SCOPED_READ_ONLY_TOOLS.has(input.toolName)) {
          args.project_id = externalProjectId;
        }
        // Nunca enviar chamadas de uma obra para a URL global de outra.
        if (!mapping?.endpointUrl) throw badRequest("Endpoint MCP da obra não configurado.");
        const endpoint = validateProjectMcpEndpoint(input.domain, mapping.endpointUrl);
        const client = new McpClient(endpoint, {
          name: "plataforma-obras-consulta-publica", timeoutMs: ENV.mcpTimeoutMs,
        });
        if (!MCP_TOOL_POLICY.readOnly.has(input.toolName as never)) {
          throw forbidden("Ferramenta não autorizada para consulta sem escrita.");
        }
        return client.callTool(input.toolName, args);
      }),
  }),
});

export type AppRouter = typeof appRouter;
