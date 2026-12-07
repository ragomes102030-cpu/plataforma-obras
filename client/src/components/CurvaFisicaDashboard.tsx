import { useMemo } from "react";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { trpc } from "@/lib/trpc";
import { pctEixo } from "@/lib/pct-eixo";
import { buildSCurve } from "@shared/s-curve";
import {
  calcularProgressoRealPorCodigo,
  realizadoNoDia,
} from "@shared/curva-realizado";
import {
  prepararInsumosDaCurvaFisica,
  acumularProducaoFisica,
  coberturaDeProducao,
} from "@shared/curva-fisica";
import { isPhysicalWeightQaEvidence } from "@shared/physical-weight-qa";
import { lancamentosDaVersaoAtual } from "@shared/producao-vinculo";
import { cpmResultadoAusente } from "@shared/posicao-no-plano";
import { dateAt, indexOf } from "@shared/work-calendar";


/** `yyyy-mm-dd` → `dd/mm/aaaa`, sem passar por fuso (que andava um dia). */
const dataCurta = (iso: string) => {
  const achado = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return achado ? `${achado[3]}/${achado[2]}/${achado[1]}` : String(iso ?? "");
};


export function CurvaFisicaDashboard({
  projetoId,
  codigosExemplo,
  hoje,
  abrirAba,
}: {
  projetoId: number;
  codigosExemplo: ReadonlySet<string>;
  hoje: string;
  abrirAba: (aba: string) => void;
}) {
  const plano = trpc.planning.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false }
  );
  const grade = trpc.planning.grade.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false }
  );
  const producao = trpc.production.entries.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0, retry: false }
  );
  const inicio = grade.data?.inicioObra ?? null;
  const ano = inicio ? Number(inicio.slice(0, 4)) : 0;
  const calendario = trpc.planning.getCalendarForCurve.useQuery(
    { projectId: projetoId, startYear: ano },
    { enabled: projetoId > 0 && ano >= 2000 && ano <= 2100, retry: false }
  );
  const atividades = useMemo(
    () =>
      (plano.data?.activities ?? []).filter(
        a =>
          Number(a.exemplo ?? 0) !== 1 && !codigosExemplo.has(a.wbsCode ?? "")
      ),
    [plano.data, codigosExemplo]
  );
  const base = useMemo(
    () =>
      prepararInsumosDaCurvaFisica(
        atividades.map(a => ({
          activityId: a.id,
          wbsCode: a.wbsCode ?? "",
          quantidade:
            a.plannedQuantity == null ? null : Number(a.plannedQuantity),
          pesoFisico:
            a.physicalWeight == null ? null : Number(a.physicalWeight),
          pesoFisicoAprovado: a.physicalWeightApprovedAt != null && !isPhysicalWeightQaEvidence(a.physicalWeightEvidence),
        }))
      ),
    [atividades]
  );
  const dados = useMemo(() => {
    if (!base.disponivel || !inicio || !calendario.data || !producao.data)
      return null;
    // Só as atividades que compõem a curva entram no CPM, na série e no
    // realizado: uma atividade excluída da curva parcial não pode escondê-la
    // por falta de CPM ou de duração, e código duplicado entra uma só vez
    // (a primeira), como em `prepararInsumosDaCurvaFisica`.
    const atividadePorCodigo = new Map<string, (typeof atividades)[number]>();
    for (const a of atividades) {
      const codigo = (a.wbsCode ?? "").trim();
      if (codigo && base.porAtividade.has(codigo) && !atividadePorCodigo.has(codigo)) {
        atividadePorCodigo.set(codigo, a);
      }
    }
    const atividadesNaCurva = [...atividadePorCodigo.values()];
    // "CPM atual" é o RESULTADO existir, não o carimbo de updatedAt ser mais
    // novo: aprovar pesos e confirmar produção reescrevem a atividade e o
    // trigger carimba updatedAt, o que escondia a curva inteira numa obra com
    // planejamento e execução corretos.
    if (
      atividadesNaCurva.some(
        a =>
          cpmResultadoAusente({
            cpmCalculatedAt: a.cpmCalculatedAt ?? null,
            earlyStart: a.earlyStart ?? null,
            earlyFinish: a.earlyFinish ?? null,
          }) ||
          !a.durationDays ||
          a.durationDays <= 0 ||
          a.earlyStart == null
      )
    )
      return null;
    const cal = {
      weekPattern: calendario.data.weekPattern,
      exceptions: calendario.data.exceptions,
    };
    const curva = buildSCurve(
      atividadesNaCurva.map(a => ({
        id: (a.wbsCode ?? "").trim(),
        duration: a.durationDays,
        earlyStart: a.earlyStart!,
        plannedPercent: base.porAtividade.get((a.wbsCode ?? "").trim())!.peso,
        actualPercent: 0,
      }))
    );
    // O lançamento digitado antes do fork aponta para a atividade da versão
    // anterior; o servidor já resolve o id vigente pelo código da EAP
    // (`activityAtualId`). A chave da curva é o código da EAP (`wbsCode`),
    // não o id: somar pelo id gravado fazia a curva dizer "0 de 19
    // atividades têm produção confirmada" numa obra com 48,3% medidos — o
    // Controle casava por código e a curva, por id. Quando o lançamento não
    // traz o código, ele é resolvido pelo id vigente na lista atual.
    const codigoPorAtividadeId = new Map<number, string>();
    for (const a of atividades) {
      const codigo = (a.wbsCode ?? "").trim();
      if (codigo) codigoPorAtividadeId.set(a.id, codigo);
    }
    const codigoDaEntrada = (e: { codigoEap?: string | null; activityId: number }) =>
      (e.codigoEap ?? "").trim() || (codigoPorAtividadeId.get(e.activityId) ?? "");
    /**
     * PRODUÇÃO ANTES DO INÍCIO PLANEJADO CONTA.
     *
     * A obra 46 começava em 07/12 e tinha medição confirmada de 04/12. O índice
     * do dia saía negativo, e tanto a cobertura quanto a série filtravam por
     * `dia <= hojeNum` com `hojeNum = -1`: o gráfico ficava vazio e o rodapé
     * dizia "0 de 7 atividades" enquanto o Controle mostrava 2,3%.
     *
     * Serviço executado é fato. Ele entra no dia 0 do eixo (a obra ainda não
     * começou no calendário) e a leitura "até hoje" passa a usar esse mesmo
     * limite — o número da curva e o do Controle passam a ser o mesmo.
     */
    const diaDaEntrada = (data: string) => Math.max(0, indexOf(cal, inicio, data));
    const entradas = lancamentosDaVersaoAtual(producao.data)
      .filter(
        e =>
          e.status === "confirmada" &&
          e.unidadeCompativel === true &&
          Number(e.exemplo ?? 0) !== 1 &&
          (!(e.productionDate instanceof Date) || Number.isFinite(e.productionDate.getTime())) &&
          base.porAtividade.has(codigoDaEntrada(e))
      )
      .map(e => ({
        wbsCode: codigoDaEntrada(e),
        quantidade: Number(e.quantity),
        data:
          e.productionDate instanceof Date
            ? e.productionDate.toISOString().slice(0, 10)
            : String(e.productionDate).slice(0, 10),
      }))
      .filter(
        e =>
          /^\d{4}-\d{2}-\d{2}$/.test(e.data) &&
          Number.isFinite(Date.parse(e.data + "T12:00:00Z")) &&
          new Date(e.data + "T12:00:00Z").toISOString().slice(0, 10) === e.data &&
          e.data <= hoje &&
          Number.isFinite(e.quantidade) &&
          e.quantidade >= 0
      )
      .map(e => ({ ...e, dia: diaDaEntrada(e.data) }));
    const hojeNum = hoje < inicio ? -1 : indexOf(cal, inicio, hoje);
    // Até onde o realizado é conhecido: o dia de hoje, ou o dia 0 quando a obra
    // ainda não começou mas já tem serviço executado.
    const limiteRealizado = Math.max(0, hojeNum);
    const pontos = acumularProducaoFisica(
      entradas.map(e => ({ wbsCode: e.wbsCode, quantidade: e.quantidade, dia: e.dia })),
      base.porAtividade
    );
    const entradasDatadas = entradas.map(e => ({ wbsCode: e.wbsCode, dia: e.dia }));
    const cobertura = coberturaDeProducao(entradasDatadas, base.porAtividade, limiteRealizado);
    const fim = Math.max(curva.duration, limiteRealizado, ...pontos.map(p => p.dia));
    const passo = Math.max(1, Math.ceil(fim / 150));
    const dias: number[] = [];
    for (let dia = 0; dia <= fim; dia += passo) dias.push(dia);
    dias.push(fim, curva.duration);
    for (const ponto of pontos) dias.push(ponto.dia);
    dias.push(limiteRealizado);
    const serie = [...new Set(dias)]
      .sort((a, b) => a - b)
      .map(dia => ({
        data: dateAt(cal, inicio, dia),
        planejado: curva.points[Math.min(dia, curva.duration)]?.planned ?? 0,
        realizado:
          pontos.length && dia >= pontos[0]!.dia && dia <= limiteRealizado
            ? realizadoNoDia(pontos, dia)
            : null,
      }));
    /**
     * O NÚMERO DA CURVA, EXPLÍCITO.
     *
     * O gráfico mostrava a linha e a cobertura ("15 de 20 atividades"), mas não
     * dizia o percentual realizado — então comparar com o Controle exigia ler o
     * eixo. É o MESMO cálculo ponderado: se divergir, é defeito.
     */
    const realizadoAteHoje = pontos.length ? realizadoNoDia(pontos, limiteRealizado) : null;
    const planejadoAteHoje = hojeNum < 0
      ? null
      : curva.points[Math.min(Math.max(hojeNum, 0), curva.duration)]?.planned ?? 0;
    /**
     * SEM PONTO NO GRÁFICO, O AVANÇO DO CONTROLE.
     *
     * A curva datada só soma o que foi confirmado até hoje; o Controle soma
     * toda a produção confirmada, sem corte de data. Quando a curva não tem
     * ponto (medição datada depois de hoje, ou fora do calendário), o rodapé
     * mostra o avanço do Controle — o mesmo cálculo ponderado
     * (`calcularProgressoRealPorCodigo`, por código EAP), para a tela nunca
     * dizer "sem produção" enquanto o Controle mostra avanço. Sem produção
     * confirmada, o avanço é zero e o rodapé mantém "sem produção".
     */
    const progressoRealPorCodigo = calcularProgressoRealPorCodigo(
      lancamentosDaVersaoAtual(producao.data).map(e => ({
        codigo: codigoDaEntrada(e) || null,
        quantidade: e.quantity ?? 0,
        status: e.status,
        exemplo: e.exemplo,
        unidadeCompativel: e.unidadeCompativel,
      })),
      atividades.map(a => ({
        codigo: a.wbsCode ?? null,
        planejado: a.plannedQuantity ?? 0,
      }))
    );
    let avancoControle = 0;
    for (const [codigo, progresso] of progressoRealPorCodigo) {
      const peso = base.porAtividade.get(codigo)?.peso;
      if (peso != null) avancoControle += (progresso / 100) * peso;
    }
    return { serie, cobertura, realizadoAteHoje, planejadoAteHoje, avancoControle };
  }, [atividades, base, calendario.data, inicio, hoje, producao.data]);
  const qa = atividades.some(a =>
    isPhysicalWeightQaEvidence(a.physicalWeightEvidence)
  );
  const carregando =
    plano.isPending ||
    grade.isPending ||
    producao.isPending ||
    (ano >= 2000 && calendario.isPending);
  const erro =
    plano.isError || grade.isError || producao.isError || calendario.isError;
  return (
    <section className="ct-card ct-curve" aria-labelledby="ct-curve-title">
      <div className="ct-card-head">
        <div>
          <span className="ct-overline">ACOMPANHAMENTO FÍSICO</span>
          <h3 id="ct-curve-title">Curva S física</h3>
          <p>
            Planejamento e produção confirmada, ponderados pelos pesos físicos
            aprovados.
          </p>
        </div>
      </div>
      {qa && (
        <div className="ct-data-note ct-data-note-qa" role="note">
          Curva operacional aguardando pesos físicos validados.
        </div>
      )}
      {carregando ? (
        <div className="ct-chart-empty" role="status">
          Carregando planejamento e produção…
        </div>
      ) : erro ? (
        <div className="ct-chart-empty" role="alert">
          Não foi possível consultar os dados da curva.
        </div>
      ) : !dados ? (
        <div className="ct-chart-empty">
          <strong>Curva física ainda não disponível</strong>
          <span>
            {qa ? "Substitua os pesos de teste por critérios físicos validados." : "Confira quantidades, pesos aprovados, calendário e CPM atualizado."}
          </span>
          <button type="button" onClick={() => abrirAba("atividades")}>
            Conferir atividades
          </button>
        </div>
      ) : (
        <>
          {base.avisos.length > 0 && (
            <div
              className="ct-data-note"
              role="note"
              title={base.excluidas.length > 0 ? `Atividades fora da curva: ${base.excluidas.join(", ")}` : undefined}
            >
              {base.motivo}
            </div>
          )}
          <div className="ct-chart-key">
            <span className="ct-key-plano">Planejado atual</span>
            <span className="ct-key-real">Produção confirmada (parcial)</span>
          </div>
          <div
            className="ct-chart-box"
            role="img"
            aria-label="Curva física planejada e produção confirmada por data"
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dados.serie}>
                <XAxis dataKey="data" tick={{ fontSize: 10 }} minTickGap={45} />
                {/* Uma casa decimal via pctEixo (antes, sem arredondar, imprimia "100.00000000000001%"). */}
            <YAxis domain={[0, 100]} tickFormatter={pctEixo} />
                <Tooltip
                  formatter={v =>
                typeof v === "number" ? pctEixo(v) : "Sem dado"
                  }
                />
                <Line
                  dataKey="planejado"
                  name="Planejado"
                  stroke="#187d9c"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="realizado"
                  name="Produção confirmada"
                  stroke="#25a6a0"
                  dot={false}
                  isAnimationActive={false}
                  type="stepAfter"
                  connectNulls={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="ct-chart-footer">
            <span data-testid="curva-fisica-numeros">
              {dados.realizadoAteHoje == null
                ? (dados.avancoControle > 0
                  ? `Sem produção confirmada até a data de referência. Avanço do Controle: ${dados.avancoControle.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% (produção confirmada fora do corte de data da curva).`
                  : "Sem produção confirmada até a data de referência.")
                : `Realizado até hoje: ${dados.realizadoAteHoje.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
                  + (dados.planejadoAteHoje == null
                    ? ""
                    : ` · planejado até hoje: ${dados.planejadoAteHoje.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`)}{" "}
              · {dados.cobertura.registradas} de {dados.cobertura.total} atividades têm produção confirmada.
              {inicio && hoje < inicio
                ? ` A obra começa em ${dataCurta(inicio)}; produção registrada antes do início já conta no realizado.`
                : " A curva mostra apenas o registrado."}
              {" "}O percentual é o mesmo avanço ponderado do Controle — se divergir, é defeito.
            </span>
            {/* AGREGADO GROSSEIRO: atividade com código de dois níveis é FASE, não
                serviço. O avanço dela só anda quando a fase inteira anda, e isso
                não é defeito da curva — é do nível de decomposição. Dizer isso
                na tela evita ler "0,0%" como plano errado. */}
            {(() => {
              const macro = atividades.filter(a => (a.wbsCode ?? "").split(".").filter(Boolean).length <= 2);
              if (!atividades.length || macro.length * 2 < atividades.length) return null;
              return (
                <span className="ct-chart-nota" role="note" data-testid="curva-agregado-grosseiro">
                  agregado grosseiro: {macro.length} de {atividades.length} atividades são fase macro, não serviço —
                  o avanço só anda quando a fase inteira anda. Decomponha a fase para medir por serviço.
                </span>
              );
            })()}
            <button type="button" onClick={() => abrirAba("producao")}>
              Conferir produção
            </button>
          </div>
        </>
      )}
    </section>
  );
}
