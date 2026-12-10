import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { HardHat } from "lucide-react";

/**
 * EQUIPES — o pacote fechado com os funcionários.
 *
 * O lançamento do dia responde "quanto executou". Até 10/12/2026 ele não
 * respondia "quem executou", e por isso não havia como fechar pacote: a obra
 * somava m² sem saber quantas equipes produziram, quanto cada uma entregou nem
 * quem já terminou e está livre para outra frente.
 *
 * As três perguntas que esta seção responde, na ordem:
 *   1. quais equipes existem na obra (nome, ofício, gente);
 *   2. o que cada equipe já entregou (serviço, quantidade, se fechou);
 *   3. quem ainda não aparece — o `semEquipe`, que é dívida de cadastro e fica
 *      dito em número, não escondido atrás de um total bonito.
 *
 * Nada aqui recalcula avanço: a régua continua sendo lançamento confirmado ×
 * quantidade planejada. Equipe é a dimensão de QUEM, não uma segunda medição.
 */

const quantidadeBr = (valor: number) =>
  valor.toLocaleString("pt-BR", { maximumFractionDigits: 3 });

function diaBr(iso: string): string {
  const achado = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return achado ? `${achado[3]}/${achado[2]}/${achado[1]}` : String(iso);
}

export function EquipesDaProducao({ projetoId }: { projetoId: number }) {
  const utils = trpc.useUtils();
  const equipes = trpc.production.teams.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const porEquipe = trpc.production.porEquipe.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });

  const [nome, setNome] = useState("");
  const [oficio, setOficio] = useState("");
  const [integrantes, setIntegrantes] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const criar = trpc.production.createTeam.useMutation({
    onSuccess: async equipe => {
      setOk(`Equipe "${equipe.name}" cadastrada.`);
      setErro(null);
      setNome("");
      setOficio("");
      setIntegrantes("");
      await Promise.all([
        utils.production.teams.invalidate({ projectId: projetoId }),
        utils.production.porEquipe.invalidate({ projectId: projetoId }),
      ]);
    },
    onError: falha => { setErro(falha.message); setOk(null); },
  });

  const podeEnviar =
    nome.trim().length >= 2
    && oficio.trim().length >= 2
    && !criar.isPending;

  const lista = porEquipe.data?.equipes ?? [];
  const semEquipe = porEquipe.data?.semEquipe ?? { lancamentos: 0, atividades: 0 };
  const cadastradasSemProducao = (equipes.data ?? []).filter(
    equipe => !lista.some(resumo => resumo.equipeId === equipe.id),
  );
  const fechados = lista.reduce((total, resumo) => total + resumo.pacotes.filter(p => p.fechado).length, 0);
  const divergentes = lista.reduce((total, resumo) => total + resumo.pacotes.filter(p => p.divergencia).length, 0);

  return (
    <section className="ct-card eqp" aria-labelledby="eqp-titulo" data-testid="equipes-da-producao">
      <header className="rdd-head">
        <div>
          <span className="ct-overline"><HardHat size={13} aria-hidden="true" /> EQUIPES E PACOTES</span>
          <h3 id="eqp-titulo">Quem executou o quê</h3>
          <p>
            A equipe é informada no registro do dia (tela HOJE). Aqui ela vira pacote:
            serviço, quantidade entregue e se fechou. {lista.length === 0
              ? "Nenhuma equipe com produção registrada ainda."
              : `${lista.length} equipe(s) com produção registrada.`}
          </p>
        </div>
      </header>

      <div className="rdd-form">
        <label className="rdd-campo">
          <span>Nova equipe</span>
          <input
            value={nome}
            onChange={evento => { setNome(evento.target.value); setErro(null); }}
            placeholder="Equipe de alvenaria — Torre A"
            aria-label="Nome da equipe"
          />
        </label>
        <label className="rdd-campo">
          <span>Ofício</span>
          <input
            value={oficio}
            onChange={evento => { setOficio(evento.target.value); setErro(null); }}
            placeholder="alvenaria, estrutura, elétrica…"
            aria-label="Ofício da equipe"
          />
        </label>
        <label className="rdd-campo">
          <span>Integrantes</span>
          <input
            value={integrantes}
            onChange={evento => setIntegrantes(evento.target.value)}
            placeholder="0"
            inputMode="numeric"
            aria-label="Quantidade de integrantes da equipe"
          />
        </label>
        <button
          type="button"
          className="eap-btn rdd-enviar"
          disabled={!podeEnviar}
          onClick={() => criar.mutate({
            projectId: projetoId,
            name: nome.trim(),
            trade: oficio.trim(),
            memberCount: Number(integrantes) || 0,
          })}
        >
          {criar.isPending ? "Cadastrando…" : "Cadastrar equipe"}
        </button>
      </div>

      {erro && <p className="rdd-feedback rdd-feedback-erro" role="alert">{erro}</p>}
      {ok && <p className="rdd-feedback" role="status">{ok}</p>}

      {semEquipe.lancamentos > 0 && (
        <p className="xl-nota-folha">
          <strong>{semEquipe.lancamentos} lançamento(s) sem equipe informada</strong> em{" "}
          {semEquipe.atividades} serviço(s). Eles contam no avanço normalmente; só não
          entram no pacote de ninguém.
        </p>
      )}

      {cadastradasSemProducao.length > 0 && (
        <p className="xl-nota-folha">
          Sem lançamento ainda: {cadastradasSemProducao.map(equipe => equipe.name).join(", ")}.
        </p>
      )}

      {divergentes > 0 && (
        <p className="rdd-feedback rdd-feedback-erro" role="alert">
          <strong>{divergentes} pacote(s) com relato de conclusão sem quantidade suficiente.</strong>{" "}
          O serviço não é dado por fechado: corrija a quantidade ou reabra o relato do dia.
        </p>
      )}

      {fechados > 0 && (
        <p className="rdd-feedback" role="status">
          {fechados} pacote(s) fechado(s) — quantidade no planejado e relato confirmando.
        </p>
      )}

      {lista.length > 0 && (
        <div className="lob-tabela-rolagem">
          <table className="xl-tabela">
            <thead>
              <tr>
                <th className="xl-tabela-th" scope="col">Equipe</th>
                <th className="xl-tabela-th" scope="col">Ofício</th>
                <th className="xl-tabela-th" scope="col">Dias</th>
                <th className="xl-tabela-th" scope="col">Lançamentos</th>
                <th className="xl-tabela-th" scope="col">Pacotes (serviço × quantidade)</th>
                <th className="xl-tabela-th" scope="col">Último dia</th>
              </tr>
            </thead>
            <tbody>
              {lista.map(resumo => (
                <tr key={resumo.equipeId}>
                  <th className="xl-tabela-data eqp-equipe" scope="row">
                    {resumo.equipe}
                    {resumo.integrantes > 0 && <span className="xl-tabela-pct"> ({resumo.integrantes})</span>}
                  </th>
                  <td className="xl-tabela-celula">{resumo.oficio ?? "—"}</td>
                  <td className="xl-tabela-celula">{resumo.diasTrabalhados}</td>
                  <td className="xl-tabela-celula">{resumo.lancamentos}</td>
                  <td className="xl-tabela-celula">
                    <ul className="eqp-pacotes">
                      {resumo.pacotes.map(pacote => (
                        <li
                          key={pacote.codigo}
                          className={pacote.fechado ? "concluido" : pacote.divergencia ? "divergente" : undefined}
                        >
                          <strong>{pacote.codigo}</strong> {pacote.nome} —{" "}
                          {quantidadeBr(pacote.quantidade)} de {pacote.planejado != null ? quantidadeBr(pacote.planejado) : "?"}{" "}
                          {pacote.unidade} por esta equipe
                          {pacote.percentual != null ? ` · serviço em ${pacote.percentual.toLocaleString("pt-BR")}%` : ""}
                          {pacote.totalObra !== pacote.quantidade
                            ? ` (${quantidadeBr(pacote.totalObra)} ${pacote.unidade} no total, outras equipes incluídas)`
                            : ""}
                          {pacote.fechado ? " · fechado" : ""}
                          {pacote.divergencia
                            ? " · relato diz concluído, mas falta quantidade — não fecha"
                            : ""}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="xl-tabela-celula">{diaBr(resumo.ultimoDia)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lista.length === 0 && (
        <p className="xl-nota-folha">
          Cadastre a equipe acima e escolha-a no registro do dia para o pacote aparecer.
        </p>
      )}
    </section>
  );
}
