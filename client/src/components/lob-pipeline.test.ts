import { describe, expect, it } from "vitest";
import { integrarDistribuicoesLob } from "./lob-distribuicao-modelo";
import { aplicarLocaisDaEapNaLob, atividadesForaDaEscadinhaLob } from "./linha-balanco-modelo";

const linha = (over: Record<string, unknown> = {}) => ({
  activityId: 1845, codigo: "1.1.1", atividade: "Mobilização e canteiro", frente: "Execução",
  pavimento: null, inicio: "2027-01-11", duracao: 2, quantidade: 1, unidade: "vb", executado: 0,
  lobApplicability: "fora_lob", lobApplicabilityReason: "Serviço global da obra inteira.",
  ...over,
});

describe("pipeline da LOB preserva a classificação", () => {
  it("integrarDistribuicoesLob mantém lobApplicability nas pendentes", () => {
    const integrado = integrarDistribuicoesLob([linha()], [], [], [], {});
    console.log("pendentes[0]:", JSON.stringify(integrado.pendentes[0]));
    expect((integrado.pendentes[0] as Record<string, unknown>).lobApplicability).toBe("fora_lob");
  });

  it("aplicarLocaisDaEapNaLob mantém lobApplicability", () => {
    const integrado = integrarDistribuicoesLob([linha()], [], [], [], {});
    const locais = aplicarLocaisDaEapNaLob(integrado.pendentes, [], [], new Set(), new Set());
    console.log("locais.linhas[0]:", JSON.stringify(locais.linhas[0]));
    expect((locais.linhas[0] as Record<string, unknown>).lobApplicability).toBe("fora_lob");
    const grupos = atividadesForaDaEscadinhaLob(locais.linhas, { "1.1.1": "2027-01-12" }, []);
    console.log("grupos:", JSON.stringify(grupos.map(g => ({ chave: g.chave, nome: g.nome, n: g.pontos.length }))));
    expect(grupos[0]?.chave).toBe("fora-da-lob");
  });
});

