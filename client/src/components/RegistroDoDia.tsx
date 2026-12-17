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

type OperacaoGuardada = { id: string; assinatura: string };

const chaveOperacao = (projetoId: number, atividadeId: number | null, data: string) =>
  `arq:operacao-dia:${projetoId}:${atividadeId ?? "nenhuma"}:${data}`;

function lerOperacao(chave: string): OperacaoGuardada | null {
  try {
    const bruto = sessionStorage.getItem(chave);
    if (!bruto) return null;
    const valor = JSON.parse(bruto) as Partial<OperacaoGuardada>;
    if (typeof valor.id === "string" && typeof valor.assinatura === "string") return valor as OperacaoGuardada;
  } catch {
    // sessionStorage indisponível (modo privado, cookie bloqueado): segue sem memória.
  }
  return null;
}

function gravarOperacao(chave: string, operacao: OperacaoGuardada) {
  try {
    sessionStorage.setItem(chave, JSON.stringify(operacao));
  } catch {
    // Não bloqueia o registro; o retry pode gerar nova chave.
  }
}

function limparOperacao(chave: string) {
  try {
    sessionStorage.removeItem(chave);
  } catch {
    // ignorar
  }
}

function assinaturaRegistroCliente(dados: {
  projectId: number;
  activityId: number;
  data: string;
  quantidade: number | null;
  unidade: string | null;
  status: string | null;
  previsaoTermino: string | null;
  motivoBloqueio: string | null;
  observacao: string | null;
  equipeId: number | null;
}): string {
  return JSON.stringify({
    projectId: dados.projectId,
    activityId: dados.activityId,
    data: dados.data,
    quantidade: dados.quantidade,
    unidade: dados.unidade,
    status: dados.status,
    previsaoTermino: dados.previsaoTermino,
    duracaoRestanteDias: null,
    motivoBloqueio: dados.motivoBloqueio,
    observacao: dados.observacao,
    equipeId: dados.equipeId,
  });
}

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

  /** Item do livro-razão como a tela o recebe — usado na linha provisória. */
  type LancamentoDaLista = NonNullable<typeof lancamentos.data>[number];

  const registrar = trpc.production.registrarDia.useMutation({
    /**
     * ATUALIZAÇÃO OTIMISTA: O NÚMERO NÃO ESPERA O SERVIDOR.
     *
     * A mutação leva ~8 s (recalcula avanço e progresso da obra) e o refetch do
     * livro-razão mais alguns. Nesse intervalo o KPI "Registrado hoje" e o
     * avanço ficavam no valor anterior — o mestre via "0 registros hoje" logo
     * depois de registrar e concluía que o lançamento não entrou.
     *
     * O otimismo é só de TELA: a linha provisória vive no cache com id negativo,
     * some se a mutação falhar (rollback) e é trocada pelo id real quando o
     * servidor responde. Nenhum número é gravado antes de o servidor aceitar.
     */
    onMutate: async entrada => {
      const atividade = atividades.find(a => a.id === entrada.activityId);
      const temProducao = entrada.quantidade != null && entrada.quantidade > 0;
      if (!atividade || !temProducao) return { anterior: undefined, provisorio: null };

      await utils.production.entries.cancel({ projectId: projetoId });
      const anterior = utils.production.entries.getData({ projectId: projetoId });
      const provisorio = {
        id: -Date.now(),
        projectId: projetoId,
        activityId: entrada.activityId,
        activityAtualId: entrada.activityId,
        productionDate: `${entrada.data}T00:00:00.000Z`,
        quantity: String(entrada.quantidade),
        measurementUnit: entrada.unidade ?? atividade.unidade,
        notes: entrada.observacao ?? null,
        status: "confirmada",
        exemplo: 0,
        teamId: entrada.equipeId ?? null,
        codigoEap: atividade.codigo,
        atividadeNome: atividade.nome,
        unidade: atividade.unidade,
        unidadePlanejada: atividade.unidade,
        unidadeCompativel: true,
        vinculo: "atual",
        provisorio: true,
      } as unknown as LancamentoDaLista;
      utils.production.entries.setData({ projectId: projetoId }, atual => [provisorio, ...(atual ?? [])]);
      return { anterior, provisorio };
    },
    onError: (erro, _entrada, contexto) => {
      // Falhou: a linha provisória sai e o cache volta a ser o do servidor.
      if (contexto?.anterior !== undefined) {
        utils.production.entries.setData({ projectId: projetoId }, contexto.anterior);
      } else {
        utils.production.entries.setData({ projectId: projetoId }, atual =>
          (atual ?? []).filter(item => item.id !== contexto?.provisorio?.id));
      }
      setFeedback(erro.message);
    },
    onSuccess: async (resultado, _entrada, contexto) => {
      // A linha provisória recebe o id REAL: assim o refetch seguinte substitui
      // a mesma linha em vez de somar uma segunda. Sem isso o KPI contava o
      // lançamento duas vezes durante os segundos do refetch.
      if (contexto?.provisorio && resultado.lancamentoId != null) {
        const idReal = resultado.lancamentoId;
        const idProvisorio = contexto.provisorio.id;
        utils.production.entries.setData({ projectId: projetoId }, atual =>
          (atual ?? []).map(item =>
            item.id === idProvisorio ? ({ ...item, id: idReal, provisorio: false } as LancamentoDaLista) : item));
      }
      limparOperacao(chaveOperacao(projetoId, _entrada.activityId, _entrada.data));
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
  // Duplicata óbvia: mesmo serviço, mesmo dia, mesma equipe e mesma quantidade
  // já lançada. Avisa, mas não trava: às vezes duas equipes com o mesmo nome e
  // a mesma rama executam a mesma rama no mesmo dia; quem sabe a obra é o
  // campo de equipe/frente, e ele está visível para conferir.
  const quantidadeDigitada = quantidade.trim() ? Number(quantidade.replace(",", ".")) : null;
  const duplicata = Boolean(
    selecionada
    && quantidadeDigitada != null
    && (lancamentos.data ?? []).some(lancamento => {
      if (lancamento.status !== "confirmada") return false;
      if (Number(lancamento.exemplo ?? 0) === 1) return false;
      if (Number(lancamento.id) < 0) return false;
      if (Number(lancamento.activityId) !== selecionada.id) return false;
      if (new Date(lancamento.productionDate).toISOString().slice(0, 10) !== data) return false;
      if ((lancamento.teamId ?? null) !== (equipeId ?? null)) return false;
      return Math.abs(Number(lancamento.quantity) - quantidadeDigitada) < 0.001;
    })
  );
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
            const quantidadeNumerica = quantidade.trim() ? Number(quantidade.replace(",", ".")) : null;
            const payload = {
              projectId: projetoId,
              activityId: selecionada.id,
              data,
              quantidade: quantidadeNumerica,
              unidade: selecionada.unidade || null,
              status: estado || null,
              previsaoTermino: estado === "em_andamento" ? previsao || null : null,
              motivoBloqueio: estado === "bloqueada" ? motivo || null : null,
              observacao: observacao.trim() || null,
              equipeId,
            };
            const assinatura = assinaturaRegistroCliente(payload);
            const chave = chaveOperacao(projetoId, selecionada.id, data);
            const guardada = lerOperacao(chave);
            const operationId =
              guardada && guardada.assinatura === assinatura
                ? guardada.id
                : (() => {
                    const nova: OperacaoGuardada = {
                      id:
                        globalThis.crypto?.randomUUID?.() ??
                        `${Date.now()}-${Math.random().toString(16).slice(2)}`,
                      assinatura,
                    };
                    gravarOperacao(chave, nova);
                    return nova.id;
                  })();
            registrar.mutate({ ...payload, operationId });
          }}
        >
          <ClipboardCheck size={14} aria-hidden="true" />
          {registrar.isPending ? "Registrando…" : "Registrar o dia"}
        </button>
        {duplicata && (
          <p className="rdd-feedback rdd-feedback-aviso" role="alert">
            Já existe um lançamento confirmado do mesmo serviço, dia e equipe com
            a mesma quantidade. Confira se não é duplicata antes de registrar.
          </p>
        )}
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
