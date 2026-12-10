import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { saldoDoServico, servicoEsgotado } from "@shared/registro-quantidade";
import { ClipboardCheck, Sunrise } from "lucide-react";

/**
 * REGISTRO DO DIA — duas perguntas para o mestre de obras.
 *
 * "Quanto executou hoje?" e "como está o serviço?" viram um registro só, que
 * grava apontamento confirmado e relato de prazo juntos. O formulário longo
 * (com início real, duração restante, evidência) continua no inspetor da
 * atividade, para quem está analisando o cronograma.
 */

const hojeLocal = () => {
  const agora = new Date();
  return new Date(agora.getTime() - agora.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

const dataBr = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "—";

const formatarQuantidade = (valor: number) =>
  valor.toLocaleString("pt-BR", { maximumFractionDigits: 3 });

const ESTADOS = [
  { valor: "em_andamento", rotulo: "Em andamento", dica: "Precisa da previsão de término" },
  { valor: "concluida", rotulo: "Concluí", dica: "Fecha o serviço no dia do registro" },
  { valor: "bloqueada", rotulo: "Parado", dica: "Precisa do motivo" },
  { valor: "nao_iniciada", rotulo: "Não começou", dica: "Só registra o estado" },
] as const;

const MOTIVOS = [
  ["material", "Falta material"],
  ["mao_de_obra", "Falta mão de obra"],
  ["equipamento", "Equipamento"],
  ["projeto", "Projeto/detalhe"],
  ["permissao", "Permissão/liberacão"],
  ["clima", "Clima"],
  ["cliente", "Cliente"],
  ["fornecedor", "Fornecedor"],
  ["retrabalho", "Retrabalho"],
  ["frente_trabalho", "Frente não liberada"],
  ["seguranca", "Segurança"],
  ["outro", "Outro"],
] as const;

export function RegistroDoDia({ projetoId }: { projetoId: number }) {
  const utils = trpc.useUtils();
  const hoje = hojeLocal();
  const [data, setData] = useState(hoje);
  const [atividadeId, setAtividadeId] = useState<number | null>(null);
  const [equipeId, setEquipeId] = useState<number | null>(null);
  const [quantidade, setQuantidade] = useState("");
  const [estado, setEstado] = useState<(typeof ESTADOS)[number]["valor"] | "">("");
  const [previsao, setPrevisao] = useState("");
  const [motivo, setMotivo] = useState<string>("");
  const [observacao, setObservacao] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const plano = trpc.planning.list.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const equipes = trpc.production.teams.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  // Saldo por serviço: sem isso a lista oferecia atividade já medida por
  // completo e a recusa ("passa do que falta") só aparecia depois de enviar.
  const lancamentos = trpc.production.entries.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const situacao = trpc.planning.activityScheduleStatusSummary.useQuery(
    { projectId: projetoId, asOf: hoje },
    { enabled: projetoId > 0 },
  );

  const registrar = trpc.production.registrarDia.useMutation({
    onSuccess: async resultado => {
      const partes: string[] = [];
      if (resultado.lancamentoId != null) partes.push("produção registrada");
      if (resultado.relatoId != null) partes.push("relato de prazo registrado");
      setFeedback(partes.length ? `${partes.join(" e ")}.` : "Registro gravado.");
      setQuantidade("");
      setObservacao("");
      setMotivo("");
      setPrevisao("");
      await Promise.all([
        utils.production.entries.invalidate({ projectId: projetoId }),
        utils.production.porEquipe.invalidate({ projectId: projetoId }),
        utils.planning.list.invalidate({ projectId: projetoId }),
        utils.planning.grade.invalidate({ projectId: projetoId }),
        utils.planning.readiness.invalidate({ projectId: projetoId }),
        utils.planning.activityScheduleStatusSummary.invalidate({ projectId: projetoId, asOf: hoje }),
        utils.planning.activityScheduleForecast.invalidate({ projectId: projetoId, asOf: hoje }),
      ]);
    },
    onError: erro => setFeedback(erro.message),
  });

  const atividades = useMemo(() => {
    const todas = (plano.data?.activities ?? []).filter(a => Number(a.exemplo ?? 0) !== 1);
    const relatoPorAtividade = new Map(
      (situacao.data?.currentStates ?? []).map(estado => [estado.activityId, estado]),
    );
    // Mesma régua do servidor: somam-se os lançamentos CONFIRMADOS e não-exemplo
    // da própria atividade. Filtrar por código da EAP aqui faria a tela acusar
    // saldo zero num serviço que o servidor ainda aceitaria.
    const executadoPorAtividade = new Map<number, number>();
    for (const lancamento of lancamentos.data ?? []) {
      if (lancamento.status !== "confirmada") continue;
      if (Number(lancamento.exemplo ?? 0) === 1) continue;
      const chave = Number(lancamento.activityId);
      executadoPorAtividade.set(chave, (executadoPorAtividade.get(chave) ?? 0) + Number(lancamento.quantity));
    }
    return todas
      .map(a => {
        const planejado = a.plannedQuantity == null ? null : Number(a.plannedQuantity);
        const executado = executadoPorAtividade.get(a.id) ?? 0;
        const saldo = saldoDoServico({ planejada: planejado, executada: executado });
        return {
          id: a.id,
          codigo: a.wbsCode ?? "",
          nome: a.name,
          unidade: a.unit ?? "",
          planejado,
          executado,
          saldo,
          esgotado: servicoEsgotado({ planejada: planejado, executada: executado }),
          relato: relatoPorAtividade.get(a.id) ?? null,
        };
      })
      .sort((a, b) => a.codigo.localeCompare(b.codigo));
  }, [plano.data, situacao.data, lancamentos.data]);

  const selecionada = atividades.find(a => a.id === atividadeId) ?? null;
  const semUnidade = Boolean(selecionada && !selecionada.unidade.trim());
  const esgotada = Boolean(selecionada?.esgotado && quantidade.trim() !== "");
  const pendentes = atividades.filter(a => a.relato == null).length;
  const disponiveis = atividades.filter(a => !a.esgotado).length;
  // Erro derivado da data corrente: aparece ao digitar data futura e some
  // sozinho quando a data é corrigida, sem precisar enviar.
  const erroDataFutura = data > hoje;
  const podeEnviar = Boolean(
    selecionada
    && !semUnidade
    && !esgotada
    && !erroDataFutura
    && !registrar.isPending
    && (quantidade.trim() !== "" || estado !== "")
    && (estado !== "em_andamento" || previsao !== "")
    && (estado !== "bloqueada" || motivo !== ""),
  );

  return (
    <section className="ct-card rdd" aria-labelledby="rdd-titulo" data-testid="registro-do-dia">
      <header className="rdd-head">
        <div>
          <span className="ct-overline"><Sunrise size={13} aria-hidden="true" /> ROTINA DO CANTEIRO</span>
          <h3 id="rdd-titulo">Registrar o dia</h3>
          <p>
            Duas perguntas: quanto executou e como está o serviço. O apontamento entra confirmado
            e o relato alimenta a previsão de término e o PPC. {pendentes > 0
              ? `${pendentes} atividade(s) ainda sem relato.`
              : "Todas as atividades já têm relato."}
          </p>
        </div>
      </header>

      <div className="rdd-form">
        <label className="rdd-campo">
          <span>Dia</span>
          {/* Mexer no formulário apaga o erro anterior: a recusa de data futura ficava
              na tela depois de a data ser corrigida. */}
          <input type="date" value={data} max={hoje} onChange={evento => { setData(evento.target.value); setFeedback(null); }} />
        </label>

        {erroDataFutura && (
            <p className="rdd-feedback rdd-feedback-erro" role="alert">
      A data não pode ser futura.
            </p>
            )}
            <label className="rdd-campo rdd-campo-atividade">
          <span>Serviço</span>
          <select
            value={atividadeId ?? ""}
            onChange={evento => {
              const id = Number(evento.target.value) || null;
              setAtividadeId(id);
              setFeedback(null);
              const atividade = atividades.find(a => a.id === id);
              const previsto = atividade?.relato?.forecastFinishDate;
              setPrevisao(previsto ? String(previsto).slice(0, 10) : "");
            }}
          >
            <option value="">Escolha o serviço…</option>
            {atividades.map(a => (
              <option key={a.id} value={a.id}>
                {a.codigo} — {a.nome}{a.relato ? ` (${a.relato.status.replace("_", " ")})` : " (sem relato)"}
                {a.esgotado
                  ? " · esgotado"
                  : a.saldo != null ? ` · falta ${formatarQuantidade(a.saldo)} ${a.unidade}` : ""}
              </option>
            ))}
          </select>
          <small>
            {disponiveis} de {atividades.length} serviço(s) com saldo para medir.
            {atividades.length > disponiveis
              ? " Os esgotados continuam na lista para registrar prazo — quantidade, não: o serviço já está medido por completo."
              : ""}
          </small>
        </label>

        <label className="rdd-campo">
          <span>Equipe que executou</span>
          {/* Quem executou é opcional: o apontamento vale sem equipe. Mas é a
              equipe que fecha pacote com os funcionários e mostra quem está
              livre — por isso a lista fica aqui, no dia, e não numa tela de
              cadastro que ninguém abre. */}
          <select
            value={equipeId ?? ""}
            onChange={evento => { setEquipeId(Number(evento.target.value) || null); setFeedback(null); }}
          >
            <option value="">Não informar</option>
            {(equipes.data ?? []).map(equipe => (
              <option key={equipe.id} value={equipe.id}>
                {equipe.name} · {equipe.trade}{equipe.memberCount > 0 ? ` (${equipe.memberCount})` : ""}
              </option>
            ))}
          </select>
          {(equipes.data ?? []).length === 0 && (
            <small>Nenhuma equipe cadastrada — cadastre na aba CONTROLE para fechar pacote por equipe.</small>
          )}
        </label>

        <label className="rdd-campo">
          <span>Quanto executou hoje?{selecionada?.unidade ? ` (${selecionada.unidade})` : ""}</span>
          <input
            value={quantidade}
            onChange={evento => { setQuantidade(evento.target.value); setFeedback(null); }}
            placeholder="0"
            inputMode="decimal"
            aria-label="Quantidade executada hoje"
            aria-invalid={esgotada}
          />
          {selecionada?.planejado != null && (
            <small>
              Planejado no serviço: {formatarQuantidade(selecionada.planejado)} {selecionada.unidade}
              {" · "}executado: {formatarQuantidade(selecionada.executado)}
              {selecionada.saldo != null ? ` · falta: ${formatarQuantidade(selecionada.saldo)}` : ""}
            </small>
          )}
          {/* A recusa existia, mas só depois de enviar. Aqui ela aparece antes. */}
          {selecionada?.esgotado && (
            <small className="rdd-esgotado">
              Serviço medido por completo: não aceita mais quantidade. Corrija a quantidade planejada
              na aba ATIVIDADES se o serviço cresceu. Prazo e estado continuam registráveis.
            </small>
          )}
        </label>

        <fieldset className="rdd-estado">
          <legend>Como está o serviço?</legend>
          <div className="rdd-estado-linha">
            {ESTADOS.map(opcao => (
              <button
                key={opcao.valor}
                type="button"
                className={`rdd-pill${estado === opcao.valor ? " ativo" : ""}`}
                title={opcao.dica}
                onClick={() => { setEstado(estado === opcao.valor ? "" : opcao.valor); setFeedback(null); }}
              >
                {opcao.rotulo}
              </button>
            ))}
          </div>
        </fieldset>

        {estado === "em_andamento" && (
          <label className="rdd-campo">
            <span>Previsão para terminar</span>
            <input
              type="date"
              value={previsao}
              min={data}
              onChange={evento => { setPrevisao(evento.target.value); setFeedback(null); }}
            />
          </label>
        )}

        {estado === "bloqueada" && (
          <label className="rdd-campo">
            <span>Motivo da parada</span>
            <select value={motivo} onChange={evento => { setMotivo(evento.target.value); setFeedback(null); }}>
              <option value="">Escolha o motivo…</option>
              {MOTIVOS.map(([valor, rotulo]) => <option key={valor} value={rotulo}>{rotulo}</option>)}
            </select>
          </label>
        )}

        <label className="rdd-campo rdd-campo-obs">
          <span>Observação</span>
          <input
            value={observacao}
            onChange={evento => setObservacao(evento.target.value)}
            placeholder="opcional — o que a equipe relatou"
          />
        </label>

        <button
          type="button"
          className="eap-btn rdd-enviar"
          disabled={!podeEnviar}
          onClick={() => {
            if (!selecionada) return;
            registrar.mutate({
              projectId: projetoId,
              activityId: selecionada.id,
              data,
              quantidade: quantidade.trim() ? Number(quantidade.replace(",", ".")) : null,
              unidade: selecionada.unidade || null,
              status: estado || null,
              previsaoTermino: estado === "em_andamento" ? previsao || null : null,
              motivoBloqueio: estado === "bloqueada" ? motivo || null : null,
              observacao: observacao.trim() || null,
              equipeId,
            });
          }}
        >
          <ClipboardCheck size={14} aria-hidden="true" />
          {registrar.isPending ? "Registrando…" : "Registrar o dia"}
        </button>
      </div>

      {semUnidade && (
        <p className="rdd-feedback rdd-feedback-erro" role="alert">
          <strong>Atividade sem unidade planejada.</strong> Registre quantidade exigiria unidade:
          abra ATIVIDADES, informe unidade e quantidade da atividade e volte aqui.
        </p>
      )}
      {feedback && <p className="rdd-feedback" role="status">{feedback}</p>}

      {selecionada?.relato && (
        <p className="rdd-nota">
          Último relato deste serviço: <strong>{selecionada.relato.status.replace("_", " ")}</strong>
          {selecionada.relato.forecastFinishDate ? ` · previsão ${dataBr(selecionada.relato.forecastFinishDate)}` : ""}
          {selecionada.relato.blockerReason ? ` · ${selecionada.relato.blockerReason}` : ""}
        </p>
      )}
    </section>
  );
}
