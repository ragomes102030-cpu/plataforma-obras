import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  projectAuditEvents,
  projectPlanVersions,
  scheduleActivities,
  scheduleDependencies,
  lobActivityLocations,
  wbsNodes,
} from "../../drizzle/schema";
import { getDb } from "../db";
import {
  revincularProducaoAVersao,
  type ResultadoRevinculoProducao,
} from "./revinculo-producao";

export type PlanVersionStatus = "draft" | "proposed" | "approved" | "superseded";

export type PlanVersionSummary = {
  id: number;
  versionNumber: number;
  status: PlanVersionStatus;
  baseVersionId: number | null;
  decisionId: number | null;
  approvedAt: Date | null;
};

/**
 * O que a criação de uma versão devolve, além dos identificadores (Fase B #7):
 * nenhuma versão nasce silenciosa — a tela mostra "Nova versão vN criada por
 * <ação>" com o diff (resumoDasMudancas), e a criação é registrada em
 * `projectAuditEvents` com a ação `plan_version_created`.
 */
export type CriacaoDeVersaoInfo = {
  criadaAgora: boolean;
  motivo: string;
  resumoDasMudancas: string[];
  acao: string;
};

export type WritablePlanVersion = {
  id: number;
  versionNumber: number;
  status: PlanVersionStatus;
} & CriacaoDeVersaoInfo;

export type WritableVersionDecision =
  | {
      kind: "create";
      nextNumber: number;
      baseVersionId: number | null;
      motivo: string;
    }
  | { kind: "reuse"; version: PlanVersionSummary; motivo: string };

/**
 * REGRA DEFINITIVA (Ramon, 07/12/2026): UMA VERSÃO SÓ.
 *
 * - sem nenhuma versão -> cria a v1, que é a versão da obra;
 * - com qualquer versão -> GRAVA NELA. Sempre.
 *
 * Correção pequena não abre v2, v3, v4. Antes, a primeira escrita depois de uma
 * aprovação criava a v+1 como cópia (fork) da aprovada — e o engenheiro via a
 * versão nascer sozinha depois de corrigir um peso, com a EAP inteira duplicada
 * e a medição a religar. O registro do que mudou passou a ser a AUDITORIA
 * (`project_audit_events`, campo a campo) e a BASELINE (`project_baselines`,
 * fotografia congelada). A versão não é mais um contador de correções.
 *
 * Versão nova só existe por ato explícito do engenheiro — e o único ato que
 * cria versão é a captura de baseline nova, quando ele decidir que fechou um
 * ciclo. Nada no fluxo de edição cria versão.
 *
 * O `create` fica reservado à PRIMEIRA versão (baseVersionId null); o fork por
 * cópia continua no código apenas para esse caso de obra que já tinha plano
 * antes do versionamento, em que `adotar`/clone ainda é necessário.
 */
export function resolveWritablePlanVersion(
  versions: PlanVersionSummary[],
): WritableVersionDecision {
  const sorted = [...versions].sort((a, b) => a.versionNumber - b.versionNumber);
  if (!sorted.length)
    return {
      kind: "create",
      nextNumber: 1,
      baseVersionId: null,
      motivo:
        "Primeira versão da obra: ainda não existe versão; a v1 é criada para receber o planejamento e passa a ser a versão em vigor.",
    };
  // A versão em vigor é a aprovada; se a obra ainda não aprovou nada, é a última
  // existente (a v1 em elaboração).
  const vigente = sorted.find(version => version.status === "approved") ?? sorted[sorted.length - 1]!;
  return {
    kind: "reuse",
    version: vigente,
    motivo:
      `A versão em vigor é a v${vigente.versionNumber}: a mudança é gravada nela, `
      + "com o registro do que mudou. Nenhuma versão nova é criada por correção.",
  };
}

function requireDatabase<T>(db: T | null): T {
  if (!db) {
    throw new Error(
      "Banco local indisponível; DATABASE_URL não configurada ou conexão não criada.",
    );
  }
  return db;
}

async function listPlanVersions(projectId: number): Promise<PlanVersionSummary[]> {
  const db = requireDatabase(await getDb());
  const rows = await db
    .select({
      id: projectPlanVersions.id,
      versionNumber: projectPlanVersions.versionNumber,
      status: projectPlanVersions.status,
      baseVersionId: projectPlanVersions.baseVersionId,
      decisionId: projectPlanVersions.decisionId,
      approvedAt: projectPlanVersions.approvedAt,
    })
    .from(projectPlanVersions)
    .where(eq(projectPlanVersions.projectId, projectId))
    .orderBy(desc(projectPlanVersions.versionNumber));
  return rows;
}

/**
 * Associa nós órfãos (criados antes do versionamento) à versão informada.
 * Preserva os dados existentes: a primeira versão criada absorve todo o
 * plano atual do projeto.
 */
