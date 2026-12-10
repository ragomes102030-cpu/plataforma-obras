import { describe, expect, it } from "vitest";
import { faseDeExecucao, frenteDaAtividade, redeDePrecedencia, validarCoberturaDaRede } from "./sequenciamento";

/**
 * A ordem de execução NÃO é a ordem dos códigos da EAP.
 *
 * Estes testes usam os serviços reais da obra 35, na ordem em que o código da
 * EAP os numerou: é essa numeração que produziu "Limpeza final e entrega" em 3º
 * lugar e tudo crítico.
 */
describe("faseDeExecucao", () => {
  it("limpeza final é entrega, não preliminar", () => {
    expect(faseDeExecucao("Limpeza final e entrega")).toBe("limpeza_entrega");
    // "limpeza" sozinha continua sendo do começo da obra.
    expect(faseDeExecucao("Limpeza do terreno")).toBe("preliminares");
  });

  it("classifica pelos termos e cai no grupo quando o nome não decide", () => {
    expect(faseDeExecucao("Alvenaria de bloco cerâmico 14 cm")).toBe("alvenaria");
    expect(faseDeExecucao("Chapisco e reboco interno das paredes")).toBe("regularizacao");
    expect(faseDeExecucao("Piso porcelanato 90x90")).toBe("acabamento");
    expect(faseDeExecucao("Instalação elétrica: tomadas 2P+T")).toBe("instalacoes");
    expect(faseDeExecucao("Impermeabilização da laje de cobertura")).toBe("impermeabilizacao");
    expect(faseDeExecucao("Pintura látex acrílica nas paredes e forro")).toBe("pintura");
    expect(faseDeExecucao("Serviço sem palavra conhecida", "Esquadrias")).toBe("esquadrias_loucas");
    expect(faseDeExecucao("Serviço sem palavra conhecida")).toBe("nao_classificado");
  });

  it("não confunde porta com importação nem parede com pintura de parede", () => {
    expect(faseDeExecucao("Importação de arquivo")).toBe("nao_classificado");
    expect(faseDeExecucao("Pintura látex acrílica nas paredes")).toBe("pintura");
  });
});

