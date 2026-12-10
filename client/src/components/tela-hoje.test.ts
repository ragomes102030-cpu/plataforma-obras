import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * AS TRÊS TELAS DO DIA A DIA (Fase 3).
 *
 * O Ramon entra todo dia, é o único usuário, e a rotina tem pressa: o que é para
 * hoje, o que foi feito, o que está parado e registrar o dia — sem sair da tela.
 * A curva física e o lookahead/PPC ficam em Acompanhar, porque são leitura de
 * acompanhamento, não de execução imediata.
 */
const home = readFileSync(resolve("client/src/pages/Home.tsx"), "utf8");
const hoje = readFileSync(resolve("client/src/components/TelaHoje.tsx"), "utf8");
const acompanhar = readFileSync(resolve("client/src/components/TelaAcompanhar.tsx"), "utf8");
const registro = readFileSync(resolve("client/src/components/RegistroDoDia.tsx"), "utf8");

describe("tela Hoje", () => {
  it("é a tela de entrada da obra", () => {
    expect(home).toContain('useState<IdDaAba>("hoje")');
    expect(home).toContain('<TelaHoje projetoId={projetoId} hoje={hoje} abrirAba={irParaAba} />');
  });

  it("tem as três respostas do dia e o registro dentro dela", () => {
    expect(hoje).toContain("O que é para hoje");
    expect(hoje).toContain("Parado agora");
    expect(hoje).toContain("Registrado hoje");
    expect(hoje).toContain("<RegistroDoDia projetoId={projetoId} />");
  });

  it("mostra prazo, previsão pelos relatos, PPC e avanço físico", () => {
    expect(hoje).toContain("Prazo planejado");
    expect(hoje).toContain("Previsão pelos relatos");
    expect(hoje).toContain("PPC médio");
    expect(hoje).toContain("Avanço físico");
    // Avanço é o mesmo cálculo ponderado do Controle, não uma segunda conta.
    expect(hoje).toContain("calcularAvancoPonderadoDasAtividadesMedidas");
  });

  it("não recalcula datas: usa a grade do cronograma", () => {
    expect(hoje).toContain("trpc.planning.grade.useQuery");
    expect(hoje).toContain("linha.inicio <= hoje && linha.fim >= hoje");
  });

  it("compara a data do lançamento como dia civil, não como texto de Date", () => {
    // `String(new Date())` dá "Sat Dec 05 …": a tela dizia "Registrado hoje: 0"
    // logo depois de registrar o dia.
    expect(hoje).toContain("diaDoLancamento(entrada.productionDate) === hoje");
    expect(hoje).toContain("valor instanceof Date");
  });
});

describe("tela Acompanhar", () => {
  it("junta curva física, lookahead e PPC", () => {
    expect(acompanhar).toContain("<CurvaFisicaDashboard");
    expect(acompanhar).toContain("<PainelLookahead projetoId={projetoId} />");
    expect(home).toContain('<TelaAcompanhar projetoId={projetoId} codigosExemplo={exemploPorCodigo} hoje={hoje} abrirAba={irParaAba} />');
  });
});

describe("banner e indicadores atualizados na hora", () => {
  it("registrar o dia invalida o plano, a grade, a prontidão e os resumos de prazo", () => {
    for (const chave of [
      "utils.production.entries.invalidate",
      "utils.planning.list.invalidate",
      "utils.planning.grade.invalidate",
      "utils.planning.readiness.invalidate",
      "utils.planning.activityScheduleStatusSummary.invalidate",
      "utils.planning.activityScheduleForecast.invalidate",
    ]) {
      expect(registro).toContain(chave);
    }
  });

  /**
   * A mutação leva ~8 s (recalcula avanço e progresso da obra). Sem otimismo,
   * o KPI "Registrado hoje" e o avanço ficavam no valor anterior durante todo
   * esse tempo, e o mestre concluía que o lançamento não tinha entrado.
   */
  it("pinta a linha do dia antes da resposta do servidor, com rollback", () => {
    expect(registro).toContain("onMutate: async entrada =>");
    expect(registro).toContain("utils.production.entries.cancel");
    expect(registro).toContain("utils.production.entries.setData");
    // Rollback: cache do servidor de volta se a mutação falhar.
    expect(registro).toContain("if (contexto?.anterior !== undefined)");
    // E o id real substitui o provisório, senão o refetch somaria duas linhas.
    expect(registro).toContain("item.id === idProvisorio");
    // O otimismo é só de tela: nada é gravado antes de o servidor aceitar.
    expect(registro).not.toContain("optimisticResponse");
  });
});
