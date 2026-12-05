import { describe, expect, it } from "vitest";
import { ABAS } from "./abas";
import { GRUPOS_DA_SIDEBAR } from "./navegacao-sidebar";

describe("hierarquia da navegação da obra", () => {
  const ids = GRUPOS_DA_SIDEBAR.flatMap(grupo => grupo.ids);

  it("coloca cada aba em um único grupo e não deixa destinos órfãos", () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ABAS.map(aba => aba.id).sort());
  });

  /**
   * TRÊS TELAS, COMO O RAMON PEDIU: Hoje, Planejar e Acompanhar.
   *
   * As abas técnicas continuam existindo dentro de Planejar/Acompanhar — o
   * agrupamento não tira funcionalidade de ninguém, só organiza por momento de
   * uso: o dia, o planejamento e o acompanhamento.
   */
  it("abre em HOJE e separa Planejar de Acompanhar", () => {
    const grupoDe = (id: string) => GRUPOS_DA_SIDEBAR.find(grupo => grupo.ids.includes(id))?.titulo;
    expect(grupoDe("hoje")).toBe("HOJE");
    expect(grupoDe("escopo")).toBe("PLANEJAR");
    expect(grupoDe("cpm")).toBe("PLANEJAR");
    expect(grupoDe("gantt")).toBe("PLANEJAR");
    expect(grupoDe("acompanhar")).toBe("ACOMPANHAR");
    expect(grupoDe("producao")).toBe("ACOMPANHAR");
    expect(grupoDe("curva-s")).toBe("ACOMPANHAR");
    expect(grupoDe("financeiro")).toBe("CUSTOS E FINANÇAS");
    expect(grupoDe("riscos")).toBe("SUPRIMENTOS E GOVERNANÇA");
    expect(grupoDe("documentos")).toBe("SUPRIMENTOS E GOVERNANÇA");
  });

  it("a primeira aba do registro é Hoje — a tela de entrada", () => {
    expect(ABAS[0]?.id).toBe("hoje");
    expect(GRUPOS_DA_SIDEBAR[0]?.ids).toEqual(["hoje"]);
  });

  it("anuncia riscos como prontos quando o cadastro é persistente", () => {
    expect(ABAS.find(aba => aba.id === "riscos")).toMatchObject({
      status: "pronta",
    });
  });
});
