import type { EntradaDaLinha } from "@shared/cronograma-colunas";

export type PontoLob = {
  activityId?: number;
  codigo: string;
  nome: string;
  local: string;
  inicio: string;
  fim: string;
  executado: number;
  quantidade: number | null;
  unidade: string | null;
  /** Serviço global: fora da LOB por decisão registrada, não pendência. */
  foraLob?: boolean;
  motivoForaLob?: string | null;
};
export type SerieLob = {
  chave: string;
  nome: string;
  pontos: PontoLob[];
  repetitiva: boolean;
  /** Serviço isolado com local físico da EAP validado contra unidade cadastrada. */
  localizada?: boolean;
};
export type FaixaLob = { inicio: string; fimExclusivo: string; rotulo: string };
const DIA = 86400000;
export const diaUtc = (iso: string): number => Date.parse(iso + "T12:00:00Z");
export function dataValida(iso: unknown): iso is string {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const valor = diaUtc(iso);
  return Number.isFinite(valor) && new Date(valor).toISOString().slice(0, 10) === iso;
}
export function diaSeguinte(iso: string): string {
  return new Date(diaUtc(iso) + DIA).toISOString().slice(0, 10);
}
export function rotuloMes(iso: string): string {
  const [ano, mes] = iso.split("-");
  const nomes = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  return nomes[Number(mes) - 1] + "/" + ano.slice(2);
}
/** Datas da parcela vencem as globais; nas demais tarefas o ID da atividade
 * vence o código EAP (que pode aparecer em mais de uma atividade). */