export async function associateOrphanPlanNodes(
  projectId: number,
  versionId: number,
): Promise<void> {
  const db = requireDatabase(await getDb());
  await db
    .update(wbsNodes)
    .set({ versionId })
    .where(
      and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.versionId)),
    );
  await db
    .update(scheduleActivities)
    .set({ versionId })
    .where(
      and(
        eq(scheduleActivities.projectId, projectId),
        isNull(scheduleActivities.versionId),
      ),
    );
  await db
    .update(scheduleDependencies)
    .set({ versionId })
    .where(
      and(
        eq(scheduleDependencies.projectId, projectId),
        isNull(scheduleDependencies.versionId),
      ),
    );
}

/**
 * A VERSÃO DE TRABALHO — a mais recente que não foi substituída.
 *
 * É a versão que a tela mostra e onde a edição de atividade já caía. Existe como
 * decisão separada de `resolveWritablePlanVersion` porque as duas perguntas são
 * diferentes: "onde corrijo o plano em vigor" (a aprovada) e "onde a obra está
 * sendo mexida hoje" (a mais recente).
 */
function versaoDeTrabalho(versions: PlanVersionSummary[]): WritableVersionDecision {
  const ordenadas = [...versions].sort((a, b) => a.versionNumber - b.versionNumber);
  if (!ordenadas.length) return resolveWritablePlanVersion(versions);
  const trabalho = [...ordenadas].reverse().find(versao => versao.status !== "superseded") ?? ordenadas[ordenadas.length - 1]!;
  return {
    kind: "reuse",
    version: trabalho,
    motivo:
      `A versão de trabalho é a v${trabalho.versionNumber}: é a que a tela mostra e onde a mudança `
      + "de estrutura precisa cair. Nenhuma versão nova é criada por correção.",
  };
}

/**
 * Garante uma versão gravável (draft/proposed) para o estado de trabalho do
 * projeto, criando-a conforme a regra de reabertura quando necessário.
 * Sempre associa os nós órfãos à versão retornada.
 *
 * A ADOÇÃO ESTÁ FORA DOS DOIS RAMOS, E ISSO É O PONTO.
 *
 * A primeira versão deste código era um `if (reuse) return {...}` seguido de
 * `associateOrphanPlanNodes`. O `return` vinha antes, e a adoção nunca rodava
 * quando a versão já existia — que é o caso de toda obra depois da primeira
 * edição. Os nós que nascem sem `versionId` (é assim que os três seeders
 * gravam: nenhum deles conhece versão, porque na criação da obra ela ainda não
 * existe) ficavam órfãos para sempre, e o painel reportava zero numa obra com
 * 117 nós.
 *
 * A adoção é idempotente — `WHERE "versionId" IS NULL` — e por isso roda nos
 * dois caminhos sem custo quando não há o que adotar. O que não pode é voltar
 * para dentro do `if`, porque a diferença entre os dois ramos é a versão
 * escolhida, não a necessidade de reconciliar.
 *
 * Fase B #7: `opts.acao` nomeia a ação que pediu a versão ("edição de início
 * declarado", "aplicação da proposta de EAP", ...). Toda criação devolve
 * `{ versionNumber, motivo, resumoDasMudancas }` e é registrada em auditoria,
 * para a tela mostrar "Nova versão vN criada por <ação>" com o diff.
 */
export async function ensureWritablePlanVersion(
  projectId: number,
  userId: number,
  opts?: {
    acao?: string;
    /**
     * ONDE GRAVAR — "vigente" (padrão) ou "trabalho" (09/12/2026).
     *
     * "Vigente" é a regra da versão única: a correção cai na versão aprovada e
     * nenhuma v2 nasce por isso.
     *
     * "Trabalho" é a versão mais recente — a que a TELA lê. Precisa existir
     * porque, quando o engenheiro abre uma versão nova de propósito, ela fica em
     * rascunho acima da aprovada: a edição de atividade já ia para a versão de
     * trabalho (`getCurrentPlanVersion`), mas mover/criar/editar NÓ DA EAP ia
     * para a aprovada. Resultado na obra 14: mover um item da EAP gravava, e a
     * tela continuava mostrando a estrutura antiga — e a baseline recusava
     * "versão de trabalho em draft" sem que nada fosse para essa versão.
     */
    alvo?: "vigente" | "trabalho";
  },
): Promise<WritablePlanVersion> {
  const acao = opts?.acao ?? "edição do plano";
  const db = requireDatabase(await getDb());
  const versions = await listPlanVersions(projectId);
  const decision = opts?.alvo === "trabalho"
    ? versaoDeTrabalho(versions)
    : resolveWritablePlanVersion(versions);
  if (decision.kind === "reuse") {
    await associateOrphanPlanNodes(projectId, decision.version.id);
    // Reabrir/aproveitar a versão de trabalho religa a produção pelo CÓDIGO da
    // EAP. Sem isso, a medição já lançada continua presa às linhas da geração
    // anterior e a tela a chama de "plano anterior" até alguém aprovar — e no
    // meio do caminho a curva física e o Controle divergem.
    await revincularProducaoAVersao(db, projectId, decision.version.id);
    return {
      id: decision.version.id,
      versionNumber: decision.version.versionNumber,
      status: decision.version.status,
      criadaAgora: false,
      motivo: decision.motivo,
      resumoDasMudancas: [],
      acao,
    };
  }
  return criarVersaoComFork({
    projectId,
    userId,
    acao,
    versionNumber: decision.nextNumber,
    baseVersionId: decision.baseVersionId,
    motivo: decision.motivo,
  });
}

