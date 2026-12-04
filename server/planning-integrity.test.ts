import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetItems, budgetVersions, compositionComponents, priceCatalogs, priceItems, projectAuditEvents, projectPlanVersions, projects, scheduleActivities, serviceCompositions, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

const estado = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");

let pg: PGlite;
let db: ReturnType<typeof drizzlePglite>;
let ownerId: number;
let projectId: number;
let caller: ReturnType<typeof appRouter.createCaller>;

function context(user: { id: number; openId: string; name: string }): TrpcContext {
  return {
    user: user as TrpcContext["user"],
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

beforeEach(async () => {
  pg = await pgliteComSchema();
  db = drizzlePglite(pg);
  estado.db = db;
  const [owner] = await db.insert(users)
    .values({ openId: "eap-proposal-owner", name: "Engenheira" })
    .returning({ id: users.id });
  ownerId = owner.id;
  const [project] = await db.insert(projects)
    .values({
      ownerUserId: ownerId,
      code: "OBRA-EAP-PROPOSTA",
      name: "Obra de teste de proposta",
      location: "Local",
      plannedStart: new Date("2026-01-01T00:00:00Z"),
      plannedFinish: new Date("2026-12-31T00:00:00Z"),
    })
    .returning({ id: projects.id });
  projectId = project.id;
  const [version] = await db.insert(projectPlanVersions)
    .values({ projectId, versionNumber: 1, status: "draft" })
    .returning({ id: projectPlanVersions.id });
  await db.insert(wbsNodes).values({
    projectId,
    versionId: version.id,
    code: "1",
    name: "Obra",
    level: 1,
    nodeType: "grupo",
    sortOrder: 0,
  });
  caller = appRouter.createCaller(context({ id: ownerId, openId: "eap-proposal-owner", name: "Engenheira" }));
});

afterEach(async () => {
  await pg.close();
  estado.db = null;
});

const itemCriado = (overrides: Record<string, unknown> = {}) => ({
  operation: "create",
  parentCode: "1",
  name: "Estrutura",
  nodeType: "grupo",
  rationale: "Frente de controle independente.",
  ...overrides,
});

function proposal(nodes: unknown[]) {
  return { action: "propose_eap", basis: ["escopo da obra"], assumptions: [], missingInformation: [], nodes };
}

describe("aplicarPropostaEap", () => {
  it("valida todos os vínculos de conciliação antes de gravar e exclui atividades históricas", async () => {
    const oldRoot = (await db.select().from(wbsNodes)).find(node => node.projectId === projectId)!;
    const [currentPlan] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 2, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [currentRoot] = await db.insert(wbsNodes).values({
      projectId,
      versionId: currentPlan!.id,
      code: "1",
      name: "Raiz atual",
      level: 1,
      nodeType: "grupo",
      sortOrder: 0,
    }).returning({ id: wbsNodes.id });
    const [currentActivity] = await db.insert(scheduleActivities).values({
      projectId,
      versionId: currentPlan!.id,
      wbsNodeId: currentRoot!.id,
      wbsCode: "1",
      name: "Atividade atual",
      phase: "Execução",
      startOffset: 0,
      durationDays: 1,
    }).returning({ id: scheduleActivities.id });
    const [historicalActivity] = await db.insert(scheduleActivities).values({
      projectId,
      versionId: oldRoot.versionId,
      wbsNodeId: oldRoot.id,
      wbsCode: "1",
      name: "Atividade histórica",
      phase: "Execução",
      startOffset: 0,
      durationDays: 1,
    }).returning({ id: scheduleActivities.id });
    const [budget] = await db.insert(budgetVersions).values({
      projectId,
      name: "Orçamento de teste",
      versionNumber: 1,
      status: "rascunho",
    }).returning({ id: budgetVersions.id });
    const [budgetItem] = await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: currentRoot!.id,
      code: "ITEM-1",
      description: "Item de teste",
      unit: "un",
      quantity: "10.000",
      unitPrice: "20.00",
    }).returning({ id: budgetItems.id });

    await expect(caller.planning.aplicarConciliacao({
      projectId,
      vinculos: [
        { activityId: currentActivity!.id, budgetItemId: budgetItem!.id },
        { activityId: historicalActivity!.id, budgetItemId: budgetItem!.id },
      ],
    })).rejects.toThrow(/versão de trabalho atual/i);

    const activities = await db.select().from(scheduleActivities);
    expect(activities.find(activity => activity.id === currentActivity!.id)?.budgetItemId).toBeNull();
  });

  it("não vincula itens de orçamento a uma EAP de outra obra", async () => {
    const [budget] = await db.insert(budgetVersions)
      .values({ projectId, name: "Orçamento de teste", versionNumber: 1, status: "rascunho" })
      .returning({ id: budgetVersions.id });
    const [otherProject] = await db.insert(projects)
      .values({
        ownerUserId: ownerId,
        code: "OBRA-EAP-OUTRA",
        name: "Outra obra",
        location: "Outro local",
        plannedStart: new Date("2026-01-01T00:00:00Z"),
        plannedFinish: new Date("2026-12-31T00:00:00Z"),
      })
      .returning({ id: projects.id });
    const [nextPlanVersion] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 2, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    await db.insert(wbsNodes).values({
      projectId,
      versionId: nextPlanVersion!.id,
      code: "1",
      name: "EAP de trabalho atual",
      level: 1,
      nodeType: "grupo",
      sortOrder: 0,
    });
    const oldNode = (await db.select().from(wbsNodes)).find(node => node.projectId === projectId)!;
    const [foreignNode] = await db.insert(wbsNodes).values({
      projectId: otherProject.id,
      code: "1",
      name: "EAP de outra obra",
      level: 1,
      nodeType: "grupo",
      sortOrder: 0,
    }).returning({ id: wbsNodes.id });

    await expect(caller.budgets.createItem({
      projectId,
      budgetVersionId: budget!.id,
      code: "ITEM-1",
      description: "Item de orçamento",
      unit: "un",
      quantity: 1,
      unitPrice: 0,
      wbsNodeId: foreignNode!.id,
    })).rejects.toThrow(/versão de trabalho atual/i);
    await expect(caller.budgets.createItem({
      projectId,
      budgetVersionId: budget!.id,
      code: "ITEM-HISTORICO",
      description: "Item ligado à EAP anterior",
      unit: "un",
      quantity: 1,
      unitPrice: 0,
      wbsNodeId: oldNode.id,
    })).rejects.toThrow(/versão de trabalho atual/i);
    await expect(caller.budgets.createItems({
      projectId,
      budgetVersionId: budget!.id,
      items: [{
        code: "ITEM-2",
        description: "Item em lote",
        unit: "un",
        quantity: 1,
        unitPrice: 0,
        wbsNodeId: foreignNode!.id,
      }],
    })).rejects.toThrow(/versão de trabalho atual/i);

    expect(await db.select().from(budgetItems)).toHaveLength(0);
  });

  it("recusa bases de decomposição fora do vocabulário da EAP", async () => {
    const [root] = await db.select().from(wbsNodes);
    await expect(caller.projects.createWbsNode({
      projectId,
      parentId: root!.id,
      name: "Disciplina inválida",
      nodeType: "grupo",
      decompositionBasis: "fase-nao-oficial" as never,
    })).rejects.toThrow();
    expect(await db.select().from(wbsNodes)).toHaveLength(1);
  });

  it("recusa unidade fora do vocabulário de medição mesmo em proposta da IA", async () => {
    await expect(caller.eap.aplicarPropostaEap({
      projectId,
      confirm: true,
      proposal: proposal([itemCriado({ unit: "kgf" })]),
    })).rejects.toThrow();
    expect(await db.select().from(wbsNodes)).toHaveLength(1);
  });

  it("revalida no servidor e não aplica uma proposta estruturalmente inválida", async () => {
    await expect(caller.eap.aplicarPropostaEap({
      projectId,
      confirm: true,
      proposal: proposal([
        itemCriado({ nodeType: "pacote" }),
        itemCriado({ parentCode: "1.1", name: "Execução", nodeType: "entrega" }),
      ]),
    // O motivo vai junto: "contém inconsistências" sozinho não diz o que mexer.
    })).rejects.toThrow(/não pode ser aplicada[\s\S]*pacote/i);

    const nodes = await db.select().from(wbsNodes);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.name).toBe("Obra");
  });

  it("aplica os campos aprovados em transação e aloca o código no servidor", async () => {
    const result = await caller.eap.aplicarPropostaEap({
      projectId,
      confirm: true,
      proposal: proposal([itemCriado({
        code: "99",
        name: "Estrutura",
        nodeType: "pacote",
        unit: "m²",
        plannedQuantity: 12.345,
        description: "Elementos estruturais da edificação.",
        decompositionBasis: "system",
      })]),
    });

    expect(result).toMatchObject({
      applied: true,
      created: 1,
      baselineCreated: false,
      approved: false,
      verification: { persistenceVerified: true, nodeCount: 2, leafCount: 1, structuralErrors: 0 },
    });
    const nodes = await db.select().from(wbsNodes);
    expect(nodes.find(node => node.name === "Estrutura")).toMatchObject({
      code: "1.1",
      unit: "m²",
      plannedQuantity: "12.345",
      description: "Elementos estruturais da edificação.",
      decompositionBasis: "system",
      scopeStatus: "rascunho",
    });
  });

  it("confere no banco os campos de uma atualização antes de reportar sucesso", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [leaf] = await db.insert(wbsNodes).values({
      projectId,
      versionId: root!.versionId,
      parentId: root!.id,
      code: "1.1",
      name: "Escopo pendente",
      level: 2,
      nodeType: "pacote",
      sortOrder: 1,
    }).returning({ id: wbsNodes.id });

    const result = await caller.eap.aplicarPropostaEap({
      projectId,
      confirm: true,
      proposal: proposal([{
        operation: "update",
        nodeId: leaf!.id,
        parentCode: "1",
        code: "1.1",
        name: "Estrutura",
        nodeType: "pacote",
        description: "Elementos estruturais previstos no escopo registrado.",
        rationale: "Completa a descrição do pacote sem criar quantidade.",
      }]),
    });

    expect(result).toMatchObject({
      applied: true,
      created: 0,
      updated: 1,
      verification: { persistenceVerified: true, expectedChangesVerified: true, nodeCount: 2 },
    });
    const persisted = (await db.select().from(wbsNodes)).find(node => node.id === leaf!.id);
    expect(persisted).toMatchObject({ name: "Estrutura", description: "Elementos estruturais previstos no escopo registrado." });
  });

  it("edita item de orçamento em rascunho e bloqueia versão aprovada", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({
      projectId,
      name: "Orçamento editável",
      versionNumber: 1,
      status: "rascunho",
    }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: root!.id,
      code: "ITEM-EDIT",
      description: "Serviço placeholder",
      unit: "vb",
      quantity: "1.000",
      unitPrice: "0.00",
      source: "PENDÊNCIA DIDÁTICA",
    }).returning({ id: budgetItems.id });

    await caller.budgets.updateItem({
      projectId,
      budgetItemId: item!.id,
      unit: "m²",
      quantity: 120.5,
      unitPrice: 42.75,
      source: "SINAPI — validar referência",
    });
    const [persisted] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    expect(persisted).toMatchObject({ unit: "m²", quantity: "120.500", unitPrice: "42.75", source: "SINAPI — validar referência" });

    await db.update(budgetVersions).set({ status: "aprovado" }).where(eq(budgetVersions.id, budget!.id));
    await expect(caller.budgets.updateItem({ projectId, budgetItemId: item!.id, unitPrice: 99 })).rejects.toThrow(/não aceita edição/i);
  });

  it("grava exceção QA de preço com referência pública do PNCP", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({
      projectId,
      name: "Orçamento QA",
      versionNumber: 4,
      status: "em_revisao",
    }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: root!.id,
      code: "1.3.3",
      description: "Monitoramento de recalques",
      unit: "SERV",
      quantity: "1.000",
      unitPrice: "8500.00",
      source: "Premissa QA · PNCP 64372423000115-1-000001/2026 · SAMAE Porto Belo/SC",
      quantityEvidence: "1 SERV comparado a aviso público; não é medição.",
      quantityEvidenceStatus: "cenario",
    }).returning({ id: budgetItems.id });

    await caller.budgets.updateItem({
      projectId,
      budgetItemId: item!.id,
      isPriceException: true,
    });

    const [persisted] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    expect(persisted).toMatchObject({ isPriceException: true, source: "Premissa QA · PNCP 64372423000115-1-000001/2026 · SAMAE Porto Belo/SC" });
  });

  it("preserva exceção PNCP ao aplicar premissas QA aos demais itens sem catálogo", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({
      projectId,
      name: "Orçamento QA",
      versionNumber: 5,
      status: "em_revisao",
    }).returning({ id: budgetVersions.id });
    const [exception] = await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: root!.id,
      code: "PNCP-EXCEPTION",
      description: "Monitoramento de recalques",
      unit: "SERV",
      quantity: "1.000",
      unitPrice: "8500.00",
      source: "Premissa QA · PNCP 64372423000115-1-000001/2026 · SAMAE Porto Belo/SC",
      referencePeriod: "PNCP 2026-03",
      isPriceException: true,
      quantityEvidence: "Referência PNCP preservada como cenário.",
      quantityEvidenceStatus: "cenario",
    }).returning({ id: budgetItems.id });
    await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: root!.id,
      code: "QA-PLACEHOLDER",
      description: "Item ainda sem preço oficial",
      unit: "vb",
      quantity: "1.000",
      unitPrice: "1.00",
      source: "placeholder",
    });

    const result = await caller.budgets.applyQaPremises({ projectId, budgetVersionId: budget!.id });
    const [persistedException] = await db.select().from(budgetItems).where(eq(budgetItems.id, exception!.id));

    expect(result).toMatchObject({ updated: 1, total: 2 });
    expect(persistedException).toMatchObject({
      isPriceException: true,
      source: "Premissa QA · PNCP 64372423000115-1-000001/2026 · SAMAE Porto Belo/SC",
      referencePeriod: "PNCP 2026-03",
      quantityEvidence: "Referência PNCP preservada como cenário.",
    });
  });

  it("importa serviços SICRO de forma idempotente e recusa alterações conflitantes", async () => {
    const XLSX = await import("xlsx");
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      ["Código", "Descrição do Serviço", "Unidade", "Custo Unitário\n(R$)"],
      ["0307731", "Serviço de apoio", "un", 155.44],
      ["4507958", "Cordoalha engraxada", "kg", 16.01],
    ]), "Sheet1");
    const fileDataBase64 = XLSX.write(book, {type:"buffer",bookType:"xlsx"}).toString("base64");
    const input = {name:"SICRO CE 10/2025",state:"CE",referencePeriod:"10/2025",fileName:"sicro.xlsx",fileDataBase64};
    const result = await caller.catalog.importSicroSheet(input);
    expect(result.imported).toBe(2);
    const services = await caller.catalog.searchOfficialServices({q:"4507958"});
    expect(services.items.some(item => item.code === "4507958" && item.sourceType === "SICRO" && Number(item.unitPrice) === 16.01)).toBe(true);
    const records = await db.select().from(priceItems).where(eq(priceItems.catalogId, result.catalogId));
    expect(records.find(item => item.code === "0307731")).toBeDefined();
    await expect(caller.catalog.importSicroSheet(input)).resolves.toMatchObject({catalogId: result.catalogId, imported: 0, alreadyPresent: 2});
    await db.update(priceItems).set({unitPrice:"99.00"}).where(eq(priceItems.catalogId, result.catalogId));
    await expect(caller.catalog.importSicroSheet(input)).rejects.toThrow(/diverge/);
    const invalid = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(invalid, XLSX.utils.aoa_to_sheet([["Código", "Quantidade"], ["4507958", 1]]), "Sheet1");
    await expect(caller.catalog.importSicroSheet({...input, name:"inválido", fileDataBase64:XLSX.write(invalid, {type:"buffer",bookType:"xlsx"}).toString("base64")})).rejects.toThrow(/Relatório Sintético/);

  });

  it.each([[false, "SEINFRA"], [true, "SEINFRA"], [true, "SICRO"]] as const)("importa detalhamento oficial na versão existente (parcial=%s, fonte=%s)", async (parcial, fonte) => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({
      projectId,
      name: "Revisão QA v4",
      versionNumber: 4,
      status: "em_revisao",
    }).returning({ id: budgetVersions.id });
    const [placeholder] = await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: root!.id,
      code: "1.1.1",
      description: "Serviço simbólico",
      unit: "vb",
      quantity: "1.000",
      unitPrice: "1.00",
      source: "CENÁRIO QA — valor simbólico R$ 1,00; preço oficial pendente",
      quantityEvidence: "CENÁRIO FICTÍCIO QA · placeholder",
      quantityEvidenceStatus: "cenario",
    }).returning({ id: budgetItems.id });
    const [catalog] = await db.insert(priceCatalogs).values({
      name: "SEINFRA-CE 028.1 — cenário QA",
      sourceType: fonte,
      state: "CE",
      referencePeriod: "028.1",
      status: "ativo",
      createdBy: ownerId,
    }).returning({ id: priceCatalogs.id });
    await db.insert(priceItems).values({
      catalogId: catalog!.id,
      code: "SERV-DETALHE",
      description: "Serviço medido para detalhamento",
      unit: "M2",
      itemType: "servico",
      unitPrice: "12.34",
    });

    const result = await caller.budgets.replacePlaceholderItems({
      projectId,
      budgetVersionId: budget!.id,
      replacements: [{
        ...(parcial ? { partialPlaceholderCode: "1.1.1" } : { placeholderCode: "1.1.1" }),
        items: [{
          code: "1.1.1-01",
          description: "Serviço por área medida",
          unit: "m²",
          quantity: 10,
          officialPriceCode: "SERV-DETALHE",
          officialCatalogName: "SEINFRA-CE 028.1 — cenário QA",
          quantityEvidence: "PLANEJAMENTO_PIAZZA.xlsx · aba 13_Quantitativos",
          quantityEvidenceStatus: "cenario",
        }],
      }],
    });

    const rows = await db.select().from(budgetItems).where(eq(budgetItems.budgetVersionId, budget!.id));
    const audit = await db.select().from(projectAuditEvents).where(eq(projectAuditEvents.projectId, projectId));
    const [persistedVersion] = await db.select().from(budgetVersions).where(eq(budgetVersions.id, budget!.id));
    expect(result).toMatchObject({ removed: parcial ? 0 : 1, created: 1, versionId: budget!.id });
    expect(rows).toHaveLength(parcial ? 2 : 1);
    expect(rows.some(row => row.id === placeholder!.id)).toBe(parcial);
    expect(rows.find(row => row.code === "1.1.1-01")).toMatchObject({
      wbsNodeId: root!.id,
      code: "1.1.1-01",
      unit: "m²",
      quantity: "10.000",
      unitPrice: "12.34",
      source: fonte + " · SEINFRA-CE 028.1 — cenário QA",
      officialPriceItemId: expect.any(Number),
      quantityEvidenceStatus: "cenario",
    });
    expect(persistedVersion).toMatchObject({ versionNumber: 4, status: "em_revisao" });
    expect(audit.some(event => event.action === "budget_items_replaced_by_detail_import")).toBe(true);
  });

  it("não remove item não simbólico nem de versão aprovada em importação detalhada", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento aprovado", versionNumber: 1, status: "aprovado" }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({ budgetVersionId: budget!.id, wbsNodeId: root!.id, code: "REAL-1", description: "Item real", unit: "m²", quantity: "5.000", unitPrice: "20.00", source: "SEINFRA · catalogo" }).returning({ id: budgetItems.id });

    await expect(caller.budgets.replacePlaceholderItems({
      projectId,
      budgetVersionId: budget!.id,
      replacements: [{ placeholderCode: "REAL-1", items: [{ code: "REAL-1-A", description: "Novo detalhe", unit: "m²", quantity: 5, officialPriceCode: "SEM-CATALOGO", officialCatalogName: "SEINFRA-CE 028.1", quantityEvidence: "evidência QA", quantityEvidenceStatus: "cenario" }] }],
    })).rejects.toThrow(/não aceita detalhamento/i);
    expect(await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id))).toHaveLength(1);
  });

  it("abre uma revisão em análise copiando os vínculos e preservando o orçamento aprovado", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [approved] = await db.insert(budgetVersions).values({
      projectId,
      name: "Orçamento aprovado",
      versionNumber: 1,
      status: "aprovado",
    }).returning({ id: budgetVersions.id });
    await db.insert(budgetItems).values({
      budgetVersionId: approved!.id,
      wbsNodeId: root!.id,
      code: "QA-01",
      description: "Serviço com vínculo preservado",
      unit: "m²",
      quantity: "12.500",
      unitPrice: "7.74",
      compositionId: 22239,
      compositionUnitCost: "7.74",
      compositionNote: "C1630 · Locação de gabarito",
      source: "SEINFRA · SEINFRA-CE 028.1",
      referencePeriod: "028.1",
      quantityEvidence: "Cenário QA, não é medição",
      quantityEvidenceStatus: "cenario",
      sortOrder: 4,
    });

    const revised = await caller.budgets.createReviewVersion({ projectId });
    const [review] = await db.select().from(budgetVersions).where(eq(budgetVersions.id, revised.id));
    const [copied] = await db.select().from(budgetItems).where(eq(budgetItems.budgetVersionId, revised.id));
    const [original] = await db.select().from(budgetItems).where(eq(budgetItems.budgetVersionId, approved!.id));

    expect(review).toMatchObject({ versionNumber: 2, status: "em_revisao" });
    expect(copied).toMatchObject({
      wbsNodeId: root!.id,
      code: "QA-01",
      unit: "m²",
      quantity: "12.500",
      unitPrice: "7.74",
      compositionId: 22239,
      compositionUnitCost: "7.74",
      compositionNote: "C1630 · Locação de gabarito",
      source: "SEINFRA · SEINFRA-CE 028.1",
      referencePeriod: "028.1",
      quantityEvidence: "Cenário QA, não é medição",
      quantityEvidenceStatus: "cenario",
      sortOrder: 4,
    });
    expect(copied!.id).not.toBe(original!.id);
    expect(original).toMatchObject({ budgetVersionId: approved!.id, unitPrice: "7.74", compositionId: 22239 });
    expect((await db.select().from(budgetVersions).where(eq(budgetVersions.id, approved!.id)))[0]?.status).toBe("aprovado");

    await expect(caller.budgets.createReviewVersion({ projectId })).rejects.toThrow(/já existe uma versão em edição/i);
  });

  it("vincula composição oficial validada, confere unidade e recalcula o preço pelos componentes", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento rastreável", versionNumber: 1, status: "rascunho" }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({ budgetVersionId: budget!.id, wbsNodeId: root!.id, code: "ITEM-COMP", description: "Revestimento", unit: "m²", quantity: "10.000", unitPrice: "1.00", source: "SIMULACAO_QA" }).returning({ id: budgetItems.id });
    await db.update(projects).set({ location: "Fortaleza-CE" }).where(eq(projects.id, projectId));
    const [catalog] = await db.insert(priceCatalogs).values({ name: "SEINFRA-CE 028.1", sourceType: "SEINFRA", state: "CE", referencePeriod: "2026-09", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [price] = await db.insert(priceItems).values({ catalogId: catalog!.id, code: "MAT-1", description: "Insumo de teste", unit: "un", itemType: "material", unitPrice: "50.00" }).returning({ id: priceItems.id });
    const [composition] = await db.insert(serviceCompositions).values({ code: "COMP-1", description: "Serviço rastreável", unit: "M2", sourceCatalogId: catalog!.id, referencePeriod: "2026-09", status: "validada" }).returning({ id: serviceCompositions.id });
    await db.insert(compositionComponents).values({ compositionId: composition!.id, priceItemId: price!.id, componentType: "material", coefficient: "2.000000", unitPriceSnapshot: "50.00" });

    await caller.budgets.updateItem({ projectId, budgetItemId: item!.id, compositionId: composition!.id, unitPrice: 1, source: "manual" });
    const [linked] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    expect(linked).toMatchObject({ compositionId: composition!.id, compositionUnitCost: "100.00", compositionNote: "COMP-1 · Serviço rastreável", unitPrice: "100.00", source: "SEINFRA · SEINFRA-CE 028.1", referencePeriod: "2026-09" });
    await expect(caller.budgets.updateItem({ projectId, budgetItemId: item!.id, unit: "m³", compositionId: composition!.id })).rejects.toThrow(/Unidade incompatível/i);

    const [otherCatalog] = await db.insert(priceCatalogs).values({ name: "SEINFRA-BA", sourceType: "SEINFRA", state: "BA", referencePeriod: "2026-09", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [otherPrice] = await db.insert(priceItems).values({ catalogId: otherCatalog!.id, code: "MAT-BA", description: "Insumo BA", unit: "un", itemType: "material", unitPrice: "25.00" }).returning({ id: priceItems.id });
    const [otherComposition] = await db.insert(serviceCompositions).values({ code: "COMP-BA", description: "Serviço regional BA", unit: "M2", sourceCatalogId: otherCatalog!.id, referencePeriod: "2026-09", status: "validada" }).returning({ id: serviceCompositions.id });
    await db.insert(compositionComponents).values({ compositionId: otherComposition!.id, priceItemId: otherPrice!.id, componentType: "material", coefficient: "1.000000", unitPriceSnapshot: "25.00" });
    await expect(caller.budgets.updateItem({ projectId, budgetItemId: item!.id, compositionId: otherComposition!.id })).rejects.toThrow(/Base regional incompatível/i);
  });

  it("limpa a referência do catálogo quando a composição é removida", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento sem composição", versionNumber: 1, status: "em_revisao" }).returning({ id: budgetVersions.id });
    const [catalog] = await db.insert(priceCatalogs).values({ name: "SEINFRA-CE 028.1", sourceType: "SEINFRA", state: "CE", referencePeriod: "028.1", status: "ativo", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [composition] = await db.insert(serviceCompositions).values({ code: "COMP-SEM-ESCOPO", description: "Composição incompatível de teste", unit: "campanha", sourceCatalogId: catalog!.id, referencePeriod: "028.1", status: "validada" }).returning({ id: serviceCompositions.id });
    const [item] = await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: root!.id,
      code: "ITEM-SEM-COMPOSICAO",
      description: "Serviço sem composição compatível",
      unit: "campanha",
      quantity: "1.000",
      unitPrice: "28.68",
      source: "SEINFRA · SEINFRA-CE 028.1",
      compositionId: composition!.id,
      compositionUnitCost: "28.68",
      compositionNote: "C3507 · Projeto estrutural",
      referencePeriod: "028.1",
    }).returning({ id: budgetItems.id });

    await caller.budgets.updateItem({
      projectId,
      budgetItemId: item!.id,
      compositionId: null,
      unitPrice: 0,
      source: "Premissa QA — cotação pendente",
    });

    const [persisted] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    expect(persisted).toMatchObject({
      compositionId: null,
      compositionUnitCost: null,
      compositionNote: null,
      officialPriceItemId: null,
      referencePeriod: null,
      unitPrice: "0.00",
      source: "Premissa QA — cotação pendente",
    });
  });

  it("vincula serviço oficial do catálogo separado e usa o preço oficial da linha", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento por serviço oficial", versionNumber: 1, status: "em_revisao" }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({ budgetVersionId: budget!.id, wbsNodeId: root!.id, code: "C2595", description: "Tubo PVC esgoto DN 40", unit: "M", quantity: "10.000", unitPrice: "0.00" }).returning({ id: budgetItems.id });
    await db.update(projects).set({ location: "Fortaleza-CE" }).where(eq(projects.id, projectId));
    const [catalog] = await db.insert(priceCatalogs).values({ name: "SEINFRA-CE 028.1 — Planos de Serviços — desonerada", sourceType: "SEINFRA", state: "CE", referencePeriod: "028.1", status: "ativo", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [officialService] = await db.insert(priceItems).values({ catalogId: catalog!.id, code: "C2595", description: "TUBO PVC BRANCO P/ESGOTO D=40mm", unit: "M", itemType: "servico", unitPrice: "17.97" }).returning({ id: priceItems.id });

    await caller.budgets.updateItem({ projectId, budgetItemId: item!.id, officialPriceItemId: officialService!.id });

    const [linked] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    expect(linked).toMatchObject({ officialPriceItemId: officialService!.id, compositionId: null, unitPrice: "17.97", source: "SEINFRA · SEINFRA-CE 028.1 — Planos de Serviços — desonerada", referencePeriod: "028.1" });
  });

  it("compõe um pacote com vários serviços oficiais e grava preço, evidências e auditoria", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento composto QA", versionNumber: 1, status: "em_revisao" }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({ budgetVersionId: budget!.id, wbsNodeId: root!.id, code: "TERRAPLENAGEM", description: "Limpeza, escavação, transporte e aterro", unit: "vb", quantity: "1.000", unitPrice: "1.00", source: "CENÁRIO QA" }).returning({ id: budgetItems.id });
    await db.update(projects).set({ location: "Fortaleza-CE" }).where(eq(projects.id, projectId));
    const [catalog] = await db.insert(priceCatalogs).values({ name: "SEINFRA-CE 028.1", sourceType: "SEINFRA", state: "CE", referencePeriod: "028.1", status: "ativo", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [escavacao] = await db.insert(priceItems).values({ catalogId: catalog!.id, code: "C1253", description: "Escavação mecanizada", unit: "M3", itemType: "servico", unitPrice: "142.25" }).returning({ id: priceItems.id });
    const [transporte] = await db.insert(priceItems).values({ catalogId: catalog!.id, code: "C3144", description: "Transporte de solo", unit: "M3", itemType: "servico", unitPrice: "12.50" }).returning({ id: priceItems.id });

    const linked = await caller.budgets.linkOfficialServiceComposition({
      projectId,
      budgetItemId: item!.id,
      unit: "M3",
      quantity: 2,
      quantityEvidence: "CENÁRIO QA Piazza · volume hipotético para validação do fluxo.",
      quantityEvidenceStatus: "cenario",
      components: [
        { officialPriceItemId: escavacao!.id, coefficient: 1 },
        { officialPriceItemId: transporte!.id, coefficient: 0.5 },
      ],
    });
    const [persisted] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    const [composition] = await db.select().from(serviceCompositions).where(eq(serviceCompositions.id, linked.compositionId));
    const parts = await db.select().from(compositionComponents).where(eq(compositionComponents.compositionId, linked.compositionId));
    const audits = await db.select().from(projectAuditEvents).where(eq(projectAuditEvents.projectId, projectId));

    expect(linked).toMatchObject({ budgetItemId: item!.id, unitPrice: "148.50", total: 297 });
    expect(persisted).toMatchObject({ unit: "M3", quantity: "2.000", unitPrice: "148.50", compositionUnitCost: "148.50", officialPriceItemId: null, quantityEvidenceStatus: "cenario" });
    expect(composition).toMatchObject({ unit: "M3", status: "validada", sourceCatalogId: catalog!.id, referencePeriod: "028.1" });
    expect(parts).toHaveLength(2);
    expect(parts.every(part => part.componentType === "servico")).toBe(true);
    expect(audits.some(event => event.action === "budget_item_linked_to_analytic_composition")).toBe(true);

    await expect(caller.budgets.linkOfficialServiceComposition({
      projectId, budgetItemId: item!.id, unit: "M3", quantity: 2, quantityEvidence: "Cenário QA", quantityEvidenceStatus: "cenario",
      components: [{ officialPriceItemId: escavacao!.id, coefficient: 1 }, { officialPriceItemId: escavacao!.id, coefficient: 0.5 }],
    })).rejects.toThrow(/serviços repetidos/i);

    const [catalogBa] = await db.insert(priceCatalogs).values({ name: "SEINFRA-BA 028.1", sourceType: "SEINFRA", state: "BA", referencePeriod: "028.1", status: "ativo", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [serviceBa] = await db.insert(priceItems).values({ catalogId: catalogBa!.id, code: "C0001-BA", description: "Serviço de outra região", unit: "M3", itemType: "servico", unitPrice: "10.00" }).returning({ id: priceItems.id });
    await expect(caller.budgets.linkOfficialServiceComposition({
      projectId, budgetItemId: item!.id, unit: "M3", quantity: 2, quantityEvidence: "Cenário QA", quantityEvidenceStatus: "cenario",
      components: [{ officialPriceItemId: serviceBa!.id, coefficient: 1 }],
    })).rejects.toThrow(/Base regional incompatível/i);
  });

  it("usa a descrição dos componentes oficiais para evitar falso alerta no título da composição QA", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [budget] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento QA de fundação", versionNumber: 1, status: "em_revisao" }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({
      budgetVersionId: budget!.id,
      wbsNodeId: root!.id,
      code: "1.2.6",
      description: "Ensaios, liberação e reaterro das fundações",
      unit: "vb",
      quantity: "1.000",
      unitPrice: "1.00",
      source: "CENÁRIO QA",
    }).returning({ id: budgetItems.id });
    await db.update(projects).set({ location: "Fortaleza-CE" }).where(eq(projects.id, projectId));
    const [catalog] = await db.insert(priceCatalogs).values({ name: "SEINFRA-CE 028.1", sourceType: "SEINFRA", state: "CE", referencePeriod: "028.1", status: "ativo", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [reaterro] = await db.insert(priceItems).values({ catalogId: catalog!.id, code: "C2920", description: "Reaterro mecânico controlado com material da vala", unit: "M3", itemType: "servico", unitPrice: "27.47" }).returning({ id: priceItems.id });

    await caller.budgets.linkOfficialServiceComposition({
      projectId,
      budgetItemId: item!.id,
      unit: "vb",
      quantity: 1,
      quantityEvidence: "Premissa QA: coeficiente de amostra de 1 m³ por vb; não é medição real.",
      quantityEvidenceStatus: "cenario",
      components: [{ officialPriceItemId: reaterro!.id, coefficient: 1 }],
    });

    const result = await caller.planning.validateEngineeringCoherence({ projectId });
    expect(result.issues.map(issue => issue.code)).not.toContain("eng_natureza_servico_incompativel");
  });

  it("não aprova orçamento com placeholders e arquiva a versão aprovada anterior", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [catalog] = await db.insert(priceCatalogs).values({ name: "SEINFRA-CE 028.1 — QA", sourceType: "SEINFRA", state: "CE", referencePeriod: "028.1", status: "ativo", createdBy: ownerId }).returning({ id: priceCatalogs.id });
    const [officialService] = await db.insert(priceItems).values({ catalogId: catalog!.id, code: "C0001", description: "Serviço oficial rastreável de teste", unit: "vb", itemType: "servico", unitPrice: "100.00" }).returning({ id: priceItems.id });
    const [previous] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento anterior", versionNumber: 1, status: "aprovado" }).returning({ id: budgetVersions.id });
    const [draft] = await db.insert(budgetVersions).values({ projectId, name: "Orçamento novo", versionNumber: 2, status: "rascunho" }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({ budgetVersionId: draft!.id, wbsNodeId: root!.id, code: "ITEM-APPROVAL", description: "Serviço", unit: "vb", quantity: "1.000", unitPrice: "0.00", source: "A preencher" }).returning({ id: budgetItems.id });

    await expect(caller.budgets.updateVersionStatus({ projectId, budgetVersionId: draft!.id, status: "aprovado" })).rejects.toThrow(/quantitativo|bloqueio/i);
    await caller.budgets.updateItem({ projectId, budgetItemId: item!.id, officialPriceItemId: officialService!.id });
    await expect(caller.budgets.updateVersionStatus({ projectId, budgetVersionId: draft!.id, status: "aprovado" })).rejects.toThrow(/quantidade_pendente|evidência/i);
    await caller.budgets.updateItem({ projectId, budgetItemId: item!.id, quantityEvidence: "Memória de cenário QA · prancha de referência 01", quantityEvidenceStatus: "cenario" });
    await caller.budgets.updateVersionStatus({ projectId, budgetVersionId: draft!.id, status: "aprovado" });
    const [persisted] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    expect(persisted).toMatchObject({ quantityEvidence: "Memória de cenário QA · prancha de referência 01", quantityEvidenceStatus: "cenario" });
    const versions = await db.select({ id: budgetVersions.id, status: budgetVersions.status }).from(budgetVersions).where(eq(budgetVersions.projectId, projectId));
    expect(versions.find(version => version.id === previous!.id)?.status).toBe("arquivado");
    expect(versions.find(version => version.id === draft!.id)?.status).toBe("aprovado");
  });

  it("reabre uma versão aprovada para editar os mesmos itens e registra a transição", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [version] = await db.insert(budgetVersions).values({
      projectId,
      name: "Orçamento referência v4",
      versionNumber: 4,
      status: "aprovado",
    }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({
      budgetVersionId: version!.id,
      wbsNodeId: root!.id,
      code: "ITEM-V4",
      description: "Serviço aprovado para revisão",
      unit: "M3",
      quantity: "1.000",
      unitPrice: "100.00",
      source: "SEINFRA-CE 028.1",
    }).returning({ id: budgetItems.id });

    const reopened = await caller.budgets.updateVersionStatus({
      projectId,
      budgetVersionId: version!.id,
      status: "em_revisao",
    });
    await caller.budgets.updateItem({
      projectId,
      budgetItemId: item!.id,
      quantityEvidence: "Premissa QA: volume de cenário para validar o fluxo; não é medição real.",
      quantityEvidenceStatus: "cenario",
    });

    const [persistedVersion] = await db.select().from(budgetVersions).where(eq(budgetVersions.id, version!.id));
    const [persistedItem] = await db.select().from(budgetItems).where(eq(budgetItems.id, item!.id));
    const audits = await db.select().from(projectAuditEvents).where(eq(projectAuditEvents.projectId, projectId));

    expect(reopened).toMatchObject({ id: version!.id, status: "em_revisao" });
    expect(persistedVersion).toMatchObject({ id: version!.id, versionNumber: 4, status: "em_revisao" });
    expect(persistedItem).toMatchObject({ budgetVersionId: version!.id, quantityEvidenceStatus: "cenario" });
    expect(audits).toContainEqual(expect.objectContaining({
      action: "budget_version_reopened_for_corrections",
      payload: expect.objectContaining({ budgetVersionId: version!.id, versionNumber: 4, from: "aprovado", to: "em_revisao" }),
    }));
  });
});

describe("aplicarConciliacao", () => {
  it("persiste um vínculo unitário na versão de plano ativa", async () => {
    const [root] = await db.select().from(wbsNodes);
    const [activity] = await db.insert(scheduleActivities).values({
      projectId,
      versionId: root!.versionId,
      wbsNodeId: root!.id,
      wbsCode: "1.1",
      name: "Serviço de teste",
      phase: "Execução",
      unit: "vb",
      startOffset: 0,
      durationDays: 1,
    }).returning({ id: scheduleActivities.id });
    const [version] = await db.insert(budgetVersions).values({
      projectId,
      name: "Orçamento referência v4",
      versionNumber: 4,
      status: "em_revisao",
    }).returning({ id: budgetVersions.id });
    const [item] = await db.insert(budgetItems).values({
      budgetVersionId: version!.id,
      wbsNodeId: root!.id,
      code: "1.1",
      description: "Serviço de teste",
      unit: "vb",
      quantity: "1.000",
      unitPrice: "10.00",
    }).returning({ id: budgetItems.id });

    const result = await caller.planning.aplicarConciliacao({
      projectId,
      vinculos: [{ activityId: activity!.id, budgetItemId: item!.id, plannedQuantity: 1 }],
    });

    const [persisted] = await db.select().from(scheduleActivities).where(eq(scheduleActivities.id, activity!.id));
    const [audit] = await db.select().from(projectAuditEvents).where(eq(projectAuditEvents.projectId, projectId));
    expect(result).toEqual({ aplicados: 1 });
    expect(persisted).toMatchObject({ budgetItemId: item!.id, plannedQuantity: "1.000" });
    expect(audit).toMatchObject({ action: "schedule_budget_linked" });
  });
});
