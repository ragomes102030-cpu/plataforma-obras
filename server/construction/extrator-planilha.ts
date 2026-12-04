import * as XLSX from "xlsx";
import {
  classificarServico,
  normalizarQuantidade,
  normalizarUnidade,
  type ResultadoDaExtracao,
  type ServicoCandidato,
} from "../../shared/extracao-planta";
import { normalizeForMatch } from "../../shared/price-sources/matching";

/**
 * LEITURA DA PLANILHA DE SERVIÇOS.
 *
 * É o documento mais comum na mão do engenheiro: a planilha que ele já usa para
 * orçar. Cada linha vira um serviço candidato com código, descrição, unidade,
 * quantidade e — quando existe — prazo ou produtividade.
 *
 * O cabeçalho é encontrado por sinônimo nas primeiras linhas, porque planilha de
 * obra tem título, cliente e data antes da tabela. Coluna que não é reconhecida
 * não vira palpite: vira pendência.
 */

const SINONIMOS = {
  codigo: ["codigo", "cod", "item", "item codigo", "id", "n"],
  descricao: ["descricao", "servico", "discriminacao", "especificacao", "descricao do servico", "atividade", "etapa"],
  unidade: ["unidade", "unid", "und", "un", "u", "medida", "unidade de medida", "unidade medida"],
  quantidade: ["quantidade", "qtde", "qtd", "quant", "quantitativos", "volume"],
  duracao: ["prazo", "duracao", "dias", "prazo dias", "duracao dias"],
  produtividade: ["produtividade", "prod", "rendimento", "produtividade dia"],
  etapa: ["grupo", "disciplina", "frente", "categoria", "etapa"],
  // Local/ambiente declarado na planilha: vira o local do pacote na EAP, que é o
  // que a tela mostra e a Linha de Balanço usa.
  local: ["local", "localizacao", "ambiente", "pavimento", "torre", "bloco", "setor"],
} as const;

type Coluna = keyof typeof SINONIMOS;

type Cabecalho = {
  linha: number;
  mapa: Partial<Record<Coluna, number>>;
};

function acharCabecalho(linhas: unknown[][]): Cabecalho | null {
  const limite = Math.min(linhas.length, 25);
  let melhor: Cabecalho | null = null;
  let melhorPontos = 0;
  for (let indice = 0; indice < limite; indice += 1) {
    const celulas = linhas[indice].map(celula => normalizeForMatch(String(celula ?? "")));
    const mapa: Partial<Record<Coluna, number>> = {};
    let pontos = 0;
    (Object.keys(SINONIMOS) as Coluna[]).forEach(coluna => {
      const posicao = celulas.findIndex(celula => celula && (SINONIMOS[coluna] as readonly string[]).includes(celula));
      if (posicao >= 0) {
        mapa[coluna] = posicao;
        pontos += coluna === "descricao" ? 2 : 1;
      }
    });
    // Sem descrição não é tabela de serviços.
    if (mapa.descricao == null) continue;
    if (pontos > melhorPontos) {
      melhor = { linha: indice, mapa };
      melhorPontos = pontos;
    }
  }
  return melhor;
}

const textoDaCelula = (valor: unknown): string => {
  if (valor == null) return "";
  if (typeof valor === "string") return valor.replace(/\s+/g, " ").trim();
  if (typeof valor === "number") return Number.isInteger(valor) ? String(valor) : String(valor);
  return String(valor).replace(/\s+/g, " ").trim();
};

