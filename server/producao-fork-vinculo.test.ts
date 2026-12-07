import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentDecisions, productionEntries, projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";
import { lancamentosDaVersaoAtual } from "../shared/producao-vinculo";

/**
 * MEDIÇÃO DIGITADA ATRAVESSA A REIMPORTAÇÃO DA EAP.
 *
 * A obra 27 tinha 28 lançamentos confirmados e 45,2% de avanço na grade. Quando
 * o plano foi reaberto (v3), as atividades ganharam ids novos e o painel passou
 * a dizer "Registre e confirme uma medição": a integridade somava por
 * `activityId`, que apontava para a versão anterior. O código da EAP continua o
 * mesmo — é por ele que a grade e a curva S já encontram a atividade.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
const { abrirVersaoNovaExplicita } = await import("./construction/plan-versions");
const { approveCurrentPlanVersion } = await import("./construction/plan-versions");
const { revincularProducaoAVersao } = await import("./construction/revinculo-producao");
let pg: PGlite;

describe("produção depois do fork do plano", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let atividadeV1: number;
  let donoId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "producao-fork", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono.id, code: "PR-1", name: "Obra da produção", location: "Fortaleza",
      descricao: "Escopo", tipoDeObra: "reforma", plannedStart: new Date("2027-01-11T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra.id;
    donoId = dono.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    const [no] = await db.insert(wbsNodes)
      .values({ projectId, versionId: versao!.id, code: "1.1", name: "Parede", level: 2, nodeType: "pacote" })
      .returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: no!.id, wbsCode: "1.1.1", eapRef: "1.1.1", name: "Alvenaria de bloco",
      phase: "Execução", startOffset: 0, durationDays: 3, plannedQuantity: "10.000", unit: "m2",
      earlyStart: 0, earlyFinish: 3, cpmCalculatedAt: new Date(),
      physicalWeight: "100.000000", physicalWeightApprovedAt: new Date(),
      physicalWeightEvidence: "Memória FIS-1: 10 m² de 10 m² totais = 100%.",
    }).returning({ id: scheduleActivities.id });
    atividadeV1 = atividade!.id;

    await db.insert(productionEntries).values({
      projectId, activityId: atividadeV1, productionDate: new Date("2026-11-05T15:00:00Z"),
      quantity: "4.000", measurementUnit: "m2", status: "confirmada",
    });

    caller = appRouter.createCaller({
      user: { id: dono.id, openId: "producao-fork", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  /** A decisão que aprova a versão: `decisionId` tem FK para `agentDecisions`. */
  async function decisaoDeAprovacao(): Promise<number> {
    const db = drizzlePglite(pg);
    const [decisao] = await db
      .insert(agentDecisions)
      .values({ projectId, userId: donoId, stage: "EAP", decision: "approved", scopeJson: "{}" })
      .returning({ id: agentDecisions.id });
    return decisao!.id;
  }

  /**
   * A MEDIÇÃO SEGUE O SERVIÇO, NÃO A LINHA.
   *
   * Era o buraco do bloqueador 3: depois de reabrir/aprovar, as 45 medições da
   * obra 35 continuavam rotuladas "plano anterior", a curva física dizia "0 de
   * 19 atividades têm produção confirmada" e o Controle dizia 48,3%. As duas
   * telas liam o mesmo banco: uma casava por código da EAP, a outra por id.
   *
   * Com a mudança de modelo, a religação acontece na própria abertura da versão
   * (e de novo, idempotente, na aprovação): em nenhum momento existe medição
   * órfã esperando alguém clicar em "revincular".
   */
  it("reabrir o plano já religa a produção pelo código da EAP", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const daNovaVersao = atividades.find(item => item.versionId === nova.id && item.wbsCode === "1.1.1")!;

    const [gravado] = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(gravado!.activityId).toBe(daNovaVersao.id);

    const [lancamento] = await caller.production.entries({ projectId });
    expect(lancamento).toMatchObject({ activityId: daNovaVersao.id, vinculo: "atual" });

    // A aprovação não tem mais o que religar: já está preso à versão corrente.
    const aprovada = await approveCurrentPlanVersion(projectId, await decisaoDeAprovacao(), donoId);
    expect(aprovada.revinculo).toEqual({ jaNaVersao: 1, relinked: 0, unresolved: 0 });
  });

  it("medição apontando para versão antiga é religada na hora; código fora do plano fica pendente", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const daNovaVersao = atividades.find(item => item.versionId === nova.id)!;

    // Cenário legado: a medição ainda aponta para a linha da versão anterior,
    // e o serviço trocou de código na versão nova (nada de adivinhar destino).
    await db.update(productionEntries).set({ activityId: atividadeV1 }).where(eq(productionEntries.projectId, projectId));
    await db.update(scheduleActivities).set({ wbsCode: "2.1.1" }).where(eq(scheduleActivities.id, daNovaVersao.id));

    const resultado = await revincularProducaoAVersao(db, projectId, nova.id);
    expect(resultado).toEqual({ jaNaVersao: 0, relinked: 0, unresolved: 1 });

    const [gravado] = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(gravado!.activityId).toBe(atividadeV1);
  });

  it("rodar o revínculo de novo não muda o que já está na versão corrente", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    const db = drizzlePglite(pg);
    const primeira = await revincularProducaoAVersao(db, projectId, nova.id);
    expect(primeira).toEqual({ jaNaVersao: 1, relinked: 0, unresolved: 0 });
    const segunda = await revincularProducaoAVersao(db, projectId, nova.id);
    expect(segunda).toEqual({ jaNaVersao: 1, relinked: 0, unresolved: 0 });
  });

  it("depois de reabrir, o lançamento aponta para a atividade da versão nova", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    expect(nova.versionNumber).toBe(2);

    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const daNovaVersao = atividades.find(item => item.versionId === nova.id)!;
    expect(daNovaVersao.id).not.toBe(atividadeV1);
    expect(daNovaVersao.wbsCode).toBe("1.1.1");

    const lancamentos = await caller.production.entries({ projectId });
    expect(lancamentos).toHaveLength(1);
    const [lancamento] = lancamentos;
    // A medição acompanhou o serviço: mesma quantidade, mesma unidade, id novo.
    expect(lancamento!.activityId).toBe(daNovaVersao.id);
    expect(lancamento!.activityAtualId).toBe(daNovaVersao.id);
    expect(lancamento!.vinculo).toBe("atual");
    expect(lancamento!.unidadePlanejada).toBe("m2");
  });

  it("não inventa vínculo quando o código da EAP saiu do plano", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const atual = atividades.find(item => item.wbsCode === "1.1.1" && item.id !== atividadeV1)!;
    // O serviço mudou de código na nova versão e a medição voltou para a linha
    // antiga: nada de adivinhar destino.
    await db.update(scheduleActivities).set({ wbsCode: "2.1.1" }).where(eq(scheduleActivities.id, atual.id));
    await db.update(productionEntries).set({ activityId: atividadeV1 }).where(eq(productionEntries.projectId, projectId));

    const [lancamento] = await caller.production.entries({ projectId });
    expect(lancamento!.activityAtualId).toBeNull();
    expect(lancamento!.vinculo).not.toBe("atual");
  });

  it("revincular grava o id da atividade atual e o lançamento passa a ser do plano", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const daNovaVersao = atividades.find(item => item.versionId === nova.id && item.wbsCode === "1.1.1")!;
    // Cenário legado: a medição ficou para trás e o botão manual resolve.
    await db.update(productionEntries).set({ activityId: atividadeV1 }).where(eq(productionEntries.projectId, projectId));

    const resultado = await caller.production.revincularVersaoAtual({ projectId });
    expect(resultado.relinked).toBe(1);
    expect(resultado.unresolved).toBe(0);

    const [gravado] = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(gravado!.activityId).toBe(daNovaVersao.id);

    const [lancamento] = await caller.production.entries({ projectId });
    expect(lancamento).toMatchObject({
      activityId: daNovaVersao.id,
      activityAtualId: daNovaVersao.id,
      vinculo: "atual",
    });
  });

  it("código duplicado na versão atual fica pendente em vez de ir para a atividade errada", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const daNovaVersao = atividades.find(item => item.versionId === nova.id)!;
    // Duas atividades com o mesmo código: o revínculo não escolhe uma delas.
    await db.insert(scheduleActivities).values({
      projectId, versionId: nova.id, wbsNodeId: daNovaVersao.wbsNodeId, wbsCode: "1.1.1", eapRef: "1.1.1",
      name: "Alvenaria de bloco (repetida)", phase: "Execução", startOffset: 0, durationDays: 3,
      plannedQuantity: "10.000", unit: "m2", earlyStart: 0, earlyFinish: 3, cpmCalculatedAt: new Date(),
    });
    await db.update(productionEntries).set({ activityId: atividadeV1 }).where(eq(productionEntries.projectId, projectId));

    const resultado = await caller.production.revincularVersaoAtual({ projectId });
    expect(resultado.relinked).toBe(0);
    expect(resultado.unresolved).toBe(1);

    const [gravado] = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(gravado!.activityId).toBe(atividadeV1);
  });
});
