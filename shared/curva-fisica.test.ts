import { describe, expect, it } from "vitest";
import {
  prepararInsumosDaCurvaFisica,
  acumularProducaoFisica,
  coberturaDeProducao,
} from "./curva-fisica";
import { lancamentosDaVersaoAtual } from "./producao-vinculo";

describe("prepararInsumosDaCurvaFisica", () => {
  it("usa somente pesos físicos aprovados, sem depender de orçamento", () => {
    expect(
      prepararInsumosDaCurvaFisica([
        {
          activityId: 101,
          wbsCode: "1.1.1",
          quantidade: 100,
          pesoFisico: 60,
          pesoFisicoAprovado: true,
        },
        {
          activityId: 102,
          wbsCode: "1.1.2",
          quantidade: 10,
          pesoFisico: 40,
          pesoFisicoAprovado: true,
        },
      ]),
    ).toEqual({
      disponivel: true,
      motivo: "",
      avisos: [],
      excluidas: [],
      porAtividade: new Map([
        ["1.1.1", { peso: 60, planejado: 100 }],
        ["1.1.2", { peso: 40, planejado: 10 }],
      ]),
    });
  });

  it("publica curva parcial quando algum peso ainda não foi aprovado e renormaliza os pesos", () => {
    const resultado = prepararInsumosDaCurvaFisica([
      {
        activityId: 101,
        wbsCode: "1.1.1",
        quantidade: 100,
        pesoFisico: 60,
        pesoFisicoAprovado: true,
      },
      {
        activityId: 102,
        wbsCode: "1.1.2",
        quantidade: 10,
        pesoFisico: 40,
        pesoFisicoAprovado: false,
      },
    ]);
    expect(resultado.disponivel).toBe(true);
    expect(resultado.excluidas).toEqual(["1.1.2"]);
    expect(resultado.avisos).toHaveLength(1);
    expect(resultado.motivo).toBe(
      "Curva S física parcial: 1 atividade excluída por falta de insumo válido; pesos renormalizados para 100%.",
    );
    // Só a atividade válida entra, com o peso renormalizado para 100%.
    expect(resultado.porAtividade).toEqual(
      new Map([["1.1.1", { peso: 100, planejado: 100 }]]),
    );
  });

  it("não soma atividade sem quantidade mensurável", () => {
    const resultado = prepararInsumosDaCurvaFisica([
      {
        activityId: 101,
        wbsCode: "1.1.1",
        quantidade: null,
        pesoFisico: 100,
        pesoFisicoAprovado: true,
      },
    ]);
    expect(resultado.disponivel).toBe(false);
    expect(resultado.motivo).toBe("quantidade_ausente");
    expect(resultado.excluidas).toEqual(["1.1.1"]);
    expect(resultado.porAtividade.size).toBe(0);
  });

  it("não publica curva quando nenhum peso foi aprovado", () => {
    const resultado = prepararInsumosDaCurvaFisica([
      {
        activityId: 101,
        wbsCode: "1.1.1",
        quantidade: 100,
        pesoFisico: 60,
        pesoFisicoAprovado: false,
      },
    ]);
    expect(resultado.disponivel).toBe(false);
    expect(resultado.motivo).toBe("peso_fisico_pendente");
    expect(resultado.excluidas).toEqual(["1.1.1"]);
    expect(resultado.porAtividade.size).toBe(0);
  });

  it("exclui atividade sem código EAP e código duplicado entra uma só vez", () => {
    const resultado = prepararInsumosDaCurvaFisica([
      {
        activityId: 101,
        wbsCode: "1.1.1",
        quantidade: 100,
        pesoFisico: 50,
        pesoFisicoAprovado: true,
      },
      {
        activityId: 102,
        wbsCode: "  ",
        quantidade: 10,
        pesoFisico: 50,
        pesoFisicoAprovado: true,
      },
      {
        activityId: 103,
        wbsCode: "1.1.1",
        quantidade: 10,
        pesoFisico: 50,
        pesoFisicoAprovado: true,
      },
    ]);
    expect(resultado.disponivel).toBe(true);
    // A primeira atividade com o código fica; a duplicada não tira o código
    // da curva — por isso `excluidas` não lista "1.1.1".
    expect(resultado.porAtividade).toEqual(
      new Map([["1.1.1", { peso: 100, planejado: 100 }]]),
    );
    expect(resultado.excluidas).toEqual([]);
    expect(resultado.avisos).toHaveLength(2);
    expect(resultado.motivo).toBe(
      "Curva S física parcial: 2 atividades excluídas por falta de insumo válido; pesos renormalizados para 100%.",
    );
  });
});

describe("cobertura de produção", () => {
  it("conta cada atividade uma só vez e respeita a data da consulta", () => {
    const pesos = new Map([
      ["1.1.1", { peso: 60, planejado: 10 }],
      ["1.1.2", { peso: 40, planejado: 10 }],
    ]);
    const entradas = [
      { wbsCode: "1.1.1", dia: 2 },
      { wbsCode: "1.1.1", dia: 4 },
      { wbsCode: "1.1.2", dia: 8 },
    ];
    expect(coberturaDeProducao(entradas, pesos, 5)).toEqual({ registradas: 1, total: 2, completa: false });
    expect(coberturaDeProducao(entradas, pesos, 8)).toEqual({ registradas: 2, total: 2, completa: true });
  });
});

