import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { agentMemories, projects, scheduleActivities, wbsNodes } from "../../drizzle/schema";
import type { ArquimedesEapProposal } from "../agent/core/types";
import { getDb } from "../db";
import { validateAndNormalizeEapProposal, validateEap } from "./eap-validator";
import { ensureWritablePlanVersion } from "./plan-versions";
import { badRequest, conflict, forbidden } from "../_core/errors";
import { validarUnidadeDoPlano } from "../../shared/unidade-do-plano";

const EAP_MEASUREMENT_UNITS = ["m²", "m³", "ml", "un", "pt", "vb", "conj", "kg"] as const;

/**
 * Unidade da proposta → vocabulário canônico, ou recusa com o nome do item.
 *
 * O `z.object` acima já restringe ao vocabulário; esta função existe para o
 * caminho que NÃO passa por ele (item montado em código, importação, teste) e
 * para transformar a divergência em mensagem em vez de string estranha no banco.
 */
function unidadeDaProposta(
  unidade: string | null | undefined,
  codigo: string,
  nome: string,
): string | null {
  const validada = validarUnidadeDoPlano(unidade);
  if (validada.erro) {
    throw badRequest(`${codigo} "${nome}": ${validada.erro}`);
  }
  return validada.unidade;
}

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
  projectId: number;
  userId: number;
  proposal: ArquimedesEapProposal;
}) {
  const validatedInput = eapProposalInput.safeParse(args.proposal);
  if (!validatedInput.success) {
    const details = validatedInput.error.issues
      .slice(0, 8)
      .map(issue => `${issue.path.length ? issue.path.join(".") : "proposal"}: ${issue.message}`)
      .join("; ");
    throw badRequest(`A proposta estruturada da EAP está incompleta ou fora do contrato. Corrija: ${details}`);
  }
  args = { ...args, proposal: validatedInput.data as ArquimedesEapProposal };
  const db = await getDb();
  if (!db) throw new Error("Banco de dados não configurado.");
  const [accessibleProject] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, args.projectId), eq(projects.ownerUserId, args.userId)))
    .limit(1);
  if (!accessibleProject) throw forbidden("Obra não encontrada ou sem permissão de acesso.");

  const writable = await ensureWritablePlanVersion(args.projectId, args.userId, { acao: "aplicação da proposta de EAP" });
  const currentNodes = await db
    .select()
    .from(wbsNodes)
    .where(and(eq(wbsNodes.projectId, args.projectId), eq(wbsNodes.versionId, writable.id)));
  const proposal = validateAndNormalizeEapProposal(currentNodes, args.proposal);
  if (!proposal.validation?.valid) {
    // Dizer SÓ "a proposta contém inconsistências" deixava o engenheiro sem
    // saída: era exatamente o que a tela mostrava quando 20 itens caíam sob um
    // pacote de trabalho (que é terminal). O motivo tem de vir junto.
    const erros = (proposal.validation?.issues ?? [])
      .filter(item => item.severity === "error")
      .slice(0, 5)
      .map(item => item.message);
    throw badRequest(
      "A proposta não pode ser aplicada como está"
      + (erros.length ? `: ${erros.join(" ")}` : ".")
      + " Atualize a análise da EAP e revise a estrutura antes de aplicar."
    );
  }

  // ---------------------------------------------------------------- revisão
  // Fila de revisão da extração: o engenheiro recusa itens na prévia e o que
  // foi recusado NÃO entra na EAP. Duas travas:
  //   1. item recusado com filho aceito é conflito (o filho ficaria sem pai);
  //   2. candidato de baixa confiança exige confirmação explícita.
  const confiancaMinima = validatedInput.data.confiancaMinima ?? 0.6;
  const rejeitados = new Set(validatedInput.data.rejeitados ?? []);
  const aceitarBaixa = validatedInput.data.aceitarBaixaConfianca ?? false;
  // A normalização da proposta não garante carregar campos novos; a confiança é
  // lida do contrato de entrada, que é a fonte que o extrator assinou.
  const confiancaPorCodigo = new Map<string, number>();
  for (const item of validatedInput.data.nodes) {
    if (item.code && item.confidence != null) confiancaPorCodigo.set(item.code, item.confidence);
  }
  const codigoDoItem = (item: { code?: string; nodeId?: number }) => item.code ?? (item.nodeId == null ? null : `#${item.nodeId}`);
  const rejeitadosNaProposta = proposal.nodes.filter(item => {
    const chave = codigoDoItem(item);
    return chave != null && rejeitados.has(chave);
  });
  for (const item of rejeitadosNaProposta) {
    const chave = codigoDoItem(item);
    const filhoAceito = proposal.nodes.find(outro =>
      outro !== item &&
      outro.parentCode != null &&
      outro.parentCode === chave &&
      !rejeitados.has(codigoDoItem(outro) ?? "")
    );
    if (filhoAceito) {
      throw badRequest(`O item ${chave} foi recusado mas o filho ${codigoDoItem(filhoAceito)} continua aceito. Recuse o filho junto ou mantenha o pai.`);
    }
  }
  const aceitos = proposal.nodes.filter(item => {
    const chave = codigoDoItem(item);
    return chave == null || !rejeitados.has(chave);
  });
  if (!aceitos.length) throw badRequest("Nenhum item foi aceito na revisão da extração; nada foi gravado na EAP.");
  const baixaConfianca = aceitos.filter(item => (confiancaPorCodigo.get(codigoDoItem(item) ?? "") ?? 1) < confiancaMinima);
  if (baixaConfianca.length > 0 && !aceitarBaixa) {
    throw badRequest(
      `${baixaConfianca.length} item(ns) da extração estão abaixo da confiança mínima (${confiancaMinima}): `
      + `${baixaConfianca.slice(0, 5).map(item => {
        const chave = codigoDoItem(item) ?? "?";
        return `${chave} (${Math.round((confiancaPorCodigo.get(chave) ?? 0) * 100)}%)`;
      }).join(", ")}. `
      + "Confirme explicitamente para aplicar, ou recuse estes itens na revisão.",
    );
  }

  const applied = await db.transaction(async tx => {
    const byCode = new Map(currentNodes.map(node => [node.code, node]));
    let created = 0;
    let updated = 0;
    for (const item of aceitos) {
      if (item.operation === "create") {
        const code = item.code;
        if (!code || byCode.has(code)) throw conflict("O código proposto foi ocupado durante a revisão. Atualize a análise da EAP e tente novamente.");
        const parent = item.parentCode ? byCode.get(item.parentCode) : null;
        if (item.parentCode && !parent) throw conflict("O pai da proposta mudou durante a revisão. Atualize a análise da EAP e tente novamente.");
        const [row] = await tx.insert(wbsNodes).values({
          projectId: args.projectId,
          parentId: parent?.id ?? null,
          code,
          name: item.name,
          level: code.split(".").length,
          nodeType: item.nodeType,
          /**
           * A UNIDADE É NORMALIZADA AQUI (11/12/2026).
           *
           * `item.unit` vinha do catálogo/extração cru — "m2", "m3", "und" — e
           * entrava assim na EAP, e da EAP para a atividade. Foi a origem das 47
           * atividades da obra 26 com `m2` em vez de `m²`: a régua do avanço
           * comparava (é tolerante), mas filtro, agrupamento por unidade e o
           * seletor da tela ficavam com duas grafias da mesma unidade.
           *
           * Unidade que não é unidade (qualquer texto) RECUSA a aplicação com o
           * nome do item: entrar em silêncio é o que estraga o dado depois.
           */
          unit: unidadeDaProposta(item.unit, code, item.name),
          plannedQuantity: item.plannedQuantity == null ? null : item.plannedQuantity.toFixed(3),
          plannedDurationDays: item.plannedDurationDays ?? null,
          decompositionBasis: item.decompositionBasis ?? null,
          description: item.description ?? null,
          inclusions: item.inclusions ?? null,
          exclusions: item.exclusions ?? null,
          location: item.location ?? null,
          responsible: item.responsible ?? null,
          acceptanceCriteria: item.acceptanceCriteria ?? null,
          scopeStatus: "rascunho",
          sortOrder: currentNodes.length + created,
          versionId: writable.id,
        }).returning({ id: wbsNodes.id });
        byCode.set(code, { id: row.id, code } as typeof currentNodes[number]);
        created++;
      } else if (item.operation === "update") {
        const existing = item.nodeId == null ? undefined : currentNodes.find(node => node.id === item.nodeId);
        if (!existing) throw conflict("O item da proposta não pertence mais à versão de trabalho. Atualize a análise da EAP.");
        await tx.update(wbsNodes).set({
          name: item.name,
          nodeType: item.nodeType,
          unit: item.unit !== undefined ? unidadeDaProposta(item.unit, existing.code, item.name) : existing.unit,
          plannedQuantity: item.plannedQuantity !== undefined ? item.plannedQuantity == null ? null : item.plannedQuantity.toFixed(3) : existing.plannedQuantity,
          description: item.description !== undefined ? item.description : existing.description,
          inclusions: item.inclusions !== undefined ? item.inclusions : existing.inclusions,
          exclusions: item.exclusions !== undefined ? item.exclusions : existing.exclusions,
          location: item.location !== undefined ? item.location : existing.location,
          responsible: item.responsible !== undefined ? item.responsible : existing.responsible,
          acceptanceCriteria: item.acceptanceCriteria !== undefined ? item.acceptanceCriteria : existing.acceptanceCriteria,
          decompositionBasis: item.decompositionBasis !== undefined ? item.decompositionBasis : existing.decompositionBasis,
        }).where(and(eq(wbsNodes.id, existing.id), eq(wbsNodes.projectId, args.projectId), eq(wbsNodes.versionId, writable.id)));
        updated++;
      }
    }
    await tx.update(agentMemories).set({ status: "obsolete", updatedAt: new Date() }).where(and(
      eq(agentMemories.projectId, args.projectId),
      eq(agentMemories.ownerUserId, args.userId),
      eq(agentMemories.category, "eap_proposal"),
      eq(agentMemories.status, "proposed"),
    ));
    return {
      applied: true as const,
      created,
      updated,
      versionId: writable.id,
      versionNumber: writable.versionNumber,
      baselineCreated: false as const,
      approved: false as const,
      validation: proposal.validation,
      // Trilha da fila de revisão: o que foi recusado continua registrado.
      revisao: {
        avaliados: proposal.nodes.length,
        aplicados: aceitos.length,
        rejeitados: rejeitadosNaProposta.map(item => codigoDoItem(item)).filter((chave): chave is string => chave != null),
        baixaConfiancaConfirmada: baixaConfianca.map(item => codigoDoItem(item)).filter((chave): chave is string => chave != null),
        confiancaMinima,
      },
    };
  });
  const persistedNodes = await db
    .select()
    .from(wbsNodes)
    .where(and(eq(wbsNodes.projectId, args.projectId), eq(wbsNodes.versionId, writable.id)));
  const structuralValidation = validateEap(persistedNodes);
  const persistedByCode = new Map(persistedNodes.map(node => [node.code, node]));
  const persistedById = new Map(persistedNodes.map(node => [node.id, node])); const criadas = await criadasDaPropostaAplicada(db, args.projectId, writable.id, aceitos, persistedByCode, persistedById);
  const parentIds = new Set(persistedNodes.flatMap(node => node.parentId == null ? [] : [node.parentId]));
  const parentCodeById = new Map(persistedNodes.map(node => [node.id, node.parentId == null ? null : persistedById.get(node.parentId)?.code ?? null]));
  const expectedChangesVerified = aceitos.every(item => {
    const persisted = item.operation === "create"
      ? (item.code ? persistedByCode.get(item.code) : undefined)
      : item.operation === "update"
        ? persistedById.get(item.nodeId ?? -1)
        : undefined;
    if (!persisted) return false;
    if (persisted.name !== item.name || persisted.nodeType !== item.nodeType) return false;
    if (item.operation === "create" && parentCodeById.get(persisted.id) !== item.parentCode) return false;
    if (item.unit !== undefined && (persisted.unit ?? null) !== item.unit) return false;
    if (item.plannedQuantity !== undefined) {
      const actualQuantity = persisted.plannedQuantity == null ? null : Number(persisted.plannedQuantity);
      if (actualQuantity !== item.plannedQuantity) return false;
    }
    for (const field of ["description", "inclusions", "exclusions", "location", "responsible", "acceptanceCriteria", "decompositionBasis"] as const) {
      if (item[field] !== undefined && (persisted[field] ?? null) !== item[field]) return false;
    }
    return true;
  });
  return {
    ...applied, criadas,
    verification: {
      persistenceVerified: persistedNodes.length === currentNodes.length + applied.created && expectedChangesVerified,
      expectedChangesVerified,
      nodeCount: persistedNodes.length,
      leafCount: persistedNodes.filter(node => !parentIds.has(node.id)).length,
      structuralErrors: structuralValidation.issues.filter(issue => issue.severity === "error").length,
      structuralWarnings: structuralValidation.issues.filter(issue => issue.severity === "warning").length,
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
