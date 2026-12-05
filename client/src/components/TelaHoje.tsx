import { useMemo } from "react";
import { AlertTriangle, CalendarDays, CheckCircle2, Clock, Sun } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { calcularAvancoPonderadoDasAtividadesMedidas } from "./production-summary";
import { RegistroDoDia } from "./RegistroDoDia";
import { EstadoCarregando } from "./EstadoCarregando";

/**
 * A TELA DO DIA.
 *
 * O Ramon é o único usuário e entra aqui todo dia. O que ele precisa ver de
 * manhã é curto: o que está previsto para hoje, o que já foi feito hoje, o que
 * está parado — e o botão de registrar o dia sem sair da tela.
 *
 * O que NÃO entra aqui: orçamento, curva financeira, EAP, caminho crítico. Isso
 * é Planejar/Acompanhar. Uma tela que mostra tudo não mostra nada, e a rotina
 * diária tem pressa.
 *
 * Regra de dados: nada é recalculado neste componente. Datas vêm da grade
 * (motor do cronograma), status vêm do resumo de relatos, produção vem dos
 * lançamentos confirmados. Números "próprios" aqui divergiriam do Controle.
 */

const dataBr = (iso: string | null | undefined) =>
  iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "—";

const pctBr = (valor: number) =>
  `${valor.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/**
 * Dia civil de um lançamento.
 *
 * `productionDate` chega como `Date` (superjson revive o timestamp), e
 * `String(date).slice(0,10)` devolve "Sat Dec 05" — nunca casa com "2026-12-05".
 * Era por isso que a tela dizia "Registrado hoje: 0" logo depois de registrar.
 */
const diaDoLancamento = (valor: unknown): string => {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? "" : valor.toISOString().slice(0, 10);
  return String(valor ?? "").slice(0, 10);
};

const diaLongo = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    weekday: "long",
    day: "2-digit",
    month: "long",
  });

const ROTULO_DO_STATUS: Record<string, string> = {
  em_andamento: "em andamento",
  concluida: "concluída",
  bloqueada: "parada",
  nao_iniciada: "não começou",
};

export function TelaHoje({
  projetoId,
  hoje,
  abrirAba,
}: {
  projetoId: number;
  hoje: string;
  abrirAba: (aba: string) => void;
}) {
  const grade = trpc.planning.grade.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const plano = trpc.planning.list.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const producao = trpc.production.entries.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const situacao = trpc.planning.activityScheduleStatusSummary.useQuery(
    { projectId: projetoId, asOf: hoje },
    { enabled: projetoId > 0 }
  );
  const previsao = trpc.planning.activityScheduleForecast.useQuery(
    { projectId: projetoId, asOf: hoje },
    { enabled: projetoId > 0 }
  );
  const lookahead = trpc.planning.lookahead.useQuery({ projectId: projetoId, hoje }, { enabled: projetoId > 0 });

  const relatoPorAtividade = useMemo(
    () => new Map((situacao.data?.currentStates ?? []).map(estado => [estado.activityId, estado])),
    [situacao.data]
  );

  const linhas = grade.data?.linhas ?? [];

  /** Previsto para hoje: a janela planejada cobre o dia e o serviço não fechou. */
  const paraHoje = useMemo(
    () =>
      linhas
        .filter(linha => linha.inicio && linha.fim && linha.inicio <= hoje && linha.fim >= hoje)
        .filter(linha => (relatoPorAtividade.get(linha.activityId)?.status ?? "") !== "concluida")
        .sort((a, b) => a.codigo.localeCompare(b.codigo, "pt-BR", { numeric: true })),
    [linhas, hoje, relatoPorAtividade]
  );

  /** Parado: relato de bloqueio em aberto, com o motivo declarado. */
  const paradas = useMemo(
    () =>
      (situacao.data?.currentStates ?? [])
        .filter(estado => estado.status === "bloqueada")
        .map(estado => ({
          estado,
          linha: linhas.find(linha => linha.activityId === estado.activityId),
        }))
        .filter((item): item is { estado: typeof item.estado; linha: NonNullable<typeof item.linha> } => item.linha != null),
    [situacao.data, linhas]
  );

  /** Feito hoje: lançamento confirmado com a data do dia. */
  const feitosHoje = useMemo(
    () =>
      (producao.data ?? [])
        .filter(entrada => entrada.status === "confirmada")
        .filter(entrada => diaDoLancamento(entrada.productionDate) === hoje),
    [producao.data, hoje]
  );

  const avanco = useMemo(() => {
    const atividades = (plano.data?.activities ?? []).filter(atividade => Number(atividade.exemplo ?? 0) !== 1);
    const quantidadeConfirmada = new Map<number, number>();
    for (const entrada of producao.data ?? []) {
      if (entrada.status !== "confirmada") continue;
      if (entrada.unidadeCompativel !== true) continue;
      const id = entrada.activityAtualId ?? entrada.activityId;
      quantidadeConfirmada.set(id, (quantidadeConfirmada.get(id) ?? 0) + Number(entrada.quantity ?? 0));
    }
    return calcularAvancoPonderadoDasAtividadesMedidas(
      atividades.map(atividade => ({
        plannedQuantity: atividade.plannedQuantity,
        physicalWeight: atividade.physicalWeight,
        physicalWeightApprovedAt: atividade.physicalWeightApprovedAt,
        confirmedQuantity: quantidadeConfirmada.get(atividade.id) ?? 0,
      }))
    );
  }, [plano.data, producao.data]);

  const previsaoDisponivel = previsao.data?.available === true;
  const prazoPlanejado = previsao.data?.plannedFinishDate ?? null;
  const prazoPrevisto = previsaoDisponivel ? previsao.data?.forecastFinishDate ?? null : null;
  const ppc = lookahead.data?.ppcMedio ?? null;
  const semRelato = situacao.data?.activitiesWithoutUpdate ?? null;

  const carregando = grade.isPending || plano.isPending || producao.isPending || situacao.isPending;
  const erro = grade.isError || plano.isError || producao.isError || situacao.isError;

  if (carregando) {
    return (
      <div className="xl-painel">
        <EstadoCarregando
          rotulo="Lendo o dia da obra…"
          detalhe="Plano, relatos de campo e produção confirmada vêm de consultas separadas."
          linhas={4}
        />
      </div>
    );
  }

  if (erro) {
    return (
      <div className="xl-painel" role="alert">
        <div className="xl-painel-intro">
          <div>
            <span className="xl-painel-kicker">HOJE</span>
            <h2>Não foi possível ler o dia da obra</h2>
            <p>{grade.error?.message ?? plano.error?.message ?? producao.error?.message ?? situacao.error?.message}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="xl-painel hoje" data-testid="tela-hoje">
      <header className="hoje-head">
        <div>
          <span className="xl-painel-kicker"><Sun size={13} aria-hidden="true" /> HOJE</span>
          <h2>{diaLongo(hoje)}</h2>
          <p>
            O que é para hoje, o que já foi feito e o que está parado. Registrar o dia grava produção e relato de prazo
            juntos — e o PPC, a previsão e o avanço mudam na hora.
          </p>
        </div>
        <div className="hoje-kpis" aria-label="Resumo do dia">
          <div className={paraHoje.length > 0 ? "destaque" : ""}>
            <span>Para hoje</span>
            <strong>{paraHoje.length}</strong>
            <small>{paraHoje.length === 1 ? "serviço na janela" : "serviços na janela"}</small>
          </div>
          <div className={feitosHoje.length > 0 ? "bom" : ""}>
            <span>Registrado hoje</span>
            <strong>{feitosHoje.length}</strong>
            <small>{feitosHoje.length === 1 ? "apontamento" : "apontamentos"}</small>
          </div>
          <div className={paradas.length > 0 ? "ruim" : ""}>
            <span>Paradas</span>
            <strong>{paradas.length}</strong>
            <small>{paradas.length ? "com motivo declarado" : "nenhum serviço parado"}</small>
          </div>
          <div className={semRelato ? "alerta" : ""}>
            <span>Sem relato</span>
            <strong>{semRelato ?? "—"}</strong>
            <small>de {situacao.data?.totalActivities ?? linhas.length} atividades</small>
          </div>
        </div>
      </header>

      <section className="hoje-resumo" aria-label="Prazo, previsão, PPC e avanço">
        <div>
          <span>Prazo planejado</span>
          <strong>{prazoPlanejado ? dataBr(prazoPlanejado) : "—"}</strong>
          <small>{prazoPlanejado ? "CPM + calendário da obra" : "calcule o CPM para ver a data"}</small>
        </div>
        <div className={prazoPrevisto && prazoPlanejado && prazoPrevisto > prazoPlanejado ? "ruim" : ""}>
          <span>Previsão pelos relatos</span>
          <strong>{prazoPrevisto ? dataBr(prazoPrevisto) : "—"}</strong>
          <small>
            {previsaoDisponivel
              ? prazoPrevisto
                ? `${previsao.data?.activitiesWithUpdate ?? 0} atividade(s) com relato`
                : previsao.data?.unavailableReason ?? "sem relato suficiente"
              : previsao.data?.unavailableReason ?? "aguardando relatos"}
          </small>
        </div>
        <div className={ppc != null && ppc < 80 ? "alerta" : ppc != null ? "bom" : ""}>
          <span>PPC médio</span>
          <strong>{ppc == null ? "—" : pctBr(ppc)}</strong>
          <small>{lookahead.data?.ppcCorrente == null ? "semana corrente em aberto" : `semana corrente ${pctBr(lookahead.data.ppcCorrente)}`}</small>
        </div>
        <div className={avanco == null ? "" : "bom"}>
          <span>Avanço físico</span>
          <strong>{avanco == null ? "—" : pctBr(avanco)}</strong>
          <small>{avanco == null ? "exige peso físico aprovado em todas as atividades" : "pesos aprovados × produção confirmada"}</small>
        </div>
      </section>

      <section className="hoje-bloco" aria-labelledby="hoje-para-hoje">
        <div className="hoje-bloco-head">
          <strong id="hoje-para-hoje"><CalendarDays size={14} aria-hidden="true" /> O que é para hoje</strong>
          <button type="button" onClick={() => abrirAba("cronograma")}>Abrir cronograma</button>
        </div>
        {paraHoje.length === 0 ? (
          <p className="hoje-vazio">
            {linhas.length === 0
              ? "A obra ainda não tem atividades no cronograma. Comece pelo Planejar."
              : "Nenhum serviço com janela planejada para hoje. Confira a próxima semana no Acompanhar."}
          </p>
        ) : (
          <ul className="hoje-lista">
            {paraHoje.map(linha => {
              const relato = relatoPorAtividade.get(linha.activityId);
              return (
                <li key={linha.activityId}>
                  <span className="hoje-codigo">{linha.codigo}</span>
                  <span className="hoje-nome">{linha.atividade}</span>
                  <span className="hoje-meta">
                    {linha.quantidade == null ? "quantidade a levantar" : `${linha.quantidade} ${linha.unidade ?? ""}`.trim()}
                    {" · "}
                    {dataBr(linha.inicio)} → {dataBr(linha.fim)}
                  </span>
                  <span className={`hoje-status${relato?.status === "bloqueada" ? " ruim" : relato ? " bom" : ""}`}>
                    {relato ? ROTULO_DO_STATUS[relato.status] ?? relato.status : "sem relato"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {paradas.length > 0 && (
        <section className="hoje-bloco hoje-paradas" aria-labelledby="hoje-paradas">
          <div className="hoje-bloco-head">
            <strong id="hoje-paradas"><AlertTriangle size={14} aria-hidden="true" /> Parado agora</strong>
            <span>{paradas.length} serviço(s) com bloqueio declarado</span>
          </div>
          <ul className="hoje-lista">
            {paradas.map(({ estado, linha }) => (
              <li key={estado.activityId}>
                <span className="hoje-codigo">{linha.codigo}</span>
                <span className="hoje-nome">{linha.atividade}</span>
                <span className="hoje-meta">{estado.blockerReason || "motivo não informado"}</span>
                <span className="hoje-status ruim">{ROTULO_DO_STATUS.bloqueada}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="hoje-bloco" aria-labelledby="hoje-feito">
        <div className="hoje-bloco-head">
          <strong id="hoje-feito"><CheckCircle2 size={14} aria-hidden="true" /> Registrado hoje</strong>
          <button type="button" onClick={() => abrirAba("producao")}>Ver todos os lançamentos</button>
        </div>
        {feitosHoje.length === 0 ? (
          <p className="hoje-vazio"><Clock size={13} aria-hidden="true" /> Nada registrado hoje ainda. Use o formulário abaixo.</p>
        ) : (
          <ul className="hoje-lista">
            {feitosHoje.map(entrada => (
              <li key={entrada.id}>
                <span className="hoje-codigo">{entrada.codigoEap}</span>
                <span className="hoje-nome">{Number(entrada.quantity)} {entrada.measurementUnit}</span>
                <span className="hoje-meta">{entrada.vinculo === "atual" ? "no plano atual" : "plano anterior"}</span>
                <span className="hoje-status bom">confirmada</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <RegistroDoDia projetoId={projetoId} />
    </div>
  );
}
