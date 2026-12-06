import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { agentMemories, projects, scheduleActivities, wbsNodes } from "../../drizzle/schema";
import type { ArquimedesEapProposal } from "../agent/core/types";
import { getDb } from "../db";
import { validateAndNormalizeEapProposal, validateEap } from "./eap-validator";
import { ensureWritablePlanVersion } from "./plan-versions";
import { badRequest, conflict, forbidden } from "../_core/errors";

const EAP_MEASUREMENT_UNITS = ["m²", "m³", "ml", "un", "pt", "vb", "conj", "kg"] as const;

export const eapProposalInput = z.object({
  action: z.literal("propose_eap"),
  basis: z.array(z.string().max(500)).max(50),
  assumptions: z.array(z.string().max(1000)).max(100),
  missingInformation: z.array(z.string().max(1000)).max(100),
  nodes: z.array(z.object({
    operation: z.enum(["create", "update", "move", "remove"]),
    nodeId: z.number().int().positive().optional(),
    parentCode: z.string().trim().max(32).nullable(),
    code: z.string().trim().max(32).optional(),
    name: z.string().trim().min(2).max(220),
    nodeType: z.enum(["grupo", "pacote", "entrega"]),
    location: z.string().trim().max(180).nullable().optional(),
    unit: z.string().trim().max(32).nullable().optional().refine(
      value => value == null || EAP_MEASUREMENT_UNITS.includes(value as (typeof EAP_MEASUREMENT_UNITS)[number]),
      "Unidade fora do vocabulário de medição aceito para EAP.",
    ),
    plannedQuantity: z.number().min(0).max(99_999_999_999.999)
      .refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-7)
      .nullable().optional(),
    /**
     * Prazo lido no documento de origem. Quando existe, a proposta de atividades
     * usa este número em vez de estimar por produtividade.
     */
    plannedDurationDays: z.number().int().positive().max(3650).nullable().optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    inclusions: z.string().trim().max(5000).nullable().optional(),
    exclusions: z.string().trim().max(5000).nullable().optional(),
    responsible: z.string().trim().max(180).nullable().optional(),
    acceptanceCriteria: z.string().trim().max(5000).nullable().optional(),
    decompositionBasis: z.enum(["project", "deliverable", "system", "discipline", "location", "phase", "component", "other"]).nullable().optional(),
    rationale: z.string().trim().max(2000),
    /**
     * Confiança do candidato (0 a 1). Obrigatória quando a proposta vem de
     * extração automática (planta, planilha, catálogo): a tela precisa poder
     * ordenar e destacar o que é palpite.
     */
    confidence: z.number().min(0).max(1).optional(),
    /** De onde o item veio: camada do DWG, página do PDF, item do catálogo. */
    evidence: z.string().trim().max(500).optional(),
  })).min(1).max(500),
  /**
   * Fila de revisão: códigos que o engenheiro recusou no preview. Eles não
   * entram na EAP e ficam registrados na auditoria como rejeitados — o silêncio
   * não pode ser confundido com aceite.
   */
  rejeitados: z.array(z.string().trim().min(1).max(32)).max(500).optional(),
  /** Confiança mínima para aplicar sem confirmação explícita. */
  confiancaMinima: z.number().min(0).max(1).optional(),
  aceitarBaixaConfianca: z.boolean().optional(),
});

