import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * DA EAP APROVADA PARA O CRONOGRAMA, SEM 12 LINHAS EM BRANCO.
 *
 * A folha traz unidade e quantidade; o cronograma precisa de duração. O índice
 * provisório por serviço (m²/dia por equipe) fecha essa conta, e a proposta de
 * atividades nasce com a duração preenchida e a justificativa do cálculo.
 * Serviço sem índice continua em branco — de propósito.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("proposta de atividades com duração provisória", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "duracao", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "DU-1", name: "Loja medida", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2027-02-01T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });

    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo da obra", level: 1, nodeType: "grupo",
      decompositionBasis: "discipline", description: "Escopo total da reforma.",
      inclusions: "Todos os serviços da reforma da loja.", exclusions: "Fachada do edifício.",
      responsible: "Mestre de obras", acceptanceCriteria: "Entrega conforme projeto.",
    }).returning({ id: wbsNodes.id });

    const [grupo] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, parentId: raiz!.id, code: "1.1", name: "Alvenaria",
      level: 2, nodeType: "grupo", decompositionBasis: "discipline",
      description: "Alvenaria da loja.", inclusions: "Paredes internas e externas.",
      exclusions: "Demolição.", responsible: "Mestre de obras", acceptanceCriteria: "Prumo e nível.",
    }).returning({ id: wbsNodes.id });

    await db.insert(wbsNodes).values([
      {
        projectId, versionId: versao!.id, parentId: grupo!.id, code: "1.1.1", name: "PAREDES-ALVENARIA",
        level: 3, nodeType: "pacote", unit: "m²", plannedQuantity: "96.000", decompositionBasis: "discipline",
        description: "Alvenaria medida na camada PAREDES-ALVENARIA.", inclusions: "Alvenaria 96 m².",
        exclusions: "Reboco.", responsible: "Mestre de obras", acceptanceCriteria: "Medição acumulada de 96 m².",
      },
      {
        projectId, versionId: versao!.id, parentId: grupo!.id, code: "1.1.2", name: "Administração da obra",
        level: 3, nodeType: "pacote", unit: "vb", plannedQuantity: "1.000", decompositionBasis: "discipline",
        description: "Administração local.", inclusions: "Engenheiro e mestre.",
        exclusions: "Escritório central.", responsible: "Mestre de obras", acceptanceCriteria: "Presença em obra.",
      },
    ]);

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "duracao", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("preenche a duração do serviço medido e deixa a verba em branco", async () => {
    const proposta = await caller.planning.generateFromEap({ projectId });
    expect(proposta.proposal).toHaveLength(2);

    const parede = proposta.proposal.find(item => item.wbsCode === "1.1.1")!;
    // 96 m² a 12 m²/dia por equipe = 8 dias.
    expect(parede.duration).toBe(8);
    expect(parede.productivity).toBe(12);
    expect(parede.productivityProvisional).toBe(true);
    expect(parede.rationale).toContain("Duração provisória: 8 dia(s)");
    expect(parede.rationale).toContain("12 m²/dia por equipe");

    const administracao = proposta.proposal.find(item => item.wbsCode === "1.1.2")!;
    expect(administracao.duration).toBeNull();
    expect(administracao.productivity).toBeNull();
    expect(administracao.rationale).toContain("Sem índice de produtividade");
  });

  it("não anuncia produtividade quando não há quantidade para calcular", async () => {
    const db = drizzlePglite(pg);
    const [grupo] = await db.select().from(wbsNodes).where(eq(wbsNodes.code, "1.1"));
    await db.insert(wbsNodes).values({
      projectId, versionId: grupo!.versionId, parentId: grupo!.id, code: "1.1.3", name: "ELETRICA-TOMADAS",
      level: 3, nodeType: "pacote", unit: "pt", plannedQuantity: null, decompositionBasis: "discipline",
      description: "Tomadas do desenho.", inclusions: "Pontos elétricos.",
      exclusions: "Quadro.", responsible: "Mestre de obras", acceptanceCriteria: "Conferência no local.",
    });

    const proposta = await caller.planning.generateFromEap({ projectId });
    const tomadas = proposta.proposal.find(item => item.wbsCode === "1.1.3")!;
    expect(tomadas.duration).toBeNull();
    expect(tomadas.productivity).toBeNull();
    expect(tomadas.rationale).toContain("Sem quantidade medida");
  });

  it("o prazo lido no documento vence o índice provisório", async () => {
    const db = drizzlePglite(pg);
    const [grupo] = await db.select().from(wbsNodes).where(eq(wbsNodes.code, "1.1"));
    // A planilha do engenheiro já dizia 6 dias para esta parede; 96/12 daria 8.
    await db.insert(wbsNodes).values({
      projectId, versionId: grupo!.versionId, parentId: grupo!.id, code: "1.1.3", name: "PAREDES-ALVENARIA (prazo do documento)",
      level: 3, nodeType: "pacote", unit: "m²", plannedQuantity: "96.000", plannedDurationDays: 6,
      decompositionBasis: "discipline", description: "Alvenaria com prazo lido na planilha.",
      inclusions: "Alvenaria 96 m² em 6 dias.", exclusions: "Reboco.",
      responsible: "Mestre de obras", acceptanceCriteria: "Medição acumulada de 96 m².",
    }).returning({ id: wbsNodes.id });

    const proposta = await caller.planning.generateFromEap({ projectId });
    const comPrazo = proposta.proposal.find(item => item.wbsCode === "1.1.3")!;
    expect(comPrazo.duration).toBe(6);
    expect(comPrazo.durationSource).toBe("documento");
    // Sem estimativa: a produtividade fica em branco, quem mandou foi o documento.
    expect(comPrazo.productivity).toBeNull();
    expect(comPrazo.rationale).toContain("Duração lida no documento da obra: 6 dia(s)");
  });

  it("unidade e quantidade informadas na proposta são gravadas na atividade", async () => {
    // O Controle recusa lançamento sem unidade planejada. A proposta é o último
    // lugar onde dá para informar isso ANTES de aprovar — depois a versão
    // congela e só reabrindo.
    const proposta = await caller.planning.generateFromEap({ projectId });
    expect(proposta.proposal.map(item => item.unit)).toContain("m²");

    const itens = [
      { codigo: "1.1.1", durationDays: 5, plannedQuantity: 62, unit: "m²" },
      { codigo: "1.1.2", durationDays: 3, unit: "vb", plannedQuantity: 1 },
    ];
    const resultado = await caller.planning.criarAtividadesDaProposta({ projectId, itens });
    expect(resultado.criadas.map(item => item.codigo)).toEqual(["1.1.1", "1.1.2"]);

    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const alvenaria = atividades.find(item => item.wbsCode === "1.1.1")!;
    expect(alvenaria.unit).toBe("m²");
    expect(Number(alvenaria.plannedQuantity)).toBe(62);
    expect(alvenaria.durationDays).toBe(5);
  });

  it("a atividade criada nasce com a produtividade que gerou a duração", async () => {
    const proposta = await caller.planning.generateFromEap({ projectId });
    const parede = proposta.proposal.find(item => item.wbsCode === "1.1.1")!;

    const criada = await caller.planning.criarAtividadeDaFolha({
      projectId,
      wbsNodeId: parede.eapNodeId,
      durationDays: parede.duration!,
      plannedQuantity: parede.plannedQuantity ?? undefined,
      unit: parede.unit ?? undefined,
      productivity: parede.productivity ?? undefined,
    });

    const atividades = await caller.planning.list({ projectId });
    const atividade = atividades.activities.find(item => item.wbsCode === "1.1.1")!;
    expect(atividade.durationDays).toBe(8);
    expect(Number(atividade.productivity)).toBe(12);
    expect(Number(atividade.plannedQuantity)).toBe(96);
    expect(criada).toBeTruthy();
  });

  it("cria a proposta inteira em lote, resolvendo pelo código do pacote", async () => {
    const db = drizzlePglite(pg);
    const [grupo] = await db.select().from(wbsNodes).where(eq(wbsNodes.code, "1.1"));
    await db.insert(wbsNodes).values({
      projectId, versionId: grupo!.versionId, parentId: grupo!.id, code: "1.1.3", name: "ELETRICA-TOMADAS",
      level: 3, nodeType: "pacote", unit: "pt", plannedQuantity: "22.000", plannedDurationDays: 4,
      decompositionBasis: "discipline", description: "Tomadas medidas na planilha.",
      inclusions: "Instalação de 22 pontos.", exclusions: "Quadro.",
      responsible: "Mestre de obras", acceptanceCriteria: "Conferência de 22 pontos.",
    });

    const proposta = await caller.planning.generateFromEap({ projectId });
    const itens = proposta.proposal.map(item => ({
      codigo: item.wbsCode,
      durationDays: item.duration ?? undefined,
      plannedQuantity: item.plannedQuantity ?? undefined,
      productivity: item.productivity ?? undefined,
      unit: item.unit ?? undefined,
    }));

    const resultado = await caller.planning.criarAtividadesDaProposta({ projectId, itens });
    // A verba (1.1.2) fica de fora: o lote devolve o motivo em vez de inventar dia.
    expect(resultado.criadas.map(item => item.codigo)).toEqual(["1.1.1", "1.1.3"]);
    expect(resultado.ignoradas).toHaveLength(1);
    expect(resultado.ignoradas[0]!.codigo).toBe("1.1.2");
    expect(resultado.criadas.find(item => item.codigo === "1.1.1")!.durationDays).toBe(8);
    expect(resultado.criadas.find(item => item.codigo === "1.1.3")!.durationDays).toBe(4);

    // Repetir o lote não duplica atividade.
    const segunda = await caller.planning.criarAtividadesDaProposta({ projectId, itens });
    expect(segunda.criadas).toHaveLength(0);
    expect(segunda.ignoradas.filter(item => item.motivo.includes("Já existe atividade"))).toHaveLength(2);

    const atividades = await caller.planning.list({ projectId });
    expect(atividades.activities).toHaveLength(2);
  });
});