export function terminoCorretoLob(l: EntradaDaLinha, finsCalculados: Record<string,string>): string | undefined {
  return /^lob-segmento-\d+-\d+$/.test(l.codigo)
    ? (finsCalculados[l.codigo] ?? finsCalculados[String(l.activityId)])
    : (finsCalculados[String(l.activityId)] ?? finsCalculados[l.codigo]);
}
export function prepararLinhaBalancoVertical(linhas: EntradaDaLinha[], finsCalculados: Record<string, string>, codigosComLocalConfirmado: ReadonlySet<string> = new Set()) {
  const validas = linhas.filter(l => {
    const fim=terminoCorretoLob(l,finsCalculados);
    return !l.marco && dataValida(l.inicio) && dataValida(fim) &&
      diaUtc(fim) >= diaUtc(l.inicio) && Number.isFinite(l.duracao) && l.duracao >= 1;
  });
  const locais = Array.from(new Set(validas.map(l => String(l.pavimento ?? "").trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
  const agrupados = new Map<string, SerieLob>();
  for (const l of validas) {
    // Frente/disciplina NÃO é unidade física: a LOB usa apenas o pavimento explicitamente cadastrado.
    const local = String(l.pavimento ?? "").trim();
    const nome = l.atividade.trim();
    if (!local || !nome) continue;
    // Mesmo nome em disciplinas distintas não forma automaticamente uma série de ritmo.
    const disciplina = String(l.frente ?? "").trim().toLocaleLowerCase("pt-BR");
    const chave = nome.toLocaleLowerCase("pt-BR") + (disciplina ? "|" + disciplina : "");
    if (!agrupados.has(chave)) agrupados.set(chave, { chave, nome, pontos: [], repetitiva: false });
    agrupados.get(chave)!.pontos.push({
      activityId: l.activityId, codigo: l.codigo, nome, local, inicio: l.inicio, fim: terminoCorretoLob(l,finsCalculados)!,
      executado: l.executado, quantidade: l.quantidade, unidade: l.unidade,
    });
  }
  const series = Array.from(agrupados.values()).map(serie => {
    const porLocal = new Set(serie.pontos.map(p => p.local));
    return { ...serie, repetitiva: porLocal.size >= 2 && porLocal.size === serie.pontos.length,
      localizada: serie.pontos.length > 0 && serie.pontos.every(p => codigosComLocalConfirmado.has(p.codigo)),
    };
  }).sort((a,b) => a.nome.localeCompare(b.nome, "pt-BR", {numeric:true}));
  return {
    locais, series,
    semLocal: validas.filter(l => !String(l.pavimento ?? "").trim()).length,
    descartadas: linhas.length - validas.length,
  };
}

/** Segmentos de calendário de verdade: não aproximar mês para 30 dias. */
export function faixasDeTempo(inicio: string, fim: string, escala: "mes" | "quinzena"): FaixaLob[] {
  if (!dataValida(inicio) || !dataValida(fim) || diaUtc(fim) < diaUtc(inicio)) return [];
  const cursor = new Date(diaUtc(inicio));
  cursor.setUTCDate(1);
  const limite = diaSeguinte(fim);
  const resultado: FaixaLob[] = [];
  for (let i = 0; i < 480 && cursor.getTime() < diaUtc(limite); i++) {
    const inicial = cursor.toISOString().slice(0,10);
    const proximo = new Date(cursor);
    if (escala === "mes") proximo.setUTCMonth(proximo.getUTCMonth() + 1, 1);
    else if (cursor.getUTCDate() === 1) proximo.setUTCDate(16);
    else { proximo.setUTCMonth(proximo.getUTCMonth() + 1, 1); }
    if (proximo.getTime() <= cursor.getTime()) break;
    resultado.push({inicio: inicial, fimExclusivo: proximo.toISOString().slice(0,10),
      rotulo: escala === "mes" ? rotuloMes(inicial) : inicial.slice(8,10)+"/"+inicial.slice(5,7)+"/"+inicial.slice(2,4)});
    cursor.setTime(proximo.getTime());
  }
  return resultado;
}

/** Quantidade de tarefas ativas num período/local. Nunca representa produtividade. */
export function ocupacaoNaFaixa(pontos: PontoLob[], local: string, faixa: FaixaLob): PontoLob[] {
  const inicio = diaUtc(faixa.inicio), fim = diaUtc(faixa.fimExclusivo);
  return pontos.filter(p => p.local === local && diaUtc(p.inicio) < fim && diaUtc(p.fim) >= inicio);
}

/** Atividades existentes no cronograma que NÃO integram uma escadinha
 * repetitiva. Continuam visíveis no MESMO eixo temporal, agrupadas pela
 * frente cadastrada; nenhuma frente é convertida em pavimento fictício.
 * Não inferimos localização, equipe ou continuidade entre elas.
 */
export type GrupoContextoLob = { chave:string; nome:string; pontos:PontoLob[] };
export function atividadesForaDaEscadinhaLob(
  linhas:EntradaDaLinha[],
  finsCalculados:Record<string,string>,
  seriesRepetitivas:readonly SerieLob[],
):GrupoContextoLob[] {
  const codigosRepetitivos = new Set(seriesRepetitivas.flatMap(s=>s.pontos.map(p=>p.codigo)));
  const grupos = new Map<string,GrupoContextoLob>();
  for(const l of linhas) {
    const fim=terminoCorretoLob(l,finsCalculados);
    if(l.marco || codigosRepetitivos.has(l.codigo) ||
      !dataValida(l.inicio) || !dataValida(fim) ||
      fim<l.inicio ||
      !Number.isFinite(l.duracao) || l.duracao<1) continue;
    const nome=(l.frente??"").trim()||"Outras atividades da EAP";
    const foraLob=l.lobApplicability==="fora_lob";
    // Serviço global tem grupo próprio: "fora da LOB por decisão" não é a mesma
    // coisa que "ainda sem localização", e misturar os dois fazia a tela pedir
    // local para mobilização, administração e entrega da obra.
    const chave=foraLob?"fora-da-lob":nome.toLocaleLowerCase("pt-BR");
    if(!grupos.has(chave)) grupos.set(chave,{chave,nome:foraLob?"Serviços globais (fora da LOB)":nome,pontos:[]});
    grupos.get(chave)!.pontos.push({
      activityId:l.activityId,codigo:l.codigo,nome:l.atividade,local:String(l.pavimento??"").trim(),
      inicio:l.inicio,fim,
      executado:l.executado,quantidade:l.quantidade,unidade:l.unidade,
      foraLob,motivoForaLob:l.lobApplicabilityReason??null,
    });
  }
  return [...grupos.values()].map(grupo=>({
    ...grupo,pontos:grupo.pontos.sort((a,b)=>a.inicio.localeCompare(b.inicio)||a.codigo.localeCompare(b.codigo,"pt-BR",{numeric:true})),
  })).sort((a,b)=>a.pontos[0]!.inicio.localeCompare(b.pontos[0]!.inicio)||
    a.nome.localeCompare(b.nome,"pt-BR",{numeric:true}));
}

/**
 * A EAP possui o local editável, mas o campo legado 'pavimento' de
 * schedule_activities contém disciplinas. Só vinculamos uma atividade a uma
 * unidade física se a EAP informar explicitamente o NOME ou CÓDIGO de uma
 * production_unit da mesma obra. Nenhum agrupamento pelo nome da atividade.
 * A versão da EAP deve ser a mesma das atividades exibidas.
 */
export function aplicarLocaisDaEapNaLob(
  linhas: readonly EntradaDaLinha[],
  nodos: readonly {code:string;location:string|null}[],
  unidades: readonly {code:string;name:string}[],
  idsComParcelas: ReadonlySet<number> = new Set(),
  codigosComParcelas: ReadonlySet<string> = new Set(),
): {linhas:EntradaDaLinha[]; codigosConfirmados:Set<string>} {
  const nomes = new Map<string, Set<number>>();
  for (const [index,u] of unidades.entries()) {
    for (const valor of [u.code,u.name]) {
      const k=valor.trim().toLocaleLowerCase("pt-BR");
      if (!k) continue;
      const candidatos=nomes.get(k)??new Set<number>();
      candidatos.add(index);
      nomes.set(k,candidatos);
    }
  }
  const porCodigo = new Map(nodos.map(n=>[n.code,n.location]));
  const codigosConfirmados = new Set<string>();
  const saida = linhas.map(l=>{
    // Saldo de um pacote multilocal não herda a localização integral da EAP.
    if(l.activityId!=null ? idsComParcelas.has(l.activityId) : codigosComParcelas.has(l.codigo)) return {...l,pavimento:null};
    const informado=porCodigo.get(l.codigo);
    const candidatos=informado?nomes.get(informado.trim().toLocaleLowerCase("pt-BR")):undefined;
    const unidade=candidatos?.size===1?unidades[[...candidatos][0]!]:undefined;
    const local=unidade&&!/did[aá]tic/i.test(unidade.name)?unidade.name:undefined;
    if(!local) return {...l};
    codigosConfirmados.add(l.codigo);
    return {...l,pavimento:local};
  });
  return {linhas:saida,codigosConfirmados};
}