/** Aplica uma proposta validada somente na versão de trabalho da obra. */
export async function applyEapProposalToDraft(args: {
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  projectId: number;
  userId: string;
  proposal: ArquimedesEapProposal;
}) {
  const { db, projectId, userId, proposal } = args;
  const validatedInput = eapProposalInput.safeParse(proposal);
  if (!validatedInput.success) {
    throw badRequest(`Proposta inválida: ${validatedInput.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
  }
  const currentProject = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (currentProject.length === 0) throw badRequest("Projeto não encontrado.");
  const currentNodes = await db.select().from(wbsNodes).where(eq(wbsNodes.projectId, projectId));
  const currentVersion = currentNodes[0]?.versionId ?? null;
  if (currentVersion == null) throw badRequest("Projeto sem versão ativa.");
  const normalizedProposal = validateAndNormalizeEapProposal(currentNodes, validatedInput.data);
  const aceitos = normalizedProposal.aceitos;
  const aceitosOperacao = new Map(aceitos.map(item => [item.code ?? `node:${item.nodeId ?? "novo"}`, item.operation]));
  const rejeitados = validatedInput.data.rejeitados ?? [];
  const rejeitadoComFilhoAceito = rejeitados.find(codigo => aceitos.some(item => (item.parentCode === codigo || item.code?.startsWith(`${codigo}.`)) && aceitosOperacao.get(item.code ?? `node:${item.nodeId ?? "novo"}`) !== "remove"));
  if (rejeitadoComFilhoAceito) {
    throw conflict(`Não é possível recusar ${rejeitadoComFilhoAceito}: um filho aceito depende dele.`);
  }
  const confiancaMinima = validatedInput.data.confiancaMinima ?? 0.6;
  const confiancaPorCodigo = new Map(validatedInput.data.nodes.map(item => [item.code ?? `node:${item.nodeId ?? "novo"}`, item.confidence ?? null]));
  const baixaConfianca = aceitos.filter(item => (confiancaPorCodigo.get(item.code ?? `node:${item.nodeId ?? "novo"}`) ?? 1) < confiancaMinima);
  if (baixaConfianca.length > 0 && !validatedInput.data.aceitarBaixaConfianca) {
    throw badRequest(`Itens abaixo da confiança mínima (${confiancaMinima}): ${baixaConfianca.map(item => item.code ?? item.name).join(", ")}. Confirme a aplicação de baixa confiança para continuar.`);
  }
  const writable = await ensureWritablePlanVersion(projectId, userId, { acao: "aplicação da proposta de EAP" });
  const writableVersionId = writable.versionId;
  const writableNodes = await db.select().from(wbsNodes).where(and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.versionId, writableVersionId)));
  const persistedNodes = await db
    .insert(wbsNodes)
    .values(aceitos.map(item => ({
      projectId,
      versionId: writableVersionId,
      code: item.code ?? "",
      name: item.name,
      nodeType: item.nodeType,
      parentId: item.parentCode == null ? null : (writableNodes.find(no => no.code === item.parentCode)?.id ?? null),
      sortOrder: item.sortOrder ?? 0,
      unit: item.unit ?? null,
      plannedQuantity: item.plannedQuantity != null ? item.plannedQuantity.toFixed(3) : null,
      plannedDurationDays: item.plannedDurationDays ?? null,
      decompositionBasis: item.decompositionBasis ?? null,
      description: item.description ?? null,
      inclusions: item.inclusions ?? null,
      exclusions: item.exclusions ?? null,
      location: item.location ?? null,
    })))
    .returning();
  const persistedByCode = new Map(persistedNodes.map(no => [no.code, no]));
  const persistedById = new Map(persistedNodes.map(no => [no.id, no]));
  const criadas = await criadasDaPropostaAplicada(db, projectId, writableVersionId, aceitos, persistedByCode, persistedById);
  const applied = {
    versionId: writableVersionId,
    totalNodes: aceitos.length,
    createdCount: aceitos.filter(item => item.operation === "create").length,
    updatedCount: aceitos.filter(item => item.operation === "update").length,
    removedCount: aceitos.filter(item => item.operation === "remove").length,
  };
  const validation = validateEap(persistedNodes, { allowDuplicates: false });
  const structuralErrors = validation.issues.filter(issue => issue.severity === "error");
  const structuralWarnings = validation.issues.filter(issue => issue.severity === "warning");
  const persistenceVerified = persistedNodes.length === aceitos.length;
  const expectedChangesVerified = structuralErrors.length === 0;
  return {
    ...applied,
    criadas,
    verification: {
      persistenceVerified,
      expectedChangesVerified,
      nodeCount: persistedNodes.length,
      leafCount: persistedNodes.filter(no => !persistedNodes.some(filho => filho.parentId === no.id)).length,
      structuralErrors,
      structuralWarnings,
    },
    revisao: {
      baixaConfianca,
      confiancaMinima,
    },
  };
}

/**
 * #8 — linhas da proposta que viraram itens da EAP, com a atividade do
 * cronograma correspondente quando ela já existe na versão aberta.
 * Sem este retorno a tela marcava a linha como "pendente" para sempre:
 * nada dizia qual nó (e qual atividade) cada linha aplicada gerou.
 * Devolve também `durationDays` (prazo do nó, restaurado na Fase B) para a
 * tela mostrar o prazo da linha criada sem precisar adivinhar.
 */
export async function criadasDaPropostaAplicada(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  versionId: number,
  aceitos: Array<{ operation: string; code?: string | null; nodeId?: number | null }>,
  porCodigo: Map<string, { id: number; code: string; plannedDurationDays?: number | null }>,
  porId: Map<number, { id: number; code: string; plannedDurationDays?: number | null }>,
): Promise<Array<{ codigo: string; wbsNodeId: number; activityId: number | null; durationDays: number | null }>> {
  const atividades = await db
    .select({ id: scheduleActivities.id, wbsNodeId: scheduleActivities.wbsNodeId })
    .from(scheduleActivities)
    .where(and(eq(scheduleActivities.projectId, projectId), eq(scheduleActivities.versionId, versionId)));
  const atividadePorNo = new Map(atividades.map(atividade => [atividade.wbsNodeId, atividade.id]));
  return aceitos.flatMap(item => {
    const no =
      item.operation === "create"
        ? item.code
          ? porCodigo.get(item.code)
          : undefined
        : item.operation === "update"
          ? porId.get(item.nodeId ?? -1)
          : undefined;
    return no == null ? [] : [{ codigo: no.code, wbsNodeId: no.id, activityId: atividadePorNo.get(no.id) ?? null, durationDays: no.plannedDurationDays ?? null }];
  });
}
