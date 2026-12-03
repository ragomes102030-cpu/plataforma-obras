import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentMemories, projectDocuments, projects, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * DOCUMENTO → SERVIÇOS → PROPOSTA DE EAP → REVISÃO.
 *
 * Fecha o fluxo do produto: o engenheiro sobe a planta (DXF) ou a planilha de
 * serviços, o extrator lê o que dá para medir e entrega CANDIDATOS com confiança
 * e origem, e nada entra na EAP sem passar pela revisão.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
const XLSX = await import("xlsx");

let pg: PGlite;

const par = (codigo: number | string, valor: string | number) => `${codigo}\n${valor}`;
const dxfDaPlanta = [
  par(0, "SECTION"), par(2, "HEADER"), par(9, "$INSUNITS"), par(70, 6), par(0, "ENDSEC"),
  par(0, "SECTION"), par(2, "ENTITIES"),
  par(0, "LWPOLYLINE"), par(8, "PAREDES"), par(90, 4), par(70, 1),
  par(10, 0), par(20, 0), par(10, 6), par(20, 0), par(10, 6), par(20, 3), par(10, 0), par(20, 3),
  par(0, "INSERT"), par(8, "ESQUADRIAS"), par(2, "PORTA-0.80"), par(10, 1), par(20, 0),
  par(0, "INSERT"), par(8, "ESQUADRIAS"), par(2, "PORTA-0.80"), par(10, 2), par(20, 0),
  par(0, "INSERT"), par(8, "ESQUADRIAS"), par(2, "JANELA-1.20"), par(10, 5), par(20, 0),
  par(0, "ENDSEC"), par(0, "EOF"),
].join("\n");

