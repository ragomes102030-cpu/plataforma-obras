import { AlertTriangle, Calculator, CheckCircle2, Network, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { revalidarPlanejamentoDaObra } from "@/lib/revalidar-planejamento";
import { avaliarCpmGantt } from "@shared/gantt-cpm-validade";
import { selectOperationalPlanning } from "@shared/operational-planning";
import { cpmResultadoAusente } from "@shared/posicao-no-plano";
import { bloqueioAntesDoCpm } from "@shared/bloqueios-do-cpm";
import { violacoesDeInicioObrigatorio } from "@shared/restricoes-de-inicio";
import { PainelMonteCarlo } from "./PainelMonteCarlo";

type Props = { projetoId: number };

export function AbaCpm({ projetoId }: Props) {
  const utils = trpc.useUtils();
  const plano = trpc.planning.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const [mensagem, setMensagem] = useState<string | null>(null);

  const calcular = trpc.planning.calculateCpm.useMutation({
    onSuccess: async result => {
      setMensagem(
        result.valid
          ? `CPM calculado · ${result.projectDuration} dias úteis.`
          : result.issues?.[0]?.message ?? "A rede precisa de correção antes do cálculo."
      );
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setMensagem(error.message),
  });

  const allActivities = plano.data?.activities ?? [];
  const allDependencies = plano.data?.dependencies ?? [];
  const planejamentoOperacional = useMemo(
    () => selectOperationalPlanning(allActivities, allDependencies),
    [allActivities, allDependencies]
  );
  const activities = planejamentoOperacional.activities;
  const dependencies = planejamentoOperacional.dependencies;

  /**
   * Início obrigatório que a rede não sustenta, lido do resultado PERSISTIDO.
   *
   * A mutação também devolve a lista, mas ela morre com o recarregamento da
   * tela. Aqui a conta é refeita a partir de `earlyStart`/`earlyFinish` gravados
   * e dos vínculos — a mesma definição do motor, com teste que obriga os dois a
   * concordarem (`shared/restricoes-de-inicio.test.ts`).
   */
  const conflitosDeInicio = useMemo(
    () => violacoesDeInicioObrigatorio(
      activities.map(atividade => ({
        id: atividade.id,
        wbsCode: atividade.wbsCode,
        name: atividade.name,
        durationDays: Number(atividade.durationDays ?? 0),
        isMilestone: atividade.isMilestone,
        mustStartOn: atividade.mustStartOn ?? null,
        earlyStart: atividade.earlyStart == null ? null : Number(atividade.earlyStart),
        earlyFinish: atividade.earlyFinish == null ? null : Number(atividade.earlyFinish),
      })),
      dependencies.map(dependencia => ({
        predecessorId: Number(dependencia.predecessorId),
        successorId: Number(dependencia.successorId),
        type: dependencia.type as "FS" | "SS" | "FF" | "SF",
        lag: dependencia.lag,
      }))
    ),
    [activities, dependencies]
  );

  const resumo = useMemo(() => {
    const validas = activities.filter(activity => Number(activity.durationDays) >= 1);
    const calculadas = validas.filter(activity => activity.cpmCalculatedAt);
    const criticas = validas.filter(activity => Number(activity.critical) === 1);
    const desatualizado = validas.some(activity => cpmResultadoAusente(activity));
    const projectDuration = validas.length
      ? Math.max(...validas.map(activity => Number(activity.earlyFinish ?? 0)))
      : 0;
    const hasStoredCpm = avaliarCpmGantt(activities).valido;
    const critical = [...criticas].sort(
      (a, b) => Number(a.earlyStart ?? 0) - Number(b.earlyStart ?? 0) || a.id - b.id
    );
    return { validas, calculadas, criticas, desatualizado, projectDuration, hasStoredCpm, critical };
  }, [activities]);

  const grade = trpc.planning.grade.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  // O CPM converte dia de trabalho (earlyStart) em DATA a partir do início
  // planejado da obra. Sem essa data o servidor recusa — e a tela ficava com o
  // botão habilitado, o clique não produzia nada visível e ninguém dizia que
  // faltava o início da obra.
  const inicioDefinido = grade.data?.inicioObra != null;

  const problemaRede = bloqueioAntesDoCpm({
    totalAtividades: activities.length,
    atividadesComDuracaoValida: resumo.validas.length,
    inicioDefinido,
    totalDependencias: dependencies.length,
  });

  if (plano.isPending) {
    return (
      <section className="pl-planejamento-panel">
        <div className="pl-planejamento-loading">
          <RefreshCw size={14} className="pl-spin" /> Carregando cálculo CPM…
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
      <header className="pl-planejamento-head">
        <div>
          <div className="pl-planejamento-kicker"><Network size={13} /> CPM / CAMINHO CRÍTICO</div>
          <h2>Rede calculada do cronograma</h2>
          <p>
            O motor calcula início cedo, término cedo, início tarde, término tarde,
            folga total e caminho crítico a partir das atividades e dependências da versão atual.
          </p>
        </div>
        <button
          type="button"
          className="pl-planejamento-cpm"
          onClick={() => {
            setMensagem(null);
            calcular.mutate({ projectId: projetoId });
          }}
          disabled={calcular.isPending || activities.length === 0 || resumo.validas.length !== activities.length || !inicioDefinido}
          title={
            activities.length === 0
              ? "Crie atividades primeiro."
              : resumo.validas.length !== activities.length
                ? "Todas as atividades precisam de duração válida."
                : !inicioDefinido
                  ? "Defina o início planejado da obra na aba ESCOPO."
                  : "Executar o cálculo determinístico do CPM."
          }
        >
          <Calculator size={13} />
          {calcular.isPending ? "Calculando…" : "Calcular CPM"}
        </button>
      </header>

      {mensagem && <div className="pl-planejamento-alerta">{mensagem}</div>}

      <div className="pl-planejamento-cards">
        <div>
          <span>Atividades</span>
          <strong>{activities.length}</strong>
          <small>{resumo.validas.length} com duração válida</small>
        </div>
        <div>
          <span>Dependências</span>
          <strong>{dependencies.length}</strong>
          <small>{dependencies.length ? "rede lógica registrada" : "nenhum vínculo"}</small>
        </div>
        <div>
          <span>Caminho crítico</span>
          <strong>{resumo.hasStoredCpm ? resumo.criticas.length : "—"}</strong>
          <small>{resumo.hasStoredCpm ? "folga total ≤ 0" : "aguardando CPM válido"}</small>
        </div>
        <div className={resumo.desatualizado ? "alerta" : ""}>
          <span>Estado do CPM</span>
          <strong>
            {resumo.desatualizado
              ? "Desatualizado"
              : resumo.hasStoredCpm
                ? "Calculado"
                : "Aguardando cálculo"}
          </strong>
          <small>
            {resumo.desatualizado
              ? "edite as atividades e recalcule"
              : resumo.hasStoredCpm
                ? `${resumo.projectDuration} dias úteis`
                : "ainda não há resultado persistido"}
          </small>
        </div>
      </div>

      {problemaRede && (
        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
              <strong><AlertTriangle size={13} /> Atenção antes do CPM</strong>
              <span>O sistema mantém o cálculo determinístico e não inventa duração.</span>
            </div>
          </div>
          <p className="pl-planejamento-vazio">{problemaRede}</p>
        </div>
      )}

      {conflitosDeInicio.length > 0 && (
        <div className="pl-planejamento-box" role="alert">
          <div className="pl-planejamento-box-head">
            <div>
              <strong><AlertTriangle size={13} /> Início obrigatório contra a rede</strong>
              <span>
                {conflitosDeInicio.length} atividade(s) têm data fixada que a sequência não sustenta.
                O CPM manteve a data declarada — a lógica é que está furada.
              </span>
            </div>
          </div>
          <div className="pl-cpm-tabela">
            <div className="pl-cpm-linha pl-cpm-cabecalho">
              <span>Atividade</span><span>Declarado (D+)</span><span>Rede libera (D+)</span><span>Conflito</span><span>Predecessoras</span>
            </div>
            {conflitosDeInicio.map(conflito => (
              <div key={conflito.activityId} className="pl-cpm-linha critica">
                <span title={`${conflito.codigo} — ${conflito.nome}`}>{conflito.codigo} — {conflito.nome}</span>
                <span>{conflito.declarado}</span>
                <span>{conflito.liberadoPor}</span>
                <span>{conflito.diasDeConflito}d</span>
                <span>{conflito.predecessoras.join(", ")}</span>
              </div>
            ))}
            <small>
              Declarado = índice de dia útil fixado em ATIVIDADES · Rede libera = quando a predecessora
              mais restritiva termina. Enquanto os dois números não baterem, a data fixada é uma
              decisão do planejador, não uma consequência do plano.
            </small>
          </div>
        </div>
      )}

      {(planejamentoOperacional.excludedExampleActivities > 0 || planejamentoOperacional.excludedExampleDependencies > 0) && (
        <div className="pl-planejamento-box">
          <p className="pl-tabela-legenda">
            Separação de QA: {planejamentoOperacional.excludedExampleActivities} atividade(s) de exemplo e {planejamentoOperacional.excludedExampleDependencies} dependência(s) ligada(s) a elas ficam fora do CPM operacional. Referências realmente ausentes continuam sendo validadas como erro.
          </p>
        </div>
      )}

      <div className="pl-planejamento-grid">
        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
              <strong><Network size={13} /> Caminho crítico</strong>
              <span>Atividades persistidas com folga total menor ou igual a zero.</span>
            </div>
          </div>
          {!resumo.hasStoredCpm ? (
            <p className="pl-planejamento-vazio">
              {resumo.desatualizado ? "O resultado persistido está desatualizado; recalcule o CPM antes de usar estes dados." : "Ainda não há resultado válido persistido para a versão atual."}
            </p>
          ) : resumo.criticas.length === 0 ? (
            <p className="pl-planejamento-vazio">
              Ainda não há caminho crítico persistido. Calcule o CPM com uma rede válida.
            </p>
          ) : (
            <div className="pl-cpm-tabela criticos">
              <div className="pl-cpm-linha pl-cpm-cabecalho">
                <span>#</span><span>Atividade</span><span>EF</span><span>Folga</span>
              </div>
              {resumo.critical.map((activity, index) => (
                <div key={activity.id} className={Number(activity.critical) === 1 ? "pl-cpm-linha critica" : "pl-cpm-linha"}>
                  <span>{index + 1}</span>
                  <span title={`${activity.wbsCode} — ${activity.name}`}>{activity.wbsCode} — {activity.name}</span>
                  <span>{Number(activity.earlyFinish ?? 0)}</span>
                  <span>{Number(activity.totalFloat ?? 0)}d</span>
                </div>
              ))}
              <small>EF = término mais cedo (dias) · Folga = folga total; zero ou negativa caracteriza o caminho crítico.</small>
            </div>
          )}
        </div>

        <div className="pl-planejamento-box">
          <div className="pl-planejamento-box-head">
            <div>
              <strong><CheckCircle2 size={13} /> Folgas e marcos CPM</strong>
              <span>Referência útil para revisão da lógica antes da baseline.</span>
            </div>
          </div>
          {!resumo.hasStoredCpm ? (
            <p className="pl-planejamento-vazio">As folgas e datas calculadas só são exibidas após um CPM válido e atualizado.</p>
          ) : (
            <div className="pl-cpm-tabela">
              <div className="pl-cpm-linha pl-cpm-cabecalho">
                <span>Atividade</span><span>ES</span><span>EF</span><span>LS</span><span>LF</span><span>FT</span>
              </div>
              {resumo.validas.slice(0, 40).map(activity => (
                <div key={activity.id} className={Number(activity.critical) === 1 ? "pl-cpm-linha critica" : "pl-cpm-linha"}>
                  <span>{activity.wbsCode} — {activity.name}</span>
                  <span>{Number(activity.earlyStart ?? 0)}</span>
                  <span>{Number(activity.earlyFinish ?? 0)}</span>
                  <span>{Number(activity.lateStart ?? 0)}</span>
                  <span>{Number(activity.lateFinish ?? 0)}</span>
                  <span>{Number(activity.totalFloat ?? 0)}</span>
                </div>
              ))}
              {resumo.validas.length > 40 && (
                <small>Mostrando 40 de {resumo.validas.length} atividades calculáveis.</small>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="pl-planejamento-box">
        <div className="pl-planejamento-box-head">
          <div>
            <strong>Critério de gate</strong>
            <span>O CPM não aprova a baseline sozinho.</span>
          </div>
        </div>
        <div className="pl-planejamento-cards">
          <div><span>Duração</span><strong>{resumo.validas.length === activities.length && activities.length ? "OK" : "Pendente"}</strong><small>todas as atividades precisam de duração válida</small></div>
          <div><span>Rede</span><strong>{resumo.hasStoredCpm ? "Validada" : activities.length < 2 ? "N/A" : dependencies.length ? "Revisar" : "Pendente"}</strong><small>{resumo.hasStoredCpm ? "conectividade aceita pelo CPM" : dependencies.length ? "vínculos presentes; conectividade ainda não validada" : "registre predecessoras e sucessoras"}</small></div>
          <div><span>Resultado</span><strong>{resumo.hasStoredCpm ? "Persistido" : "Não calculado"}</strong><small>o resultado fica registrado nas atividades da versão</small></div>
          <div><span>Próxima etapa</span><strong>{resumo.hasStoredCpm ? "Baseline" : "CPM"}</strong><small>baseline só depois de revisão do caminho crítico</small></div>
        </div>
      </div>

      <PainelMonteCarlo projetoId={projetoId} activities={activities} dependencies={dependencies} />
    </section>
  );
}