/**
 * ABRE VERSÃO NOVA — e só existe para ato EXPLÍCITO do engenheiro.
 *
 * A regra é uma versão só: nenhuma correção cria versão. Este é o único caminho
 * que cria a v2, v3, ... e ele não é chamado por edição nenhuma. Existe para o
 * caso que o Ramon descreveu — "versão nova só quando eu aprovar uma baseline
 * nova, explicitamente" — e para os testes de fork que verificam a herança de
 * produção, peso, histórico e classificação de LOB entre gerações.
 */
export async function abrirVersaoNovaExplicita(
  projectId: number,
  userId: number,
  motivo: string,
): Promise<WritablePlanVersion> {
  const db = requireDatabase(await getDb());
  const versions = await listPlanVersions(projectId);
  const ultima = [...versions].sort((a, b) => a.versionNumber - b.versionNumber).at(-1) ?? null;
  return criarVersaoComFork({
    projectId,
    userId,
    acao: "abertura explícita de versão nova",
    versionNumber: (ultima?.versionNumber ?? 0) + 1,
    baseVersionId: ultima?.id ?? null,
    motivo,
  });
}

/** Corpo de criação (fork por cópia). Só chamado pelos dois caminhos acima. */
async function criarVersaoComFork(params: {
  projectId: number;
  userId: number;
  acao: string;
  versionNumber: number;
  baseVersionId: number | null;
  motivo: string;
}): Promise<WritablePlanVersion> {
  const { projectId, userId, acao, versionNumber, baseVersionId, motivo } = params;
  const defaultDb = requireDatabase(await getDb());
  const decision = { nextNumber: versionNumber, baseVersionId };
  const db = defaultDb;
  const criada = await db.transaction(async tx => {
    const [created] = await tx
      .insert(projectPlanVersions)
      .values({
        projectId,
        versionNumber: decision.nextNumber,
        status: "draft",
        baseVersionId: decision.baseVersionId,
        createdBy: userId,
        notes: null,
      })
      .$returningIds();
    if (!created) {
      throw new Error("Não foi possível criar uma versão do plano.");
    }
    // Resumo do que a nova versão contém, para o aviso "Nova versão vN criada
    // por <ação>" e para a auditoria (Fase B #7). Sem base, é a primeira versão.
    let resumoDasMudancas = ["Primeira versão do plano"];
    // Antes do fork, reconciliamos órfãos com a versão que realmente os
    // referencia. Uma atividade ainda pertencente à versão base não pode ficar
    // apontando para um WBS sem versão, porque o mapa de IDs do fork depende
    // dessa relação.
    if (decision.baseVersionId) {
      const atividadesDaBase = await tx
        .select({ wbsNodeId: scheduleActivities.wbsNodeId })
        .from(scheduleActivities)
        .where(
          and(
            eq(scheduleActivities.projectId, projectId),
            eq(scheduleActivities.versionId, decision.baseVersionId),
          ),
        );
      const wbsReferenciados = [...new Set(atividadesDaBase.map(row => row.wbsNodeId))];
      if (wbsReferenciados.length > 0) {
        await tx
          .update(wbsNodes)
          .set({ versionId: decision.baseVersionId })
          .where(
            and(
              eq(wbsNodes.projectId, projectId),
              isNull(wbsNodes.versionId),
              inArray(wbsNodes.id, wbsReferenciados),
            ),
          );
      }
      // O restante dos órfãos pertence ao novo estado de trabalho.
      await tx
        .update(wbsNodes)
        .set({ versionId: created })
        .where(and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.versionId)));
      await tx
        .update(scheduleActivities)
        .set({ versionId: created })
        .where(and(eq(scheduleActivities.projectId, projectId), isNull(scheduleActivities.versionId)));
      await tx
        .update(scheduleDependencies)
        .set({ versionId: created })
        .where(and(eq(scheduleDependencies.projectId, projectId), isNull(scheduleDependencies.versionId)));
    }
    // Uma reabertura é um FORK real: a versão aprovada continua intacta e a
    // nova versão recebe cópias próprias da EAP, atividades e dependências.
    // IDs mudam; os mapas abaixo preservam as referências entre os três níveis.
    if (decision.baseVersionId) {
      const baseNodes = await tx
        .select()
        .from(wbsNodes)
        .where(
          and(
            eq(wbsNodes.projectId, projectId),
            eq(wbsNodes.versionId, decision.baseVersionId),
          ),
        )
        .orderBy(wbsNodes.level, wbsNodes.sortOrder, wbsNodes.id);
      const wbsIdMap = new Map<number, number>();
      // Clone em LOTES por nível, não linha a linha.
      //
      // Cada `insert` é uma ida e volta ao banco. Na obra 37 (19 nós, 19
      // atividades, 33 vínculos) o clone linha a linha levava 19 SEGUNDOS —
      // e como a primeira edição de uma versão aprovada abre o fork, o
      // engenheiro sentia isso como "cada save leva 30 segundos".
      //
      // O lote obriga a mapear os IDs novos sem depender da ordem em que o
      // banco devolve as linhas: o mapa é por CÓDIGO (a identidade da EAP) e
      // código repetido no lote é recusado em vez de adivinhado.
      const niveis = [...new Set(baseNodes.map(node => Number(node.level)))].sort((a, b) => a - b);
      for (const nivel of niveis) {
        const lote = baseNodes.filter(node => Number(node.level) === nivel);
        if (!lote.length) continue;
        const inseridos = await tx
          .insert(wbsNodes)
          .values(
            lote.map(node => {
              const paiAntigo = node.parentId;
              const idDoPaiAntigo = paiAntigo == null ? null : paiAntigo;
              return {
                projectId: node.projectId,
                externalId: node.externalId,
                externalUid: node.externalUid,
                // O pai está no nível anterior: já tem ID novo no mapa.
                parentId: idDoPaiAntigo == null ? null : (wbsIdMap.get(idDoPaiAntigo) ?? null),
                code: node.code,
                name: node.name,
                description: node.description,
                inclusions: node.inclusions,
                exclusions: node.exclusions,
                location: node.location,
                responsible: node.responsible,
                acceptanceCriteria: node.acceptanceCriteria,
                decompositionBasis: node.decompositionBasis,
                scopeStatus: node.scopeStatus,
                level: node.level,
                nodeType: node.nodeType,
                unit: node.unit,
                plannedQuantity: node.plannedQuantity,
                versionId: created,
                sortOrder: node.sortOrder,
              };
            }),
          )
          .returning({ id: wbsNodes.id, code: wbsNodes.code });
        for (const node of lote) {
          const codigo = (node.code ?? "").trim();
          const achados = inseridos.filter(item => (item.code ?? "").trim() === codigo);
          if (achados.length !== 1) {
            throw new Error(
              `Falha ao clonar o nó EAP ${node.code}: ${achados.length} códigos correspondentes no lote.`,
            );
          }
          wbsIdMap.set(node.id, achados[0]!.id);
        }
      }
      const baseActivities = await tx
        .select()
        .from(scheduleActivities)
        .where(
          and(
            eq(scheduleActivities.projectId, projectId),
            eq(scheduleActivities.versionId, decision.baseVersionId),
          ),
        )
        .orderBy(scheduleActivities.sortOrder, scheduleActivities.id);
      const activityIdMap = new Map<number, number>();
      // Código da EAP é único por versão; se não for (EAP legada com código
      // repetido), cai no clone linha a linha em vez de adivinhar o par.
      const codigosDaBase = baseActivities.map(activity => (activity.wbsCode ?? "").trim());
      const codigoUnico = new Set(codigosDaBase).size === codigosDaBase.length && codigosDaBase.every(Boolean);
      const valoresDaAtividade = (activity: (typeof baseActivities)[number]) => {
        const newWbsId = wbsIdMap.get(activity.wbsNodeId);
        if (!newWbsId) {
          throw new Error(`Atividade ${activity.name} sem nó EAP correspondente na versão base.`);
        }
        return {
          projectId: activity.projectId,
          wbsNodeId: newWbsId,
          externalId: activity.externalId,
          eapRef: activity.eapRef,
          wbsCode: activity.wbsCode,
          name: activity.name,
          phase: activity.phase,
          pavimento: activity.pavimento,
          startOffset: activity.startOffset,
          durationDays: activity.durationDays,
          durationOptimisticDays: activity.durationOptimisticDays,
          durationPessimisticDays: activity.durationPessimisticDays,
          plannedQuantity: activity.plannedQuantity,
          physicalWeight: activity.physicalWeight,
          // Peso é herdado como proposta; aprovação é uma decisão da nova
          // versão e nunca pode atravessar o fork histórico.
          physicalWeightApprovedAt: null,
          // A memória de cálculo acompanha o peso. Sem ela, reabrir a versão
          // obrigava a redigitar 32 justificativas (obra 28) antes de poder
          // aprovar de novo — e sem memória o peso nem pode ser aprovado.
          physicalWeightEvidence: activity.physicalWeightEvidence,
          // A base do peso viaja com a memória: sem ela a nova versão não pode
          // ser aprovada (a aprovação exige base única e declarada).
          physicalWeightBasis: activity.physicalWeightBasis,
          unit: activity.unit,
          productivity: activity.productivity,
          budgetItemId: activity.budgetItemId,
          progress: activity.progress,
          isMilestone: activity.isMilestone,
          exemplo: activity.exemplo,
          status: activity.status,
          critical: activity.critical,
          earlyStart: activity.earlyStart,
          earlyFinish: activity.earlyFinish,
          lateStart: activity.lateStart,
          lateFinish: activity.lateFinish,
          totalFloat: activity.totalFloat,
          freeFloat: activity.freeFloat,
          mustStartOn: activity.mustStartOn,
          finishNoLaterThan: activity.finishNoLaterThan,
          cpmCalculatedAt: activity.cpmCalculatedAt,
          versionId: created,
          sortOrder: activity.sortOrder,
        };
      };
      if (baseActivities.length && codigoUnico) {
        const inseridas = await tx
          .insert(scheduleActivities)
          .values(baseActivities.map(valoresDaAtividade))
          .returning({ id: scheduleActivities.id, wbsCode: scheduleActivities.wbsCode });
        const idPorCodigo = new Map(inseridas.map(item => [(item.wbsCode ?? "").trim(), item.id]));
        for (const activity of baseActivities) {
          const novo = idPorCodigo.get((activity.wbsCode ?? "").trim());
          if (!novo) throw new Error(`Falha ao clonar a atividade ${activity.name}.`);
          activityIdMap.set(activity.id, novo);
        }
      } else {
        for (const activity of baseActivities) {
          const [inserted] = await tx
            .insert(scheduleActivities)
            .values(valoresDaAtividade(activity))
            .$returningIds();
          if (!inserted) throw new Error(`Falha ao clonar a atividade ${activity.name}.`);
          activityIdMap.set(activity.id, inserted);
        }
      }
      // Cada versão herda as parcelas físicas da versão base usando os novos
      // IDs de atividade; a versão histórica permanece imutável.
      const parcelasBase = await tx.select().from(lobActivityLocations).where(and(
        eq(lobActivityLocations.projectId, projectId),
        eq(lobActivityLocations.versionId, decision.baseVersionId),
      ));
      const parcelasNovas = parcelasBase.map(parcela => {
        const novaAtividade = activityIdMap.get(parcela.activityId);
        if (!novaAtividade) throw new Error("Parcela LOB sem atividade correspondente no fork.");
        return {
          projectId,
          versionId: created,
          activityId: novaAtividade,
          unitId: parcela.unitId,
          plannedQuantity: parcela.plannedQuantity,
          startDate: parcela.startDate,
          finishDate: parcela.finishDate,
        };
      });
      if (parcelasNovas.length) await tx.insert(lobActivityLocations).values(parcelasNovas);
      const baseDependencies = await tx
        .select()
        .from(scheduleDependencies)
        .where(
          and(
            eq(scheduleDependencies.projectId, projectId),
            eq(scheduleDependencies.versionId, decision.baseVersionId),
          ),
        );
      const dependenciasNovas = baseDependencies.map(dependency => {
        const predecessorId = activityIdMap.get(dependency.predecessorId);
        const successorId = activityIdMap.get(dependency.successorId);
        if (!predecessorId || !successorId) {
          throw new Error("Dependência da versão base aponta para atividade ausente no fork.");
        }
        return {
          projectId: dependency.projectId,
          externalId: dependency.externalId,
          predecessorId,
          successorId,
          type: dependency.type,
          lag: dependency.lag,
          versionId: created,
        };
      });
      if (dependenciasNovas.length) await tx.insert(scheduleDependencies).values(dependenciasNovas);
      // A classificação "fora da LOB" é uma decisão sobre o SERVIÇO, não sobre a
      // geração da atividade. Ela vive em evento de auditoria com `versionId`,
      // então sem herança o fork a perdia: na obra 28, abrir a v4 para gravar os
      // pesos fez as cinco atividades globais voltarem a aparecer como
      // pendentes de localização, e a prontidão voltou a cobrar LOB.
      await herdarClassificacaoLob({
        tx,
        projectId,
        versaoBaseId: decision.baseVersionId,
        versaoNovaId: created,
        activityIdMap,
      });
      resumoDasMudancas = [
        `EAP clonada da v${decision.nextNumber - 1}: ${baseNodes.length} nós`,
        `${baseActivities.length} atividades`,
        `${baseDependencies.length} dependências`,
        "produção religada pelo código da EAP",
      ];
    }
    // Compatibilidade com dados antigos: qualquer nó ainda órfão do projeto
    // entra na versão de trabalho. O fork acima nunca depende desse caminho.
    await tx
      .update(wbsNodes)
      .set({ versionId: created })
      .where(
        and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.versionId)),
      );
    await tx
      .update(scheduleActivities)
      .set({ versionId: created })
      .where(
        and(eq(scheduleActivities.projectId, projectId), isNull(scheduleActivities.versionId)),
      );
    await tx
      .update(scheduleDependencies)
      .set({ versionId: created })
      .where(
        and(eq(scheduleDependencies.projectId, projectId), isNull(scheduleDependencies.versionId)),
      );
    return {
      id: created,
      versionNumber: decision.nextNumber,
      status: "draft" as const,
      resumoDasMudancas,
    };
  });
  // A versão nova nasceu com ids próprios: a produção que apontava para a
  // geração anterior é religada aqui, pelo código da EAP, para não existir
  // medição órfã nem "plano anterior" na tela de uma obra em execução.
  await revincularProducaoAVersao(db, projectId, criada.id);
  // Fase B #7: a criação é registrada em auditoria com motivo e resumo, para a
  // tela de Baseline mostrar "Nova versão vN criada por <ação>" com o diff.
  // Best-effort: a auditoria nunca derruba a versão que já foi criada.
  try {
    await db.insert(projectAuditEvents).values({
      projectId,
      userId,
      action: "plan_version_created",
      payload: {
        versionId: criada.id,
        versionNumber: criada.versionNumber,
        motivo,
        resumoDasMudancas: criada.resumoDasMudancas,
        acao,
      },
    });
  } catch {
    // A versão já existe; a tela mostra o motivo/resumo devolvidos aqui.
  }
  return {
    ...criada,
    criadaAgora: true,
    motivo,
    acao,
  };
}

