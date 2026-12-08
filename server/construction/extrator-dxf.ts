import {
  classificarServico,
  type ResultadoDaExtracao,
  type ServicoCandidato,
} from "../../shared/extracao-planta";

/**
 * LEITURA DO DESENHO DXF.
 *
 * A planta do CAD chega como DXF (o DWG precisa ser exportado; o app não carrega
 * biblioteca proprietária). O que existe no arquivo, e o que dá para medir sem
 * adivinhar:
 *
 * - **camada** → serviço. "PAREDES", "PISO-ACABADO", "ELETRICA-TOMADAS" são
 *   nomes que o projetista já usa para agrupar o desenho.
 * - **geometria da camada** → quantidade: polilinha fechada dá área (m²), linhas
 *   dão comprimento (ml).
 * - **bloco inserido** → contagem (portas, janelas, louças, luminárias).
 * - **texto** → nome de ambiente, usado como local — não como serviço.
 *
 * Unidade desconhecida no cabeçalho ($INSUNITS) NÃO vira metro por conta
 * própria: a quantidade sai na unidade do desenho e a pendência é declarada.
 */

type Par = { codigo: number; valor: string };

type Entidade = {
  tipo: string;
  pares: Par[];
};

const leValor = (entidade: Entidade, codigo: number): string | null => {
  const par = entidade.pares.find(item => item.codigo === codigo);
  return par ? par.valor : null;
};

const leNumeros = (entidade: Entidade, codigo: number): number[] =>
  entidade.pares
    .filter(item => item.codigo === codigo)
    .map(item => Number(item.valor))
    .filter(valor => Number.isFinite(valor));

/** Pares (código, valor) do DXF. Cada grupo são duas linhas. */
function lerPares(conteudo: string): Par[] {
  const linhas = conteudo.split(/\r\n|\r|\n/);
  const pares: Par[] = [];
  for (let i = 0; i + 1 < linhas.length; i += 2) {
    const codigo = Number(linhas[i].trim());
    if (!Number.isFinite(codigo)) continue;
    pares.push({ codigo, valor: linhas[i + 1] ?? "" });
  }
  return pares;
}

function lerEntidades(pares: Par[]): { entidades: Entidade[]; insunits: number | null } {
  const entidades: Entidade[] = [];
  let insunits: number | null = null;
  let atual: Entidade | null = null;

  for (let i = 0; i < pares.length; i += 1) {
    const par = pares[i];
    // $INSUNITS vem no HEADER com código 70.
    if (par.codigo === 9 && par.valor.trim() === "$INSUNITS") {
      const proximo = pares[i + 1];
      if (proximo && proximo.codigo === 70) {
        const valor = Number(proximo.valor);
        if (Number.isFinite(valor)) insunits = valor;
      }
      continue;
    }
    if (par.codigo !== 0) {
      if (atual) atual.pares.push(par);
      continue;
    }
    const tipo = par.valor.trim().toUpperCase();
    if (tipo === "ENDSEC" || tipo === "ENDBLK" || tipo === "SEQEND") {
      atual = null;
      continue;
    }
    atual = { tipo, pares: [] };
    entidades.push(atual);
  }
  return { entidades, insunits };
}

/** Fator de conversão para metro a partir de $INSUNITS. */
function fatorParaMetro(insunits: number | null): number | null {
  switch (insunits) {
    case 1: return 0.0254; // polegada
    case 2: return 0.3048; // pé
    case 4: return 0.001; // milímetro
    case 5: return 0.01; // centímetro
    case 6: return 1; // metro
    case 14: return 0.1; // decímetro
    default: return null;
  }
}

