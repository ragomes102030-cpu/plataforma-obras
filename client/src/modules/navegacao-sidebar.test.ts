import { describe, expect, it } from "vitest";
import { ABAS } from "./abas";
import { GRUPOS_DA_SIDEBAR, rotuloDoGrupoRepetido } from "./navegacao-sidebar";

describe("hierarquia da navegação da obra", () => {
  const ids = GRUPOS_DA_SIDEBAR.flatMap(grupo => grupo.ids);

  it("coloca cada aba em um único grupo e não deixa destinos órfãos", () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ABAS.map(aba => aba.id).sort());
  });

  /**
   * TRÊS TELAS: Hoje, Planejar e Acompanhar.
   *
   * Planejar segue a ORDEM DE PLANEJAMENTO — escopo, EAP, atividades, dependências,
   * CPM, baseline e as três vistas do cronograma. O DOCUMENTOS ficou em
   * CUSTOS E FINANÇAS por pedido do usuário. A execução (Hoje e o que continua o dia) é
   * UM bloco só: o engenheiro não pensa "agora vou para a tela de acompanhar", ele continua o
   * mesmo dia.
   */
  it("abre em HOJE e separa Planejar da execução", () => {
    const grupoDe = (id: string) => GRUPOS_DA_SIDEBAR.find(grupo => grupo.ids.includes(id))?.titulo;
    expect(grupoDe("hoje")).toBe("EXECUÇÃO");
    expect(grupoDe("escopo")).toBe("PLANEJAR");
    expect(grupoDe("documentos")).toBe("CUSTOS E FINANÇAS");
    expect(grupoDe("cpm")).toBe("PLANEJAR");
    expect(grupoDe("gantt")).toBe("VISTAS DO CRONOGRAMA");
    expect(grupoDe("acompanhar")).toBe("EXECUÇÃO");
    expect(grupoDe("producao")).toBe("EXECUÇÃO");
    expect(grupoDe("curva-s")).toBe("CUSTOS E FINANÇAS");
    expect(grupoDe("catalogo")).toBe("CUSTOS E FINANÇAS");
    expect(grupoDe("financeiro")).toBe("CUSTOS E FINANÇAS");
    expect(grupoDe("riscos")).toBe("SUPRIMENTOS E GOVERNANÇA");
  });

  /**
   * Revisão de 09/12/2026: o PANORAMA abre o bloco.
   *
   * DASHBOARD é o único panorama somente-leitura da obra (prazo, variação da
   * baseline, caminho crítico, previsões vencidas, cobertura de relatos). A
   * ordem do bloco é a de uma manhã de obra: o todo → o meu dia → o mês → o
   * histórico. A aba de ENTRADA continua sendo HOJE (a tela onde se trabalha).
   */
  it("a execução é um bloco só, começando pelo panorama", () => {
    const execucao = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "EXECUÇÃO")!.ids;
    expect([...execucao]).toEqual(["dashboard", "hoje", "acompanhar", "producao"]);
    expect(execucao[0]).toBe("dashboard");
  });

  it("a obra continua abrindo em HOJE, onde se registra o dia", () => {
    expect(ABAS[0]?.id).toBe("hoje");
  });

  /**
   * Dinheiro com dinheiro, preço com preço (08/12/2026).
   *
   * A curva S FINANCEIRA não é leitura de execução — é custo ponderado, e sem
   * orçamento só sabe dizer que está indisponível. O CATÁLOGO DE INSUMOS não é
   * ferramenta do sistema — é a base de preço que o orçamento consome.
   * O DOCUMENTOS fica no fim por pedido do usuário, junto ao orçamento.
   */
  it("custos guarda a base de preço, o orçamento e a curva financeira, nessa ordem", () => {
    const custos = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "CUSTOS E FINANÇAS")!.ids;
    expect([...custos]).toEqual(["catalogo", "financeiro", "curva-s", "documentos"]);
    const execucao = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "EXECUÇÃO")!.ids;
    expect(execucao).not.toContain("curva-s");
    const sistema = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "SISTEMA")!.ids;
    expect(sistema).not.toContain("catalogo");
  });

  /**
   * Revisão de 07/12/2026: painel de indicadores não é etapa de planejamento;
   * a planta é a ENTRADA do planejamento; e Cronograma/Gantt/LOB são três VISTAS
   * do mesmo cronograma, não três etapas a executar depois da baseline.
   */
  it("planejar segue a ordem em que se planeja uma obra", () => {
    const planejar = GRUPOS_DA_SIDEBAR.find(grupo => grupo.titulo === "PLANEJAR")!.ids;
    expect([...planejar]).toEqual([
      "escopo", "eap", "atividades", "dependencias", "cpm", "baseline",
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

  it("anuncia riscos como prontos quando o cadastro é persistente", () => {
    expect(ABAS.find(aba => aba.id === "riscos")).toMatchObject({
      status: "pronta",
    });
  });

  /**
   * O rótulo cala por REPETIÇÃO, não por o grupo ter um item só.
   *
   * A regra antiga era "grupo de um item não mostra o título" — nascida do
   * "HOJE / HOJE". Depois que CATÁLOGO saiu de SISTEMA, o grupo ficou com um
   * item só e o rótulo "SISTEMA" desapareceu, deixando a Central de Comando
   * solta no fim do menu.
   */
  describe("rótulo do grupo", () => {
    it("cala quando repetiria o único item", () => {
      expect(rotuloDoGrupoRepetido("HOJE", ["HOJE"])).toBe(true);
    });

    it("fica quando o único item tem outro nome", () => {
      expect(rotuloDoGrupoRepetido("SISTEMA", ["CENTRAL DE COMANDO (IA)"])).toBe(false);
    });

    it("fica sempre que há mais de um item", () => {
      expect(rotuloDoGrupoRepetido("CUSTOS E FINANÇAS", ["CATÁLOGO DE INSUMOS", "ORÇAMENTO E CUSTOS", "CURVA S FINANCEIRA"])).toBe(false);
    });
  });
});