describe("extração do documento alimenta a revisão da EAP", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "extrator", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "EX-9", name: "Loja extraída", location: "Fortaleza",
      descricao: "Reforma de loja", tipoDeObra: "reforma", plannedStart: new Date("2027-01-11T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "extrator", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  const subir = async (fileName: string, mimeType: string, conteudo: Buffer) => {
    return caller.documents.upload({
      projectId,
      fileName,
      mimeType,
      contentBase64: conteudo.toString("base64"),
    });
  };

  it("lê a planta DXF e transforma camadas e blocos em proposta para revisão", async () => {
    const documento = await subir("planta-loja.dxf", "application/dxf", Buffer.from(dxfDaPlanta, "latin1"));

    const leitura = await caller.documents.extrairServicos({ documentId: documento.id });
    expect(leitura.resultado).toMatchObject({ fonte: "dxf", arquivo: "planta-loja.dxf" });
    if (!("itens" in leitura.resultado)) throw new Error("esperava extração do DXF");
    const parede = leitura.resultado.itens.find(item => item.descricao === "PAREDES");
    // 6 x 3 m desenhados: a área é medida, não estimada.
    expect(parede).toMatchObject({ unidade: "m²", quantidade: 18 });

    const proposta = await caller.documents.proporEapDaExtracao({ projectId, documentId: documento.id });
    const folhas = proposta.proposta.nodes.filter(node => node.nodeType === "pacote");
    expect(folhas.length).toBeGreaterThanOrEqual(2);
    expect(folhas.every(folha => folha.confidence != null && folha.evidence)).toBe(true);
    // O dicionário do pacote sai do documento, não do engenheiro digitando.
    expect(folhas.every(folha => Boolean(folha.inclusions && folha.exclusions && folha.acceptanceCriteria))).toBe(true);

    // A proposta fica gravada para a fila de revisão da aba EAP.
    const memoria = await dbMemoria();
    expect(memoria?.sourceRef).toBe("extracao:planta-loja.dxf");

    const [doc] = await drizzlePglite(pg).select().from(projectDocuments).where(eq(projectDocuments.id, documento.id));
    expect(doc!.analysisStatus).toBe("extraida");
    expect(doc!.extractedText).toContain("PAREDES");
  });

  it("aplica a proposta aceita como rascunho e deixa recusado de fora", async () => {
    const documento = await subir("planta-loja.dxf", "application/dxf", Buffer.from(dxfDaPlanta, "latin1"));
    const { proposta } = await caller.documents.proporEapDaExtracao({ projectId, documentId: documento.id });

    const folhas = proposta.nodes.filter(node => node.nodeType === "pacote");
    // Recusa uma folha que tenha irmã: recusar filho único deixaria o grupo sem
    // decomposição, e aí a validação estaria certa em reclamar.
    const recusada = folhas.find(folha => folhas.some(outra => outra !== folha && outra.parentCode === folha.parentCode))!;
    expect(recusada).toBeDefined();

    const aplicado = await caller.eap.aplicarPropostaEap({
      projectId,
      confirm: true,
      proposal: {
        ...proposta,
        rejeitados: [recusada.code!],
        confiancaMinima: 0.5,
      } as never,
    });

    expect(aplicado.applied).toBe(true);
    expect(aplicado.revisao.rejeitados).toEqual([recusada.code]);

    const db = drizzlePglite(pg);
    const criados = await db.select().from(wbsNodes).where(eq(wbsNodes.projectId, projectId));
    expect(criados.some(node => node.code === recusada.code)).toBe(false);
    const raiz = criados.find(node => node.code === "1");
    expect(raiz?.name).toContain("planta-loja.dxf");

    const folhasSalvas = criados.filter(node => node.nodeType === "pacote");
    expect(folhasSalvas.length).toBeGreaterThan(0);
    for (const folha of folhasSalvas) {
      expect(folha.description).toBeTruthy();
      expect(folha.inclusions).toBeTruthy();
      expect(folha.exclusions).toBeTruthy();
      expect(folha.acceptanceCriteria).toBeTruthy();
    }

    // A estrutura extraída passa na validação de EAP: o engenheiro não precisa
    // redigitar dicionário de 12 serviços para conseguir aprovar.
    // A estrutura extraída passa na validação de EAP depois de UMA decisão do
    // engenheiro (quem responde pelos pacotes). O resto do dicionário — escopo,
    // inclusões, exclusões e critério de aceite — veio do documento.
    const completado = await caller.eap.completarDicionarioDasFolhas({
      projectId,
      responsavel: "Mestre de obras",
    });
    expect(completado.camposPreenchidos).toBeGreaterThan(0);
    const validacao = await caller.eap.validateWbsStructure({ projectId });
    expect(validacao.valid).toBe(true);
  });

  it("recusa DWG explicando que precisa do DXF, sem gravar proposta", async () => {
    const documento = await subir("planta.dwg", "application/acad", Buffer.from("AC1032 binario"));
    await expect(
      caller.documents.proporEapDaExtracao({ projectId, documentId: documento.id }),
    ).rejects.toThrow(/DXF/);

    const memoria = await dbMemoria();
    expect(memoria).toBeUndefined();
    const [doc] = await drizzlePglite(pg).select().from(projectDocuments).where(eq(projectDocuments.id, documento.id));
    expect(doc!.analysisStatus).toBe("nao_suportada");
  });

  it("lê a planilha de serviços já com prazos", async () => {
    const pasta = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(pasta, XLSX.utils.aoa_to_sheet([
      ["Serviço", "Und", "Qtde", "Prazo"],
      ["Alvenaria de bloco cerâmico", "m²", 40, 2],
      ["Pintura acrílica", "m²", 90, 3],
    ]), "Serviços");
    const buffer = XLSX.write(pasta, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const documento = await subir("servicos.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer);

    const { proposta } = await caller.documents.proporEapDaExtracao({ projectId, documentId: documento.id });
    const folhas = proposta.nodes.filter(node => node.nodeType === "pacote");
    expect(folhas.map(folha => folha.name)).toEqual(["Alvenaria de bloco cerâmico", "Pintura acrílica"]);
    expect(folhas[0]!.plannedQuantity).toBe(40);
    // O prazo lido da planilha aparece na justificativa da folha.
    expect(folhas[0]!.rationale).toContain("Prazo lido: 2 dia(s)");
    // E viaja no pacote, para a proposta de atividades não estimar de novo.
    expect(folhas[0]!.plannedDurationDays).toBe(2);
    expect(folhas[1]!.plannedDurationDays).toBe(3);

    await caller.eap.aplicarPropostaEap({ projectId, confirm: true, proposal: proposta as never });
    const gravadas = await drizzlePglite(pg).select().from(wbsNodes).where(eq(wbsNodes.projectId, projectId));
    const alvenaria = gravadas.find(node => node.name === "Alvenaria de bloco cerâmico")!;
    expect(alvenaria.plannedDurationDays).toBe(2);
    expect(Number(alvenaria.plannedQuantity)).toBe(40);
  });

  async function dbMemoria() {
    const [linha] = await drizzlePglite(pg)
      .select()
      .from(agentMemories)
      .where(eq(agentMemories.projectId, projectId))
      .limit(1);
    return linha;
  }
});
