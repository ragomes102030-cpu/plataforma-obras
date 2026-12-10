import { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { ListaLancamentosProducao } from "./ListaLancamentosProducao";
import { EquipesDaProducao } from "./EquipesDaProducao";
import { EstadoCarregando } from "./EstadoCarregando";
import { selectConfirmedProductionEntries } from "@shared/production-entries";
import { temLancamentoRevinculavel } from "@shared/producao-vinculo";
import { calcularAvancoPonderadoDasAtividadesMedidas } from "./production-summary";

/**
 * A aba PRODUÇÃO: a fonte do `% Real`.
 *
 * POR QUE ESTA ABA É A FONSA
 *
 * `% Real` soma apenas lançamentos confirmados; rascunhos ficam no histórico,
 * mas ainda não representam execução medida.
 *
 * POR QUE A GRADE E LINHA × DATA
 *
 * É a forma da planilha, e a forma que deixa bater o olho em "a alvenaria parou
 * em novembro" sem somar coluna por coluna. A soma por atividade vem pronta do
 * backend (\`porAtividade\`), e a grade aqui só desenha: um \`reduce\` no
 * componente para formar a grade é o tipo de conta que diverge do motor.
 *
 * POR QUE EQUIPE ENTRA AQUI (e frente não)
 *
 * A frente é \`activity.phase\`, que a aba ATIVIDADES já mostra. Criar uma
 * segunda dimensão de frente aqui seria o mesmo dado com dois nomes — que foi o
 * defeito da casca de abas.
 *
 * Equipe é outra coisa: não é uma segunda frente, é a dimensão de QUEM. Desde
 * 10/12/2026 o registro do dia pergunta qual equipe executou, e é isso que
 * fecha pacote com os funcionários (equipe × serviço entregue) e mostra quem já
 * terminou e está livre. Por isso o painel de equipes mora nesta aba, depois do
 * livro-razão: primeiro o que foi lançado, depois por quem.
 */

type Linha = {
  codigo: string;
  atividade: string;
  unidade: string | null;
  atividadeId: number;
};

/**
 * Data do dia na grade, lida como texto.
 *
 * `new Date("2026-10-03").toLocaleDateString()` roda em UTC-3 e devolve 02/10:
 * a coluna inteira andava um dia para trás.
 */
function diaBr(dia: string): string {
  const achado = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia));
  if (!achado) return String(dia);
  return `${achado[3]}/${achado[2]}/${achado[1]}`;
}