/**
 * A MEDIÇÃO DO PLANO ANTERIOR CONTA NA CURVA.
 *
 * A obra 35 tinha 48,3% no Controle e "0 de 19 atividades têm produção
 * confirmada" na curva física. A diferença não era dado: o Controle casa o
 * lançamento pelo **código da EAP** e a curva filtrava pelo **id** gravado, que
 * passou a apontar para a versão anterior depois que o plano foi reaberto.
 * A chave da curva agora é o código da EAP: o id gravado não decide nada.
 */
describe("produção de uma versão anterior do plano", () => {
  it("entra na curva e na cobertura pelo código da EAP, qualquer que seja o id gravado", () => {
    const base = prepararInsumosDaCurvaFisica([
      { activityId: 10, wbsCode: "1.1.1", quantidade: 10, pesoFisico: 100, pesoFisicoAprovado: true },
    ]);
    if (!base.disponivel) throw new Error("base deveria estar disponível");

    // Lançamento gravado na versão anterior (id 3), com o código da atividade
    // vigente: conta na curva e na cobertura.
    const doPlanoAnterior = [{ wbsCode: "1.1.1", quantidade: 4, dia: 2 }];
    expect(coberturaDeProducao(doPlanoAnterior, base.porAtividade, 5)).toEqual({
      registradas: 1,
      total: 1,
      completa: true,
    });
    expect(acumularProducaoFisica(doPlanoAnterior, base.porAtividade)).toEqual([
      { dia: 2, percentual: 40 },
    ]);

    // Código que não existe no plano atual não conta, mesmo com quantidade.
    expect(coberturaDeProducao([{ wbsCode: "9.9.9", dia: 2 }], base.porAtividade, 5)).toEqual({
      registradas: 0,
      total: 1,
      completa: false,
    });
  });

  it("lancamentosDaVersaoAtual resolve o id vigente e preserva o código", () => {
    const resolvidos = lancamentosDaVersaoAtual([
      {
        activityId: 3,
        activityAtualId: 10,
        vinculo: "versao_anterior" as const,
        wbsCode: "1.1.1",
        quantidade: 4,
        dia: 2,
      },
    ]);
    expect(resolvidos).toEqual([
      {
        activityId: 10,
        activityAtualId: 10,
        vinculo: "atual",
        wbsCode: "1.1.1",
        quantidade: 4,
        dia: 2,
      },
    ]);
  });
});

/**
 * PRODUÇÃO ANTES DO INÍCIO PLANEJADO CONTA.
 *
 * A obra 46 começava em 07/12 e tinha medição confirmada de 04/12. O índice
 * do dia saía negativo e tanto a cobertura quanto a série filtravam por
 * `dia <= hojeNum` com `hojeNum = -1`: o gráfico ficava vazio e o rodapé dizia
 * "0 de 7 atividades" enquanto o Controle mostrava 2,3%.
 *
 * Serviço executado é fato. Ele entra no dia 0 do eixo (a obra ainda não
 * começou no calendário) e a leitura "até hoje" passa a usar esse mesmo limite
 * — o número da curva e o do Controle passam a ser o mesmo.
 */
describe("produção registrada antes do início planejado", () => {
  const pesos = new Map([["1.1.1", { peso: 7.5, planejado: 1 }]]);

  it("conta no dia 0 e aparece na cobertura mesmo sem a obra ter começado", () => {
    const entradas = [{ wbsCode: "1.1.1", dia: Math.max(0, -1) }];
    expect(entradas[0]!.dia).toBe(0);
    expect(coberturaDeProducao(entradas, pesos, Math.max(0, -1))).toEqual({
      registradas: 1,
      total: 1,
      completa: true,
    });
    expect(acumularProducaoFisica([{ wbsCode: "1.1.1", quantidade: 0.3, dia: 0 }], pesos)).toEqual([
      { dia: 0, percentual: 2.25 },
    ]);
  });
});

describe("acumularProducaoFisica", () => {
  it("limita a produção acumulada por atividade e mantém identidades distintas", () => {
    const pesos = new Map([
      ["1.1.1", { peso: 60, planejado: 10 }],
      ["1.1.2", { peso: 40, planejado: 10 }],
    ]);
    expect(
      acumularProducaoFisica(
        [
          { wbsCode: "1.1.1", quantidade: 8, dia: 1 },
          { wbsCode: "1.1.1", quantidade: 8, dia: 2 },
          { wbsCode: "1.1.2", quantidade: 5, dia: 3 },
        ],
        pesos,
      ),
    ).toEqual([
      { dia: 1, percentual: 48 },
      { dia: 2, percentual: 60 },
      { dia: 3, percentual: 80 },
    ]);
  });

  it("não soma duas medições de 60% como 120%: o teto é cumulativo por código", () => {
    const pesos = new Map([["1.1.1", { peso: 100, planejado: 10 }]]);
    expect(
      acumularProducaoFisica(
        [
          { wbsCode: "1.1.1", quantidade: 6, dia: 1 },
          { wbsCode: "1.1.1", quantidade: 6, dia: 2 },
        ],
        pesos,
      ),
    ).toEqual([
      { dia: 1, percentual: 60 },
      { dia: 2, percentual: 100 },
    ]);
  });
});
