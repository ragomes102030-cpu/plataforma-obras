import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  lobActivityLocations, productionEntries, productionTeams, productionUnits,
  projects, projectPlanVersions, scheduleActivities, users, wbsNodes,
} from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * RITMO POR EQUIPE NA LOB (11/12/2026).
 *
 * A Linha de Balanço compara ritmo: a sucessora mais rápida que a predecessora
 * termina a unidade e fica esperando. Faltava saber de QUEM é o ritmo — a partir
 * do #534 o lançamento do dia carrega a equipe.
 *
 * O teste trava o caminho inteiro: parcelas da LOB → dias por unidade física,
 * lançamentos da equipe → ritmo medido, e o alerta de desequilíbrio nomeando as
 * duas operações.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("production.ritmoPorEquipe", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let alvenariaId: number;
  let rebocoId: number;
  let semEquipeId: number;
  let equipeId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "lob", name: "Planejador" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "LOB-1", name: "Torre LOB", location: "Fortaleza",
      descricao: "14 pavimentos", tipoDeObra: "edificacao", plannedStart: new Date("2026-11-02T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });

    const criarAtividade = async (codigo: string, nome: string, unidade: string, planejado: string) => {
      const [linha] = await db.insert(scheduleActivities).values({
        projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: codigo, name: nome,
        phase: "Execução", startOffset: 0, durationDays: 10, unit: unidade, plannedQuantity: planejado,
      }).returning({ id: scheduleActivities.id });
      return linha!.id;
    };
    alvenariaId = await criarAtividade("1.1", "Alvenaria por pavimento", "m2", "800.000");
    rebocoId = await criarAtividade("1.2", "Reboco por pavimento", "m2", "400.000");
    semEquipeId = await criarAtividade("1.3", "Pintura por pavimento", "m2", "300.000");

    const [equipe] = await db.insert(productionTeams)
      .values({ projectId, name: "Equipe A", trade: "alvenaria", memberCount: 6 })
      .returning({ id: productionTeams.id });
    equipeId = equipe!.id;

    // 4 pavimentos por atividade, com janelas diferentes.
    const unidades = await db.insert(productionUnits).values(
      [1, 2, 3, 4].map(numero => ({
        projectId, code: `P${numero}`, name: `${numero}º pavimento`, unitType: "pavimento", sortOrder: numero,
      })),
    ).returning({ id: productionUnits.id });

    const parcelas = (activityId: number, quantidade: number, inicio: string, fim: string) =>
      unidades.map(unidade => ({
        projectId, versionId: versao!.id, activityId, unitId: unidade.id,
        plannedQuantity: quantidade.toFixed(3), startDate: inicio, finishDate: fim,
      }));
    await db.insert(lobActivityLocations).values([
      // Alvenaria: 02/11 a 13/11 = 12 dias / 4 pavimentos = 3 dias por pavimento.
      ...parcelas(alvenariaId, 200, "2026-11-02", "2026-11-13"),
      // Reboco: 16/11 a 21/11 = 6 dias / 4 = 1,5 dia por pavimento (MAIS RÁPIDO).
      ...parcelas(rebocoId, 100, "2026-11-16", "2026-11-21"),
      // Pintura: sem ninguém lançando.
      ...parcelas(semEquipeId, 75, "2026-11-23", "2026-11-30"),
    ]);

    // Equipe A lançou 500 m² de alvenaria em 3 dias distintos.
    await db.insert(productionEntries).values([2, 4, 6].map(dia => ({
      projectId, activityId: alvenariaId, teamId: equipeId,
      productionDate: new Date(`2026-11-${String(dia).padStart(2, "0")}T00:00:00Z`),
      quantity: "166.667", measurementUnit: "m2", status: "confirmada" as const,
    })));

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "lob", name: "Planejador" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("calcula dias por unidade física a partir das parcelas da LOB", async () => {
    const resultado = await caller.production.ritmoPorEquipe({ projectId });
    expect(resultado.temLob).toBe(true);
    expect(resultado.equipes).toHaveLength(1);
    const equipe = resultado.equipes[0]!;
    expect(equipe.equipe).toBe("Equipe A");
    expect(equipe.oficio).toBe("alvenaria");
    expect(equipe.integrantes).toBe(6);
    expect(equipe.operacoes).toHaveLength(1);
    const alvenaria = equipe.operacoes[0]!;
    expect(alvenaria.codigo).toBe("1.1");
    expect(alvenaria.unidades).toBe(4);
    expect(alvenaria.ritmoPlanejado).toBe(3);
    expect(alvenaria.diasTrabalhados).toBe(3);
    // 3 × 166,667 = 500,001: a quantidade é arredondada a 3 casas, como no banco.
    expect(alvenaria.quantidadeExecutada).toBeCloseTo(500, 2);
  });

  it("converte a medição da equipe para dias por unidade física", async () => {
    const resultado = await caller.production.ritmoPorEquipe({ projectId });
    const alvenaria = resultado.equipes[0]!.operacoes[0]!;
    // 500 m² em 3 dias; 200 m² por pavimento → 3/500*200 = 1,2 dia por pavimento.
    expect(alvenaria.ritmoMedido).toBe(1.2);
    expect(alvenaria.produtividadeMedida).toBe(166.667);
    // Medido mais rápido que o planejado (3): desvio negativo.
    expect(alvenaria.desvioPercentual).toBe(-60);
  });

  it("aponta a operação que ninguém mediu, em vez de esconder", async () => {
    const resultado = await caller.production.ritmoPorEquipe({ projectId });
    // Pintura tem parcela na LOB e nenhum lançamento.
    expect(resultado.atividadesSemEquipe).toBe(2);
  });

  it("acusa desequilíbrio quando a sucessora é mais rápida", async () => {
    // A equipe também mediu o reboco, que anda 1,5 dia/pavimento contra 3 da alvenaria.
    const db = drizzlePglite(pg);
    await db.insert(productionEntries).values({
      projectId, activityId: rebocoId, teamId: equipeId,
      productionDate: new Date("2026-11-17T00:00:00Z"),
      quantity: "100.000", measurementUnit: "m2", status: "confirmada" as const,
    });

    const resultado = await caller.production.ritmoPorEquipe({ projectId });
    const equipe = resultado.equipes[0]!;
    expect(equipe.operacoes.map(operacao => operacao.codigo)).toEqual(["1.1", "1.2"]);
    expect(equipe.riscoDeEspera).toEqual({ anterior: "1.1", sucessora: "1.2", diferencaDias: 1.5 });
    expect(equipe.alerta).toContain("Rima desequilibrado".replace("Rima", "Ritmo"));
    expect(equipe.alerta).toContain("fica esperando");
  });

  it("usa o planejado das PARCELAS, não o total da atividade", async () => {
    // Caso da obra 26: atividade de 1.000 m² com 2 parcelas de 100 m²
    // distribuídas (o resto ainda não foi distribuído). Usando o total da
    // atividade, cada parcela virava "metade do serviço" e o ritmo medido saía
    // 5x maior do que a medição sustentava.
    const db = drizzlePglite(pg);
    const unidades = await db.select().from(productionUnits);
    const [versao] = await db.select().from(projectPlanVersions);
    const [raiz] = await db.select().from(wbsNodes);
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.4", name: "Paredes por pavimento",
      phase: "Execução", startOffset: 0, durationDays: 10, unit: "m2", plannedQuantity: "1000.000",
    }).returning({ id: scheduleActivities.id });

    await db.insert(lobActivityLocations).values([
      {
        projectId, versionId: versao!.id, activityId: atividade!.id, unitId: unidades[0]!.id,
        plannedQuantity: "100.000", startDate: "2026-11-24", finishDate: "2026-11-28",
      },
      {
        projectId, versionId: versao!.id, activityId: atividade!.id, unitId: unidades[1]!.id,
        plannedQuantity: "100.000", startDate: "2026-11-24", finishDate: "2026-11-28",
      },
    ]);
    await db.insert(productionEntries).values({
      projectId, activityId: atividade!.id, teamId: equipeId,
      productionDate: new Date("2026-11-24T00:00:00Z"),
      quantity: "50.000", measurementUnit: "m2", status: "confirmada" as const,
    });

    const resultado = await caller.production.ritmoPorEquipe({ projectId });
    const operacao = resultado.equipes[0]!.operacoes.find(op => op.codigo === "1.4")!;
    // 2 unidades × 100 m², 5 dias → 2,5 dias por unidade.
    expect(operacao.unidades).toBe(2);
    expect(operacao.quantidadePlanejada).toBe(200);
    expect(operacao.ritmoPlanejado).toBe(2.5);
    // Medido: 50 m² em 1 dia → 100 m² por unidade a esse ritmo = 2 dias/unidade.
    expect(operacao.ritmoMedido).toBe(2);
  });

  it("sem parcela na LOB não inventa ritmo", async () => {
    const db = drizzlePglite(pg);
    const [versao] = await db.select().from(projectPlanVersions);
    const [raiz] = await db.select().from(wbsNodes);
    const [extra] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.9", name: "Serviço sem local",
      phase: "Execução", startOffset: 0, durationDays: 5, unit: "m2", plannedQuantity: "10.000",
    }).returning({ id: scheduleActivities.id });
    await db.insert(productionEntries).values({
      projectId, activityId: extra!.id, teamId: equipeId,
      productionDate: new Date("2026-11-10T00:00:00Z"),
      quantity: "5.000", measurementUnit: "m2", status: "confirmada" as const,
    });

    const resultado = await caller.production.ritmoPorEquipe({ projectId });
    const codigos = resultado.equipes[0]!.operacoes.map(operacao => operacao.codigo);
    expect(codigos).not.toContain("1.9");
  });
});
