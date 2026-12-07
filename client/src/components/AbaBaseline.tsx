import { Camera, CheckCircle2, LockKeyhole, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { revalidarPlanejamentoDaObra } from "@/lib/revalidar-planejamento";
import { selectOperationalPlanning } from "@shared/operational-planning";
import { cpmResultadoAusente } from "@shared/posicao-no-plano";
import { PainelDesviosBaseline } from "./PainelDesviosBaseline";
import { ReadinessGate } from "./ReadinessGate";

type Props = { projetoId: number };

export function AbaBaseline({ projetoId }: Props) {
  const utils = trpc.useUtils();
  const plano = trpc.planning.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const [nome, setNome] = useState(""); const [motivo, setMotivo] = useState(""); // #7 motivo próprio da baseline
  const [mensagem, setMensagem] = useState<string | null>(null);

  const capturar = trpc.planning.captureBaseline.useMutation({
    onSuccess: async result => {
      setMensagem(`Baseline de prazo "${nome.trim()}" criada com ${result.activityCount} atividade(s). ${(result.avisosOrcamento ?? []).join(" ")}`);
      setNome(""); setMotivo("");
      await revalidarPlanejamentoDaObra(utils, projetoId);
      await utils.planning.compararComBaseline.invalidate({ projectId: projetoId });
    },
    onError: error => setMensagem(error.message),
  });

  // Recalcular aqui, e não "volte à etapa CPM", porque o gate desta tela é o
  // único lugar onde o engenheiro descobre que o CPM está velho. Mandar navegar
  // para outra aba para apertar um botão é onde a tarefa morre.
  const recalcular = trpc.planning.calculateCpm.useMutation({
    onSuccess: async result => {
      if (result.valid === false) {
        // `issues` são objetos ({ code, severity, message }), não texto: usar o
        // objeto direto na string imprimia "[object Object]" no lugar do motivo.
        const problemas = result.issues ?? [];
        const primeiro = problemas[0]?.message;
        const extras =
          problemas.length > 1 ? ` (e mais ${problemas.length - 1} ponto(s) a corrigir)` : "";
        setMensagem(
          primeiro
            ? `O CPM não fechou: ${primeiro}${extras}`
            : "O CPM não fechou. Revise as dependências da rede e tente de novo."
        );
        return;
      }
      setMensagem("CPM recalculado. Confira a aprovação da EAP e os demais critérios antes de capturar.");
      // Invalida o router inteiro: baseline, grade (dashboard) e CPM leem os
      // mesmos dados, e deixar um deles com cache velho foi o que produziu a
      // tela dizendo "CPM pendente" com CPM calculado.
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setMensagem(error.message),
  });

  // Aprovar a versão de trabalho aqui evita o beco sem saída: quando o agente já
  // avançou da etapa EAP_REVISAO, o botão da aba EAP fica desabilitado e a
  // baseline responde "só uma versão aprovada pode virar baseline" — sem
  // nenhum caminho na interface para resolver.
  const aprovar = trpc.planning.aprovarVersaoDeTrabalho.useMutation({
    onSuccess: async resultado => {
      const religadas =
        resultado.revinculo.relinked > 0
          ? ` ${resultado.revinculo.relinked} medição(ões) passaram a apontar para esta versão pelo código da EAP.`
          : "";
      setMensagem(
        resultado.jaEstavaAprovada
          ? `A versão v${resultado.versionNumber} já estava aprovada.`
          : `Versão v${resultado.versionNumber} aprovada.${religadas} Confira o CPM e os critérios de captura da baseline.`
      );
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setMensagem(error.message),
  });

  const todasAtividades = plano.data?.activities ?? [];
  const todasDependencias = plano.data?.dependencies ?? [];
  const planejamentoOperacional = useMemo(
    () => selectOperationalPlanning(todasAtividades, todasDependencias),
    [todasAtividades, todasDependencias]
  );
  const activities = planejamentoOperacional.activities;
  const baselines = plano.data?.baselines ?? [];

  const resumo = useMemo(() => {
    const validas = activities.filter(activity => Number(activity.durationDays) >= 1);
    const semCpm = validas.filter(activity => !activity.cpmCalculatedAt);
    // "Desatualizada" = resultado derivado ausente, não carimbo de tempo: o
    // trigger de `updated_at` carimba qualquer gravação, inclusive o avanço.
    const desatualizadas = validas.filter(
      activity => activity.cpmCalculatedAt && cpmResultadoAusente(activity)
    );
    const cpmOk = activities.length > 0 && validas.length === activities.length && semCpm.length === 0 && desatualizadas.length === 0;
    const bloqueios = [
      ...activities
        .filter(activity => Number(activity.durationDays) < 1)
        .map(activity => ({ id: activity.id, wbs: activity.wbsCode, name: activity.name, motivo: "Duração inválida" })),
      ...semCpm.map(activity => ({ id: activity.id, wbs: activity.wbsCode, name: activity.name, motivo: "Sem CPM calculado" })),
      ...desatualizadas.map(activity => ({ id: activity.id, wbs: activity.wbsCode, name: activity.name, motivo: "CPM desatualizado" })),
    ];
    return {
      cpmOk,
      validas: validas.length,
      semDuracao: activities.length - validas.length,
      semCpm: semCpm.length,
      desatualizadas: desatualizadas.length,
      bloqueios,
    };
  }, [activities]);

  // O servidor só aceita baseline da versão APROVADA. Sem isto o botão ficava
  // habilitado, o engenheiro clicava e recebia a recusa depois — quando o
  // problema já era conhecido antes do clique.
  const versaoAprovada = plano.data?.eapApproved ?? false;
  const numeroVersao = plano.data?.currentVersionNumber ?? null;
  // Fase B #7: versão com registro de criação mais recente (motivo e resumo).
  const ultimaCriacao = (plano.data?.versoes ?? [])
    .filter((versao) => versao.criacao != null)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null;
  const podeCapturar = resumo.cpmOk && versaoAprovada && !capturar.isPending;

  if (plano.isPending) {
    return (
      <section className="pl-planejamento-panel">
        <div className="pl-planejamento-loading">
          <RefreshCw size={14} className="pl-spin" /> Carregando baseline…
        </div>
      </section>
    );
  }

  if (plano.isError) {
    return (
      <section className="pl-planejamento-panel">
        <div className="pl-planejamento-alerta erro">{plano.error.message}</div>
      </section>
    );
  }

  return (
    <section className="pl-planejamento-panel">
      {typeof window !== "undefined" && <ReadinessGate projetoId={projetoId} abrirAba={aba => window.dispatchEvent(new CustomEvent("abrir-aba", { detail: { aba } }))} contexto="baseline" />}
      <header className="pl-planejamento-head">
        <div>
          <div className="pl-planejamento-kicker"><LockKeyhole size={13} /> BASELINE DO CRONOGRAMA</div>
          <h2>Congelar a linha de base do planejamento</h2>
          <p>
            A baseline registra uma fotografia das datas e durações calculadas para
            comparar o planejado com o realizado. Ela não substitui a EAP aprovada e não abre versão nova:
            o plano continua sendo corrigido na versão em vigor, e a baseline fica congelada como referência.
          </p>
        </div>
      </header>
      {ultimaCriacao?.criacao ? (
        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
                          <strong>Nova versão v{ultimaCriacao.versionNumber} criada por {ultimaCriacao.criacao.acao}</strong>
              <span>{ultimaCriacao.criacao.motivo}</span>
            </div>
          </div>
          <p className="pl-tabela-legenda">O que mudou nesta versão:</p>
          <ul className="pl-tabela-legenda">
            {ultimaCriacao.criacao.resumoDasMudancas.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
      ) : null}

      {mensagem && <div className="pl-planejamento-alerta">{mensagem}</div>}

      {!versaoAprovada && (
        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
              <strong>Aprovação da versão em vigor pendente</strong>
              <span>
                {numeroVersao ? `A versão v${numeroVersao} ainda não foi aprovada. ` : ""}
                {plano.data?.canCreateActivities
                  ? "O escopo herdado da EAP aprovada está preservado. Revise e aprove esta versão do planejamento antes de capturar a baseline."
                  : "Revise e aprove a EAP desta versão antes de capturar a baseline."}
              </span>
            </div>
          </div>
          <p className="pl-tabela-legenda">
            Aprovar aqui aplica as mesmas checagens da aba EAP (dicionário aprovado e EAP sem
            bloqueios) e fica registrado com autor e motivo — a versão congelada precisa saber
            quem a aprovou. Depois o botão de captura libera sozinho.
          </p>
          <button
            type="button"
            className="pl-planejamento-secondary"
            onClick={() => aprovar.mutate({ projectId: projetoId })}
            disabled={aprovar.isPending}
          >
            {aprovar.isPending
              ? "Aprovando…"
              : `Aprovar versão ${numeroVersao ? `v${numeroVersao}` : "de trabalho"} e liberar a baseline`}
          </button>
        </div>
      )}

      <div className="pl-planejamento-cards">
        <div><span>Atividades</span><strong>{activities.length}</strong><small>{resumo.validas} com duração válida</small></div>
        <div><span>CPM</span><strong>{resumo.cpmOk ? "OK" : "Pendente"}</strong><small>{resumo.cpmOk ? "todos calculados e atuais" : "calcule/recalcule antes de congelar"}</small></div>
        <div><span>Baselines</span><strong>{baselines.length}</strong><small>registros desta obra</small></div>
        <div><span>Estado</span><strong>{baselines.some(item => item.status === "ativa") ? "Ativa" : "Sem baseline"}</strong><small>uma baseline ativa pode ser mantida como referência</small></div>
      </div>

      {(planejamentoOperacional.excludedExampleActivities > 0 || planejamentoOperacional.excludedExampleDependencies > 0) && (
        <div className="pl-planejamento-box">
          <p className="pl-tabela-legenda">
            O gate considera {activities.length} atividade(s) operacionais. {planejamentoOperacional.excludedExampleActivities} atividade(s) e {planejamentoOperacional.excludedExampleDependencies} dependência(s) de QA ficam fora do CPM e da fotografia operacional da baseline; os dados de QA permanecem na obra.
          </p>
        </div>
      )}

      {!resumo.cpmOk && (
        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
              <strong>Gate de captura</strong>
              <span>A baseline só é aceita com o CPM consistente e atualizado.</span>
            </div>
          </div>
          <div className="pl-planejamento-cards">
            <div><span>Duração inválida</span><strong>{resumo.semDuracao}</strong><small>atividades sem duração positiva</small></div>
            <div><span>Sem CPM</span><strong>{resumo.semCpm}</strong><small>atividades ainda não calculadas</small></div>
            <div><span>CPM desatualizado</span><strong>{resumo.desatualizadas}</strong><small>foram alteradas depois do último cálculo</small></div>
            <div>
              <span>Ação</span>
              <strong>
                <button
                  type="button"
                  className="pl-planejamento-secondary"
                  onClick={() => recalcular.mutate({ projectId: projetoId })}
                  disabled={recalcular.isPending}
                >
                  <RefreshCw size={13} className={recalcular.isPending ? "pl-spin" : undefined} />
                  {recalcular.isPending ? " Recalculando…" : " Recalcular CPM agora"}
                </button>
              </strong>
              <small>recalcula e libera o gate sem sair da tela</small>
            </div>
          </div>
          {resumo.bloqueios.length > 0 && (
            <div className="pl-tabela-wrap">
              <table className="pl-tabela-analitica">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Atividade</th>
                    <th className="pl-bloqueio-motivo-col">Motivo do bloqueio</th>
                  </tr>
                </thead>
                <tbody>
                  {resumo.bloqueios.slice(0, 12).map(bloqueio => (
                    <tr key={`${bloqueio.id}-${bloqueio.motivo}`}>
                      <td className="pl-bloqueio-wbs">{bloqueio.wbs}</td>
                      <td title={bloqueio.name}>{bloqueio.name}</td>
                      <td className="pl-bloqueio-motivo">{bloqueio.motivo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {resumo.bloqueios.length > 12 && (
                <p className="pl-tabela-legenda">
                  Mostrando 12 de {resumo.bloqueios.length} atividades que impedem a captura.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <div className="pl-planejamento-grid">
        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
              <strong><Camera size={13} /> Capturar nova baseline</strong>
              <span>Use um nome que permita identificar a referência aprovada pelo planejamento.</span>
            </div>
          </div>
          <div className="pl-baseline-form"><input value={motivo} onChange={event => setMotivo(event.target.value)} placeholder="Motivo (opcional): por que esta baseline?" maxLength={500} />
            <input
              value={nome}
              onChange={event => setNome(event.target.value)}
              placeholder="Ex.: Planejamento aprovado v1"
              maxLength={160}
            />
            <button
              type="button"
              className="pl-planejamento-secondary"
              onClick={() => {
                const valor = nome.trim();
                if (!valor) return setMensagem("Informe um nome para a baseline.");
                capturar.mutate({ projectId: projetoId, name: valor, motivo: motivo.trim() ? motivo.trim() : undefined });
              }}
              disabled={!podeCapturar}
              title={
                !podeCapturar
                  ? !versaoAprovada
                    ? "Aprove a EAP da versão de trabalho antes de capturar a baseline."
                    : "Calcule e mantenha o CPM atualizado antes de capturar a baseline."
                  : undefined
              }
            >
              {capturar.isPending ? "Congelando…" : "Capturar baseline"}
            </button>
          </div>
          <p className="pl-planejamento-vazio">
            A captura grava início planejado, duração e posições CPM de cada atividade da versão atual.
          </p>
        </div>

        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
              <strong><CheckCircle2 size={13} /> Baselines registradas</strong>
              <span>Histórico das referências congeladas para a obra.</span>
            </div>
          </div>
          {baselines.length === 0 ? (
            <p className="pl-planejamento-vazio">Nenhuma baseline registrada.</p>
          ) : (
            <div className="pl-baseline-lista">
              {baselines.map(baseline => (
                <div key={baseline.id} className="pl-baseline-item">
                  <div><strong>{baseline.name}</strong><small>{baseline.status}</small>{" "}{baseline.motivo ? <small>Motivo: {baseline.motivo}</small> : null}</div>
                  <span>{new Date(baseline.createdAt).toLocaleDateString("pt-BR")}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <PainelDesviosBaseline projetoId={projetoId} baselines={baselines} />

      <div className="pl-planejamento-box">
        <div className="pl-planejamento-box-head">
          <div>
            <strong>Regra de governança</strong>
            <span>A baseline é um marco de controle; editar atividades depois não reescreve o histórico capturado.</span>
          </div>
        </div>
        <div className="pl-planejamento-cards">
          <div><span>EAP</span><strong>Preservada</strong><small>a estrutura aprovada continua sendo a fonte do escopo</small></div>
          <div><span>CPM</span><strong>Exigido</strong><small>resultado persistido e atualizado antes do congelamento</small></div>
          <div><span>Snapshot</span><strong>Gravado</strong><small>cada atividade vira um item da baseline</small></div>
          <div><span>Próxima etapa</span><strong>Gantt</strong><small>use a baseline como referência para acompanhamento</small></div>
        </div>
      </div>
    </section>
  );
}
