import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { productionUnits, projectAuditEvents, projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * A CLASSIFICAÇÃO DE LOB ATRAVESSA O FORK.
 *
 * Regressão da obra 28: as cinco atividades globais (mobilização,
 * administração, testes, correção de pendências, entrega) foram classificadas
 * como "fora da LOB" na v3. Ao abrir a v4 para gravar os pesos físicos, o fork
 * criou atividades novas — e a classificação, guardada em evento de auditoria
 * com `versionId`, não foi herdada. Resultado: as cinco voltaram a contar como
 * pendência de local e a prontidão voltou a cobrar Linha de Balanço.
 *
 * A decisão é sobre o SERVIÇO, não sobre a geração da atividade: ela precisa
 * atravessar a reabertura.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
const { abrirVersaoNovaExplicita } = await import("./construction/plan-versions");

let pg: PGlite;

const MOTIVO = "Serviço de abrangência da obra inteira, não se repete por local.";

describe("classificação fora da LOB herdada na abertura de versão", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let donoId: number;
  let versaoBaseId: number;
  let atividadeGlobalId: number;
  let atividadeFisicaId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users)
      .values({ openId: "fork-dono", name: "Engenheiro" })
      .returning({ id: users.id });
    const [obra] = await db.insert(projects)
      .values({
        ownerUserId: dono.id, code: "FORK-1", name: "Obra do fork", location: "Fortaleza",
        descricao: "Escopo", tipoDeObra: "reforma", plannedStart: new Date("2027-01-11T00:00:00Z"),
      })
      .returning({ id: projects.id });
    projectId = obra.id;
  donoId = dono!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    versaoBaseId = versao!.id;

    await db.insert(productionUnits)
      .values({ projectId, code: "U1", name: "Loja", unitType: "ambiente" });

    const nos = await db.insert(wbsNodes)
      .values([
        { projectId, versionId: versaoBaseId, code: "1.1", name: "Mobilização", level: 2, nodeType: "pacote" },
        { projectId, versionId: versaoBaseId, code: "1.2", name: "Alvenaria", level: 2, nodeType: "pacote" },
      ])
      .returning({ id: wbsNodes.id });

    const atividades = await db.insert(scheduleActivities)
      .values(nos.map((no, indice) => ({
        projectId, versionId: versaoBaseId, wbsNodeId: no.id,
        wbsCode: indice === 0 ? "1.1" : "1.2",
        name: indice === 0 ? "Mobilização" : "Alvenaria",
        phase: "Execução", startOffset: 0, durationDays: 3,
        plannedQuantity: "1.000", unit: "vb",
        earlyStart: 0, earlyFinish: 3, cpmCalculatedAt: new Date(),
      })))
      .returning({ id: scheduleActivities.id });
    atividadeGlobalId = atividades[0]!.id;
    atividadeFisicaId = atividades[1]!.id;

    caller = appRouter.createCaller({
      user: { id: dono.id, openId: "fork-dono", name: "Engenheiro" },
      req: { headers: {} },
      res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  const bloqueiosLob = async () => {
    const prontidao = await caller.planning.readiness({ projectId });
    return (prontidao.etapas?.execucao?.bloqueios ?? [])
      .map(item => item.codigo)
      .filter(codigo => codigo.startsWith("LOB_"));
  };

  const classificar = (activityId: number) => caller.planning.setActivityLobApplicability({
    projectId, activityId, applicability: "fora_lob", reason: MOTIVO,
  });

  it("a classificação vale antes do fork e sobrevive a ele", async () => {
    await classificar(atividadeGlobalId);
    await classificar(atividadeFisicaId);
    expect(await bloqueiosLob()).toEqual([]);

    const versaoNova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    expect(versaoNova.versionNumber).toBe(2);

    // O fork criou atividades novas: a classificação precisa ter sido copiada,
    // senão as duas voltam a pedir local.
    expect(await bloqueiosLob()).toEqual([]);
  });

  it("o evento herdado aponta a versão de origem", async () => {
    await classificar(atividadeGlobalId);
    const versaoNova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");

    const db = drizzlePglite(pg);
    const eventos = await db.select().from(projectAuditEvents)
      .where(and(
        eq(projectAuditEvents.projectId, projectId),
        eq(projectAuditEvents.action, "activity_lob_applicability_changed"),
      ));
    const herdados = eventos.filter(evento =>
      (evento.payload as Record<string, unknown> | null)?.origem === "herdada_da_versao");
    expect(herdados.length).toBeGreaterThan(0);

    const payload = herdados[0]!.payload as Record<string, unknown>;
    expect(payload.versionId).toBe(versaoNova.id);
    expect(payload.versaoOrigemId).toBe(versaoBaseId);
    expect(payload.applicability).toBe("fora_lob");
    expect(String(payload.reason)).toContain("abrangência");
  });

  it("herança não limpa pendência real de quem não foi classificado", async () => {
    await classificar(atividadeGlobalId);
    await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");

    // A atividade física segue sem unidade e sem classificação: é pendência
    // legítima e a herança não pode escondê-la.
    expect(await bloqueiosLob()).toEqual(["LOB_ATIVIDADES_SEM_UNIDADE"]);
  });
});
