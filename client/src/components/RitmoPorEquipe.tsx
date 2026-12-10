import { trpc } from "@/lib/trpc";
import { Gauge } from "lucide-react";

/**
 * RITMO POR EQUIPE — o balanceamento da LOB, com nome e sobrenome.
 *
 * A Linha de Balanço compara RITMO: quem anda mais rápido que a predecessora
 * termina a unidade e fica parado. A escadinha mostra o ritmo do PLANO; este
 * bloco mostra o de QUEM executa, cruzando as parcelas da LOB com os
 * lançamentos que carregam a equipe (tela HOJE).
 *
 * Três coisas que a tela não faz, de propósito:
 *  - não estima ritmo de equipe sem medição: mostra "sem medição";
 *  - não divide dias por unidade quando a atividade não tem parcela na LOB —
 *    sem unidade física não existe "por pavimento";
 *  - não esconde as atividades da LOB que ninguém mediu: elas aparecem em número.
 */

const numero = (valor: number | null | undefined, casas = 2) =>
  valor == null || !Number.isFinite(valor)
    ? "—"
    : valor.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

const dataBr = (iso: string) => {
  const achado = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return achado ? `${achado[3]}/${achado[2]}` : iso;
};

export function RitmoPorEquipe({ projetoId }: { projetoId: number }) {
  const ritmo = trpc.production.ritmoPorEquipe.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });

  if (ritmo.isPending) {
    return (
      <section className="ct-card lob-ritmo" aria-labelledby="lob-ritmo-titulo">
        <header className="rdd-head">
          <div>
            <span className="ct-overline"><Gauge size={13} aria-hidden="true" /> RITMO POR EQUIPE</span>
            <h3 id="lob-ritmo-titulo">Carregando ritmo das equipes…</h3>
          </div>
        </header>
      </section>
    );
  }

  if (ritmo.isError) {
    return (
      <section className="ct-card lob-ritmo" aria-labelledby="lob-ritmo-titulo">
        <header className="rdd-head">
          <div>
            <span className="ct-overline"><Gauge size={13} aria-hidden="true" /> RITMO POR EQUIPE</span>
            <h3 id="lob-ritmo-titulo">Ritmo indisponível</h3>
            <p role="alert">Não foi possível consultar o ritmo das equipes: {ritmo.error.message}</p>
          </div>
        </header>
      </section>
    );
  }

  const dados = ritmo.data;
  if (!dados?.temLob) {
    return (
      <section className="ct-card lob-ritmo" aria-labelledby="lob-ritmo-titulo" data-testid="ritmo-por-equipe">
        <header className="rdd-head">
          <div>
            <span className="ct-overline"><Gauge size={13} aria-hidden="true" /> RITMO POR EQUIPE</span>
            <h3 id="lob-ritmo-titulo">Ritmo por equipe</h3>
            <p>
              O ritmo por unidade física nasce das parcelas da Linha de Balanço. Enquanto nenhuma
              atividade tiver parcela por pavimento/bloco, não há ritmo a comparar — distribua as
              atividades por local acima e volte aqui.
            </p>
          </div>
        </header>
      </section>
    );
  }

  const equipes = dados.equipes;

  return (
    <section className="ct-card lob-ritmo" aria-labelledby="lob-ritmo-titulo" data-testid="ritmo-por-equipe">
      <header className="rdd-head">
        <div>
          <span className="ct-overline"><Gauge size={13} aria-hidden="true" /> RITMO POR EQUIPE</span>
          <h3 id="lob-ritmo-titulo">Quem anda em que ritmo</h3>
          <p>
            Dias por unidade física (pavimento, bloco) do plano e o ritmo que a equipe mostrou nos
            lançamentos. Ritmo medido usa medição confirmada com equipe informada no dia.
          </p>
        </div>
      </header>

      {equipes.length === 0 && (
        <p className="xl-nota-folha">
          Nenhuma atividade da LOB tem lançamento com equipe informada. As equipes aparecem aqui
          quando o registro do dia (tela HOJE) disser quem executou.
        </p>
      )}

      {equipes.map(equipe => (
        <div key={equipe.equipeId} className="lob-ritmo-equipe">
          <div className="lob-ritmo-cabecalho">
            <strong>{equipe.equipe}</strong>
            <span>
              {equipe.oficio ?? "sem ofício"}
              {equipe.integrantes > 0 ? ` · ${equipe.integrantes} pessoa(s)` : ""}
            </span>
          </div>

          {equipe.alerta && (
            <p className="rdd-feedback rdd-feedback-erro" role="alert">{equipe.alerta}</p>
          )}

          <div className="lob-tabela-rolagem">
            <table className="xl-tabela">
              <thead>
                <tr>
                  <th className="xl-tabela-th" scope="col">Serviço</th>
                  <th className="xl-tabela-th" scope="col">Janela na LOB</th>
                  <th className="xl-tabela-th" scope="col">Unidades</th>
                  <th className="xl-tabela-th" scope="col">Ritmo planejado</th>
                  <th className="xl-tabela-th" scope="col">Ritmo medido</th>
                  <th className="xl-tabela-th" scope="col">Medição</th>
                </tr>
              </thead>
              <tbody>
                {equipe.operacoes.map(operacao => (
                  <tr key={operacao.atividadeId}>
                    <th className="xl-tabela-data eqp-equipe" scope="row">
                      {operacao.codigo} — {operacao.nome}
                    </th>
                    <td className="xl-tabela-celula">
                      {dataBr(operacao.inicio)} a {dataBr(operacao.fim)}
                    </td>
                    <td className="xl-tabela-celula">{operacao.unidades}</td>
                    <td className="xl-tabela-celula">
                      {operacao.ritmoPlanejado == null
                        ? "—"
                        : `${numero(operacao.ritmoPlanejado)} dia(s)/unidade`}
                    </td>
                    <td className="xl-tabela-celula">
                      {operacao.ritmoMedido == null
                        ? "sem medição"
                        : `${numero(operacao.ritmoMedido)} dia(s)/unidade`}
                      {operacao.desvioPercentual != null && (
                        <span className="xl-tabela-pct">
                          {" "}
                          ({operacao.desvioPercentual > 0 ? "+" : ""}
                          {numero(operacao.desvioPercentual, 1)}%)
                        </span>
                      )}
                    </td>
                    <td className="xl-tabela-celula">
                      {operacao.quantidadeExecutada == null
                        ? "—"
                        : `${numero(operacao.quantidadeExecutada, 3)} ${operacao.unidade ?? ""} em ${operacao.diasTrabalhados} dia(s)`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {equipe.riscoDeEspera && (
            <p className="xl-nota-folha">
              <strong>
                {equipe.riscoDeEspera.sucessora} anda {numero(equipe.riscoDeEspera.diferencaDias)} dia(s)
                por unidade mais rápido que {equipe.riscoDeEspera.anterior}.
              </strong>{" "}
              A frente seguinte termina antes e espera: nivele com mais gente na predecessora ou menos
              na sucessora.
            </p>
          )}
        </div>
      ))}

      {dados.atividadesSemEquipe > 0 && (
        <p className="xl-nota-folha">
          <strong>{dados.atividadesSemEquipe} atividade(s) da LOB sem equipe medida.</strong> Elas têm
          parcela por unidade e nenhum lançamento com equipe — o ritmo delas não é zero, é desconhecido.
        </p>
      )}
    </section>
  );
}
