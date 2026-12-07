import { GitBranch, RefreshCw, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { revalidarPlanejamentoDaObra } from "@/lib/revalidar-planejamento";
import { orientarFluxoPlanejamento } from "@shared/planning-guidance";
import { OrientacaoDeEtapa } from "./OrientacaoDeEtapa";

type Props = { projetoId: number };

const TIPOS = ["FS", "SS", "FF", "SF"] as const;

const EXPLICACAO: Record<(typeof TIPOS)[number], string> = {
  FS: "Fim → Início: a sucessora começa depois que a predecessora termina.",
  SS: "Início → Início: a sucessora pode iniciar a partir do início da predecessora.",
  FF: "Fim → Fim: o término da sucessora acompanha o término da predecessora.",
  SF: "Início → Fim: o término da sucessora depende do início da predecessora.",
};

function nomeAtividade(
  activities: Array<{ id: number; wbsCode: string; name: string }>,
  id: number
) {
  const activity = activities.find(item => item.id === id);
  return activity ? `${activity.wbsCode} — ${activity.name}` : `#${id}`;
}

export function AbaDependencias({ projetoId }: Props) {
  const utils = trpc.useUtils();
  const plano = trpc.planning.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const [pred, setPred] = useState("");
  const [succ, setSucc] = useState("");
  const [tipo, setTipo] = useState<(typeof TIPOS)[number]>("FS");
  const [lag, setLag] = useState("0");
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [filtroTipo, setFiltroTipo] = useState<"todos" | (typeof TIPOS)[number]>("todos");
  const [somenteCriticas, setSomenteCriticas] = useState(false);
  const [linhaExpandida, setLinhaExpandida] = useState<number | null>(null);
  const [confirmarRemocao, setConfirmarRemocao] = useState<{
    id: number;
    predecessorId: number;
    successorId: number;
  } | null>(null);
  const abrirVersao = trpc.planning.abrirVersaoDeTrabalho.useMutation({
    onSuccess: async result => {
      setMensagem(`Versão de trabalho v${result.versionNumber} aberta. A versão aprovada foi preservada; os vínculos agora podem ser editados.`);
      setPred("");
      setSucc("");
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setMensagem(error.message),
  });

  const criar = trpc.planning.createDependency.useMutation({
    onSuccess: async result => {
      setMensagem(result.warning
        ? `Dependência adicionada, mas a rede ainda está incompleta. O CPM continuará bloqueado até conectar todos os blocos. ${result.warning}`
        : "Dependência adicionada. A rede está conectada; recalcule o CPM para validar as datas.");
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setMensagem(error.message),
  });

  // Rede gerada pela fase de execução de cada serviço: é o caminho de saída para
  // a obra que nasceu sem vínculo nenhum (CPM inválido) ou com uma cadeia única
  // na ordem dos códigos da EAP (tudo crítico, limpeza final em 3º lugar).
  const gerarRede = trpc.planning.gerarRedeDePrecedencias.useMutation({
    onSuccess: async resultado => {
      const fases = resultado.fases.map(fase => fase.rotulo).join(" → ");
      setMensagem(
        resultado.vinculos > 0
          ? `${resultado.vinculos} precedência(s) criada(s) na versão v${resultado.versionNumber} por fase de execução: ${fases}.`
            + (resultado.coberturaCompleta
              ? ""
              : ` ${resultado.alertaCobertura ?? "Cobertura incompleta: revise as fases."}`)
            + " Revise a rede e recalcule o CPM."
          : resultado.coberturaCompleta
        ? "Nenhuma precedência nova: a rede já cobre todos os pares por fase."
        : `Nenhuma precedência nova. ${resultado.alertaCobertura ?? "Cobertura incompleta: revise as fases."}`
      );
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setMensagem(error.message),
  });

  const remover = trpc.planning.deleteDependency.useMutation({
    onSuccess: async () => {
      setConfirmarRemocao(null);
      setMensagem("Dependência removida e registrada na auditoria. O CPM ficou desatualizado; recalcule depois de revisar a rede.");
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setMensagem(error.message),
  });

  const activities = plano.data?.activities ?? [];
  const dependencies = plano.data?.dependencies ?? [];
  const atividadesSemDuracao = activities.filter(item => Number(item.durationDays) < 1);
  const atividadePorId = useMemo(() => new Map(activities.map(item => [item.id, item])), [activities]);
  const dependenciasFiltradas = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase("pt-BR");
    return dependencies.filter(dependency => {
      const predecessora = atividadePorId.get(dependency.predecessorId);
      const sucessora = atividadePorId.get(dependency.successorId);
      if (filtroTipo !== "todos" && String(dependency.type).toUpperCase() !== filtroTipo) return false;
      if (somenteCriticas && !(predecessora?.critical === 1 && sucessora?.critical === 1)) return false;
      if (!termo) return true;
      return `${predecessora?.wbsCode ?? ""} ${predecessora?.name ?? ""} ${sucessora?.wbsCode ?? ""} ${sucessora?.name ?? ""}`
        .toLocaleLowerCase("pt-BR").includes(termo);
    });
  }, [dependencies, atividadePorId, busca, filtroTipo, somenteCriticas]);
  const orientacaoRede = plano.data
    ? orientarFluxoPlanejamento(plano.data).primaria
    : null;

  useEffect(() => {
    if (!pred && activities[0]) setPred(String(activities[0].id));
    if (!succ && activities[1]) setSucc(String(activities[1].id));
  }, [activities, pred, succ]);

  useEffect(() => {
    if (!confirmarRemocao) return;
    const cancelarComEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmarRemocao(null);
    };
    window.addEventListener("keydown", cancelarComEscape);
    return () => window.removeEventListener("keydown", cancelarComEscape);
  }, [confirmarRemocao]);

  const enviar = () => {
    const predecessorId = Number(pred);
    const successorId = Number(succ);
    const lagDias = Number(lag);
    if (!predecessorId || !successorId) return setMensagem("Selecione a predecessora e a sucessora.");
    if (predecessorId === successorId) return setMensagem("Uma atividade não pode depender dela mesma.");
    if (!Number.isInteger(lagDias)) return setMensagem("O lag deve ser um número inteiro de dias.");
    setMensagem(null);
    criar.mutate({ projectId: projetoId, predecessorId, successorId, type: tipo, lag: lagDias });
  };

  if (plano.isPending) {
    return (
      <section className="pl-planejamento-panel">
        <div className="pl-planejamento-loading">
          <RefreshCw size={14} className="pl-spin" /> Carregando rede de dependências…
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
          <div className="pl-planejamento-kicker"><GitBranch size={13} /> REDE LÓGICA</div>
          <h2>Dependências entre atividades</h2>
          <p>
            A rede explica a lógica de execução. Datas digitadas não substituem
            predecessoras e sucessoras. O CPM só pode calcular depois que a rede for validada.
          </p>
        </div>
        <div className="pl-planejamento-cpm" aria-label="Resumo da rede">
          {activities.length} atividades · {dependencies.length} dependências
        </div>
      </header>

      {mensagem && <div className="pl-planejamento-alerta">{mensagem}</div>}

      {orientacaoRede?.abaDestino === "dependencias" && (
        <OrientacaoDeEtapa orientacao={orientacaoRede} />
      )}

      {plano.data?.networkValidation && <section className="pl-planejamento-box" aria-label="Diagnóstico da rede atual">
        <strong>{plano.data.networkValidation.valid ? "Rede estruturalmente válida" : "Rede com pendências"}</strong>
        <p className="pl-tabela-legenda">Versão v{plano.data.currentVersionNumber} · verificação de ciclos, referências e conectividade das atividades operacionais.</p>
        {plano.data.networkValidation.issues.length > 0
          ? <ul>{plano.data.networkValidation.issues.map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul>
          : <p className="pl-tabela-legenda">A validação confirma apenas ciclos, referências e conectividade. Confirme a sequência executiva conforme método construtivo, liberações e restrições antes de usar as datas como plano.</p>}
        {!plano.data.networkValidation.valid && plano.data.currentVersionStatus !== "approved" && activities.length >= 2 && (
          <div className="pl-dependencias-gerar">
            <button
              type="button"
              className="pl-planejamento-secondary"
              data-testid="gerar-rede-por-fase"
              onClick={() => gerarRede.mutate({ projectId: projetoId, substituir: dependencies.length === 0 })}
              disabled={gerarRede.isPending}
            >
              {gerarRede.isPending ? "Gerando rede…" : "Gerar precedências por fase de execução"}
            </button>
            <span>
              {dependencies.length === 0
                ? "Sem nenhum vínculo, cada atividade entra no CPM como se começasse no dia zero. Esta ação cria a rede pela ordem executiva (preliminares → … → limpeza final) e deixa em paralelo os serviços da mesma fase."
                : "Acrescenta apenas os vínculos que faltam; não apaga os já registrados."}
            </span>
          </div>
        )}
      </section>}

      {plano.data?.currentVersionStatus === "approved" && plano.data.hasApprovedEap && (
        <div className="pl-planejamento-box">
          <strong>Versão aprovada — a rede muda em versão de trabalho</strong>
          <p className="pl-planejamento-vazio">
            Dependência é compromisso de prazo: registrar ou remover vínculo abre a versão de trabalho sozinho, pelo
            código da EAP. A versão aprovada e a baseline continuam congeladas para comparação, e a produção já lançada
            acompanha a atividade. O botão abaixo só abre a versão antes, quando você quiser revisar a rede inteira.
          </p>
          <button type="button" className="pl-planejamento-secondary" onClick={() => abrirVersao.mutate({ projectId: projetoId })} disabled={abrirVersao.isPending}>
            {abrirVersao.isPending ? "Abrindo versão…" : "Abrir versão de trabalho"}
          </button>
        </div>
      )}

      {activities.length < 2 ? (
        <div className="pl-planejamento-box">
          <strong>Dependências ainda não podem ser criadas.</strong>
          <p className="pl-planejamento-vazio">
            Primeiro crie pelo menos duas atividades a partir da EAP aprovada.
          </p>
        </div>
      ) : atividadesSemDuracao.length > 0 ? (
        <div className="pl-planejamento-box">
          <strong>Planejamento de duração incompleto.</strong>
          <p className="pl-planejamento-vazio">
            {atividadesSemDuracao.length} atividade(s) ainda não possuem duração válida.
            Informe início e duração na aba ATIVIDADES antes de montar a rede lógica.
          </p>
        </div>
      ) : (
        <div className="pl-dependencias-layout">
          <section className="pl-planejamento-box pl-dependencias-formulario" aria-label="Adicionar vínculo">
            <div className="pl-planejamento-box-head">
              <div>
                <strong><GitBranch size={13} /> Adicionar vínculo</strong>
                <span>Comece pelo vínculo mais seguro: FS (Fim → Início).</span>
              </div>
            </div>

            <div className="pl-dependencia-form">
              <label>Predecessora
                <select value={pred} onChange={event => setPred(event.target.value)}>
                  {activities.map(activity => (
                    <option key={activity.id} value={activity.id}>
                      {activity.wbsCode} — {activity.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>Tipo
                <select value={tipo} onChange={event => setTipo(event.target.value as (typeof TIPOS)[number])}>
                  {TIPOS.map(item => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label>Sucessora
                <select value={succ} onChange={event => setSucc(event.target.value)}>
                  {activities.map(activity => (
                    <option key={activity.id} value={activity.id}>
                      {activity.wbsCode} — {activity.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>Lag (dias)
                <input value={lag} onChange={event => setLag(event.target.value)} inputMode="numeric" />
              </label>
              <button
                type="button"
                className="pl-planejamento-secondary"
                onClick={enviar}
                disabled={criar.isPending}
              >
                {criar.isPending ? "Salvando…" : "Adicionar dependência"}
              </button>
            </div>

            <div className="pl-dependencia-nota">
              <strong>{tipo}</strong> — {EXPLICACAO[tipo]}
            </div>
          </section>

          <section className="pl-planejamento-box pl-dependencias-rede" aria-label="Rede atual">
            <div className="pl-planejamento-box-head">
              <div>
                <strong>Rede atual · {dependencies.length} vínculos</strong>
                <span>{dependencies.length ? "Vínculos registrados na versão de trabalho. Pesquise ou filtre sem alterar a rede." : "Nenhum vínculo registrado."}</span>
              </div>
            </div>

            {dependencies.length > 0 && (
              <div className="pl-dependencias-filtros" aria-label="Filtros da rede">
                <label className="pl-dependencias-busca">
                  <Search size={14} aria-hidden="true" />
                  <span className="sr-only">Pesquisar atividade ou EAP</span>
                  <input
                    value={busca}
                    onChange={event => setBusca(event.target.value)}
                    placeholder="Pesquisar atividade ou EAP"
                  />
                </label>
                <label>
                  <span>Tipo</span>
                  <select
                    aria-label="Filtrar por tipo de vínculo"
                    value={filtroTipo}
                    onChange={event => setFiltroTipo(event.target.value as typeof filtroTipo)}
                  >
                    <option value="todos">Todos</option>
                    {TIPOS.map(item => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="pl-dependencias-check">
                  <input type="checkbox" checked={somenteCriticas} onChange={event => setSomenteCriticas(event.target.checked)} />
                  Somente caminho crítico
                </label>
                <span className="pl-dependencias-contagem">
                  {dependenciasFiltradas.length} de {dependencies.length} vínculos
                </span>
              </div>
            )}

            {dependencies.length === 0 ? (
              <p className="pl-planejamento-vazio">
                A rede ainda está vazia. Isso é esperado antes da definição das relações de precedência.
              </p>
            ) : (
              <div className="pl-tabela-wrap pl-dependencias-rede-wrap">
                <table className="pl-tabela-analitica">
                  <thead>
                    <tr>
                      <th>Predecessora</th>
                      <th>Tipo</th>
                      <th>Lag</th>
                      <th>Sucessora</th>
                      <th aria-label="Ações" />
                    </tr>
                  </thead>
                  <tbody>
                    {dependenciasFiltradas.map(dependency => (
                      <tr
                        key={dependency.id}
                        className={linhaExpandida === dependency.id ? "expandida" : undefined}
                        onClick={() => setLinhaExpandida(atual => atual === dependency.id ? null : dependency.id)}
                      >
                        <td title={nomeAtividade(activities, dependency.predecessorId)}>
                          {nomeAtividade(activities, dependency.predecessorId)}
                        </td>
                        <td className="pl-dep-tipo">{dependency.type}</td>
                        <td className="pl-dep-lag">
                          {dependency.lag ? `${dependency.lag > 0 ? "+" : ""}${dependency.lag} d` : "0 d"}
                        </td>
                        <td title={nomeAtividade(activities, dependency.successorId)}>
                          {nomeAtividade(activities, dependency.successorId)}
                        </td>
                        <td className="pl-dep-acoes">
                          <button
                            type="button"
                            className="pl-dep-remover"
                            aria-label={`Remover vínculo ${nomeAtividade(activities, dependency.predecessorId)} para ${nomeAtividade(activities, dependency.successorId)}`}
                            title="Remover este vínculo da versão de trabalho"
                            disabled={remover.isPending}
                            onClick={event => {
                              event.stopPropagation();
                              setConfirmarRemocao(dependency);
                            }}
                          >
                            <Trash2 size={14} />
                            <span>Remover</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {dependenciasFiltradas.length === 0 && (
                  <p className="pl-planejamento-vazio">Nenhum vínculo corresponde aos filtros atuais.</p>
                )}
                <p className="pl-tabela-legenda">
                  FS = término → início · SS = início → início · FF = término → término · SF = início → término.
                  Lag em dias; positivo atrasa a sucessora, negativo antecipa.
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      {confirmarRemocao && (
        <div className="pl-dependencias-confirmacao-fundo" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget) setConfirmarRemocao(null);
        }}>
          <section className="pl-dependencias-confirmacao" role="alertdialog" aria-modal="true" aria-labelledby="titulo-remover-vinculo">
            <header>
              <div>
                <small>Alteração da rede</small>
                <h3 id="titulo-remover-vinculo">Remover este vínculo?</h3>
              </div>
              <button type="button" aria-label="Cancelar remoção" onClick={() => setConfirmarRemocao(null)}><X size={16} /></button>
            </header>
            <p>A remoção altera a lógica do cronograma e deixa o CPM desatualizado.</p>
            <dl>
              <div><dt>Predecessora</dt><dd>{nomeAtividade(activities, confirmarRemocao.predecessorId)}</dd></div>
              <div><dt>Sucessora</dt><dd>{nomeAtividade(activities, confirmarRemocao.successorId)}</dd></div>
            </dl>
            <div className="pl-dependencias-confirmacao-acoes">
              <button type="button" onClick={() => setConfirmarRemocao(null)}>Cancelar</button>
              <button type="button" className="perigo" disabled={remover.isPending} onClick={() => remover.mutate({ projectId: projetoId, dependencyId: confirmarRemocao.id })}>Remover vínculo</button>
            </div>
          </section>
        </div>
      )}

      <div className="pl-planejamento-box">
        <div className="pl-planejamento-box-head">
          <div>
            <strong>Critérios de validação da rede</strong>
            <span>O sistema não deve aceitar rede inconsistente.</span>
          </div>
        </div>
        <div className="pl-planejamento-cards">
          <div><span>Auto dependência</span><strong>Bloqueada</strong><small>uma atividade não pode apontar para si mesma</small></div>
          <div><span>Projetos cruzados</span><strong>Bloqueados</strong><small>as duas atividades devem pertencer à obra</small></div>
          <div><span>Versão</span><strong>Controlada</strong><small>atividades da mesma versão de trabalho</small></div>
          <div><span>Ciclos</span><strong>Bloqueados</strong><small>rede cíclica não pode chegar ao CPM</small></div>
        </div>
      </div>
    </section>
  );
}
