import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentDecisions,
  productionEntries,
  projectPlanVersions,
  projects,
  scheduleActivities,
  scheduleBaselines,
  scheduleDependencies,
  users,
  wbsNodes,
} from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * CORRIGIR "m²" PARA "un" NÃO PODE CUSTAR QUATRO ETAPAS.
 *
 * O Ramon é o único usuário diário e não vai ter mestre de obras usando o
 * sistema. O ciclo antigo — reabrir o planejamento (fork com ids novos), editar
 * na versão de trabalho, aprovar outra versão, capturar outra baseline — é
 * pesado demais para um dado básico, e no meio do caminho a medição já lançada
 * ficava presa às linhas da geração anterior.
 *
 * Este teste fixa o contrato novo:
 *   • unidade/quantidade/duração/produtividade corrigem NA VERSÃO APROVADA;
 *   • nada de versão nova, nada de baseline nova;
 *   • a correção persiste na releitura;
 *   • com produção confirmada, o sistema abre a versão de trabalho sozinho e
 *     religa a produção pelo código da EAP — sem medição órfã;
 *   • prazo declarado e dependência, sim, viram versão de trabalho — e a
 *     baseline anterior continua congelada.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
const { approveCurrentPlanVersion } = await import("./construction/plan-versions");
let pg: PGlite;

