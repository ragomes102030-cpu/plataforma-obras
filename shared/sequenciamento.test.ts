import { describe, expect, it } from "vitest";
import { faseDeExecucao, redeDePrecedencia } from "./sequenciamento";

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
