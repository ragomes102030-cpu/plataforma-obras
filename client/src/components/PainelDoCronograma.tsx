import { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { agregadoDoCronograma, type AgregadoDoCronograma, type LinhaDoCronograma } from "@shared/cronograma-colunas";
import { diasEntre, montarResumo, type AlertaDoPainel } from "@shared/painel-obra";
import { calcularPesosDaCurva } from "@/lib/curva-s-pesos";
import { classificarEstadoAtividadesDashboard, excluirAtividadesDeDemonstracao } from "@/lib/dashboard-work-scope";
import { avaliarPrazoDashboard } from "@/lib/prazo-dashboard";
import { avaliarIntegridadeDashboard } from "@/lib/dashboard-integridade";
import { isPhysicalWeightQaEvidence } from "@shared/physical-weight-qa";
import { cpmResultadoAusente } from "@shared/posicao-no-plano";
import { lancamentosDaVersaoAtual } from "@shared/producao-vinculo";
import { calcularProducaoQa } from "@shared/qa-production-simulation";
import { EstadoCarregando } from "@/components/EstadoCarregando";
import { ControlTowerDashboard } from "./ControlTowerDashboard";
import { selecionarSemanaDashboard } from "@/lib/dashboard-lookahead";

/**
 * Painel da obra.
 *
 * Regra que vale para todo o painel: avanço físico e valor agregado são eixos
 * diferentes. O orçamento pondera EVM; nunca substitui pesos físicos aprovados.
 */

type Props = {
  projetoId: number;
  agregado?: AgregadoDoCronograma | null;
  linhas?: LinhaDoCronograma[];
  inicioObra?: string | null;
  carregandoGrade?: boolean;
  nomeObra?: string;
  hojeReferencia?: string;
  codigosExemplo?: ReadonlySet<string>;
  erroGrade?: boolean;
  tentarNovamenteGrade?: () => void;
};

const FORMATO_BRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

function brl(valor: number): string {
  if (valor >= 1_000_000) {
    const mi = valor / 1_000_000;
    return `R$ ${mi.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  }
  return FORMATO_BRL.format(valor);
}

function pct(valor: number): string {
  return `${(valor * 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function isoDoValor(valor: unknown): string {
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  const texto = String(valor ?? "");
  const achado = /^(\d{4}-\d{2}-\d{2})/.exec(texto);
  return achado ? achado[1] : "";
}

function dataLonga(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function hojeIso(): string {
  const agora = new Date();
  const local = new Date(agora.getTime() - agora.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function abrirAba(aba: string) {
  window.dispatchEvent(new CustomEvent("abrir-aba", { detail: { aba } }));
}

export function PainelDoCronograma({
  projetoId,
  agregado,
  linhas,
  inicioObra,
  carregandoGrade,
  nomeObra,
  hojeReferencia,
  codigosExemplo = new Set(),
  erroGrade = false,
  tentarNovamenteGrade,
}: Props) {
  const hoje = hojeReferencia ?? hojeIso();

  const plano = trpc.planning.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false }
  );
  const orcamento = trpc.budgets.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false }
  );
  const producao = trpc.production.entries.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false }
  );
  const lookahead = trpc.planning.lookahead.useQuery(
    { projectId: projetoId, hoje },
    { enabled: projetoId > 0, retry: false }
  );
  const andamentoPrazo = trpc.planning.activityScheduleStatusSummary.useQuery(
    { projectId: projetoId, asOf: hoje },
    { enabled: projetoId > 0, retry: false }
  );
  const previsaoPrazo = trpc.planning.activityScheduleForecast.useQuery(
    { projectId: projetoId, asOf: hoje },
    { enabled: projetoId > 0, retry: false }
  );
  const baseline = trpc.planning.compararComBaseline.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false }
  );
  // A coerência do orçamento existia só dentro do orçamento, atrás de um clique.
  // Na AURORA ela acusa R$ 2,34 mi (45% do orçamento) em itens com composição
  // incompatível — e o painel anunciava "29,1% planejado" sem dizer que o
  // orçamento está sob suspeita. Aqui ela vira decisão, não detalhe.
  const coerencia = trpc.planning.validateEngineeringCoherence.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false, staleTime: 5 * 60_000 }
  );

  const atividades = (plano.data?.activities ?? []).map((a) => ({
    id: a.id,
    wbsNodeId: a.wbsNodeId,
    wbsCode: a.wbsCode,
    budgetItemId: a.budgetItemId ?? null,
    unit: a.unit ?? null,
    plannedQuantity: a.plannedQuantity ?? null,
    physicalWeight: a.physicalWeight ?? null,
    physicalWeightEvidence: a.physicalWeightEvidence ?? null,
    physicalWeightApprovedAt: a.physicalWeightApprovedAt ?? null,
    cpmCalculatedAt: a.cpmCalculatedAt ?? null,
    // O resultado do CPM só existe quando os campos derivados existem; sem
    // `earlyStart`/`earlyFinish` aqui o painel não tem como distinguir
    // "calculado" de "desatualizado".
    earlyStart: a.earlyStart ?? null,
    earlyFinish: a.earlyFinish ?? null,
    updatedAt: a.updatedAt ?? null,
  })).filter(a => !codigosExemplo.has(a.wbsCode ?? ""));
  const linhasDaObra = useMemo(
    () => excluirAtividadesDeDemonstracao(linhas ?? [], codigosExemplo),
    [codigosExemplo, linhas],
  );
  const agregadoDaObra = linhas ? agregadoDoCronograma(linhasDaObra) : agregado;
  const atividadesOperacionais = (plano.data?.activities ?? []).filter(a => Number(a.exemplo ?? 0) !== 1 && !codigosExemplo.has(a.wbsCode ?? ""));
  const prontidaoPesos = plano.isError ? null : {
    total: atividadesOperacionais.length,
    comQuantidade: atividadesOperacionais.filter(a => Number(a.plannedQuantity) > 0).length,
    comPeso: atividadesOperacionais.filter(a => Number(a.physicalWeight) > 0).length,
    comEvidencia: atividadesOperacionais.filter(a => Boolean(a.physicalWeightEvidence?.trim())).length,
    aprovadas: atividadesOperacionais.filter(a => a.physicalWeightApprovedAt != null).length,
    somaPesos: atividadesOperacionais.reduce((sum, a) => sum + (Number(a.physicalWeight) || 0), 0),
    semVinculoOrcamento: atividadesOperacionais.filter(a => a.budgetItemId == null).length,
    eapStatus: plano.data?.currentVersionStatus ?? null,
    cenarioQa: atividadesOperacionais.some(a => isPhysicalWeightQaEvidence(a.physicalWeightEvidence)),
    foraDaLobQa: plano.data?.lobQaUnresolvedCount ?? 0,
  };
  const estadoAtividades = classificarEstadoAtividadesDashboard({
    carregandoPlano: plano.isPending,
    erroPlano: plano.isError,
    atividadesOperacionais: atividades.length,
    atividadesNaGrade: agregadoDaObra?.totalAtividades ?? 0,
  });

  const dados = useMemo(() => {
    const custo = calcularPesosDaCurva(atividades, orcamento.data?.items ?? []);
    const custoQaPorCodigo = new Map<string, { valorOrcado: number; quantidadePlanejada: number }>();
    for (const atividade of atividades) {
      if (!atividade.wbsCode || custoQaPorCodigo.has(atividade.wbsCode)) continue;
      custoQaPorCodigo.set(atividade.wbsCode, {
        valorOrcado: custo.custoPorAtividade.get(atividade.id) ?? 0,
        quantidadePlanejada: Number(atividade.plannedQuantity ?? 0),
      });
    }
    const simulacaoQa = calcularProducaoQa(
      (producao.data ?? []).map(l => ({
        status: l.status,
        exemplo: l.exemplo,
        unidadeCompativel: l.unidadeCompativel,
        vinculo: l.vinculo,
        codigo: l.codigoEap ?? null,
        quantidade: Number(l.quantity ?? 0),
        data: isoDoValor(l.productionDate),
      })),
      custoQaPorCodigo,
      custo.total,
      hoje,
    );

    const pctPorAtividade = new Map<number, number>();
    const planejadoPorAtividade = new Map<number, number>();
    for (const linha of linhasDaObra) {
      pctPorAtividade.set(linha.activityId, linha.pctReal);
      planejadoPorAtividade.set(linha.activityId, linha.pctPlanejado);
    }

    let executado = 0;
    let planejadoPorValor = 0;
    let pesoComOrcamento = 0;
    for (const atividade of atividades) {
      const valorDaAtividade = custo.custoPorAtividade.get(atividade.id) ?? 0;
      if (valorDaAtividade <= 0) continue;
      const avanco = pctPorAtividade.get(atividade.id) ?? 0;
      executado += valorDaAtividade * avanco;
      pesoComOrcamento += valorDaAtividade;
      planejadoPorValor += valorDaAtividade * (planejadoPorAtividade.get(atividade.id) ?? 0);
    }

    // Frações 0..1: `pctReal` e `pctPlanejado` já vêm assim da grade.
    const avancoPorValor = {
      real: pesoComOrcamento > 0 ? executado / pesoComOrcamento : 0,
      planejado: pesoComOrcamento > 0 ? planejadoPorValor / pesoComOrcamento : 0,
    };

    const total = Number(orcamento.data?.total ?? 0);
    const distribuido = Math.max(0, total - custo.valorSemDestino);

    // O lançamento é da atividade de HOJE: quando a EAP foi reimportada o id
    // gravado é de uma versão antiga e o servidor devolve `activityAtualId`
    // resolvido pelo código da EAP. Sem isso o painel dizia "sem produção"
    // com 45,2% medidos na grade.
    const lancamentos = lancamentosDaVersaoAtual((producao.data ?? []).filter(l =>
      Number(l.exemplo ?? 0) !== 1 &&
      !codigosExemplo.has(l.codigoEap ?? "") &&
      isoDoValor(l.productionDate) <= hoje
    ));
    const confirmados = lancamentos.filter((l) => l.status === "confirmada");
    const integridade = avaliarIntegridadeDashboard({
      hoje, atividades, itens: orcamento.data?.items ?? [],
      versaoAtivaAprovada: orcamento.data?.versions?.find(v => v.id === orcamento.data?.activeVersionId)?.status === "aprovado",
      custoPorAtividade: custo.custoPorAtividade, lancamentos,
      pesosFisicosAprovados: agregadoDaObra?.pesosFisicosAprovados === true && !atividades.some(a => isPhysicalWeightQaEvidence(a.physicalWeightEvidence)),
      erroFisico: producao.isError,
      erroFinanceiro: orcamento.isError,
    });
    // "Fora do plano" é o que não fecha com o cronograma ATUAL nem pelo id nem
    // pelo código da EAP. Lançamento reaproveitado por código está no plano.
    const foraDoPlano = confirmados.filter((l) => l.vinculo === "perdido").length;

    // A data planejada pode ter vencido sem que exista uma posição de campo.
    // Só relatos temporais atuais podem alimentar o radar de atraso observado.
    const estadosPrazo = andamentoPrazo.data?.currentStates ?? [];
    const previsoesVencidas = estadosPrazo
      .filter((estado) => estado.status !== "concluida" && estado.forecastFinishDate != null && estado.forecastFinishDate < hoje)
      .map((estado) => diasEntre(estado.forecastFinishDate, hoje) ?? 0)
      .filter((d) => d > 0)
      .sort((a, b) => b - a);
    const maiorAtraso = previsoesVencidas[0];

    const resumo = montarResumo({
      hoje,
      inicio: agregadoDaObra?.inicio ?? null,
      fim: agregadoDaObra?.fim ?? null,
      fisico: {
        real: agregadoDaObra?.avancoFisico ?? 0,
        planejado: agregadoDaObra?.avancoPlanejado ?? 0,
      },
      status: {
        total: agregadoDaObra?.totalAtividades ?? 0,
        concluidas: agregadoDaObra?.contagemPorStatus.Concluido ?? 0,
        emAndamento: agregadoDaObra?.contagemPorStatus["Em andamento"] ?? 0,
        atrasadas: andamentoPrazo.data?.overdueCount ?? 0,
        naoIniciadas: agregadoDaObra?.contagemPorStatus["Nao iniciado"] ?? 0,
      },
      valor: { total, distribuido, executado },
      alertas: {
        atrasadas: andamentoPrazo.data == null ? undefined : andamentoPrazo.data.overdueCount,
        maiorAtrasoDias: maiorAtraso ?? null,
        semQuantidade: agregadoDaObra?.linhasSemQuantidade ?? 0,
        foraDoPlano,
        bloqueadas: lookahead.data?.totalBloqueadas ?? 0,
        valorSemAtividade: custo.valorSemDestino,
        ppc: lookahead.data?.ppcCorrente ?? null,
        atrasoBaselineDias: baseline.data?.resumo?.atrasoNoFim ?? null,
        // Previsão pelos relatos contra o plano calculado: é o número que diz se
        // a obra em execução vai fechar depois do combinado.
        previsaoAtrasoDias: (() => {
          const previsto = previsaoPrazo.data?.available ? previsaoPrazo.data.forecastFinishDate : null;
          const planejado = previsaoPrazo.data?.plannedFinishDate ?? null;
          if (!previsto || !planejado) return null;
          const dias = diasEntre(planejado, previsto);
          return dias != null && Number.isFinite(dias) && dias > 0 ? dias : null;
        })(),
        // Desvio físico só entra quando há medição: sem produção confirmada o
        // "atraso" seria leitura de dado ausente como zero.
        desvioFisicoPontos: integridade.prontidao.fisico === "disponivel"
          ? (agregadoDaObra?.desvio ?? null) != null ? (agregadoDaObra!.desvio! * 100) : null
          : null,
      },
    });

    return {
      resumo,
      integridade,
      simulacaoQa,
      avancoFinanceiro: avancoPorValor,
      valorSemDestino: custo.valorSemDestino,
      ultimos: [...lancamentos]
        .sort((a, b) => isoDoValor(b.productionDate).localeCompare(isoDoValor(a.productionDate)))
        .slice(0, 5),
      semana: selecionarSemanaDashboard(lookahead.data?.semanas ?? []),
    };
  }, [agregadoDaObra, andamentoPrazo.data, baseline.data, codigosExemplo, hoje, linhasDaObra, lookahead.data, orcamento.data, plano.data, producao.data]);

  const aindaCarregando = carregandoGrade || !agregado || estadoAtividades === "carregando";

  if (erroGrade && !agregado) {
    return (
      <div className="pd">
        <div className="pd-cabecalho">
          <div>
            <p className="pd-sobretitulo">Painel da obra</p>
            <h2 className="pd-titulo">{nomeObra ?? "Obra"}</h2>
            <p className="pd-sub">Não foi possível consultar o cronograma.</p>
          </div>
        </div>
        <div className="pd-vazio" role="alert">
          <strong>Os indicadores não estão disponíveis.</strong>
          <p>O cronograma não respondeu. Tente novamente; nenhum dado foi alterado.</p>
          {tentarNovamenteGrade && <button type="button" className="pd-botao" onClick={tentarNovamenteGrade}>Tentar novamente</button>}
        </div>
      </div>
    );
  }

  if (estadoAtividades === "erro") {
    return (
      <div className="pd">
        <div className="pd-cabecalho">
          <div>
            <p className="pd-sobretitulo">Painel da obra</p>
            <h2 className="pd-titulo">{nomeObra ?? "Obra"}</h2>
            <p className="pd-sub">Não foi possível consultar as atividades do plano.</p>
          </div>
        </div>
        <div className="pd-vazio" role="alert">
          <strong>Os indicadores não estão disponíveis.</strong>
          <p>A consulta do plano falhou. Tente novamente; nenhum dado foi alterado.</p>
          <button type="button" className="pd-botao" onClick={() => void plano.refetch()}>Tentar novamente</button>
        </div>
      </div>
    );
  }

  if (aindaCarregando) {
    return (
      <div className="pd">
        <div className="pd-cabecalho">
          <div>
            <p className="pd-sobretitulo">Painel da obra</p>
            <h2 className="pd-titulo">{nomeObra ?? "Carregando obra…"}</h2>
            <p className="pd-sub">Lendo cronograma e produção…</p>
          </div>
        </div>
        <EstadoCarregando
          rotulo="Carregando o painel da obra…"
          detalhe="Avanço, prazo, valor e compromissos aparecem quando o cronograma chegar."
          linhas={5}
        />
      </div>
    );
  }

  if (estadoAtividades === "sem-atividades") {
    return (
      <div className="pd">
        <div className="pd-cabecalho">
          <div>
            <p className="pd-sobretitulo">Painel da obra</p>
            <h2 className="pd-titulo">{nomeObra ?? "Obra"}</h2>
            <p className="pd-sub">Ainda não há atividades planejadas.</p>
          </div>
        </div>
        <div className="pd-vazio">
          <strong>O painel nasce da EAP.</strong>
          <p>
            Monte a estrutura analítica e detalhe as atividades. Registre uma duração fundamentada
            ou, quando aplicável, estime-a com quantidade e produtividade válida. O painel mostra
            avanço, prazo, valor, compromissos e alertas a partir do plano.
          </p>
          <div className="pd-vazio-acoes">
            <button type="button" className="pd-botao" onClick={() => abrirAba("eap")}>
              Abrir a EAP
            </button>
            <button type="button" className="pd-botao pd-botao-fraco" onClick={() => abrirAba("atividades")}>
              Abrir atividades
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (estadoAtividades === "sem-grade") {
    return (
      <div className="pd">
        <div className="pd-cabecalho">
          <div>
            <p className="pd-sobretitulo">Painel da obra</p>
            <h2 className="pd-titulo">{nomeObra ?? "Obra"}</h2>
            <p className="pd-sub">Há {atividades.length} atividade(s) no plano, mas nenhuma aparece na grade do cronograma.</p>
          </div>
        </div>
        <div className="pd-vazio" role="alert">
          <strong>O painel ainda não consegue calcular os indicadores.</strong>
          <p>Confira os vínculos das atividades com a EAP, as datas e durações, e se o CPM foi calculado. As atividades continuam no plano; a grade vazia não significa que a obra esteja sem atividades.</p>
          <div className="pd-vazio-acoes">
            <button type="button" className="pd-botao" onClick={() => abrirAba("atividades")}>Conferir atividades</button>
            <button type="button" className="pd-botao pd-botao-fraco" onClick={() => abrirAba("cpm")}>Conferir CPM</button>
          </div>
        </div>
      </div>
    );
  }

  const { resumo, integridade, simulacaoQa, valorSemDestino, ultimos, semana } = dados;
  const { prazo, fisico, valor, status, selo, alertas } = resumo;
  const prazoConfianca = avaliarPrazoDashboard({
    fim: prazo.fim,
    eapApproved: plano.data?.eapApproved === true,
    atividades,
  });

  // Coerência: só entra quando há item que IMPEDE execução e valor em risco.
  const alertaDeOrcamento: AlertaDoPainel | null = (() => {
    const analise = coerencia.data;
    if (!analise) return null;
    const impedem = (analise.issues ?? []).filter((i) => i.severity === "error");
    const emRisco = Number(analise.resumo?.valorEmRisco ?? 0);
    if (impedem.length === 0 || !(emRisco > 0)) return null;
    const participacao = valor.total > 0 ? emRisco / valor.total : 0;
    return {
      id: "orcamento-incoerente",
      nivel: "critico",
      titulo: `${impedem.length} item(ns) do orçamento impedem execução`,
      detalhe: `${brl(emRisco)} (${pct(participacao)} do orçamento) com composição incompatível com a atividade — o avanço planejado pode estar inflado por eles.`,
      aba: "financeiro",
      acao: "Ver no orçamento",
    };
  })();

  // Cobertura incompleta não invalida automaticamente o plano: há atividades
  // deliberadamente sem custo (por exemplo, licenças ou marcos). Mas, com um
  // orçamento aprovado, a ausência de vínculo precisa ficar visível para não
  // apresentar um controle financeiro parcial como se fosse integral.
  const alertaCoberturaOrcamentaria: AlertaDoPainel | null = (() => {
    if (!orcamento.data?.versions?.some((version) => version.status === "aprovado")) return null;
    const semItem = atividades.filter((atividade) => atividade.budgetItemId == null);
    if (semItem.length === 0) return null;
    return {
      id: "orcamento-cobertura-incompleta",
      nivel: "atencao",
      titulo: `${semItem.length} atividade(s) sem item de orçamento vinculado`,
      detalhe: "O orçamento aprovado não cobre todo o plano atual. Valide se são marcos sem custo ou se faltam quantitativos e preços antes de usar o avanço financeiro.",
      aba: "financeiro",
      acao: "Revisar cobertura",
    };
  })();

  const alertaOrcamentoDidatico: AlertaDoPainel | null = (() => {
    const itens = orcamento.data?.items ?? [];
    const aprovado = orcamento.data?.versions?.some((version) => version.status === "aprovado");
    if (!aprovado || itens.length === 0) return null;
    const didatico = itens.filter((item) => /didatic|rateio uniforme/i.test(String(item.source ?? "")));
    if (didatico.length === 0) return null;
    const cobertura = didatico.length === itens.length ? "Todos os itens" : `${didatico.length} de ${itens.length} itens`;
    return {
      id: "orcamento-didatico",
      nivel: "atencao",
      titulo: didatico.length === itens.length ? "Orçamento aprovado é apenas didático" : "Orçamento com itens didáticos",
      detalhe: `${cobertura} usam rateio ou fonte didática. Substitua-os por composições de catálogo oficial antes de controlar custo real ou valor agregado.`,
      aba: "financeiro",
      acao: "Revisar orçamento",
    };
  })();

  // CPM desatualizado: resultado derivado ausente (earlyStart/earlyFinish
  // limpos pela edição da rede). Comparar `cpmCalculatedAt` com `updatedAt`
  // acusava a obra inteira depois de cada lançamento de produção, porque o
  // trigger de updated_at carimba qualquer gravação.
  const alertaCpmDesatualizado: AlertaDoPainel | null = (() => {
    const comCpm = atividades.filter((a) => a.cpmCalculatedAt);
    if (comCpm.length === 0) return null;
    const desatualizadas = comCpm.filter(cpmResultadoAusente);
    if (desatualizadas.length === 0) return null;
    return {
      id: "cpm-desatualizado",
      nivel: "atencao",
      titulo: `${desatualizadas.length} atividade(s) com CPM desatualizado`,
      detalhe: "Recalcule o CPM antes de confiar nos prazos e no caminho crítico.",
      aba: "cpm",
      acao: "Recalcular CPM",
    };
  })();

  const alertasVisiveis = [...(alertaDeOrcamento ? [alertaDeOrcamento] : []), ...(alertaCoberturaOrcamentaria ? [alertaCoberturaOrcamentaria] : []), ...(alertaOrcamentoDidatico ? [alertaOrcamentoDidatico] : []), ...(alertaCpmDesatualizado ? [alertaCpmDesatualizado] : []), ...alertas].slice(0, 6);
  // Campos que chegam do backend, sem mutações. Zero só quando a fonte confirmou zero.
  const carregandoComplementos = plano.isPending || orcamento.isPending || producao.isPending || lookahead.isPending || andamentoPrazo.isPending || baseline.isPending || coerencia.isPending;
  const erroComplementos = plano.isError || orcamento.isError || producao.isError || lookahead.isError || andamentoPrazo.isError || baseline.isError || coerencia.isError;

  const prazoOperacional = {
    fimPrevisto: prazoConfianca.confiavel ? isoDoValor(prazo.fim) || null : null,
    motivo: prazoConfianca.motivo,
    variacaoBaseline: baseline.data?.resumo?.atrasoNoFim ?? null,
    criticas: atividadesOperacionais.filter(a => Number(a.critical) === 1).length,
    atrasadas: andamentoPrazo.data?.overdueCount ?? null,
    proximas: lookahead.data?.available ? (semana?.atividades.length ?? 0) : null,
    bloqueadas: andamentoPrazo.data?.statusCounts.bloqueada ?? null,
    emAndamento: andamentoPrazo.data?.statusCounts.em_andamento ?? null,
    concluidas: andamentoPrazo.data?.statusCounts.concluida ?? null,
    naoIniciadas: andamentoPrazo.data?.statusCounts.nao_iniciada ?? null,
    semAtualizacao: andamentoPrazo.data?.activitiesWithoutUpdate ?? null,
    totalAtividades: andamentoPrazo.data?.totalActivities ?? atividadesOperacionais.length,
    dataUltimaPosicao: andamentoPrazo.data?.lastPositionDate ?? null,
  };
  const roteiroReadiness = {
    eapApproved: Boolean(plano.data?.hasApprovedEap),
    activityCount: atividadesOperacionais.length,
    durationsComplete: atividadesOperacionais.length > 0 && atividadesOperacionais.every(activity => Number(activity.durationDays) > 0),
    networkValid: Boolean(plano.data?.networkValidation?.valid),
    plannedStartDefined: Boolean(inicioObra),
    cpmCurrent: atividadesOperacionais.length > 0 && atividadesOperacionais.every(activity =>
      activity.cpmCalculatedAt != null && activity.updatedAt != null &&
      new Date(activity.cpmCalculatedAt).getTime() >= new Date(activity.updatedAt).getTime()
    ),
    baselineActive: Boolean(plano.data?.baselines.some(item => item.status === "ativa")),
    totalActivities: atividadesOperacionais.length,
    activitiesWithUpdate: andamentoPrazo.data?.activitiesWithUpdate ?? 0,
  };
  const roteiroForecast = {
    loading: previsaoPrazo.isPending,
    available: previsaoPrazo.data?.available ?? false,
    plannedFinishDate: previsaoPrazo.data?.plannedFinishDate ?? null,
    forecastFinishDate: previsaoPrazo.data?.forecastFinishDate ?? null,
    activitiesWithUpdate: previsaoPrazo.data?.activitiesWithUpdate ?? 0,
    totalActivities: previsaoPrazo.data?.totalActivities ?? atividadesOperacionais.length,
    outOfSequenceActivityIds: previsaoPrazo.data?.outOfSequenceActivityIds ?? [],
    warnings: previsaoPrazo.data?.warnings ?? [],
    unavailableReason: previsaoPrazo.isError
      ? "Não foi possível consultar a previsão de prazo. Atualize a Dashboard e tente novamente."
      : previsaoPrazo.data?.unavailableReason ?? null,
  };

  return (
    <ControlTowerDashboard
      projetoId={projetoId}
      nomeObra={nomeObra ?? "Obra"}
      codigosExemplo={codigosExemplo}
      prontidao={integridade.prontidao}
      prontidaoPesos={prontidaoPesos}
      simulacaoQa={simulacaoQa}
      hoje={hoje}
      resumo={resumo}
      prazoConfianca={prazoConfianca}
      prazoOperacional={prazoOperacional}
      roteiroReadiness={roteiroReadiness}
      roteiroForecast={roteiroForecast}
      alertas={alertasVisiveis}
      valorSemDestino={valorSemDestino}
      semana={semana ? {
        numero: semana.numero,
        inicio: semana.inicio,
        fim: semana.fim,
        situacao: semana.situacao,
        bloqueadas: semana.bloqueadas,
        ppc: semana.ppc,
        pendentes: semana.pendentes,
        compromissos: semana.compromissos.length,
        atividades: semana.atividades.map(a => ({
          id: a.id, wbsCode: a.wbsCode, name: a.name,
          startIso: a.startIso, finishIso: a.finishIso,
          openConstraints: a.openConstraints,
        })),
      } : undefined}
      ultimos={ultimos.map(l => ({
        id: l.id,
        data: isoDoValor(l.productionDate),
        codigo: l.codigoEap ?? "—",
        atividade: l.atividadeNome ?? "Atividade fora do plano",
        quantidade: Number(l.quantity ?? 0),
      unidade: l.measurementUnit ?? "",
      unidadePlanejada: l.unidadePlanejada ?? l.unidade ?? null,
      unidadeCompativel: l.unidadeCompativel,
      situacao: l.unidadeCompativel === false
        ? l.unidadePlanejada ? `unidade divergente (plano ${l.unidadePlanejada})` : "unidade planejada ausente"
        : l.status === "confirmada"
          ? l.vinculo && l.vinculo !== "atual" ? "fora do plano" : "confirmada"
          : "rascunho",
      }))}
      ppc={semana?.ppc ?? null}
      ppcMedio={lookahead.data?.ppcMedio ?? null}
      bloqueadas={semana?.bloqueadas ?? null}
      compromissosPendentes={semana?.pendentes ?? null}
      carregandoComplementos={carregandoComplementos}
      erroComplementos={erroComplementos}
      orcamentoEstado={orcamento.isError ? "erro" : orcamento.isPending ? "pendente" : "ok"}
      producaoEstado={producao.isError ? "erro" : producao.isPending ? "pendente" : "ok"}
      semanaEstado={lookahead.isError ? "erro" : lookahead.isPending ? "pendente" : "ok"}
      abrirAba={abrirAba}
    />
  );
}

export default PainelDoCronograma;
