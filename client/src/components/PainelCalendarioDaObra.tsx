import { useMemo, useState } from "react";
import { CalendarDays, Plus, RotateCcw, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";

/**
 * CALENDÁRIO DA OBRA — os dias que o cronograma realmente conta.
 *
 * O motor de datas usa o calendário da obra (dias úteis da semana + exceções:
 * feriado, facultativo, dia trabalhado). Até aqui esse calendário existia no
 * banco e no cálculo, mas não tinha tela: o engenheiro via a data mudar sem
 * saber por quê, e não conseguia dizer "sábado é dia de trabalho nesta obra" ou
 * "aqui tem feriado municipal".
 *
 * Regra de ouro: toda alteração invalida grade, plano e as duas consultas de
 * calendário. A data tem de responder na hora — calendário que só vale depois de
 * recarregar a página é pior que não ter calendário.
 */

const DIAS = [
  { valor: 1, rotulo: "Seg" },
  { valor: 2, rotulo: "Ter" },
  { valor: 3, rotulo: "Qua" },
  { valor: 4, rotulo: "Qui" },
  { valor: 5, rotulo: "Sex" },
  { valor: 6, rotulo: "Sáb" },
  { valor: 0, rotulo: "Dom" },
] as const;

const TIPOS = [
  { valor: "national_holiday", rotulo: "Feriado (não é dia útil)" },
  { valor: "facultative", rotulo: "Facultativo (não é dia útil)" },
  { valor: "working", rotulo: "Dia trabalhado (dia útil — compensa)" },
  { valor: "observance", rotulo: "Data comemorativa (dia útil — trabalha)" },
] as const;

const TIPO_ROTULO: Record<string, string> = {
  national_holiday: "Feriado (não é dia útil)",
  facultative: "Facultativo (não é dia útil)",
  working: "Dia trabalhado (dia útil)",
  observance: "Comemorativa (dia útil)",
};

const dataBr = (iso: string) => {
  const achado = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return achado ? `${achado[3]}/${achado[2]}/${achado[1]}` : String(iso);
};

export function PainelCalendarioDaObra({ projetoId }: { projetoId: number }) {
  const utils = trpc.useUtils();
  const calendario = trpc.planning.getCalendar.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const [data, setData] = useState("");
  const [tipo, setTipo] = useState<(typeof TIPOS)[number]["valor"]>("national_holiday");
  const [nome, setNome] = useState("");
  const [mensagem, setMensagem] = useState<string | null>(null);

  // Alterar o calendário muda TODA data do cronograma: invalida tudo que mostra
  // data, não só a consulta do calendário.
  const revalidar = async () => {
    await Promise.all([
      utils.planning.getCalendar.invalidate({ projectId: projetoId }),
      utils.planning.getCalendarForCurve.invalidate(),
      utils.planning.grade.invalidate({ projectId: projetoId }),
      utils.planning.list.invalidate({ projectId: projetoId }),
    ]);
  };
  const aoFalhar = (erro: { message: string }) => setMensagem(erro.message);

  const salvarSemana = trpc.planning.saveCalendar.useMutation({
    onSuccess: async () => {
      setMensagem("Dias úteis atualizados — o cronograma já está contando com eles.");
      await revalidar();
    },
    onError: aoFalhar,
  });
  const adicionar = trpc.planning.addCalendarException.useMutation({
    onSuccess: async () => {
      setMensagem(`Exceção registrada em ${dataBr(data)}.`);
      setData("");
      setNome("");
      await revalidar();
    },
    onError: aoFalhar,
  });
  const remover = trpc.planning.removeCalendarException.useMutation({
    onSuccess: async (_resultado, variaveis) => {
      setMensagem(`Exceção de ${dataBr(variaveis.date)} removida.`);
      await revalidar();
    },
    onError: aoFalhar,
  });
  const semear = trpc.planning.seedCalendarFromDefault.useMutation({
    onSuccess: async (_resultado, variaveis) => {
      setMensagem(`Feriados nacionais de ${variaveis.ano} carregados a partir do calendário padrão.`);
      await revalidar();
    },
    onError: aoFalhar,
  });

  const dados = calendario.data;
  const uteis = dados?.weekPattern.workingWeekdays ?? [];
  const excecoes = useMemo(
    () => [...(dados?.exceptions ?? [])].sort((a, b) => a.date.localeCompare(b.date)),
    [dados]
  );

  const alternarDia = (dia: number) => {
    const proximos = uteis.includes(dia) ? uteis.filter(item => item !== dia) : [...uteis, dia];
    if (proximos.length === 0) {
      setMensagem("O calendário precisa de pelo menos um dia útil na semana.");
      return;
    }
    setMensagem(null);
    salvarSemana.mutate({
      projectId: projetoId,
      name: dados?.nome ?? "Calendário da obra",
      workingWeekdays: [...proximos].sort((a, b) => a - b),
    });
  };

  return (
    <details className="calendario-obra" data-testid="calendario-da-obra">
      <summary>
        <CalendarDays size={14} aria-hidden="true" /> Calendário da obra
        <span className="calendario-resumo">
          {uteis.map(dia => DIAS.find(item => item.valor === dia)?.rotulo).filter(Boolean).join(" · ")}
          {excecoes.length > 0 ? ` · ${excecoes.length} exceção(ões)` : ""}
        </span>
      </summary>

      <div className="calendario-corpo">
        {calendario.isPending ? (
          <p className="calendario-nota">Lendo o calendário da obra…</p>
        ) : calendario.isError ? (
          <p className="calendario-nota" role="alert">
            Não foi possível ler o calendário: {calendario.error.message}
          </p>
        ) : (
          <>
            <p className="calendario-nota">
              {dados?.nome ?? "Calendário da obra"} · referência {dados?.ano ?? "—"} ·{" "}
              {dados?.origem === "obra"
                ? "calendário próprio da obra"
                : "padrão brasileiro (5x2 + feriados nacionais) — o primeiro ajuste grava estes feriados na obra"}{" "}
              · o cronograma conta os dias úteis abaixo e desconta as exceções.
            </p>

            <div className="calendario-dias" role="group" aria-label="Dias úteis da semana">
              {DIAS.map(dia => (
                <button
                  key={dia.valor}
                  type="button"
                  className={uteis.includes(dia.valor) ? "ativo" : ""}
                  aria-pressed={uteis.includes(dia.valor)}
                  disabled={salvarSemana.isPending}
                  onClick={() => alternarDia(dia.valor)}
                >
                  {dia.rotulo}
                </button>
              ))}
            </div>

            <div className="calendario-form">
              <label>
                <span>Data</span>
                <input type="date" value={data} onChange={evento => setData(evento.target.value)} aria-label="Data da exceção" />
              </label>
              <label>
                <span>Tipo</span>
                <select value={tipo} onChange={evento => setTipo(evento.target.value as typeof tipo)} aria-label="Tipo da exceção">
                  {TIPOS.map(item => (
                    <option key={item.valor} value={item.valor}>{item.rotulo}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Nome (opcional)</span>
                <input value={nome} maxLength={180} onChange={evento => setNome(evento.target.value)} placeholder="Ex.: Aniversário da cidade" aria-label="Nome da exceção" />
              </label>
              <button
                type="button"
                disabled={!data || adicionar.isPending}
                onClick={() => { setMensagem(null); adicionar.mutate({ projectId: projetoId, date: data, type: tipo, name: nome.trim() || undefined }); }}
              >
                <Plus size={13} /> {adicionar.isPending ? "Registrando…" : "Registrar exceção"}
              </button>
              <button
                type="button"
                className="secundario"
                disabled={semear.isPending}
                title="Carrega os feriados nacionais do ano de referência do calendário."
                onClick={() => { setMensagem(null); semear.mutate({ projectId: projetoId, ano: dados?.ano ?? new Date().getFullYear() }); }}
              >
                <RotateCcw size={13} /> {semear.isPending ? "Carregando…" : "Feriados nacionais do ano"}
              </button>
            </div>

            {mensagem && <p className="calendario-mensagem" role="status">{mensagem}</p>}

            {excecoes.length === 0 ? (
              <p className="calendario-nota">Nenhuma exceção registrada: o cronograma conta só os dias úteis da semana.</p>
            ) : (
              <ul className="calendario-excecoes">
                {excecoes.map(excecao => (
                  <li key={excecao.date}>
                    <strong>{dataBr(excecao.date)}</strong>
                    <span>{TIPO_ROTULO[excecao.type] ?? excecao.type}</span>
                    <span className="calendario-excecao-nome">{excecao.name || "—"}</span>
                    <button
                      type="button"
                      aria-label={`Remover exceção de ${dataBr(excecao.date)}`}
                      disabled={remover.isPending}
                      onClick={() => { setMensagem(null); remover.mutate({ projectId: projetoId, date: excecao.date }); }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </details>
  );
}
