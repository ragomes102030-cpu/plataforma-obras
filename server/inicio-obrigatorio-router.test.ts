import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, scheduleActivities, scheduleDependencies, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * INÍCIO OBRIGATÓRIO PONTA A PONTA (item aberto desde 09/12/2026).
 *
 * A coluna `schedule_activities.mustStartOn` existia, o CPM a lia como PISO e
 * nenhuma tela escrevia nela. O efeito prático: um shaft declarado para 09/12
 * aparecia em 2027 — a data digitada era descartada sem aviso, e quem olhava o
 * cronograma não tinha como saber que o sistema discordava do planejador.
 *
 * Aqui se trava o caminho inteiro: a porta de escrita (com as recusas certas),
 * a invalidação do CPM e o cálculo devolvendo o conflito em DATA.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("início obrigatório da atividade", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let estruturaId: number;
  let shaftId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "planejador", name: "Planejador" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "MSO-1", name: "Torre A", location: "Fortaleza",
      descricao: "Estrutura", tipoDeObra: "edificacao", plannedStart: new Date("2026-10-05T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });

    const [estrutura] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.1", name: "Estrutura da torre",
      phase: "Estrutura", startOffset: 0, durationDays: 40,
    }).returning({ id: scheduleActivities.id });
    estruturaId = estrutura!.id;
    const [shaft] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.2", name: "Shaft de instalações",
      phase: "Instalações", startOffset: 0, durationDays: 5,
    }).returning({ id: scheduleActivities.id });
    shaftId = shaft!.id;

    await db.insert(scheduleDependencies).values({
      projectId, versionId: versao!.id, predecessorId: estruturaId, successorId: shaftId, type: "FS", lag: 0,
    });

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "planejador", name: "Planejador" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("grava a data declarada e invalida o CPM", async () => {
    const db = drizzlePglite(pg);
    // CPM calculado antes, para provar que a edição o derruba.
    await db.update(scheduleActivities).set({ cpmCalculatedAt: new Date(), earlyStart: 0, earlyFinish: 40 });

    await caller.planning.atualizarAtividade({
      projectId, atividadeId: shaftId, campo: "inicio_obrigatorio", valor: "2026-12-09",
    });

    const [salva] = await db.select().from(scheduleActivities);
    const linhas = await db.select().from(scheduleActivities);
    const shaft = linhas.find(linha => linha.id === shaftId)!;
    expect(shaft.mustStartOn?.toISOString().slice(0, 10)).toBe("2026-12-09");
    expect(shaft.cpmCalculatedAt).toBeNull();
    expect(salva).toBeDefined();
  });

  it("vazio limpa a restrição", async () => {
    const db = drizzlePglite(pg);
    await caller.planning.atualizarAtividade({
      projectId, atividadeId: shaftId, campo: "inicio_obrigatorio", valor: "2026-12-09",
    });
    await caller.planning.atualizarAtividade({
      projectId, atividadeId: shaftId, campo: "inicio_obrigatorio", valor: "",
    });
    const [shaft] = await db.select().from(scheduleActivities);
    const linhas = await db.select().from(scheduleActivities);
    expect(linhas.find(linha => linha.id === shaftId)!.mustStartOn).toBeNull();
    expect(shaft).toBeDefined();
  });

  it("recusa data anterior ao início da obra", async () => {
    await expect(caller.planning.atualizarAtividade({
      projectId, atividadeId: shaftId, campo: "inicio_obrigatorio", valor: "2026-01-02",
    })).rejects.toThrow(/anterior ao início da obra/);
  });

  it("o CPM mantém a data declarada e devolve o conflito com a rede", async () => {
    // A estrutura ocupa 40 dias úteis a partir de 05/10/2026 — ela só libera o
    // shaft no fim de novembro. Fixar o shaft em 20/10 é declarar uma data que a
    // sequência não sustenta: é exatamente o caso do shaft "declarado para 09/12
    // e agendado em 2027", só com o sinal trocado.
    await caller.planning.atualizarAtividade({
      projectId, atividadeId: shaftId, campo: "inicio_obrigatorio", valor: "2026-10-20",
    });

    const resultado = await caller.planning.calculateCpm({ projectId });
    expect(resultado.valid).toBe(true);

    const db = drizzlePglite(pg);
    const linhas = await db.select().from(scheduleActivities);
    const shaft = linhas.find(linha => linha.id === shaftId)!;
    const estrutura = linhas.find(linha => linha.id === estruturaId)!;
    // A data declarada venceu: o shaft começa ANTES de a estrutura terminar.
    expect(Number(shaft.earlyStart)).toBeLessThan(Number(estrutura.earlyFinish));

    expect(resultado.restricoes.declaradas).toBe(1);
    expect(resultado.restricoes.violadas).toHaveLength(1);
    const conflito = resultado.restricoes.violadas[0]!;
    expect(conflito.codigo).toBe("1.2");
    expect(conflito.predecessoras).toEqual(["1.1"]);
    expect(conflito.inicioDeclarado).toBe("2026-10-20");
    expect(conflito.inicioPelaRede > "2026-10-20").toBe(true);
    expect(conflito.diasDeConflito).toBeGreaterThan(0);

    // A contradição também sai como aviso legível, com o nome da culpada.
    const aviso = resultado.issues.find(item => item.code === "cpm_must_start_violates_logic");
    expect(aviso?.message).toMatch(/Início obrigatório respeitado/);
    expect(aviso?.message).toMatch(/1\.1/);
  });

  it("data declarada depois da rede não é conflito — é adiamento", async () => {
    // 09/12/2026 cai DEPOIS do fim da estrutura: o shaft espera a data fixada e
    // nenhuma lógica é furada. O sistema não pode chamar isso de contradição.
    await caller.planning.atualizarAtividade({
      projectId, atividadeId: shaftId, campo: "inicio_obrigatorio", valor: "2026-12-09",
    });

    const resultado = await caller.planning.calculateCpm({ projectId });
    expect(resultado.valid).toBe(true);
    expect(resultado.restricoes.declaradas).toBe(1);
    expect(resultado.restricoes.violadas).toEqual([]);

    const db = drizzlePglite(pg);
    const shaft = (await db.select().from(scheduleActivities)).find(linha => linha.id === shaftId)!;
    const estrutura = (await db.select().from(scheduleActivities)).find(linha => linha.id === estruturaId)!;
    expect(Number(shaft.earlyStart)).toBeGreaterThanOrEqual(Number(estrutura.earlyFinish));
  });
});
