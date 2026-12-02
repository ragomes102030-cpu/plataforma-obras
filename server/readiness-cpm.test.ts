import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * PRONTIDÃO E CPM — o alarme que tocava sozinho.
 *
 * Regressão de produção (obra 27, 02/12/2026): a prontidão usava
 * `cpmCalculatedAt < updatedAt`, e o trigger de `schedule_activities` carimba
 * `updatedAt` em QUALQUER update — inclusive a gravação de avanço feita pela
 * produção. Confirmar um apontamento deixava a obra "com CPM desatualizado".
 *
 * O sinal correto é o resultado derivado ausente (`earlyStart`/`earlyFinish`),
 * que `markCpmStaleForVersion` limpa quando a rede muda de verdade.
 *
 * Este teste também protege contra o erro do primeiro deploy da correção: a
 * consulta de prontidão selecionava `earlyStart` e esquecia `earlyFinish`, e o
 * campo faltando (`undefined`) era lido como "resultado ausente" — a obra
 * continuava bloqueada.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");

let pg: PGlite;

describe("prontidão: CPM só fica desatualizado quando a rede muda", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let activityId: number;

  const bloqueiosDeCpm = async () => {
    const prontidao = await caller.planning.readiness({ projectId });
    return JSON.stringify(prontidao).includes("CPM_DESATUALIZADO");
  };

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [usuario] = await db.insert(users)
      .values({ openId: "readiness-user", name: "Planejador" })
      .returning({ id: users.id });
    const [obra] = await db.insert(projects)
      .values({
        ownerUserId: usuario.id,
        code: "READY-1",
        name: "Obra de prontidão",
        location: "Fortaleza",
        descricao: "Escopo declarado",
        tipoDeObra: "edificio",
        plannedStart: new Date("2026-11-02T00:00:00Z"),
      })
      .returning({ id: projects.id });
    projectId = obra.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });

    const [pacote] = await db.insert(wbsNodes)
      .values({ projectId, versionId: versao.id, code: "1.1", name: "Alvenaria", level: 2, nodeType: "pacote" })
      .returning({ id: wbsNodes.id });

    const [atividade] = await db.insert(scheduleActivities)
      .values({
        projectId,
        versionId: versao.id,
        wbsNodeId: pacote.id,
        wbsCode: "1.1",
        name: "Alvenaria de bloco",
        phase: "Execução",
        startOffset: 0,
        durationDays: 5,
        plannedQuantity: "25.000",
        unit: "m2",
        earlyStart: 0,
        earlyFinish: 5,
        lateStart: 0,
        lateFinish: 5,
        totalFloat: 0,
        critical: 1,
        cpmCalculatedAt: new Date(),
      })
      .returning({ id: scheduleActivities.id });
    activityId = atividade.id;

    caller = appRouter.createCaller({
      user: { id: usuario.id, openId: "readiness-user", name: "Planejador" },
      req: { headers: {} },
      res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("CPM calculado e íntegro não gera bloqueio", async () => {
    expect(await bloqueiosDeCpm()).toBe(false);
  });

  it("gravar avanço (como a produção faz) NÃO marca o CPM como desatualizado", async () => {
    const db = drizzlePglite(pg);
    await db.update(scheduleActivities)
      .set({ progress: 40, status: "Em andamento" })
      .where(eq(scheduleActivities.id, activityId));

    expect(await bloqueiosDeCpm()).toBe(false);
  });

  it("rede alterada (campos derivados limpos) marca o CPM como desatualizado", async () => {
    const db = drizzlePglite(pg);
    await db.update(scheduleActivities)
      .set({ earlyStart: null, earlyFinish: null, critical: 0, totalFloat: null })
      .where(eq(scheduleActivities.id, activityId));

    expect(await bloqueiosDeCpm()).toBe(true);
  });
});
