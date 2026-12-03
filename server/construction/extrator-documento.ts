import {
  classificarServico,
  type ExtracaoRecusada,
  type ResultadoDaExtracao,
  type ServicoCandidato,
} from "../../shared/extracao-planta";
import { extrairDeDxf } from "./extrator-dxf";
import { extrairDePlanilha } from "./extrator-planilha";

/**
 * PORTA ÚNICA DA EXTRAÇÃO.
 *
 * A tela manda o documento e recebe ou os serviços candidatos, ou uma recusa com
 * motivo. Não existe "não consegui" mudo: cada formato tem um caminho declarado,
 * e o que não é lido diz o que fazer para ser lido.
 */

export type ExtracaoOuRecusa = ResultadoDaExtracao | ExtracaoRecusada;

export function ehRecusa(resultado: ExtracaoOuRecusa): resultado is ExtracaoRecusada {
  return (resultado as ExtracaoRecusada).ok === false;
}

const extensaoDe = (arquivo: string): string => {
  const partes = arquivo.toLowerCase().split(".");
  return partes.length > 1 ? partes[partes.length - 1] : "";
};

function extrairDeTextoSimples(conteudo: Buffer, arquivo: string): ResultadoDaExtracao {
  const linhas = conteudo.toString("utf8").split(/\r?\n/);
  const itens: ServicoCandidato[] = [];
  linhas.forEach((linha, indice) => {
    const descricao = linha.replace(/\s+/g, " ").trim();
    if (descricao.length < 4 || descricao.length > 200) return;
    const classificacao = classificarServico(descricao);
    if (!classificacao) return;
    itens.push({
      codigo: null,
      descricao,
      unidade: null,
      quantidade: null,
      duracaoDias: null,
      grupo: classificacao.grupo,
      origem: `texto, linha ${indice + 1}`,
      confianca: 0.6,
      evidencia: `Linha ${indice + 1}: "${descricao}".`,
    });
  });

  return {
    fonte: "planilha",
    arquivo,
    itens,
    resumo: { camadas: 0, camadasComGeometria: 0, textos: linhas.length, blocos: 0, ambientes: [] },
    pendencias: itens.length === 0
      ? ["Nenhuma linha do texto foi reconhecida como serviço. Prefira a planilha de serviços ou o desenho DXF."]
      : ["Texto livre não traz unidade nem quantidade: elas precisam ser medidas depois."],
  };
}

export function extrairDeDocumento(input: {
  arquivo: string;
  mimeType?: string | null;
  conteudo: Buffer;
}): ExtracaoOuRecusa {
  const extensao = extensaoDe(input.arquivo);
  switch (extensao) {
    case "dxf":
      return extrairDeDxf(input.conteudo, input.arquivo);
    case "xlsx":
    case "xls":
    case "csv":
      return extrairDePlanilha(input.conteudo, input.arquivo);
    case "txt":
    case "md":
      return extrairDeTextoSimples(input.conteudo, input.arquivo);
    case "dwg":
      return {
        ok: false,
        motivo: "DWG é formato binário fechado; este servidor não abre o arquivo.",
        comoResolver: "No CAD, salve a planta como DXF (Salvar como → DXF) e envie o DXF.",
      };
    case "pdf":
      return {
        ok: false,
        motivo:
          "O servidor não tem leitor de texto de PDF e o provedor de IA configurado (DeepSeek chat) não lê imagem.",
        comoResolver:
          "Envie o DXF da planta ou a planilha de serviços. Para ler PDF ou planta escaneada é preciso configurar um provedor com visão.",
      };
    case "png":
    case "jpg":
    case "jpeg":
      return {
        ok: false,
        motivo:
          "Imagem de planta exige modelo com visão, e o provedor configurado (DeepSeek chat) é apenas texto.",
        comoResolver:
          "Configure um provedor com visão (ex.: GPT-4o ou Gemini) ou envie o DXF da planta.",
      };
    default:
      return {
        ok: false,
        motivo: `Formato "${extensao || "desconhecido"}" não tem extrator neste sistema.`,
        comoResolver: "Envie DXF, XLSX/XLS/CSV, TXT ou MD.",
      };
  }
}
