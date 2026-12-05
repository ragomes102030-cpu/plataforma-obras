import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activityScheduleUpdates, productionEntries, projectAuditEvents, projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";
import { hojeNoBrasil } from "./construction/calendario-obra";

/**
 * ROTINA DO CANTEIRO NO SERVIDOR.
 *
 * O mestre registra "quanto executou" e "como está o serviço" numa ação só. O
 * teste garante que as duas gravações caem juntas, com a mesma data, e que o
 * relato alimenta o resumo de prazo (que é o que vira previsão e PPC).
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("production.registrarDia", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let atividadeId: number;
  // "Hoje" é o dia no BRASIL, não o dia em UTC. À noite o UTC já virou o dia
  // seguinte e o registro do dia era recusado como "data no futuro" — o teste
  // quebrava todo dia depois das 21h locais.
  const HOJE = hojeNoBrasil();

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "canteiro", name: "Mestre" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "RD-1", name: "Loja", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2026-10-05T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.1", name: "Alvenaria de bloco",
      phase: "Execução", startOffset: 0, durationDays: 8, plannedQuantity: "96.000", unit: "m²",
    }).returning({ id: scheduleActivities.id });
    atividadeId = atividade!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "canteiro", name: "Mestre" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("grava produção confirmada e relato na mesma chamada", async () => {
    const resultado = await caller.production.registrarDia({
      projectId,
      activityId: atividadeId,
      data: HOJE,
      quantidade: 12,
      unidade: "m²",
      status: "em_andamento",
      previsaoTermino: HOJE,
      observacao: "Equipe própria, 3 pedreiros.",
    });

    expect(resultado.lancamentoId).not.toBeNull();
    expect(resultado.relatoId).not.toBeNull();

    const db = drizzlePglite(pg);
    const [lancamento] = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(lancamento).toMatchObject({ status: "confirmada", measurementUnit: "m²" });
    expect(Number(lancamento!.quantity)).toBe(12);

    const [relato] = await db.select().from(activityScheduleUpdates).where(eq(activityScheduleUpdates.projectId, projectId));
    expect(relato).toMatchObject({ status: "em_andamento", positionDate: HOJE, actualStartDate: HOJE });

    const eventos = await db.select().from(projectAuditEvents).where(and(
      eq(projectAuditEvents.projectId, projectId),
      eq(projectAuditEvents.action, "registro_do_dia"),
    ));
    expect(eventos).toHaveLength(1);

    // O relato entra no resumo que alimenta previsão de término e PPC.
    const situacao = await caller.planning.activityScheduleStatusSummary({ projectId, asOf: HOJE });
    expect(situacao.activitiesWithUpdate).toBe(1);
  });

  it("aceita dia só com relato (equipe parada) e recusa bloqueio sem motivo", async () => {
    await expect(caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, status: "bloqueada",
    })).rejects.toThrow(/motivo/);

    const resultado = await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE,
      status: "bloqueada", motivoBloqueio: "Quadro elétrico não entregue.",
    });
    expect(resultado.lancamentoId).toBeNull();
    expect(resultado.relatoId).not.toBeNull();
  });

  it("recusa data futura e unidade divergente da atividade", async () => {
    const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await expect(caller.production.registrarDia({
      projectId, activityId: atividadeId, data: amanha, quantidade: 4, unidade: "m²",
    })).rejects.toThrow(/futuro/);

    await expect(caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, quantidade: 4, unidade: "un",
    })).rejects.toThrow(/compatível/);
  });

  it("não aceita atividade de outra obra", async () => {
    const db = drizzlePglite(pg);
    const [outroDono] = await db.insert(users).values({ openId: "outro", name: "Outro" }).returning({ id: users.id });
    const [outraObra] = await db.insert(projects).values({
      ownerUserId: outroDono!.id, code: "RD-2", name: "Outra", location: "Fortaleza", descricao: "x", tipoDeObra: "reforma",
    }).returning({ id: projects.id });
    await expect(caller.production.registrarDia({
      projectId: outraObra!.id, activityId: atividadeId, data: HOJE, quantidade: 1, unidade: "m²",
    })).rejects.toThrow();
  });
});
