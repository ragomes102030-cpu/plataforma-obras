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
          quantidade: 100,
          pesoFisico: 60,
          pesoFisicoAprovado: true,
        },
        {
          activityId: 102,
          quantidade: 10,
          pesoFisico: 40,
          pesoFisicoAprovado: true,
        },
      ])
    ).toEqual({
      disponivel: true,
      porAtividade: new Map([
        [101, { peso: 60, planejado: 100 }],
        [102, { peso: 40, planejado: 10 }],
      ]),
    });
  });

  it("não publica curva quando algum peso ainda não foi aprovado", () => {
    expect(
      prepararInsumosDaCurvaFisica([
        {
          activityId: 101,
          quantidade: 100,
          pesoFisico: 60,
          pesoFisicoAprovado: true,
        },
        {
          activityId: 102,
          quantidade: 10,
          pesoFisico: 40,
          pesoFisicoAprovado: false,
        },
      ])
    ).toEqual({ disponivel: false, motivo: "peso_fisico_pendente" });
  });

  it("não soma atividade sem quantidade mensurável", () => {
    expect(
      prepararInsumosDaCurvaFisica([
        {
          activityId: 101,
          quantidade: null,
          pesoFisico: 100,
          pesoFisicoAprovado: true,
        },
      ])
    ).toEqual({ disponivel: false, motivo: "quantidade_ausente" });
  });
});

describe("cobertura de produção", () => {
  it("conta cada atividade uma só vez e respeita a data da consulta", () => {
    const pesos = new Map([[1, {peso: 60, planejado: 10}], [2, {peso: 40, planejado: 10}]]);
    const entradas = [{activityId: 1, dia: 2}, {activityId: 1, dia: 4}, {activityId: 2, dia: 8}];
    expect(coberturaDeProducao(entradas, pesos, 5)).toEqual({registradas: 1, total: 2, completa: false});
    expect(coberturaDeProducao(entradas, pesos, 8)).toEqual({registradas: 2, total: 2, completa: true});
  });
});

/**
 * A MEDIÇÃO DO PLANO ANTERIOR CONTA NA CURVA.
 *
 * A obra 35 tinha 48,3% no Controle e "0 de 19 atividades têm produção
 * confirmada" na curva física. A diferença não era dado: o Controle casa o
 * lançamento pela **código da EAP** e a curva filtrava pelo **id** gravado, que
 * passou a apontar para a versão anterior depois que o plano foi reaberto. O
 * servidor já devolve o id vigente (`activityAtualId`); quem soma tem que usá-lo.
 */
describe("produção de uma versão anterior do plano", () => {
  it("entra na curva e na cobertura depois de resolvida pelo código da EAP", () => {
    const base = prepararInsumosDaCurvaFisica([
      { activityId: 10, quantidade: 10, pesoFisico: 100, pesoFisicoAprovado: true },
    ]);
    if (!base.disponivel) throw new Error("base deveria estar disponível");

    const doPlanoAnterior = [
      { activityId: 3, activityAtualId: 10, vinculo: "versao_anterior" as const, quantidade: 4, dia: 2 },
    ];
    // Sem resolver, o id 3 não existe no plano atual: a curva diz 0.
    expect(coberturaDeProducao(doPlanoAnterior, base.porAtividade, 5)).toEqual({
      registradas: 0,
      total: 1,
      completa: false,
    });

    const resolvidos = lancamentosDaVersaoAtual(doPlanoAnterior);
    expect(coberturaDeProducao(resolvidos, base.porAtividade, 5)).toEqual({
      registradas: 1,
      total: 1,
      completa: true,
    });
    expect(acumularProducaoFisica(resolvidos, base.porAtividade)).toEqual([
      { dia: 2, percentual: 40 },
    ]);
  });
});

/**
 * PRODUÇÃO ANTES DO INÍCIO PLANEJADO CONTA.
 *
 * A obra 46 começava em 07/12 e tinha medição confirmada de 04/12. O dia da
 * entrada ficava negativo e a leitura "até hoje" (limite -1) descartava tudo: a
 * curva dizia "0 de 7 atividades" e o gráfico ficava vazio, enquanto o Controle
 * mostrava 2,3%. A regra passou a ser: entrada anterior ao início entra no dia 0,
 * e o limite de leitura nunca é menor que 0.
 */
describe("produção registrada antes do início planejado", () => {
  const pesos = new Map([[7, { peso: 7.5, planejado: 1 }]]);

  it("conta no dia 0 e aparece na cobertura mesmo sem a obra ter começado", () => {
    const entradas = [{ activityId: 7, dia: Math.max(0, -1) }];
    expect(entradas[0]!.dia).toBe(0);
    expect(coberturaDeProducao(entradas, pesos, Math.max(0, -1))).toEqual({
      registradas: 1,
      total: 1,
      completa: true,
    });
    expect(acumularProducaoFisica([{ activityId: 7, quantidade: 0.3, dia: 0 }], pesos)).toEqual([
      { dia: 0, percentual: 2.25 },
    ]);
  });
});

describe("acumularProducaoFisica", () => {
  it("limita a produção acumulada por atividade e mantém identidades distintas", () => {
    const pesos = new Map([
      [1, { peso: 60, planejado: 10 }],
      [2, { peso: 40, planejado: 10 }],
    ]);
    expect(
      acumularProducaoFisica(
        [
          { activityId: 1, quantidade: 8, dia: 1 },
          { activityId: 1, quantidade: 8, dia: 2 },
          { activityId: 2, quantidade: 5, dia: 3 },
        ],
        pesos
      )
    ).toEqual([
      { dia: 1, percentual: 48 },
      { dia: 2, percentual: 60 },
      { dia: 3, percentual: 80 },
    ]);
  });
});