describe("edição em vigor da versão aprovada", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let donoId: number;
  let versaoId: number;
  let atividadeId: number;
  let noId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "edicao-em-vigor", name: "Engenheiro" }).returning({ id: users.id });
    donoId = dono!.id;
    const [obra] = await db.insert(projects).values({
      ownerUserId: donoId, code: "EV-1", name: "Loja em execução", location: "Fortaleza",
      descricao: "Reforma de loja", tipoDeObra: "reforma",
      plannedStart: new Date("2027-01-11T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    versaoId = versao!.id;

    const [no] = await db.insert(wbsNodes).values({
      projectId, versionId: versaoId, code: "1.1", name: "Alvenaria", level: 2, nodeType: "pacote",
    }).returning({ id: wbsNodes.id });
    noId = no!.id;
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versaoId, wbsNodeId: noId, wbsCode: "1.1.1", eapRef: "1.1.1",
      name: "Alvenaria de bloco cerâmico", phase: "Execução", startOffset: 0, durationDays: 5,
      plannedQuantity: "10.000", unit: "m²", earlyStart: 0, earlyFinish: 5, cpmCalculatedAt: new Date(),
    }).returning({ id: scheduleActivities.id });
    atividadeId = atividade!.id;

    caller = appRouter.createCaller({
      user: { id: donoId, openId: "edicao-em-vigor", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  const versoes = async () => {
    const db = drizzlePglite(pg);
    return db.select().from(projectPlanVersions).where(eq(projectPlanVersions.projectId, projectId));
  };

  it("corrige unidade e quantidade na versão aprovada, sem criar versão nem baseline", async () => {
    const unidade = await caller.planning.atualizarAtividade({ projectId, atividadeId, campo: "unidade", valor: "un" });
    expect(unidade.updated).toBe(true);
    expect(unidade.editadoNaVersaoAprovada).toBe(true);
    expect(unidade.versaoDeTrabalhoAberta).toBeNull();
    expect(unidade.motivo).toMatch(/não cria versão/i);

    const quantidade = await caller.planning.atualizarAtividade({ projectId, atividadeId, campo: "quantidade", valor: "24" });
    expect(quantidade.editadoNaVersaoAprovada).toBe(true);

    // Persistiu de verdade: é o que a tela relê depois do F5.
    const db = drizzlePglite(pg);
    const [gravada] = await db.select().from(scheduleActivities).where(eq(scheduleActivities.id, atividadeId));
    expect(gravada!.unit).toBe("un");
    expect(Number(gravada!.plannedQuantity)).toBe(24);

    // Nem versão nova, nem baseline automática.
    expect(await versoes()).toHaveLength(1);
    expect((await versoes())[0]!.status).toBe("approved");
    expect(await db.select().from(scheduleBaselines)).toHaveLength(0);
  });

  it("a correção aparece na leitura do planejamento (planning.list)", async () => {
    await caller.planning.atualizarAtividade({ projectId, atividadeId, campo: "unidade", valor: "un" });
    await caller.planning.atualizarAtividade({ projectId, atividadeId, campo: "quantidade", valor: "24" });
    const plano = await caller.planning.list({ projectId });
    const atividade = (plano.activities ?? []).find(item => item.wbsCode === "1.1.1")!;
    expect(atividade.unit).toBe("un");
    expect(Number(atividade.plannedQuantity)).toBe(24);
    expect(plano.currentVersionNumber).toBe(1);
  });

  it("corrige duração e produtividade na versão aprovada e invalida o CPM em vez de abrir versão", async () => {
    const resultado = await caller.planning.atualizarAtividade({ projectId, atividadeId, campo: "duracao", valor: "9" });
    expect(resultado.editadoNaVersaoAprovada).toBe(true);
    expect(resultado.cpmInvalidated).toBe(true);
    expect(resultado.versaoDeTrabalhoAberta).toBeNull();
    expect(await versoes()).toHaveLength(1);
  });

  it("com produção confirmada, abre a versão de trabalho sozinho e religa a produção pelo código", async () => {
    const db = drizzlePglite(pg);
    await db.insert(productionEntries).values({
      projectId, activityId: atividadeId, productionDate: new Date("2026-12-01T00:00:00Z"),
      quantity: "4.000", measurementUnit: "m²", status: "confirmada",
    });

    const resultado = await caller.planning.atualizarAtividade({ projectId, atividadeId, campo: "quantidade", valor: "24" });
    expect(resultado.versaoDeTrabalhoAberta).toBe(2);
    expect(resultado.editadoNaVersaoAprovada).toBe(false);
    expect(resultado.motivo).toMatch(/produção confirmada/i);

    const todas = await versoes();
    expect(todas).toHaveLength(2);
    // A versão aprovada continua intacta e congelada.
    const approved = todas.find(item => item.status === "approved")!;
    expect(approved.versionNumber).toBe(1);

    // A produção acompanhou o código da EAP: nada de medição órfã.
    const [lancamento] = await caller.production.entries({ projectId });
    expect(lancamento).toMatchObject({ codigoEap: "1.1.1", vinculo: "atual" });
    const [entradaGravada] = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    const [atividadeDaNovaVersao] = await db.select().from(scheduleActivities)
      .where(eq(scheduleActivities.versionId, resultado.versaoDaEdicao!));
    expect(entradaGravada!.activityId).toBe(atividadeDaNovaVersao!.id);
    expect(Number(atividadeDaNovaVersao!.plannedQuantity)).toBe(24);
  });

  it("mudar o início declarado (prazo) abre versão de trabalho", async () => {
    const resultado = await caller.planning.atualizarAtividade({
      projectId, atividadeId, campo: "inicio", valor: "2027-01-20",
    });
    expect(resultado.versaoDeTrabalhoAberta).toBe(2);
    expect(resultado.editadoNaVersaoAprovada).toBe(false);
    expect(resultado.motivo).toMatch(/compromisso de prazo/i);
    expect(await versoes()).toHaveLength(2);
  });

  it("mudar dependência abre versão de trabalho e a baseline anterior continua congelada", async () => {
    const db = drizzlePglite(pg);
    // Baseline da v1, capturada por decisão explícita.
    await db.insert(scheduleBaselines).values({
      projectId, versionId: versaoId, name: "Aprovada - Rev 0", status: "ativa", createdBy: donoId,
    });
    const [outra] = await db.insert(scheduleActivities).values({
      projectId, versionId: versaoId, wbsNodeId: noId, wbsCode: "1.1.2", eapRef: "1.1.2", name: "Reboco",
      phase: "Execução", startOffset: 5, durationDays: 3, plannedQuantity: "20.000", unit: "m²",
      earlyStart: 5, earlyFinish: 8, cpmCalculatedAt: new Date(),
    }).returning({ id: scheduleActivities.id });

    await caller.planning.createDependency({
      projectId, predecessorId: atividadeId, successorId: outra!.id, type: "FS", lag: 0,
    });

    expect(await versoes()).toHaveLength(2);
    const baselines = await db.select().from(scheduleBaselines).where(eq(scheduleBaselines.projectId, projectId));
    expect(baselines).toHaveLength(1);
    expect(baselines[0]!.versionId).toBe(versaoId);
    expect(baselines[0]!.status).toBe("ativa");
    const vinculos = await db.select().from(scheduleDependencies).where(eq(scheduleDependencies.projectId, projectId));
    expect(vinculos).toHaveLength(1);
  });

  it("aprovar a versão não captura baseline sozinho", async () => {
    const db = drizzlePglite(pg);
    const [decisao] = await db.insert(agentDecisions)
      .values({ projectId, userId: donoId, stage: "EAP", decision: "approved", scopeJson: "{}" })
      .returning({ id: agentDecisions.id });
    await db.update(projectPlanVersions).set({ status: "draft", approvedAt: null }).where(eq(projectPlanVersions.id, versaoId));
    await caller.planning.criarAtividadesDaProposta({ projectId, itens: [{ codigo: "1.1", durationDays: 5 }] }).catch(() => undefined);

    await approveCurrentPlanVersion(projectId, decisao!.id, donoId);
    expect(await db.select().from(scheduleBaselines)).toHaveLength(0);
  });
});