/**
 * Herda a classificação de Linha de Balanço da versão base para o fork.
 *
 * A classificação (`aplicavel` / `fora_lob`, com justificativa) é uma decisão
 * sobre o serviço e fica em `project_audit_events` com o `versionId` em que foi
 * tomada. Como o fork cria atividades novas, sem esta herança a decisão morria
 * a cada reabertura: as atividades globais (mobilização, administração, testes,
 * correção de pendências, entrega) voltavam a contar como pendência de local e
 * a prontidão voltava a cobrar Linha de Balanço.
 *
 * O evento herdado é gravado com autoria do sistema e aponta a versão de
 * origem, para a trilha de auditoria continuar explicando de onde veio.
 */
export async function herdarClassificacaoLob(params: {
  tx: Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];
  projectId: number;
  versaoBaseId: number;
  versaoNovaId: number;
  activityIdMap: ReadonlyMap<number, number>;
}): Promise<number> {
  const { tx, projectId, versaoBaseId, versaoNovaId, activityIdMap } = params;
  if (activityIdMap.size === 0) return 0;
  const eventos = await tx
    .select({ payload: projectAuditEvents.payload })
    .from(projectAuditEvents)
    .where(
      and(
        eq(projectAuditEvents.projectId, projectId),
        eq(projectAuditEvents.action, "activity_lob_applicability_changed"),
      ),
    )
    .orderBy(desc(projectAuditEvents.createdAt), desc(projectAuditEvents.id));
  // Última decisão de cada atividade da versão base (o evento mais recente manda).
  const decisao = new Map<number, { applicability: "aplicavel" | "fora_lob"; reason: string | null }>();
  for (const evento of eventos) {
    const payload = evento.payload as Record<string, unknown> | null;
    if (Number(payload?.versionId) !== versaoBaseId) continue;
    const activityId = Number(payload?.activityId);
    const applicability = payload?.applicability;
    if (!Number.isSafeInteger(activityId) || decisao.has(activityId)) continue;
    if (applicability !== "aplicavel" && applicability !== "fora_lob") continue;
    const reason = typeof payload?.reason === "string" ? payload.reason.trim() : "";
    decisao.set(activityId, { applicability, reason: reason || null });
  }
  if (decisao.size === 0) return 0;
  const agora = new Date().toISOString();
  let herdadas = 0;
  for (const [atividadeAntiga, { applicability, reason }] of decisao) {
    const atividadeNova = activityIdMap.get(atividadeAntiga);
    if (!atividadeNova) continue;
    await tx.insert(projectAuditEvents).values({
      projectId,
      userId: null,
      action: "activity_lob_applicability_changed",
      payload: {
        activityId: atividadeNova,
        versionId: versaoNovaId,
        applicability,
        reason,
        at: agora,
        origem: "herdada_da_versao",
        versaoOrigemId: versaoBaseId,
      },
    });
    herdadas += 1;
  }
  return herdadas;
}