describe("redeDePrecedencia", () => {
  const atividades = [
    { id: 1, wbsCode: "1.1.1", name: "Serviços preliminares: tapume, placa de obra e limpeza" },
    { id: 2, wbsCode: "1.1.2", name: "Demolição de divisórias existentes e retirada de entulho" },
    { id: 3, wbsCode: "1.1.3", name: "Limpeza final e entrega" },
    { id: 4, wbsCode: "1.2.1", name: "Alvenaria de bloco cerâmico 14 cm" },
    { id: 5, wbsCode: "1.3.1", name: "Chapisco e reboco interno das paredes" },
    { id: 6, wbsCode: "1.3.3", name: "Piso porcelanato 90x90" },
    { id: 7, wbsCode: "1.4.1", name: "Pintura látex acrílica nas paredes e forro" },
    { id: 8, wbsCode: "1.6.1", name: "Instalação elétrica: tomadas 2P+T" },
    { id: 9, wbsCode: "1.7.1", name: "Instalação hidráulica: água fria" },
    { id: 10, wbsCode: "1.9.1", name: "Impermeabilização da laje de cobertura" },
  ];

  it("coloca a limpeza final como último serviço, não como terceiro", () => {
    const rede = redeDePrecedencia(atividades);
    const ultimaFase = rede.fases.at(-1)!;
    expect(ultimaFase.chave).toBe("limpeza_entrega");
    expect(ultimaFase.atividades).toEqual([3]);
    const terceiraFase = rede.fases[2];
    expect(terceiraFase.chave).not.toBe("limpeza_entrega");
    // A limpeza fecha a cadeia: nada depende dela e tudo que vem antes a alcança
    // por transitividade — alvenaria, revestimento e pintura nunca ficam depois.
    expect(rede.vinculos.filter(v => v.predecessorId === 3)).toHaveLength(0);
    const sucessores = new Map<number, number[]>();
    for (const vinculo of rede.vinculos) {
      sucessores.set(vinculo.predecessorId, [...(sucessores.get(vinculo.predecessorId) ?? []), vinculo.successorId]);
    }
    const alcancam = (origem: number, alvo: number): boolean => {
      const fila = [origem];
      const vistos = new Set<number>();
      while (fila.length) {
        const atual = fila.shift()!;
        if (atual === alvo) return true;
        if (vistos.has(atual)) continue;
        vistos.add(atual);
        fila.push(...(sucessores.get(atual) ?? []));
      }
      return false;
    };
    for (const anterior of [1, 2, 4, 5, 6, 7, 8, 10]) {
      expect(alcancam(anterior, 3)).toBe(true);
    }
  });

  it("deixa atividades da mesma fase em paralelo, sem vínculo entre elas", () => {
    const rede = redeDePrecedencia(atividades);
    const instalacoes = rede.fases.find(fase => fase.chave === "instalacoes")!;
    expect(instalacoes.atividades).toEqual([8, 9]);
    // Elétrica e hidráulica não dependem uma da outra.
    const entreEletricaEHidraulica = rede.vinculos.filter(
      vinculo =>
        (vinculo.predecessorId === 8 && vinculo.successorId === 9) ||
        (vinculo.predecessorId === 9 && vinculo.successorId === 8)
    );
    expect(entreEletricaEHidraulica).toHaveLength(0);
  });

  it("liga a fase seguinte a TODAS as atividades da anterior (a fase fecha quando o serviço fecha)", () => {
    const rede = redeDePrecedencia(atividades);
    // preliminares (1,2) → alvenaria (4)
    const paraAlvenaria = rede.vinculos.filter(vinculo => vinculo.successorId === 4).map(vinculo => vinculo.predecessorId);
    expect(paraAlvenaria.sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it("a rede inteira é um componente conexo quando todos os serviços têm fase", () => {
    const rede = redeDePrecedencia(atividades);
    expect(rede.semFase).toEqual([]);
    expect(rede.conexa).toBe(true);
    expect(rede.componentes).toBe(1);
    const cobertura = validarCoberturaDaRede(rede);
    expect(cobertura.completa).toBe(true);
    expect(cobertura.alerta).toBeNull();
    const ligados = new Set<number>();
    for (const vinculo of rede.vinculos) {
      ligados.add(vinculo.predecessorId);
      ligados.add(vinculo.successorId);
    }
    expect([...ligados].sort((a, b) => a - b)).toEqual(atividades.map(item => item.id));
  });

  it("não inventa vínculo para serviço sem fase: declara a lacuna", () => {
    const rede = redeDePrecedencia([
      { id: 1, wbsCode: "1.1", name: "Alvenaria de bloco" },
      { id: 2, wbsCode: "1.2", name: "Xyzzy" },
    ]);
    expect(rede.semFase).toEqual([2]);
    expect(rede.vinculos).toHaveLength(0);
  });

  it("todo vínculo carrega o motivo e é FS", () => {
    const rede = redeDePrecedencia(atividades);
    expect(rede.vinculos.length).toBeGreaterThan(0);
    for (const vinculo of rede.vinculos) {
      expect(vinculo.type).toBe("FS");
      expect(vinculo.lag).toBe(0);
      expect(vinculo.motivo.length).toBeGreaterThan(0);
    }
  });

  it("é determinístico: a ordem de entrada não muda a rede", () => {
    const invertidas = [...atividades].reverse();
    expect(redeDePrecedencia(invertidas)).toEqual(redeDePrecedencia(atividades));
  });
});

/**
 * OS 20 SERVIÇOS DA PROPOSTA DE REFORMA DO ARQUIMEDES.
 *
 * Nenhum pode ficar sem fase: atividade sem fase entra na rede sem nenhum
 * vínculo, a rede sai desconectada em blocos e o CPM de uma obra recém-criada
 * vem inválido (foi o que aconteceu na prova "obra do zero").
 */
describe("sequenciamento da proposta de reforma", () => {
  const SERVICOS: Array<[string, string]> = [
    ["1.1.1", "Mobilização, canteiro e sinalização"],
    ["1.1.2", "Proteção da loja e das áreas comuns do edifício"],
    ["1.2.1", "Demolição de alvenarias internas"],
    ["1.2.2", "Remoção de revestimentos, louças e metais"],
    ["1.2.3", "Remoção de esquadrias e forros existentes"],
    ["1.3.1", "Adequação da rede de água fria"],
    ["1.3.2", "Adequação da rede de esgoto e ventilação"],
    ["1.3.3", "Testes de estanqueidade"],
    ["1.4.1", "Adequação de circuitos e quadro de distribuição"],
    ["1.4.2", "Infraestrutura de conduítes, caixas e pontos"],
    ["1.5.1", "Alvenaria de vedação e encunhamento"],
    ["1.5.2", "Forro de gesso, sancas e iluminação"],
    ["1.6.1", "Revestimento cerâmico de piso"],
    ["1.6.2", "Revestimento cerâmico de parede"],
    ["1.7.1", "Instalação de esquadrias de alumínio"],
    ["1.7.2", "Instalação de balcão e mobiliário fixo do atendimento"],
    ["1.8.1", "Preparação de superfícies e pintura"],
    ["1.8.2", "Rejuntes, silicone e acabamentos"],
    ["1.9.1", "Limpeza fina"],
    ["1.9.2", "Testes finais e entrega"],
  ];

  it("todo serviço tem fase — nenhum fica fora da rede", () => {
    for (const [codigo, nome] of SERVICOS) {
      expect({ codigo, fase: faseDeExecucao(nome) }).toEqual({ codigo, fase: expect.not.stringMatching(/nao_classificado/) });
    }
  });

  it("a rede dos 20 serviços é um componente conexo e a entrega fecha a obra", () => {
    const rede = redeDePrecedencia(SERVICOS.map(([wbsCode, name], indice) => ({ id: indice + 1, wbsCode, name })));
    expect(rede.semFase).toEqual([]);
    const ligadas = new Set(rede.vinculos.flatMap(vinculo => [vinculo.predecessorId, vinculo.successorId]));
    expect(ligadas.size).toBe(SERVICOS.length);
    expect(rede.fases.at(-1)?.chave).toBe("limpeza_entrega");
    expect(rede.fases.map(fase => fase.chave)).toEqual([
      "preliminares", "alvenaria", "instalacoes", "acabamento", "esquadrias_loucas", "pintura", "limpeza_entrega",
    ]);
  });

  it("remoção é preliminar, revestimento cerâmico de parede é acabamento", () => {
    expect(faseDeExecucao("Remoção de esquadrias e forros existentes")).toBe("preliminares");
    expect(faseDeExecucao("Remoção de revestimentos, louças e metais")).toBe("preliminares");
    expect(faseDeExecucao("Revestimento cerâmico de parede")).toBe("acabamento");
    expect(faseDeExecucao("Alvenaria de vedação e encunhamento")).toBe("alvenaria");
  });
});

describe("validarCoberturaDaRede", () => {
  it("atividade sem fase deixa a cobertura incompleta e o alerta diz quantas", () => {
    const rede = redeDePrecedencia([
      { id: 1, wbsCode: "1.1.1", name: "Alvenaria de vedação e encunhamento" },
      { id: 2, wbsCode: "1.1.2", name: "Serviço sem palavra conhecida" },
    ]);
    const cobertura = validarCoberturaDaRede(rede);
    expect(cobertura.completa).toBe(false);
    expect(cobertura.semFase).toEqual([2]);
    expect(cobertura.alerta ?? "").toContain("1 atividade sem fase");
  });

  it("rede dividida em dois blocos deixa a cobertura incompleta", () => {
    const cobertura = validarCoberturaDaRede({
      vinculos: [],
      fases: [
        { chave: "alvenaria", rotulo: "Alvenaria", atividades: [1] },
        { chave: "pintura", rotulo: "Pintura", atividades: [2] },
      ],
      semFase: [],
      conexa: false,
      componentes: 2,
    });
    expect(cobertura.completa).toBe(false);
    expect(cobertura.alerta ?? "").toContain("2 blocos desconectados");
  });
});

describe("termos que faltavam em FASES_DE_EXECUCAO", () => {  it("rejuntamento é acabamento", () => {
    expect(faseDeExecucao("Rejuntamento das juntas do porcelanato")).toBe("acabamento");
  });

  it("sifão é instalações", () => {
    expect(faseDeExecucao("Instalação de sifão")).toBe("instalacoes");
  });
});

// Obra 48: "Implantação e suporte de obra" (1.1) e "Instalações prediais"
// (1.4 do agente, 1.5 do template) não tinham termo em FASES_DE_EXECUCAO e
// caíam em nao_classificado: a rede saía com 2 atividades fora. Com os termos
// novos, as 7 folhas têm fase e a rede é um componente conexo com 6 vínculos.
describe("sequenciamento da EAP da obra 48", () => {  const NOMES_DO_AGENTE: Array<[string, string]> = [
    ["1.1", "Implantação e suporte de obra"],
    ["1.2", "Infraestrutura e fundações"],
    ["1.3", "Estrutura e vedação"],
    ["1.4", "Instalações prediais"],
    ["1.5", "Acabamentos e revestimentos"],
    ["1.6", "Esquadrias e pintura"],
    ["1.7", "Entrega e desmobilização"],
    ];
  const NOMES_DO_TEMPLATE: Array<[string, string]> = [
    ["1.1", "Implantação e suporte de obra"],
    ["1.2", "Infraestrutura e fundações"],
    ["1.3", "Estrutura de concreto"],
    ["1.4", "Vedações em alvenaria"],
    ["1.5", "Instalações prediais (sistemas a confirmar)"],
    ["1.6", "Acabamentos e componentes internos (escopo a confirmar)"],
    ["1.7", "Comissionamento, documentação e entrega"],
    ];


  it("implantação é preliminar e instalações prediais são instalações", () => {
    expect(faseDeExecucao("Implantação e suporte de obra")).toBe("preliminares");
    expect(faseDeExecucao("Infraestrutura e fundações")).toBe("terra_fundacao");
    expect(faseDeExecucao("Instalações prediais")).toBe("instalacoes");
    expect(faseDeExecucao("Instalações prediais (sistemas a confirmar)")).toBe("instalacoes");
  });


  it("a rede das 7 folhas do agente é uma cadeia conexa, com cobertura completa", () => {
    const rede = redeDePrecedencia(NOMES_DO_AGENTE.map(([wbsCode, name], indice) => ({ id: indice + 1, wbsCode, name })));
    expect(rede.semFase).toEqual([]);
    expect(rede.vinculos).toHaveLength(6);
    expect(rede.conexa).toBe(true);
    expect(rede.componentes).toBe(1);
    const cobertura = validarCoberturaDaRede(rede);
    expect(cobertura.completa).toBe(true);
    expect(cobertura.alerta).toBeNull();
    // A cadeia segue a ordem das fases, não a dos códigos: 1.1 abre a obra e 1.7 fecha.
    expect(rede.vinculos.map(vinculo => [vinculo.predecessorId, vinculo.successorId])).toEqual([
      [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7],
    ]);
  });

  /**
   * 11/12/2026 — a transição de fase deixou de ser "a fase anterior sempre".
   *
   * No template, "Vedações em alvenaria" (1.4) corre em paralelo com
   * "Instalações prediais" (1.5): as duas dependem da estrutura, e o reboco é
   * que esperaria as duas (não existe neste template). A alvenaria fica sem
   * consumidor e, pela regra de não deixar fase pendurada, passa a alimentar a
   * entrega — senão a obra "terminava" sem a vedação no caminho.
   */
  it("instalações dependem da estrutura, não da alvenaria; fase sem consumidor alimenta a entrega", () => {
    const rede = redeDePrecedencia(NOMES_DO_TEMPLATE.map(([wbsCode, name], indice) => ({ id: indice + 1, wbsCode, name })));
    expect(rede.semFase).toEqual([]);
    expect(rede.conexa).toBe(true);
    expect(rede.componentes).toBe(1);
    const pares = rede.vinculos.map(vinculo => [vinculo.predecessorId, vinculo.successorId]);
    expect(pares).toContainEqual([3, 4]);   // estrutura → alvenaria
    expect(pares).toContainEqual([3, 5]);    // estrutura → instalações (pulando a alvenaria)
    expect(pares).not.toContainEqual([4, 5]); // alvenaria NÃO segura as instalações
    expect(pares).toContainEqual([5, 6]);    // instalações → acabamentos
    expect(pares).toContainEqual([6, 7]);    // acabamentos → entrega
    expect(pares).toContainEqual([4, 7]);    // alvenaria → entrega (ninguém mais a consome)
    expect(rede.vinculos).toHaveLength(7);
    expect(validarCoberturaDaRede(rede).completa).toBe(true);
  });
});

/**
 * A JANELA DO DIA (11/12/2026).
 *
 * Com a fila única de fases, o mestre abria a tela HOJE e via 2 ou 3 serviços —
 * o resto esperava a fase anterior INTEIRA. A sobreposição declarada entre
 * disciplinas é o que abre frente de verdade: alvenaria e instalações embutidas
 * correm juntas, e o reboco é o que fecha as duas.
 */
describe("fases que correm em paralelo", () => {
  const obra = [
    { id: 1, wbsCode: "1.1", name: "Serviços preliminares e canteiro" },
    { id: 2, wbsCode: "1.2", name: "Estrutura de concreto" },
    { id: 3, wbsCode: "1.3", name: "Alvenaria de bloco cerâmico" },
    { id: 4, wbsCode: "1.4", name: "Instalação elétrica: tomadas" },
    { id: 5, wbsCode: "1.5", name: "Chapisco e reboco interno" },
    { id: 6, wbsCode: "1.6", name: "Pintura látex acrílica" },
    { id: 7, wbsCode: "1.7", name: "Limpeza final e entrega" },
  ];

  it("alvenaria e instalações não se esperam: as duas dependem da estrutura", () => {
    const rede = redeDePrecedencia(obra);
    const pares = rede.vinculos.map(vinculo => [vinculo.predecessorId, vinculo.successorId]);
    expect(pares).toContainEqual([2, 3]);
    expect(pares).toContainEqual([2, 4]);
    expect(pares).not.toContainEqual([3, 4]);
    expect(pares).not.toContainEqual([4, 3]);
  });

  it("o reboco espera as DUAS: alvenaria e instalações", () => {
    const rede = redeDePrecedencia(obra);
    const doReboco = rede.vinculos
      .filter(vinculo => vinculo.successorId === 5)
      .map(vinculo => vinculo.predecessorId)
      .sort((a, b) => a - b);
    expect(doReboco).toEqual([3, 4]);
  });

  it("a pintura depende da regularização, não das esquadrias/louças", () => {
    const rede = redeDePrecedencia(obra);
    const daPintura = rede.vinculos
      .filter(vinculo => vinculo.successorId === 6)
      .map(vinculo => vinculo.predecessorId);
    expect(daPintura.sort((a, b) => a - b)).toEqual([5]);
  });

  it("a rede continua conexa e a entrega fecha a obra", () => {
    const rede = redeDePrecedencia(obra);
    expect(rede.conexa).toBe(true);
    expect(rede.componentes).toBe(1);
    expect(validarCoberturaDaRede(rede).completa).toBe(true);
  });
});

/**
 * FRENTE DE SERVIÇO (09/12/2026).
 *
 * Na obra 26 — duas torres, 14 pavimentos cada — a rede saiu como uma CORRENTE
 * ÚNICA: 86 atividades, 86 vínculos, 613 dias e UMA atividade na janela do dia.
 * Nada para lançar, nenhuma frente para acompanhar. O oposto também é errado:
 * os 14 pavimentos de uma torre no mesmo dia.
 *
 * A regra é: dentro da mesma fase, cada FRENTE (torre/bloco) avança na ordem da
 * EAP; frentes diferentes correm em paralelo.
 */
describe("rede por frente de serviço", () => {
  // Os nomes não trazem a palavra "estrutura" (é o grupo da EAP que traz), que é
  // exatamente o caso da obra 26: "Térreo — Torre A" precisa sequenciar mesmo
  // sem palavra-chave no nome.
  const estruturaDaObra26 = [
    { id: 1, wbsCode: "1.3.1.1", name: "Sobressolo — Torre A", pavimento: "Torre A — sobressolo", grupo: "Torre A — estrutura por pavimento" },
    { id: 2, wbsCode: "1.3.1.2", name: "Térreo — Torre A", pavimento: "Torre A — térreo", grupo: "Torre A — estrutura por pavimento" },
    { id: 3, wbsCode: "1.3.1.3", name: "1º pavimento tipo — Torre A", pavimento: "Torre A — 1º pavimento tipo", grupo: "Torre A — estrutura por pavimento" },
    { id: 4, wbsCode: "1.3.2.1", name: "Sobressolo — Torre B", pavimento: "Torre B — sobressolo", grupo: "Torre B — estrutura por pavimento" },
    { id: 5, wbsCode: "1.3.2.2", name: "Térreo — Torre B", pavimento: "Torre B — térreo", grupo: "Torre B — estrutura por pavimento" },
    { id: 6, wbsCode: "1.3.2.3", name: "1º pavimento tipo — Torre B", pavimento: "Torre B — 1º pavimento tipo", grupo: "Torre B — estrutura por pavimento" },
  ];

  it("sequencia cada torre na ordem da EAP e mantém as torres em paralelo", () => {
    const rede = redeDePrecedencia(estruturaDaObra26);
    const pares = rede.vinculos.map(v => [v.predecessorId, v.successorId]);

    // Dentro da Torre A: 1→2→3. Dentro da Torre B: 4→5→6.
    expect(pares).toContainEqual([1, 2]);
    expect(pares).toContainEqual([2, 3]);
    expect(pares).toContainEqual([4, 5]);
    expect(pares).toContainEqual([5, 6]);

    // Nada liga A a B: as duas frentes trabalham juntas.
    expect(pares.filter(([a, b]) => (a! <= 3) !== (b! <= 3))).toHaveLength(0);
    expect(rede.vinculos.map(v => v.motivo).join(" ")).toContain("torre a");
  });

  it("atividade sem frente identificável não recebe vínculo inventado", () => {
    const rede = redeDePrecedencia([
      { id: 10, wbsCode: "1.1.1", name: "Compatibilizar e liberar projetos", pavimento: null },
      { id: 11, wbsCode: "1.1.2", name: "Locação topográfica e gabarito", pavimento: null },
    ]);
    expect(rede.vinculos).toHaveLength(0);
  });

  it("frente sai do local e, na falta dele, do nome do serviço", () => {
    expect(frenteDaAtividade({ name: "Térreo — Torre A", pavimento: "Torre A — térreo" })).toBe("torre a");
    expect(frenteDaAtividade({ name: "Estrutura do Bloco B", pavimento: null })).toBe("bloco b");
    expect(frenteDaAtividade({ name: "Paredes e divisórias por torre e local", pavimento: null })).toBeNull();
  });
});
