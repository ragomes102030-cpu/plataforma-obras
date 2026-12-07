import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, scheduleActivities, users, weeklyCommitments, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * HISTÓRICO SOBREVIVE À REABERTURA DO PLANO.
 *
 * Relato de prazo e compromisso semanal nascem presos ao id da atividade. Quando
 * o plano é reaberto (informar local, peso, atividade nova), as atividades ganham
 * ids novos. Sem a ponte pelo código da EAP, a tela perdia tudo: na obra 35,
 * reabrir para informar o local zerou 11 relatos, o PPC de 8 semanas e devolveu
 * a previsão ao cenário conservador.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
const { abrirVersaoNovaExplicita } = await import("./construction/plan-versions");
const { hojeNoBrasil } = await import("./construction/calendario-obra");
const { segundaFeira } = await import("./construction/lookahead");
let pg: PGlite;

// Dia no BRASIL: em UTC o dia seguinte começa às 21h locais, e o relato de
// campo era recusado como "data no futuro" todas as noites.
const HOJE = hojeNoBrasil();

describe("histórico de campo depois do fork do plano", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let donoId: number;
  let primeiraAtividade: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "historico", name: "Mestre" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "HF-1", name: "Loja", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2026-10-05T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
  donoId = dono!.id;
    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.1", name: "Alvenaria",
      phase: "Execução", startOffset: 0, durationDays: 5, plannedQuantity: "100.000", unit: "m²",
      earlyStart: 0, earlyFinish: 5, cpmCalculatedAt: new Date(),
    }).returning({ id: scheduleActivities.id });
    primeiraAtividade = atividade!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "historico", name: "Mestre" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  async function relatarEComprometer() {
    await caller.planning.registerActivityScheduleUpdate({
      projectId,
      activityId: primeiraAtividade,
      positionDate: HOJE,
      status: "em_andamento",
      actualStartDate: HOJE,
      forecastFinishDate: HOJE,
      note: "Frente liberada.",
    });
    const db = drizzlePglite(pg);
    // Uma semana já encerrada (histórico de PPC) e a semana corrente.
    const [historico] = await db.insert(weeklyCommitments).values({
      projectId,
      activityId: primeiraAtividade,
      weekStart: new Date("2026-11-16T00:00:00Z"),
      status: "concluido",
      plannedQuantity: "40.000",
      executedQuantity: "40.000",
    }).returning({ id: weeklyCommitments.id });
    await db.insert(weeklyCommitments).values({
      projectId,
      activityId: primeiraAtividade,
      // A semana do compromisso é a semana de HOJE, não uma data fixa: em
      // sábado e domingo a semana já encerrou e o PPC dela sai no histórico, não
      // em "corrente". Escrito com data fixa, o teste quebrava todo fim de semana.
      weekStart: new Date(`${segundaFeira(HOJE)}T00:00:00Z`),
      status: "nao_concluido",
      reason: "material",
      plannedQuantity: "60.000",
      executedQuantity: "20.000",
    });
    return historico!.id;
  }

  it("o relato de prazo continua contando depois de reabrir o plano", async () => {
    await relatarEComprometer();
    const antes = await caller.planning.activityScheduleStatusSummary({ projectId, asOf: HOJE });
    expect(antes.activitiesWithUpdate).toBe(1);

    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    expect(nova.versionNumber).toBe(2);
    const db = drizzlePglite(pg);
    const daNova = await db.select().from(scheduleActivities).where(and(
      eq(scheduleActivities.projectId, projectId),
      eq(scheduleActivities.versionId, nova.id),
    ));
    expect(daNova[0]!.id).not.toBe(primeiraAtividade);

    const depois = await caller.planning.activityScheduleStatusSummary({ projectId, asOf: HOJE });
    expect(depois.activitiesWithUpdate).toBe(1);
    expect(depois.statusCounts.em_andamento).toBe(1);
    expect(depois.currentStates[0]!.activityId).toBe(daNova[0]!.id);
  });

  it("o compromisso e o PPC continuam contando depois de reabrir o plano", async () => {
    await relatarEComprometer();
    await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");

    const lookahead = await caller.planning.lookahead({ projectId, hoje: HOJE });
    type SemanaPpc = { semana: string; ppc: number | null };
    type SemanaLook = { inicio: string; situacao: string; ppc: number | null; compromissos: unknown[] };
    const historico = (lookahead as unknown as { historicoPpc: SemanaPpc[] }).historicoPpc;
    const semanas = (lookahead as unknown as { semanas: SemanaLook[] }).semanas;
    const ppcCorrente = (lookahead as unknown as { ppcCorrente: number | null }).ppcCorrente;
    const semanaDoCompromisso = segundaFeira(HOJE);

    // Semana encerrada (16/11) conta no histórico mesmo depois do fork.
    expect(historico.some(item => item.semana === "2026-11-16" && item.ppc === 100)).toBe(true);

    // O compromisso da semana corrente continua valendo depois do fork. De
    // segunda a sexta ele aparece como PPC corrente; no fim de semana a semana
    // já encerrou e o compromisso aparece na semana-base (encerrada) com o mesmo
    // PPC 0. Nos dois casos o que este teste protege é o vínculo sobrevivendo.
    const semanaBase = semanas.find(semana => semana.inicio === semanaDoCompromisso);
    const ppcDaSemana = ppcCorrente
      ?? (semanaBase && semanaBase.compromissos.length > 0 ? semanaBase.ppc : null);
    expect(ppcDaSemana).toBe(0);
  });
});
