import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { extrairDePlanilha } from "./extrator-planilha";
import { extrairDeDocumento, ehRecusa } from "./extrator-documento";
import { propostaDaExtracao } from "../../shared/extracao-planta";

/** Planilha de obra de verdade: título, cabeçalho e linhas de serviço. */
function planilhaExemplo(): Buffer {
  const linhas = [
    ["PLANILHA ORÇAMENTÁRIA — REFORMA LOJA"],
    ["Cliente", "Exemplo LTDA"],
    [],
    ["Item", "Descrição do serviço", "Unid.", "Qtde", "Prazo (dias)"],
    ["1", "Alvenaria de bloco cerâmico 14 cm", "m²", 46.5, 3],
    ["2", "Reboco interno das paredes", "m2", 120, 4],
    ["3", "Pintura látex acrílica nas paredes", "m²", 120, ""],
    ["4", "Porta de madeira 0,80 x 2,10", "un", 3, 1],
    ["5", "Tomada elétrica 2P+T", "pt", 18, 2],
    ["", "Total", "", "", ""],
  ];
  const pasta = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(pasta, XLSX.utils.aoa_to_sheet(linhas), "Serviços");
  return XLSX.write(pasta, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("extrator de planilha", () => {
  it("encontra o cabeçalho depois do título e lê os serviços", () => {
    const resultado = extrairDePlanilha(planilhaExemplo(), "orcamento.xlsx");
    expect(resultado.itens).toHaveLength(5);

    const alvenaria = resultado.itens[0];
    expect(alvenaria).toMatchObject({
      codigo: "1",
      unidade: "m²",
      quantidade: 46.5,
      duracaoDias: 3,
      grupo: "Alvenaria",
    });
    expect(alvenaria!.evidencia).toContain("Linha 5");

    // "m2" digitado sem acento vira o m² do vocabulário da EAP.
    expect(resultado.itens[1]).toMatchObject({ unidade: "m²", grupo: "Revestimentos" });
    expect(resultado.itens[3]).toMatchObject({ grupo: "Esquadrias", unidade: "un" });
    expect(resultado.itens[4]).toMatchObject({ grupo: "Instalações elétricas", unidade: "pt" });
    // A linha de total não vira serviço.
    expect(resultado.itens.every(item => item.descricao !== "Total")).toBe(true);
  });

  it("lê a coluna de local quando a planilha declara ambiente", () => {
    const pasta = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(pasta, XLSX.utils.aoa_to_sheet([
      ["Serviço", "Und", "Qtde", "Local"],
      ["Piso porcelanato", "m²", 96, "Térreo"],
      ["Forro de gesso", "m²", 78, "Térreo"],
      ["Porta de alumínio", "un", 2, "Fachada"],
    ]), "S");
    const buffer = XLSX.write(pasta, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const resultado = extrairDePlanilha(buffer, "com-local.xlsx");
    expect(resultado.itens.map(item => item.local)).toEqual(["Térreo", "Térreo", "Fachada"]);
    expect(resultado.itens[0]!.evidencia).toContain("local Térreo");
  });

  it("declara pendência quando não há prazo em nenhuma linha", () => {
    const pasta = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(pasta, XLSX.utils.aoa_to_sheet([
      ["Descrição", "Unidade", "Quantidade"],
      ["Impermeabilização de laje", "m²", 30],
    ]), "S");
    const buffer = XLSX.write(pasta, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const resultado = extrairDePlanilha(buffer, "sem-prazo.xlsx");
    expect(resultado.itens[0]!.duracaoDias).toBeNull();
    expect(resultado.pendencias.join(" ")).toContain("prazo ou produtividade");
  });

  it("calcula duração por quantidade ÷ produtividade quando a planilha traz rendimento", () => {
    const pasta = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(pasta, XLSX.utils.aoa_to_sheet([
      ["Serviço", "Un", "Qtde", "Produtividade"],
      ["Chapisco de parede", "m²", 100, 30],
    ]), "S");
    const buffer = XLSX.write(pasta, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const resultado = extrairDePlanilha(buffer, "rendimento.xlsx");
    expect(resultado.itens[0]!.duracaoDias).toBe(4);
  });

  it("recusa planilha sem tabela de serviços com motivo, sem inventar nada", () => {
    const pasta = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(pasta, XLSX.utils.aoa_to_sheet([["A"], ["B"]]), "S");
    const buffer = XLSX.write(pasta, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const resultado = extrairDePlanilha(buffer, "vazia.xlsx");
    expect(resultado.itens).toHaveLength(0);
    expect(resultado.pendencias[0]).toContain("Não encontrei uma tabela de serviços");
  });
});

describe("porta única da extração", () => {
  it("encaminha cada formato para o leitor certo", () => {
    const dxf = extrairDeDocumento({
      arquivo: "planta.dxf",
      conteudo: Buffer.from("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF", "latin1"),
    });
    expect(ehRecusa(dxf)).toBe(false);

    const planilha = extrairDeDocumento({ arquivo: "servicos.xlsx", conteudo: planilhaExemplo() });
    expect(ehRecusa(planilha)).toBe(false);
  });

  it("recusa DWG, PDF e imagem explicando o que fazer", () => {
    const dwg = extrairDeDocumento({ arquivo: "planta.dwg", conteudo: Buffer.from("AC1032") });
    expect(ehRecusa(dwg) && dwg.comoResolver).toContain("DXF");

    const pdf = extrairDeDocumento({ arquivo: "planta.pdf", conteudo: Buffer.from("%PDF-1.7") });
    expect(ehRecusa(pdf) && pdf.motivo).toContain("leitor de texto de PDF");

    const png = extrairDeDocumento({ arquivo: "planta.png", conteudo: Buffer.from("89504e47") });
    expect(ehRecusa(png) && png.motivo).toContain("visão");
  });

  it("lê texto livre reconhecendo apenas linhas que são serviço", () => {
    const texto = extrairDeDocumento({
      arquivo: "memorial.txt",
      conteudo: Buffer.from([
        "MEMORIAL DESCRITIVO",
        "Executar alvenaria de bloco cerâmico nas paredes internas.",
        "A obra será entregue em 90 dias.",
        "Pintura acrílica em todas as paredes.",
      ].join("\n"), "utf8"),
    });
    expect(ehRecusa(texto)).toBe(false);
    if (ehRecusa(texto)) return;
    expect(texto.itens.map(item => item.grupo)).toEqual(["Alvenaria", "Pintura"]);
    expect(texto.itens.every(item => item.quantidade === null)).toBe(true);
  });
});

describe("serviços extraídos viram proposta de EAP", () => {
  it("agrupa por disciplina e leva confiança e evidência para a folha", () => {
    const resultado = extrairDePlanilha(planilhaExemplo(), "orcamento.xlsx");
    const proposta = propostaDaExtracao(resultado);

    const raiz = proposta.nodes.find(node => node.parentCode === null)!;
    expect(raiz.code).toBe("1");
    const grupos = proposta.nodes.filter(node => node.parentCode === "1");
    expect(grupos.length).toBeGreaterThan(1);
    const folhas = proposta.nodes.filter(node => node.parentCode !== null && node.parentCode !== "1");
    expect(folhas).toHaveLength(5);
    expect(folhas[0]!.code.startsWith(`${grupos[0]!.code}.`)).toBe(true);
    expect(folhas[0]!.evidence).toBeTruthy();
    expect(folhas[0]!.confidence).toBeGreaterThan(0.4);
    // Nenhuma folha herda quantidade inventada: o que veio da planilha veio.
    expect(folhas.map(folha => folha.plannedQuantity)).toEqual([46.5, 120, 120, 3, 18]);
    expect(proposta.missingInformation.length).toBe(
      Math.min(100, resultado.pendencias.length),
    );
  });
});