/**
 * Congela a versão em vigor como aprovada e vincula a decisão que a aprovou.
 * É o ponto que responde "qual EAP, quais atividades e quais dependências foram
 * aprovadas?".
 *
 * IDEMPOTENTE, de propósito: sob a regra da versão única a versão em vigor já
 * nasce e permanece a mesma. Aprovar de novo não cria nada nem falha — devolve
 * a versão com o motivo dizendo que ela já estava em vigor. Antes, a segunda
 * aprovação estourava "Versão de trabalho indisponível para aprovação", e era
 * esse erro que empurrava o sistema a criar uma versão nova a cada ciclo.
 */
export async function approveCurrentPlanVersion(
  projectId: number,
  decisionId: number,
  userId: number,
): Promise<{
  id: number;
  versionNumber: number;
  revinculo: ResultadoRevinculoProducao;
  jaEstavaEmVigor: boolean;
}> {
  /**
   * APROVA A VERSÃO DE TRABALHO (09/12/2026).
   *
   * "Aprovar a versão" é aprovar aquilo que o engenheiro acabou de editar — a
   * versão mais recente. Sem `alvo: "trabalho"`, a aprovação ia para a versão
   * em vigor (a aprovada antiga) enquanto as edições de estrutura e de atividade
   * caíam na mais nova: na obra 14 a aprovação devolveu "v8" com as 7 folhas
   * editadas na v9, e a baseline continuava recusando "v9 em draft".
   */
  const ensured = await ensureWritablePlanVersion(projectId, userId, {
    acao: "aprovação da versão",
    alvo: "trabalho",
  });
  const db = requireDatabase(await getDb());
  if (ensured.status === "approved") {
    const revinculo = await revincularProducaoAVersao(db, projectId, ensured.id);
    return { id: ensured.id, versionNumber: ensured.versionNumber, revinculo, jaEstavaEmVigor: true };
  }
  // Uma obra pode ter somente uma versão vigente com status approved.
  // Aprovar uma nova versão não apaga o histórico: versões aprovadas anteriores
  // passam a superseded, preservando decisão, auditoria e rastreabilidade.
  // Ambas as transições são uma única operação lógica: se a aprovação
  // falhar, a versão anteriormente aprovada permanece vigente.
  await db.transaction(async tx => {
    const now = new Date();
    const [candidate] = await tx
      .select({ id: projectPlanVersions.id, status: projectPlanVersions.status })
      .from(projectPlanVersions)
      .where(
        and(
          eq(projectPlanVersions.id, ensured.id),
          eq(projectPlanVersions.projectId, projectId),
        ),
      )
      .for("update");
    if (!candidate || !["draft", "proposed"].includes(candidate.status)) {
      throw new Error("Versão de trabalho indisponível para aprovação.");
    }
    await tx
      .update(projectPlanVersions)
      .set({ status: "superseded", updatedAt: now })
      .where(
        and(
          eq(projectPlanVersions.projectId, projectId),
          eq(projectPlanVersions.status, "approved"),
          ne(projectPlanVersions.id, ensured.id),
        ),
      );
    const [approved] = await tx
      .update(projectPlanVersions)
      .set({ status: "approved", decisionId, approvedAt: now, updatedAt: now })
      .where(
        and(
          eq(projectPlanVersions.id, ensured.id),
          eq(projectPlanVersions.projectId, projectId),
        ),
      )
      .returning({ id: projectPlanVersions.id });
    if (!approved) throw new Error("A versão não pôde ser aprovada.");
  });
  // A versão aprovada passa a ser a referência da obra: a produção que ficou
  // apontando para os ids da geração anterior é relida pelo código da EAP e
  // reescrita aqui. Sem isso a tela de Controle (que casa por código) mostra
  // 48,3% e a curva física (que casa por id) mostra 0 de 19 — as duas leem o
  // mesmo banco e uma delas está errada.
  const revinculo = await revincularProducaoAVersao(db, projectId, ensured.id);
  return { id: ensured.id, versionNumber: ensured.versionNumber, revinculo, jaEstavaEmVigor: false };
}

