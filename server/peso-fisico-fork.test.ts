import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * MEM�RIA DE C�LCULO DO PESO ATRAVESSA O FORK.
 *
 * Na obra 28, abrir a v5 zerou o consolidado porque peso aprovado n�o atravessa
 * o fork (correto: aprova��o � decis�o da nova vers�o). O problema era que a
 * MEM�RIA tamb�m n�o vinha � e sem mem�ria o peso nem pode ser aprovado, ent�o
 * o engenheiro tinha que redigitar 32 justificativas antes de reaprovar.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
const { abrirVersaoNovaExplicita } = await import("./construction/plan-versions");
let pg: PGlite;

describe("fork do plano e mem�ria de c�lculo do peso f�sico", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let donoId: number;
  let atividadeId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "peso-fork", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono.id, code: "PF-1", name: "Obra do peso", location: "Fortaleza",
      descricao: "Escopo", tipoDeObra: "reforma", plannedStart: new Date("2027-01-11T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra.id;
  donoId = dono!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    const [no] = await db.insert(wbsNodes)
      .values({ projectId, versionId: versao!.id, code: "1.1", name: "Alvenaria", level: 2, nodeType: "pacote" })
      .returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: no!.id, wbsCode: "1.1", name: "Alvenaria",
      phase: "Execu��o", startOffset: 0, durationDays: 3, plannedQuantity: "10.000", unit: "m2",
      earlyStart: 0, earlyFinish: 3, cpmCalculatedAt: new Date(),
      physicalWeight: "100.000000",
      physicalWeightApprovedAt: new Date(),
      physicalWeightBasis: "hh", physicalWeightEvidence: "Mem�ria FIS-1: 10 m� � 0,55 hh/m� = 5,5 hh de 5,5 hh totais = 100%.",
    }).returning({ id: scheduleActivities.id });
    atividadeId = atividade!.id;

    caller = appRouter.createCaller({
      user: { id: dono.id, openId: "peso-fork", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("a nova vers�o herda o peso como proposta E a mem�ria de c�lculo", async () => {
    const nova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura expl�cita de vers�o para exercitar o fork");
    expect(nova.versionNumber).toBe(2);

    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const daNova = atividades.find(item => item.versionId === nova.id)!;

    expect(daNova.physicalWeight).toBe("100.000000");
    expect(String(daNova.physicalWeightEvidence)).toContain("Mem�ria FIS-1");
    // Aprova��o N�O atravessa: � decis�o da nova vers�o.
    expect(daNova.physicalWeightApprovedAt).toBeNull();
  });

  it("com a mem�ria herdada, reaprovar o peso na nova vers�o funciona sem redigitar", async () => {
    await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura expl�cita de vers�o para exercitar o fork");
    const resultado = await caller.planning.aprovarPesosFisicos({ projectId });
    expect(resultado.approved).toBe(true);
  });
});
