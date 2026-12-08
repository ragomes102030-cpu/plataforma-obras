import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { productionEntries, projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";
import { defaultCalendar, indexOf } from "../shared/work-calendar";

/**
 * REGRESSÃO DO PILOTO E2E (obra 27, 02/12/2026) — três defeitos vistos na tela:
 *
 * 1. O formulário do Controle grava o apontamento já com `status: "confirmada"`,
 *    mas só `confirmEntry` recalculava o avanço. Resultado: 15 m² confirmados de
 *    15 m² planejados e a atividade travada em 60%.
 * 2. `planning.control` cortava os lançamentos por timestamp: apontamento do
 *    próprio dia gravado às 15:00 não aparecia num indicador consultado às 11:00.
 * 3. `planning.control` dividia dias CORRIDOS pela duração em dias ÚTEIS: a
 *    atividade aparecia com 48,3% de planejado quando o plano indicava 38,3%, e
 *    a Curva S da mesma obra dizia 24,7%.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");

let pg: PGlite;

function contexto(user: { id: number; openId: string; name: string }): TrpcContext {
  return {
    user: user as TrpcContext["user"],
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("apontamento confirmado move o plano, controle usa dias úteis e corte por data", () => {
  let donoId: number;
  let obraId: number;
  let atividadeId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db
      .insert(users)
      .values({ openId: "piloto-dono", name: "Engenheiro do piloto", email: "piloto@exemplo.com" })
      .returning({ id: users.id });
    donoId = dono.id;

    const [obra] = await db
      .insert(projects)
      .values({
        code: "OBRA-PILOTO",
        name: "Piloto E2E",
        location: "Fortaleza",
        plannedStart: new Date("2026-11-02T00:00:00Z"),
        ownerUserId: donoId,
      })
      .returning({ id: projects.id });
    obraId = obra.id;

    const [versao] = await db
      .insert(projectPlanVersions)
      .values({ projectId: obraId, versionNumber: 1, status: "approved" })
      .returning({ id: projectPlanVersions.id });

    const [pacote] = await db
      .insert(wbsNodes)
      .values({ projectId: obraId, versionId: versao.id, code: "1.3.2", name: "Adequações civis", level: 3, nodeType: "pacote" })
      .returning({ id: wbsNodes.id });

    const [atividade] = await db
      .insert(scheduleActivities)
      .values({
        projectId: obraId,
        versionId: versao.id,
        wbsNodeId: pacote.id,
        wbsCode: "1.3.2",
        name: "Adequações civis",
        phase: "Execução",
        startOffset: 0,
        durationDays: 30,
        plannedQuantity: "15000.000",
        unit: "m2",
        earlyStart: 0,
        earlyFinish: 30,
        cpmCalculatedAt: new Date(),
      })
      .returning({ id: scheduleActivities.id });
    atividadeId = atividade.id;
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  const chamador = () => appRouter.createCaller(contexto({ id: donoId, openId: "piloto-dono", name: "Engenheiro" }));

  it("createEntry com status confirmada recalcula o avanço da atividade", async () => {
    const db = drizzlePglite(pg);
    await chamador().production.createEntry({
      projectId: obraId,
      activityId: atividadeId,
      productionDate: new Date("2026-11-05T00:00:00Z"),
      quantity: 15000,
      measurementUnit: "m2",
      status: "confirmada",
    });

    const [linha] = await db
      .select({ progress: scheduleActivities.progress, status: scheduleActivities.status })
      .from(scheduleActivities)
      .where(eq(scheduleActivities.id, atividadeId));
    expect(linha.progress).toBe(100);
    expect(linha.status).toBe("Concluído");
  });

  it("createEntry em rascunho não move o avanço", async () => {
    const db = drizzlePglite(pg);
    await chamador().production.createEntry({
      projectId: obraId,
      activityId: atividadeId,
      productionDate: new Date("2026-11-05T00:00:00Z"),
      quantity: 15000,
      measurementUnit: "m2",
      status: "rascunho",
    });

    const [linha] = await db
      .select({ progress: scheduleActivities.progress })
      .from(scheduleActivities)
      .where(eq(scheduleActivities.id, atividadeId));
    expect(linha.progress).toBe(0);
  });

  it("createEntries com lote confirmado também recalcula", async () => {
    const db = drizzlePglite(pg);
    await chamador().production.createEntries({
      projectId: obraId,
      entries: [
        { activityId: atividadeId, productionDate: new Date("2026-11-05T00:00:00Z"), quantity: 7500, measurementUnit: "m2", status: "confirmada" },
        { activityId: atividadeId, productionDate: new Date("2026-11-06T00:00:00Z"), quantity: 7500, measurementUnit: "m2", status: "confirmada" },
      ],
    });

    const [linha] = await db
      .select({ progress: scheduleActivities.progress })
      .from(scheduleActivities)
      .where(eq(scheduleActivities.id, atividadeId));
    expect(linha.progress).toBe(100);
  });

  it("o controle enxerga o lançamento do próprio dia mesmo gravado às 15h", async () => {
    // A data é normalizada para meia-noite UTC na gravação; o corte do controle
    // também é por data. O que não pode acontecer é o apontamento de 10/11
    // desaparecer de um indicador consultado em 10/11 pela manhã.
    await chamador().production.createEntry({
      projectId: obraId,
      activityId: atividadeId,
      productionDate: new Date("2026-11-10T15:00:00Z"),
      quantity: 3000,
      measurementUnit: "m2",
      status: "confirmada",
    });

    const controle = await chamador().planning.control({
      projectId: obraId,
      asOf: new Date("2026-11-10T11:00:00Z"),
    });
    const linha = controle.activities.find(a => a.id === atividadeId);
    expect(linha?.actualQuantity).toBe(3000);
  });

  it("o planejado do controle é medido em dias úteis, não em dias corridos", async () => {
    const controle = await chamador().planning.control({
      projectId: obraId,
      asOf: new Date("2026-11-30T12:00:00Z"),
    });
    const linha = controle.activities.find(a => a.id === atividadeId);

    // Mesma régua da Curva S: (índice do dia - início + 1) / duração.
    const indice = indexOf(defaultCalendar(2026), "2026-11-02", "2026-11-30");
    const esperado = Math.round(((indice - 0 + 1) / 30) * 1000) / 10;
    expect(linha?.plannedProgress).toBe(esperado);

    // A conta antiga — 28 dias corridos ÷ 30 dias úteis = 93,3% — não pode voltar.
    expect(linha?.plannedProgress).toBeLessThan(70);
  });

  it("a unidade do apontamento precisa casar com a da atividade", async () => {
    await expect(
      chamador().production.createEntry({
        projectId: obraId,
        activityId: atividadeId,
        productionDate: new Date("2026-11-05T00:00:00Z"),
        quantity: 1,
        measurementUnit: "un",
        status: "confirmada",
      })
    ).rejects.toThrow(/unidade/i);

    const db = drizzlePglite(pg);
    const lancamentos = await db.select().from(productionEntries);
    expect(lancamentos).toHaveLength(0);
  });

  /**
   * 08/12/2026 — o formulário antigo do Controle aceitou 999 m² numa atividade
   * de 120 m² já concluída (obra 51), enquanto o Registro do Dia recusava a mesma
   * quantidade. Duas portas, duas regras. Agora a trava de quantidade vale nas
   * duas, e só uma importação declara `permitirExcedente`.
   */
  it("createEntry não passa da quantidade planejada — a trava vale nas duas portas", async () => {
    await chamador().production.createEntry({
      projectId: obraId,
      activityId: atividadeId,
      productionDate: new Date("2026-11-05T00:00:00Z"),
      quantity: 14000,
      measurementUnit: "m2",
      status: "confirmada",
    });

    // 15000 planejados, 14000 executados: sobra 1000. Lançar 9999 é recusado.
    await expect(
      chamador().production.createEntry({
        projectId: obraId,
        activityId: atividadeId,
        productionDate: new Date("2026-11-06T00:00:00Z"),
        quantity: 9999,
        measurementUnit: "m2",
        status: "confirmada",
      })
    ).rejects.toThrow(/passa do que falta/i);

    // O que cabe no saldo continua entrando.
    await chamador().production.createEntry({
      projectId: obraId,
      activityId: atividadeId,
      productionDate: new Date("2026-11-06T00:00:00Z"),
      quantity: 1000,
      measurementUnit: "m2",
      status: "confirmada",
    });

    // Importação de medição histórica pode declarar o excesso explicitamente.
    await chamador().production.createEntry({
      projectId: obraId,
      activityId: atividadeId,
      productionDate: new Date("2026-11-07T00:00:00Z"),
      quantity: 500,
      measurementUnit: "m2",
      status: "confirmada",
      permitirExcedente: true,
    });

    const db = drizzlePglite(pg);
    const lancamentos = await db.select().from(productionEntries);
    expect(lancamentos).toHaveLength(3);
  });
});