/** Retorna a versão de maior número sem criar ou alterar estado. */
export async function getCurrentPlanVersion(
  projectId: number,
): Promise<PlanVersionSummary | null> {
  const versions = await listPlanVersions(projectId);
  // A versão de TRABALHO é a mais recente: quando o engenheiro abre uma versão
  // nova de propósito, é nela que ele passa a mexer — e é ela que a tela lê.
  // Quem manda na APROVAÇÃO e na baseline continua sendo o status, não o número
  // (ver `resolveWritablePlanVersion` e o gate da baseline).
  return versions[0] ?? null;
}

export type PlanVersionDetail = PlanVersionSummary & {
  eapNodeCount: number;
  activityCount: number;
  dependencyCount: number;
  /**
   * Nós da obra — EAP, atividades e dependências — que NÃO pertencem a
   * nenhuma versão. Somados nas três tabelas, porque o gate só precisa saber
   * se existe trabalho fora de qualquer geração.
   *
   * ESTE CAMPO EXISTE PORQUE A AUSÊNCIA É O DEFEITO.
   *
   * Com `WHERE "versionId" IN (1, 2)`, uma linha com `versionId` nulo não é
   * filtrada: ela é INVISÍVEL. O `IN` devolve `UNKNOWN` para nulo, o `GROUP BY`
   * nunca produz o bucket `null`, e a contagem sai zero sem que nenhuma linha de
   * código precise mentir. O painel lia "EAP 0 nós" numa obra com 117, e o gate
   * tratava esse zero como obra vazia.
   *
   * Por isso a consulta AGORA PEDE os órfãos, com `isNull` ao lado do `IN`, e o
   * bucket `null` é contado em vez de descartado. Um zero explícito neste campo
   * troca a mentira pela lacuna, e lacuna é o que um gate consegue usar.
   */
  unversionedNodeCount: number;
  /**
   * Motivo e resumo da criação desta versão (Fase B #7), lidos do evento
   * `plan_version_created` em `projectAuditEvents`. Null quando a versão foi
   * criada antes desse registro existir. A tela de Baseline mostra
   * "Nova versão vN criada por <ação>" com o diff a partir daqui.
   */
  criacao: {
    motivo: string;
    resumoDasMudancas: string[];
    acao: string;
  } | null;
};