function aresta(a: [number, number], b: [number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** Área pela fórmula do cadarço, em unidades do desenho. */
function areaDoPoligono(pontos: Array<[number, number]>): number {
  if (pontos.length < 3) return 0;
  let soma = 0;
  for (let i = 0; i < pontos.length; i += 1) {
    const atual = pontos[i];
    const seguinte = pontos[(i + 1) % pontos.length];
    soma += atual[0] * seguinte[1] - seguinte[0] * atual[1];
  }
  return Math.abs(soma) / 2;
}

type GeometriaDaCamada = {
  comprimento: number;
  area: number;
  blocos: Map<string, number>;
  /**
   * Círculos da camada.
   *
   * É a MEDIDA dos serviços contados em ponto: no desenho elétrico cada tomada,
   * interruptor ou luminária é um círculo. Até 08/12/2026 o extrator contava
   * esses círculos só como "entidades" e entregava o serviço com quantidade
   * nula — na prova com a planta da loja 12×8, 12 tomadas desenhadas viravam
   * "sem quantidade", e 4 das 12 atividades não podiam nem ser criadas.
   * Contar o símbolo é medir o que está desenhado; o que NÃO se faz é afirmar
   * que todo círculo é uma tomada — por isso a confiança fica abaixo do limite
   * de aplicação automática e o engenheiro confirma.
   */
  circulos: number;
  entidades: number;
};

export function extrairDeDxf(conteudo: Buffer | string, arquivo: string): ResultadoDaExtracao {
  const texto = typeof conteudo === "string" ? conteudo : conteudo.toString("latin1");
  const { entidades, insunits } = lerEntidades(lerPares(texto));
  const fator = fatorParaMetro(insunits);

  const camadas = new Map<string, GeometriaDaCamada>();
  const textos: Array<{ camada: string; texto: string }> = [];
  const pendencias: string[] = [];
  let polilinhasAntigas = 0;

  const camadaDe = (entidade: Entidade) => (leValor(entidade, 8) ?? "0").trim() || "0";
  const geometriaDe = (camada: string): GeometriaDaCamada => {
    const existente = camadas.get(camada);
    if (existente) return existente;
    const nova: GeometriaDaCamada = { comprimento: 0, area: 0, blocos: new Map(), circulos: 0, entidades: 0 };
    camadas.set(camada, nova);
    return nova;
  };

  for (const entidade of entidades) {
    const camada = camadaDe(entidade);
    switch (entidade.tipo) {
      case "LINE": {
        const [x1] = leNumeros(entidade, 10);
        const [y1] = leNumeros(entidade, 20);
        const [x2] = leNumeros(entidade, 11);
        const [y2] = leNumeros(entidade, 21);
        if ([x1, y1, x2, y2].every(valor => valor != null)) {
          const alvo = geometriaDe(camada);
          alvo.comprimento += aresta([x1, y1], [x2, y2]);
          alvo.entidades += 1;
        }
        break;
      }
      case "LWPOLYLINE": {
        const xs = leNumeros(entidade, 10);
        const ys = leNumeros(entidade, 20);
        const pontos: Array<[number, number]> = [];
        for (let i = 0; i < Math.min(xs.length, ys.length); i += 1) pontos.push([xs[i], ys[i]]);
        if (pontos.length < 2) break;
        const fechada = (Number(leValor(entidade, 70) ?? 0) & 1) === 1;
        const alvo = geometriaDe(camada);
        for (let i = 0; i < pontos.length - 1; i += 1) alvo.comprimento += aresta(pontos[i], pontos[i + 1]);
        if (fechada) alvo.comprimento += aresta(pontos[pontos.length - 1], pontos[0]);
        if (fechada && pontos.length >= 3) alvo.area += areaDoPoligono(pontos);
        alvo.entidades += 1;
        break;
      }
      case "POLYLINE": {
        // Polilinha no formato antigo: os vértices vêm em entidades VERTEX
        // separadas. Não vale reconstruir aqui — o engenheiro vê a pendência e
        // exporta a planta como LWPOLYLINE.
        polilinhasAntigas += 1;
        geometriaDe(camada).entidades += 1;
        break;
      }
      case "CIRCLE": {
        const [raio] = leNumeros(entidade, 40);
        if (raio != null && raio > 0) {
          const alvo = geometriaDe(camada);
          alvo.comprimento += 2 * Math.PI * raio;
          alvo.circulos += 1;
          alvo.entidades += 1;
        }
        break;
      }
      case "ARC": {
        const [raio] = leNumeros(entidade, 40);
        const inicio = Number(leValor(entidade, 50) ?? NaN);
        const fim = Number(leValor(entidade, 51) ?? NaN);
        if (raio != null && raio > 0 && Number.isFinite(inicio) && Number.isFinite(fim)) {
          const abertura = ((fim - inicio + 360) % 360) || 360;
          const alvo = geometriaDe(camada);
          alvo.comprimento += (abertura / 360) * 2 * Math.PI * raio;
          alvo.entidades += 1;
        }
        break;
      }
      case "INSERT": {
        const bloco = (leValor(entidade, 2) ?? "").trim();
        const alvo = geometriaDe(camada);
        alvo.entidades += 1;
        if (bloco) alvo.blocos.set(bloco, (alvo.blocos.get(bloco) ?? 0) + 1);
        break;
      }
      case "TEXT":
      case "MTEXT": {
        const partes = entidade.pares
          .filter(par => par.codigo === 1 || par.codigo === 3)
          .map(par => par.valor);
        const rotulo = partes.join(" ").replace(/\\P/g, " ").replace(/[{}]/g, " ").trim();
        if (rotulo) textos.push({ camada, texto: rotulo });
        break;
      }
      default:
        break;
    }
  }

  // Área e comprimento no desenho → metro, só quando a unidade está declarada.
  const converterComprimento = (valor: number) => (fator == null ? valor : valor * fator);
  const converterArea = (valor: number) => (fator == null ? valor : valor * fator * fator);

  const itens: ServicoCandidato[] = [];
  const camadasSemClassificacao: string[] = [];
  const camadasComPontoPorSimbolo: string[] = [];
  const camadasMedidasPorComprimento: string[] = [];

  for (const [camada, geometria] of camadas) {
    if (camada === "0" && geometria.entidades === 0) continue;
    const classificacao = classificarServico(camada);
    const area = converterArea(geometria.area);
    const comprimento = converterComprimento(geometria.comprimento);

    let gerouDoBloco = false;
    for (const [bloco, quantidade] of geometria.blocos) {
      const doBloco = classificarServico(bloco);
      if (!doBloco) continue;
      gerouDoBloco = true;
      itens.push({
        codigo: null,
        descricao: bloco,
        unidade: "un",
        quantidade,
        duracaoDias: null,
        grupo: doBloco.grupo,
        origem: `bloco "${bloco}" na camada ${camada}`,
        confianca: Math.min(0.9, doBloco.confianca),
        evidencia: `${quantidade} inserção(ões) do bloco "${bloco}" em ${camada}.`,
      });
    }

    if (!classificacao) {
      if (area > 0.01 || comprimento > 0.01) camadasSemClassificacao.push(camada);
      continue;
    }

    // Área fecha melhor que comprimento para parede/piso; o comprimento só é
    // usado quando não há polígono fechado na camada.
    if (classificacao.unidade === "m²" && area > 0.01) {
      itens.push({
        codigo: null,
        descricao: camada,
        unidade: "m²",
        quantidade: Number(area.toFixed(3)),
        duracaoDias: null,
        grupo: classificacao.grupo,
        origem: `camada ${camada}`,
        confianca: classificacao.confianca,
        evidencia: `Soma das polilinhas fechadas da camada ${camada}: ${area.toFixed(2)} ${fator == null ? "unid² do desenho" : "m²"}.`,
      });
    } else if ((classificacao.unidade === "ml" || classificacao.unidade === "m²") && comprimento > 0.01) {
      itens.push({
        codigo: null,
        descricao: camada,
        unidade: "ml",
        quantidade: Number(comprimento.toFixed(3)),
        duracaoDias: null,
        grupo: classificacao.grupo,
        origem: `camada ${camada}`,
        confianca: Math.min(classificacao.confianca, 0.8),
        evidencia: `Comprimento das linhas da camada ${camada}: ${comprimento.toFixed(2)} ${fator == null ? "unid do desenho" : "m"}.`,
      });
    } else if (!gerouDoBloco && classificacao.unidade !== "m²" && classificacao.unidade !== "ml") {
      /**
       * SERVIÇO CONTADO EM PONTO: O DESENHO CONTA.
       *
       * Tomada, interruptor e luminária são desenhados como círculo — um por
       * ponto. Devolver "sem quantidade" quando existem 12 círculos na camada
       * ELETRICA-TOMADAS é jogar fora a única medida que o arquivo tem: na prova
       * de 08/12/2026 (loja 12×8) isso deixou 4 de 12 serviços sem quantidade e
       * sem poder virar atividade.
       *
       * A confiança fica em 0,55 — abaixo do limite de aplicação automática
       * (0,60) — porque o círculo pode não ser um ponto (pilar, luminária em
       * camada de tomadas). O número sai medido e o engenheiro confirma.
       */
      if (geometria.circulos > 0) {
        itens.push({
          codigo: null,
          descricao: camada,
          unidade: classificacao.unidade,
          quantidade: geometria.circulos,
          duracaoDias: null,
          grupo: classificacao.grupo,
          origem: `camada ${camada}`,
          confianca: 0.55,
          evidencia:
            `${geometria.circulos} símbolo(s) em círculo na camada ${camada}, um por ponto desenhado. `
            + `Confirme a contagem no projeto antes de aprovar.`,
        });
        camadasComPontoPorSimbolo.push(camada);
      } else if (classificacao.unidade === "pt" && comprimento > 0.01) {
        /**
         * CAMADA DE PONTO DESENHADA COMO TUBULAÇÃO: O DESENHO MEDE METRO.
         *
         * Água fria, esgoto e eletroduto são classificados em ponto, mas a
         * planta desenha o TUBO — o que existe no arquivo é comprimento. Antes
         * este caso saía "sem quantidade" e a atividade hidráulica não podia nem
         * ser criada (obra 53: 2 de 12 serviços travados).
         *
         * A quantidade sai em metro, com confiança 0,55 — abaixo do limite de
         * aplicação automática: trocar ponto por metro é inferência nossa, então
         * o engenheiro confirma, e a evidência diz exatamente o que foi medido.
         */
        itens.push({
          codigo: null,
          descricao: camada,
          unidade: "ml",
          quantidade: Number(comprimento.toFixed(3)),
          duracaoDias: null,
          grupo: classificacao.grupo,
          origem: `camada ${camada}`,
          confianca: 0.55,
          evidencia:
            `Comprimento das linhas da camada ${camada}: ${comprimento.toFixed(2)} ${fator == null ? "unid" : "m"}. `
            + `O dicionario classifica esta camada em ponto (${classificacao.unidade}), mas o desenho mede tubulacao: `
            + `a quantidade saiu em metro. Confirme se o servico e medido em metro ou em ponto.`,
        });
        camadasMedidasPorComprimento.push(camada);
      } else {
        // Sem símbolo, o desenho não dá a contagem. O que ele der (comprimento
        // de tubulação, por exemplo) entra na evidência: é pista para o
        // engenheiro informar o número de pontos, não quantidade inventada.
        const pista = comprimento > 0.01
          ? ` O desenho tem ${comprimento.toFixed(2)} ${fator == null ? "unid" : "m"} de linha nesta camada, `
            + `mas o serviço é contado em ${classificacao.unidade}: informe a quantidade de pontos.`
          : "";
        itens.push({
          codigo: null,
          descricao: camada,
          unidade: classificacao.unidade,
          quantidade: null,
          duracaoDias: null,
          grupo: classificacao.grupo,
          origem: `camada ${camada}`,
          confianca: 0.5,
          evidencia:
            `Camada ${camada} tem ${geometria.entidades} elemento(s) desenhado(s); a quantidade não é `
            + `medida pelo desenho (unidade ${classificacao.unidade}).${pista}`,
        });
      }
    }
  }

  const ambientes = Array.from(new Set(
    textos
      .filter(item => item.texto.length >= 2 && item.texto.length <= 40)
      .map(item => item.texto.replace(/\s+/g, " ").trim()),
  ));

  if (fator == null) {
    pendencias.push(
      "O desenho não declara a unidade ($INSUNITS). As quantidades estão na unidade do arquivo; confirme a escala antes de aprovar.",
    );
  }
  if (polilinhasAntigas > 0) {
    pendencias.push(
      `${polilinhasAntigas} polilinha(s) no formato antigo (POLYLINE/VERTEX) não foram medidas. Exporte a planta como LWPOLYLINE para medir área.`,
    );
  }
  if (camadasSemClassificacao.length > 0) {
    pendencias.push(
      `Camadas com geometria e sem serviço reconhecido: ${camadasSemClassificacao.slice(0, 12).join(", ")}${camadasSemClassificacao.length > 12 ? "…" : ""}.`,
    );
  }
  if (camadasComPontoPorSimbolo.length > 0) {
    pendencias.push(
      `Serviços contados por símbolo (um círculo = um ponto): ${camadasComPontoPorSimbolo.slice(0, 12).join(", ")}. `
      + "A contagem vem do desenho e está abaixo da confiança mínima: confirme no projeto antes de aprovar.",
    );
  }
  if (camadasMedidasPorComprimento.length > 0) {
    pendencias.push(
      `Instalação medida por comprimento (o desenho mostra tubulação, não ponto): ${camadasMedidasPorComprimento.slice(0, 12).join(", ")}. `
      + "Confirme se o serviço é medido em metro (ml) ou em ponto (pt) antes de aprovar.",
    );
  }
  if (itens.length === 0) {
    pendencias.push(
      "Nenhum serviço pôde ser reconhecido nas camadas e blocos deste desenho. Nomeie as camadas por serviço (ex.: PAREDES, PISO, PORTA) ou importe a planilha de serviços.",
    );
  }

  return {
    fonte: "dxf",
    arquivo,
    itens,
    resumo: {
      camadas: camadas.size,
      camadasComGeometria: Array.from(camadas.values()).filter(item => item.entidades > 0).length,
      textos: textos.length,
      blocos: Array.from(camadas.values()).reduce((soma, item) => soma + item.blocos.size, 0),
      ambientes: ambientes.slice(0, 50),
    },
    pendencias,
  };
}
