import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * PESO FÍSICO PROPOSTO PELO SISTEMA, APROVADO PELO ENGENHEIRO.
 *
 * O painel da obra ficava em "sem agregado" porque ninguém informa 19 pesos à
 * mão. A proposta calcula quantidade × homem-hora por unidade, grava a memória
 * de cálculo em cada atividade e NÃO aprova: a aprovação continua sendo decisão
 * do engenheiro, e qualquer ajuste depois volta a invalidá-la.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("proposta de pesos físicos por esforço", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "pesos", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "PE-1", name: "Loja medida", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2027-03-01T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });

    const atividades = [
      { code: "1.1", name: "Alvenaria de bloco cerâmico 14 cm", unit: "m²", quantidade: "62.000" },
      { code: "1.2", name: "Pintura látex acrílica nas paredes", unit: "m²", quantidade: "240.000" },
      { code: "1.3", name: "Tomada elétrica 2P+T", unit: "pt", quantidade: "22.000" },
      // Verba sem índice e sem quantidade: não pode entrar na conta.
      { code: "1.4", name: "Administração da obra", unit: "vb", quantidade: "1.000" },
    ];
    for (const [indice, item] of atividades.entries()) {
      await db.insert(scheduleActivities).values({
        projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: item.code, name: item.name,
        phase: "Execução", startOffset: 0, durationDays: 5, plannedQuantity: item.quantidade,
        unit: item.unit, sortOrder: indice,
      });
    }

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "pesos", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("calcula peso por esforço, soma 100 e declara quem ficou de fora", async () => {
    const proposta = await caller.planning.proporPesosFisicos({ projectId });
    expect(proposta.propostos).toBe(3);
    expect(proposta.semIndice).toEqual(["1.4"]);
    expect(proposta.somaPesos).toBeCloseTo(100, 6);
    // 62×0,55 = 34,1 hh; 240×0,15 = 36 hh; 22×2,5 = 55 hh → total 125,1 hh
    expect(proposta.esforcoTotal).toBeCloseTo(125.1, 2);

    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const alvenaria = atividades.find(item => item.wbsCode === "1.1")!;
    const administracao = atividades.find(item => item.wbsCode === "1.4")!;

    expect(Number(alvenaria.physicalWeight)).toBeCloseTo((34.1 / 125.1) * 100, 4);
    expect(alvenaria.physicalWeightEvidence).toContain("62 m² × 0.55 hh/unidade");
    expect(alvenaria.physicalWeightApprovedAt).toBeNull();
    // O serviço sem índice não recebe palpite.
    expect(administracao.physicalWeight).toBeNull();

    const soma = atividades.reduce((acc, item) => acc + Number(item.physicalWeight ?? 0), 0);
    expect(soma).toBeCloseTo(100, 4);
  });

  /**
   * Uma base por obra: com a base "duração" TODA a obra é medida por dias — a
   * verba sem índice deixa de ser exceção. Antes, o cálculo misturava esforço
   * (3 atividades) com duração (só a verba) no mesmo 100%, e a soma fechava sem
   * medir a mesma coisa.
   */
  it("a base duração mede a obra inteira por dias, inclusive a verba sem índice", async () => {
    const proposta = await caller.planning.proporPesosFisicos({ projectId, basis: "duracao" });
    expect(proposta.basis).toBe("duracao");
    expect(proposta.propostos).toBe(4);
    expect(proposta.semIndice).toEqual([]);
    expect(proposta.porDuracao).toEqual(["1.1", "1.2", "1.3", "1.4"]);
    expect(proposta.somaPesos).toBeCloseTo(100, 6);

    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const administracao = atividades.find(item => item.wbsCode === "1.4")!;
    expect(administracao.physicalWeightEvidence).toContain("Peso por duração");
    expect(administracao.physicalWeightApprovedAt).toBeNull();
    // Toda a obra na mesma base — é isso que permite aprovar.
    expect(atividades.every(item => item.physicalWeightBasis === "duracao")).toBe(true);

    const aprovacao = await caller.planning.aprovarPesosFisicos({ projectId });
    expect(aprovacao.approved).toBe(true);
    expect(aprovacao.total).toBeCloseTo(100, 4);
  });

  it("a proposta não aprova: aprovação continua exigindo o conjunto completo", async () => {
    await caller.planning.proporPesosFisicos({ projectId });
    // A verba (1.4) está sem peso e sem quantidade: aprovar agora é recusado.
    await expect(caller.planning.aprovarPesosFisicos({ projectId })).rejects.toThrow(/Revise pesos/i);
  });

  it("aprova o conjunto quando todos os serviços têm quantidade e índice", async () => {
    const db = drizzlePglite(pg);
    await db.update(scheduleActivities).set({ name: "Limpeza final e entrega", unit: "m²", plannedQuantity: "96.000" })
      .where(eq(scheduleActivities.wbsCode, "1.4"));

    const proposta = await caller.planning.proporPesosFisicos({ projectId });
    expect(proposta.propostos).toBe(4);
    expect(proposta.semIndice).toEqual([]);

    const aprovacao = await caller.planning.aprovarPesosFisicos({ projectId });
    expect(aprovacao.approved).toBe(true);
    expect(aprovacao.total).toBeCloseTo(100, 4);

    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    expect(atividades.every(item => item.physicalWeightApprovedAt != null)).toBe(true);
  });

  it("propõe pesos na versão aprovada sem abrir versão nova — e não aprova sozinho", async () => {
    // Peso é dado de medição: recalculá-lo não muda escopo, dependência nem
    // prazo. Antes era preciso reabrir o plano (fork com ids novos) só para isso,
    // e a produção já lançada ficava órfã no caminho.
    const db = drizzlePglite(pg);
    await db.update(projectPlanVersions).set({ status: "approved" })
      .where(eq(projectPlanVersions.projectId, projectId));
    const proposta = await caller.planning.proporPesosFisicos({ projectId });
    expect(proposta.propostos).toBe(3);
    const versoes = await db.select().from(projectPlanVersions).where(eq(projectPlanVersions.projectId, projectId));
    expect(versoes).toHaveLength(1);
    expect(versoes[0]!.status).toBe("approved");
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    // Propôs, não aprovou: a decisão continua sendo do engenheiro.
    expect(atividades.every(item => item.physicalWeightApprovedAt == null)).toBe(true);
  });
});