/** Quantas linhas caem em cada versão, e quantas não caem em nenhuma. */
type ContagemPorVersao = {
  porVersao: Map<number, number>;
  semVersao: number;
};

function contarPorVersao(
  rows: { versionId: number | null; total: number }[],
): ContagemPorVersao {
  const porVersao = new Map<number, number>();
  let semVersao = 0;
  for (const row of rows) {
    if (row.versionId === null) {
      semVersao += Number(row.total);
      continue;
    }
    porVersao.set(row.versionId, Number(row.total));
  }
  return { porVersao, semVersao };
}

/**
 * Lista as versões do plano com a contagem de nós de cada uma — alimenta o
 * painel de gate ("versão 3 aprovada · EAP 12 nós · 18 atividades").
 */
export async function listPlanVersionDetails(
  projectId: number,
): Promise<PlanVersionDetail[]> {
  const versions = await listPlanVersions(projectId);
  if (versions.length === 0) return [];
  const ids = versions.map(version => version.id);
  const db = requireDatabase(await getDb());
  // `or(isNull(...), inArray(...))`, e não só `inArray(...)`: o `or` é o que traz
  // os órfãos de volta. Sem ele nenhuma linha sem versão entra na contagem, e
  // uma obra inteira chega como zero — não como "não sei".
  const [eapRows, activityRows, dependencyRows] = await Promise.all([
    db
      .select({
        versionId: wbsNodes.versionId,
        total: sql<number>`COUNT(*)`,
      })
      .from(wbsNodes)
      .where(
        and(
          eq(wbsNodes.projectId, projectId),
          or(isNull(wbsNodes.versionId), inArray(wbsNodes.versionId, ids)),
        ),
      )
      .groupBy(wbsNodes.versionId),
    db
      .select({
        versionId: scheduleActivities.versionId,
        total: sql<number>`COUNT(*)`,
      })
      .from(scheduleActivities)
      .where(
        and(
          eq(scheduleActivities.projectId, projectId),
          or(
            isNull(scheduleActivities.versionId),
            inArray(scheduleActivities.versionId, ids),
          ),
        ),
      )
      .groupBy(scheduleActivities.versionId),
    db
      .select({
        versionId: scheduleDependencies.versionId,
        total: sql<number>`COUNT(*)`,
      })
      .from(scheduleDependencies)
      .where(
        and(
          eq(scheduleDependencies.projectId, projectId),
          or(
            isNull(scheduleDependencies.versionId),
            inArray(scheduleDependencies.versionId, ids),
          ),
        ),
      )
      .groupBy(scheduleDependencies.versionId),
  ]);
  const eap = contarPorVersao(eapRows);
  const atividade = contarPorVersao(activityRows);
  const dependencia = contarPorVersao(dependencyRows);
  const unversionedNodeCount =
    eap.semVersao + atividade.semVersao + dependencia.semVersao;
  // Fase B #7: motivo/resumo da criação de cada versão, para a tela de Baseline.
  // O evento mais recente de cada versão manda; versões anteriores ao registro
  // ficam com `criacao: null`.
  const eventosCriacao = await db
    .select({ payload: projectAuditEvents.payload })
    .from(projectAuditEvents)
    .where(
      and(
        eq(projectAuditEvents.projectId, projectId),
        eq(projectAuditEvents.action, "plan_version_created"),
      ),
    )
    .orderBy(desc(projectAuditEvents.id));
  const criacaoPorVersao = new Map<
    number,
    { motivo: string; resumoDasMudancas: string[]; acao: string }
  >();
  for (const evento of eventosCriacao) {
    const payload = evento.payload as Record<string, unknown> | null;
    const versionId = Number(payload?.versionId);
    if (!Number.isSafeInteger(versionId) || criacaoPorVersao.has(versionId)) continue;
    criacaoPorVersao.set(versionId, {
      motivo: typeof payload?.motivo === "string" ? payload.motivo : "",
      resumoDasMudancas: Array.isArray(payload?.resumoDasMudancas)
        ? (payload.resumoDasMudancas as unknown[]).filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      acao: typeof payload?.acao === "string" ? payload.acao : "",
    });
  }
  return versions.map(version => ({
    ...version,
    eapNodeCount: eap.porVersao.get(version.id) ?? 0,
    activityCount: atividade.porVersao.get(version.id) ?? 0,
    dependencyCount: dependencia.porVersao.get(version.id) ?? 0,
    unversionedNodeCount,
    criacao: criacaoPorVersao.get(version.id) ?? null,
  }));
}