export function AbaProducao({ projetoId, abrirAba }: { projetoId: number; abrirAba?: (aba: string) => void }) {
  const grade = trpc.production.entries.useQuery({ projectId: projetoId });
  const gradeCrono = trpc.planning.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const utils = trpc.useUtils();

  const revincular = trpc.production.revincularVersaoAtual.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.production.entries.invalidate({ projectId: projetoId }),
        utils.planning.list.invalidate({ projectId: projetoId }),
      ]);
    },
  });
  // As linhas são as atividades do cronograma, na ordem do código. Vêm do
  // `grade`, que já aplicou o motor e sabe a ordem.
  const linhas: Linha[] = useMemo(() => {
    return (gradeCrono.data?.activities ?? []).map(l => ({
      codigo: l.wbsCode,
      atividade: l.name,
      unidade: l.unit ?? null,
      atividadeId: l.id,
    }));
  }, [gradeCrono.data]);

  const todosLancamentos = grade.data ?? [];
  const lancamentos = useMemo(
    () => selectConfirmedProductionEntries(todosLancamentos),
    [todosLancamentos]
  );

  // Carregando ≠ "não há atividades para medir". Esta aba dizia isso com 10-30 s
  // de espera pela frente, numa obra que tem 53 atividades.
  const carregando = projetoId > 0 && (gradeCrono.isPending || grade.isPending);

  if (carregando) {
    return (
      <div className="xl-painel">
        <EstadoCarregando
          rotulo="Carregando o controle de produção…"
          detalhe="Atividades e apontamentos vêm de consultas separadas."
          linhas={5}
        />
      </div>
    );
  }

  if (linhas.length === 0) {
    return (
      <div className="xl-vazia-folha">
        <h3>Não há atividades para medir</h3>
        <p className="xl-vazia-falta">
          A produção é medida por atividade, e ainda não há atividades na obra. Abra
          a aba ATIVIDADES e traga as folhas da EAP — cada folha vira uma linha que
          aceita quantidade.
        </p>
      </div>
    );
  }

  const datas = Array.from(new Set(lancamentos.map(l => new Date(l.productionDate).toISOString().slice(0, 10)))).sort();
  // A chave é o CÓDIGO da EAP, não o id da linha: lançamento antigo aponta para a
  // atividade de uma versão anterior do plano e nunca casava com a coluna de hoje
  // — a grade mostrava tudo em branco e o avanço médio zerado.
  const chaveDoLancamento = (l: { activityId: number; codigoEap?: string | null }) =>
    l.codigoEap ?? String(l.activityId);
  const grade_: Record<string, Record<string, string>> = {};
  const porAtividade: Record<string, string> = {};
  for (const l of lancamentos) {
    const dia = new Date(l.productionDate).toISOString().slice(0, 10);
    const chave = chaveDoLancamento(l);
    grade_[dia] ??= {};
    grade_[dia][chave] = String((Number(grade_[dia][chave] ?? 0) + Number(l.quantity)).toFixed(3));
    porAtividade[chave] = String((Number(porAtividade[chave] ?? 0) + Number(l.quantity)).toFixed(3));
  }
  // Não existe "total geral" de produção: somar m³ com m² e kg não significa
  // nada. O avanço é sempre por atividade, contra a própria quantidade.

  const atividadeDoPlano = (id: number) => gradeCrono.data?.activities?.find(a => a.id === id);
  // Média simples NÃO é avanço físico: soma percentuais de unidades diferentes
  // e dá o mesmo peso a 40 m² de demolição e a 1 vb de administração. O número
  // consolidado só existe quando há peso físico aprovado; sem ele a tela diz o
  // que falta em vez de exibir um percentual enganoso.
  const avancoPonderado = calcularAvancoPonderadoDasAtividadesMedidas(linhas.map(l => {
    const atividade = atividadeDoPlano(l.atividadeId);
    return {
      plannedQuantity: atividade?.plannedQuantity,
      confirmedQuantity: porAtividade[l.codigo],
      physicalWeight: atividade?.physicalWeight,
      physicalWeightApprovedAt: atividade?.physicalWeightApprovedAt,
    };
  }));
  const atividadesMedidas = lancamentos.length;
  const resumoAvanco = avancoPonderado === null
    ? atividadesMedidas === 0 ? "Sem produção confirmada" : "Sem peso físico aprovado"
    : `${avancoPonderado.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const reguaAvanco = avancoPonderado === null
    ? atividadesMedidas === 0
      ? "lançamentos confirmados alimentam o % Real por atividade"
      : "o avanço consolidado exige pesos físicos aprovados na aba Atividades"
    : "ponderado pelos pesos físicos aprovados";

  // Nada de formulário de lançamento aqui.
  //
  // Esta aba tinha DOIS formulários no mesmo scroll — o Registro do Dia (o novo)
  // e um "Registrar produção" antigo, que chamava `production.createEntry`. Eram
  // duas portas com regras diferentes: em 08/12/2026 o caminho antigo aceitou
  // 999 m² numa atividade de 120 m² já concluída (obra 51) enquanto o novo
  // recusava. O lançamento passou a ter uma porta só, a tela Hoje; aqui fica o
  // livro-razão do que já foi lançado.

  return (
    <div className="xl-painel">
      <div className="xl-painel-intro">
        <div>
          <span className="xl-painel-kicker">CONTROLE DE PRODUÇÃO</span>
          <h2>{linhas.length} atividades · {datas.length} {datas.length === 1 ? "dia lançado" : "dias lançados"}</h2>
          <p>
            Avanço físico <strong>{resumoAvanco}</strong>{" "}
            <span className="xl-regua">{reguaAvanco}</span>
          </p>
        </div>
      </div>

      {/* O que fazer a partir daqui mora nas telas certas: registrar é no HOJE
          (com o relato de prazo junto), e as próximas 4 semanas são no
          ACOMPANHAR. Aqui a pergunta é "o que já foi lançado". */}
      {abrirAba && (
        <div className="prod-atalhos">
          <button type="button" className="eap-btn" onClick={() => abrirAba("hoje")}>
            Registrar o dia (HOJE)
          </button>
          <button type="button" className="eap-btn" onClick={() => abrirAba("acompanhar")}>
            Próximas 4 semanas (ACOMPANHAR)
          </button>
        </div>
      )}

      <div className="xl-cartoes">
        <div className="xl-cartao">
          <span className="xl-cartao-titulo">Atividades</span>
          <strong className="xl-cartao-valor">{linhas.length}</strong>
        </div>
        <div className="xl-cartao">
          <span className="xl-cartao-titulo">Dias lançados</span>
          <strong className="xl-cartao-valor">{datas.length}</strong>
        </div>
        <div className="xl-cartao">
          <span className="xl-cartao-titulo">Avanço físico</span>
          <strong className="xl-cartao-valor">
            {resumoAvanco}
          </strong>
        </div>
        <div className="xl-cartao">
          <span className="xl-cartao-titulo">Lançamentos</span>
          <strong className="xl-cartao-valor">{lancamentos.length}</strong>
        </div>
      </div>

      <p className="xl-nota-folha">
        <strong>% Real = Executado ÷ Quantidade.</strong> O que é lançado por
        atividade aparece no painel da obra e na Curva S. Linha em branco é dia
        sem produção — e isso é informação, não falta.
      </p>

      <div className="xl-tabela-container">
        <table className="xl-tabela">
          <thead>
            <tr>
              <th className="xl-tabela-th" scope="col">Data</th>
              {linhas.map(l => (
                <th
                  key={l.codigo}
                  className="xl-tabela-th xl-tabela-th-atividade"
                  scope="col"
                  title={`${l.atividade}${l.unidade ? ` (${l.unidade})` : ""}`}
                >
                  <span className="xl-tabela-codigo">{l.codigo}</span>
                  <span className="xl-tabela-nome">{l.atividade}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {datas.length === 0 ? (
              <tr>
                <td className="xl-vazia" colSpan={linhas.length + 1}>
                  <strong>Nenhum lançamento ainda</strong>
                  <span>
                    Registre o primeiro dia na tela HOJE. Sem medição, o avanço
                    realizado permanece indisponível; a ausência de lançamento não
                    comprova execução zero.
                  </span>
                </td>
              </tr>
            ) : (
              datas.map(dia => (
                <tr key={dia}>
                  <th className="xl-tabela-data" scope="row">
                    {diaBr(dia)}
                  </th>
                  {linhas.map(l => {
                    const v = grade_[dia]?.[l.codigo];
                    const planejado = Number(gradeCrono.data?.activities?.find(a => a.id === l.atividadeId)?.plannedQuantity ?? 0);
                    const realizado = v ? Number(v) : 0;
                    const pct = planejado > 0 ? (realizado / planejado) * 100 : 0;
                    return (
                      <td
                        key={l.codigo}
                        className={`xl-tabela-celula${v != null ? " xl-tabela-celula-valor" : ""}`}
                      >
                        {v ?? ""}
                        {v != null && planejado > 0 && (
                          <span className="xl-tabela-pct">({pct.toFixed(0)}%)</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
            <tr className="xl-tabela-total">
              <th scope="row">TOTAL</th>
              {linhas.map(l => {
                const v = porAtividade[l.codigo];
                const planejado = Number(gradeCrono.data?.activities?.find(a => a.id === l.atividadeId)?.plannedQuantity ?? 0);
                const realizado = v ? Number(v) : 0;
                const pct = planejado > 0 ? (realizado / planejado) * 100 : 0;
                return (
                  <td key={l.codigo} className="xl-tabela-celula xl-tabela-total-celula">
                    <strong>{v ?? "—"}</strong>
                    {v != null && planejado > 0 && (
                      <span className="xl-tabela-pct xl-tabela-pct-total">({pct.toFixed(0)}%)</span>
                    )}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>

      {temLancamentoRevinculavel(todosLancamentos.map(l => l.vinculo)) && (
        <div className="prod-revinculo-aviso" role="status">
          <div>
            <strong>Há lançamentos que ainda não apontam para o plano atual.</strong>
            <span>O sistema pode revincular automaticamente apenas os códigos EAP que continuam iguais na versão atual; data e quantidade não são alteradas.</span>
          </div>
          <button
            type="button"
            className="eap-btn"
            disabled={revincular.isPending}
            onClick={() => revincular.mutate({ projectId: projetoId })}
          >
            {revincular.isPending ? "Revinculando…" : "Revincular ao plano atual"}
          </button>
          {revincular.isSuccess && (
            <span>Revinculados: {revincular.data.relinked}; sem correspondência: {revincular.data.unresolved}.</span>
          )}
        </div>
      )}
      <ListaLancamentosProducao projetoId={projetoId} lancamentos={todosLancamentos} />
      <EquipesDaProducao projetoId={projetoId} />
    </div>
  );
}