export function extrairDePlanilha(conteudo: Buffer, arquivo: string): ResultadoDaExtracao {
  const pasta = XLSX.read(conteudo, { type: "buffer" });
  const nomeDaAba = pasta.SheetNames[0];
  const planilha = nomeDaAba ? pasta.Sheets[nomeDaAba] : undefined;
  const linhas = planilha
    ? XLSX.utils.sheet_to_json<unknown[]>(planilha, { header: 1, blankrows: true, raw: true })
    : [];
  const cabecalho = acharCabecalho(linhas);
  const pendencias: string[] = [];
  const itens: ServicoCandidato[] = [];

  if (!cabecalho) {
    return {
      fonte: "planilha",
      arquivo,
      itens: [],
      resumo: { camadas: 0, camadasComGeometria: 0, textos: 0, blocos: 0, ambientes: [] },
      pendencias: [
        "Não encontrei uma tabela de serviços: nenhuma linha tem coluna de descrição/serviço reconhecível nas primeiras 25 linhas.",
        "Esperado: uma coluna de descrição (ou serviço/discriminação) e, de preferência, unidade e quantidade.",
      ],
    };
  }

  const semUnidade: string[] = [];
  const semClassificacao: string[] = [];
  let comPrazo = 0;

  for (let indice = cabecalho.linha + 1; indice < linhas.length; indice += 1) {
    const linha = linhas[indice] ?? [];
    const descricao = textoDaCelula(linha[cabecalho.mapa.descricao!]);
    // Linha de total, subtotal ou vazia não é serviço.
    if (!descricao || normalizeForMatch(descricao).match(/^(total|subtotal|soma|valor total)\b/)) continue;

    const codigo = cabecalho.mapa.codigo == null ? null : textoDaCelula(linha[cabecalho.mapa.codigo]) || null;
    const unidade = cabecalho.mapa.unidade == null ? null : normalizarUnidade(textoDaCelula(linha[cabecalho.mapa.unidade]));
    const quantidade = cabecalho.mapa.quantidade == null ? null : normalizarQuantidade(linha[cabecalho.mapa.quantidade]);
    const duracao = cabecalho.mapa.duracao == null ? null : normalizarQuantidade(linha[cabecalho.mapa.duracao]);
    const produtividade = cabecalho.mapa.produtividade == null ? null : normalizarQuantidade(linha[cabecalho.mapa.produtividade]);
    const etapa = cabecalho.mapa.etapa == null ? "" : textoDaCelula(linha[cabecalho.mapa.etapa]);

    const classificacao = classificarServico(`${etapa} ${descricao}`);
    if (!classificacao) semClassificacao.push(codigo ?? descricao);
    if (!unidade) semUnidade.push(codigo ?? descricao);

    // Prazo: duração explícita manda; sem ela, quantidade ÷ produtividade.
    let duracaoDias: number | null = null;
    if (duracao != null && duracao > 0) {
      duracaoDias = Math.max(1, Math.ceil(duracao));
      comPrazo += 1;
    } else if (quantidade != null && produtividade != null && produtividade > 0) {
      duracaoDias = Math.max(1, Math.ceil(quantidade / produtividade));
      comPrazo += 1;
    }

    const fonteDaConfianca = [
      unidade != null ? 0.15 : 0,
      quantidade != null ? 0.15 : 0,
      classificacao != null ? 0.2 : 0,
      codigo != null ? 0.1 : 0,
    ].reduce((soma, valor) => soma + valor, 0);

    const unidadeFinal = unidade ?? classificacao?.unidade ?? null;
    const local = cabecalho.mapa.local == null ? "" : textoDaCelula(linha[cabecalho.mapa.local]).slice(0, 180);
    itens.push({
      codigo,
      descricao,
      unidade: unidadeFinal,
      quantidade,
      duracaoDias,
      grupo: classificacao?.grupo ?? "Serviços não classificados",
      origem: `planilha "${nomeDaAba}", linha ${indice + 1}`,
      confianca: Number(Math.min(0.95, 0.4 + fonteDaConfianca).toFixed(2)),
      evidencia: `Linha ${indice + 1}: "${descricao}"${quantidade != null ? ` · ${quantidade} ${unidadeFinal ?? "sem unidade"}` : " · sem quantidade"}${local ? ` · local ${local}` : ""}.`,
      ...(local ? { local } : {}),
    });
  }

  if (itens.length === 0) {
    pendencias.push("A tabela foi encontrada, mas nenhuma linha de serviço pôde ser lida abaixo do cabeçalho.");
  }
  if (semUnidade.length > 0) {
    pendencias.push(`${semUnidade.length} serviço(s) sem unidade reconhecida (ex.: ${semUnidade.slice(0, 5).join(", ")}).`);
  }
  if (semClassificacao.length > 0) {
    pendencias.push(`${semClassificacao.length} serviço(s) sem grupo reconhecido (ex.: ${semClassificacao.slice(0, 5).join(", ")}).`);
  }
  if (itens.length > 0 && comPrazo === 0) {
    pendencias.push("Nenhuma coluna de prazo ou produtividade foi encontrada: as durações ficam para a etapa de atividades.");
  }

  return {
    fonte: "planilha",
    arquivo,
    itens,
    resumo: {
      camadas: 0,
      camadasComGeometria: 0,
      textos: itens.length,
      blocos: 0,
      ambientes: [],
    },
    pendencias,
  };
}
