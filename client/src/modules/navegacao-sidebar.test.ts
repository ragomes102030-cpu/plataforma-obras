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
   * TRÊS TELAS: Hoje, Planejar e Acompanhar.
   *
   * Planejar segue a ORDEM DE PLANEJAMENTO — escopo, documentos (a planta vira
   * EAP), EAP, atividades, dependências, CPM, baseline e as três vistas do
   * cronograma. A execução (Hoje e o que continua o dia) é UM bloco só: o
   * engenheiro não pensa "agora vou para a tela de acompanhar", ele continua o
   * mesmo dia.
   */
  it("abre em HOJE e separa Planejar da execução", () => {
    const grupoDe = (id: string) => GRUPOS_DA_SIDEBAR.find(grupo => grupo.ids.includes(id))?.titulo;
    expect(grupoDe("hoje")).toBe("EXECUÇÃO");
    expect(grupoDe("escopo")).toBe("PLANEJAR");
    expect(grupoDe("documentos")).toBe("PLANEJAR");
    expect(grupoDe("cpm")).toBe("PLANEJAR");
    expect(grupoDe("gantt")).toBe("VISTAS DO CRONOGRAMA");
    expect(grupoDe("acompanhar")).toBe("EXECUÇÃO");
    expect(grupoDe("producao")).toBe("EXECUÇÃO");
    expect(grupoDe("curva-s")).toBe("EXECUÇÃO");
    expect(grupoDe("financeiro")).toBe("CUSTOS E FINANÇAS");
    expect(grupoDe("riscos")).toBe("SUPRIMENTOS E GOVERNANÇA");
  });

  /**
   * Revisão de 08/12/2026: HOJE ficava num grupo de um item e as telas que
   * continuam o dia moravam em outro grupo. Agora é um bloco de execução só, na
   * ordem do horizonte de leitura: hoje → mês → histórico → indicadores →
   * dinheiro.
   */
  it("a execução é um bloco só, na ordem do horizonte de leitura", () => {
    const execucao = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "EXECUÇÃO")!.ids;
    expect([...execucao]).toEqual(["hoje", "acompanhar", "producao", "dashboard", "curva-s"]);
    expect(execucao[0]).toBe("hoje");
  });

  /**
   * Revisão de 07/12/2026: painel de indicadores não é etapa de planejamento;
   * a planta é a ENTRADA do planejamento; e Cronograma/Gantt/LOB são três VISTAS
   * do mesmo cronograma, não três etapas a executar depois da baseline.
   */
  it("planejar segue a ordem em que se planeja uma obra", () => {
    const planejar = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "PLANEJAR")!.ids;
    expect([...planejar]).toEqual([
      "escopo", "documentos", "eap", "atividades", "dependencias", "cpm", "baseline",
    ]);
    // O painel é leitura de execução, não etapa de planejamento.
    const execucao = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "EXECUÇÃO")!.ids;
    expect(execucao).toContain("dashboard");
    expect(planejar).not.toContain("dashboard");
  });

  it("as três vistas do cronograma ficam num bloco próprio, fora da lista de etapas", () => {
    const vistas = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "VISTAS DO CRONOGRAMA")!.ids;
    expect([...vistas]).toEqual(["cronograma", "gantt", "linha-balanco"]);
    const planejar = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "PLANEJAR")!.ids;
    for (const vista of ["cronograma", "gantt", "linha-balanco"]) {
      expect(planejar).not.toContain(vista);
    }
  });

  it("a primeira aba do registro é Hoje — a tela de entrada", () => {
    expect(ABAS[0]?.id).toBe("hoje");
    expect(GRUPOS_DA_SIDEBAR[0]?.ids[0]).toBe("hoje");
  });

  it("anuncia riscos como prontos quando o cadastro é persistente", () => {
    expect(ABAS.find(aba => aba.id === "riscos")).toMatchObject({
      status: "pronta",
    });
  });
});
