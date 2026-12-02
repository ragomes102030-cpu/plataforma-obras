import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Contrato de criação de obra:
 * a obra nasce com a descrição do cliente e uma versão de plano em rascunho,
 * mas SEM uma EAP genérica pré-preenchida. A primeira estrutura é uma
 * estrutura-base gerada por regras (tipologia + palavras do escopo) e só entra
 * na obra depois da revisão do engenheiro.
 */
const router = readFileSync(join("server", "routers.ts"), "utf-8");
const home = readFileSync(join("client", "src", "pages", "Home.tsx"), "utf-8");
const abaEap = readFileSync(join("client", "src", "components", "AbaEap.tsx"), "utf-8");
const catalogView = readFileSync(
  join("client", "src", "components", "CatalogView.tsx"),
  "utf-8"
);

function corpoDeGeracaoDaEap(): string {
  const inicio = router.indexOf("generateEapFromCatalog: protectedProcedure");
  expect(inicio, "generateEapFromCatalog não existe").toBeGreaterThan(-1);
  const fim = router.indexOf("\n  }),\n  production:", inicio);
  return router.slice(inicio, fim === -1 ? inicio + 5000 : fim);
}

function corpoDoCreate(): string {
  const projetos = router.indexOf("projects: router({");
  expect(projetos, "projects router não existe").toBeGreaterThan(-1);
  const inicio = router.indexOf("\n    create: protectedProcedure", projetos);
  expect(inicio, "projects.create não existe").toBeGreaterThan(-1);
  const fim = router.indexOf("\n    initializePlan:", inicio);
  return router.slice(inicio, fim === -1 ? inicio + 9000 : fim);
}

describe("nova obra nasce com plano inicial revisável", () => {
  it("projects.create deixa a EAP em branco para revisão explícita", () => {
    expect(corpoDoCreate()).not.toMatch(/semearEapDoCatalogo\s*\(/);
    expect(corpoDoCreate()).not.toMatch(/seedStarterPlan\s*\(/);
  });

  it("projects.create mantém a descrição do cliente para o planejamento", () => {
    expect(corpoDoCreate()).toMatch(/descricao:\s*input\.descricao/);
  });

  it("projects.create cria a versão inicial do plano em rascunho", () => {
    expect(corpoDoCreate()).toMatch(/status:\s*"draft"/);
    expect(corpoDoCreate()).toMatch(/EAP_PROPOSTA/);
  });

  it("projects.create não inventa datas nem um prazo final de 180 dias", () => {
    const corpo = corpoDoCreate();
    expect(corpo).not.toMatch(/input\.plannedStart\s*\?\?\s*new Date\(\)/);
    expect(corpo).not.toMatch(/plannedStart\.getTime\(\)\s*\+\s*180\s*\*\s*86400000/);
    expect(corpo).toMatch(/plannedStart:\s*input\.plannedStart\s*\?\?\s*null/);
    expect(corpo).toMatch(/plannedFinish:\s*null/);
  });

  it("criação não pede término manual e explica que ele vem do CPM", () => {
    expect(home).not.toMatch(/<span>Término previsto<\/span>\s*<input type="date"/);
    expect(home).toMatch(/término.*calculado.*CPM/i);
  });

  it("CPM civil exige início planejado e não ancora a obra em hoje silenciosamente", () => {
    expect(router).toMatch(/Defina o início planejado da obra antes de calcular o CPM/);
    expect(router).not.toMatch(/const inicioProjeto = project\?\.plannedStart \?\? new Date\(\)/);
    expect(router).not.toMatch(/const inicioCalendario = localIso\(project\?\.plannedStart \?\? new Date\(\)\)/);
  });
});

describe("a EAP vazia prioriza a estrutura-base revisável", () => {
  it("distingue falha da consulta de uma EAP vazia e permite tentar novamente", () => {
    expect(abaEap).toMatch(/wbs\.isError/);
    expect(abaEap).toMatch(/Não foi possível carregar a EAP/);
    expect(abaEap).toMatch(/Tentar novamente/);
    expect(abaEap).toMatch(/wbs\.refetch\(\)/);
  });

  it("oferece a proposta do Arquimedes antes do template genérico", () => {
    expect(abaEap).toMatch(/analisarEapComArquimedes/);
    // Rótulos alinhados ao que cada botão faz: o primeiro monta a PROPOSTA
    // (prévia revisável) e o segundo aplica o TEMPLATE padrão, que é outro
    // gerador. Antes ambos se chamavam "estrutura-base" e o engenheiro clicava
    // no template achando que estava aplicando a prévia que havia revisado.
    expect(abaEap).toMatch(/Montar proposta de EAP/);
    expect(abaEap).toMatch(/Aplicar template genérico/);
  });

  it("não aplica a proposta automaticamente", () => {
    expect(abaEap).toMatch(/NÃO APLICADA/i);
    expect(abaEap).toMatch(/proposta é somente uma recomendação técnica/i);
  });

  it("mantém o caminho manual para o engenheiro", () => {
    expect(abaEap).toMatch(/Montar manualmente/);
    expect(abaEap).toMatch(/createWbsNode/);
  });

  it("não exibe a proposta anterior enquanto gera a nova", () => {
    // A proposta fica gravada no banco; se a tela continuar mostrando a versão
    // antiga durante o processamento, o engenheiro revisa escopo vencido.
    expect(abaEap).toMatch(/analisar\.isPending\s*\n?\s*\?\s*undefined/);
    expect(abaEap).toMatch(/Montando proposta/);
  });
});

describe("a ausência de base é visível e diz o caminho", () => {
  it("a aba EAP mostra o caminho quando a obra não tem estrutura", () => {
    // O caminho é: importar a planilha da SEINFRA no Catálogo e gerar a EAP
    // daqui. A tela nomeia os dois passos, em vez de oferecer um botão que
    // nada faz.
    expect(abaEap).toMatch(/Estrutura-base genérica/i);
    // A tela precisa dizer que este botão NÃO aplica a prévia exibida acima.
    expect(abaEap).toMatch(/Não usa a proposta acima/i);
    expect(abaEap).toMatch(/template da natureza da obra/i);
  });

  it("a aba EAP oferece gerar do catálogo, com seletor de tipo", () => {
    expect(abaEap).toMatch(/generateEapFromCatalog/);
    expect(abaEap).toMatch(/Refazer|Gerar/i);
    expect(abaEap).toMatch(/generateEapFromCatalog/);
  });

  it("fallback gera somente a EAP na versão de trabalho e respeita o tipo informado", () => {
    const corpo = corpoDeGeracaoDaEap();
    expect(corpo).toContain("ensureWritablePlanVersion");
    expect(corpo).toContain("semearEapDoCatalogo");
    expect(corpo).toContain("input.tipoDeObra");
    expect(corpo).toMatch(/versionId\s*:\s*writable\.id/);
    expect(corpo).not.toContain("seedStarterPlan");
  });

  it("o Catálogo é alcançável pela navegação da obra", () => {
    // Onde o caminho é oferecido precisa existir. A tela já apontou
    // `setActiveNav("Catálogo")` (despacho de módulo) e depois
    // `destino === "catalogo"` (botão da barra de título). Agora o Catálogo
    // é uma aba real da obra: entra no menu lateral e renderiza a sua view.
    expect(home).toMatch(/aba === "catalogo"/);
    expect(home).toMatch(/<AbaCatalogo\s*\/>/);
  });
});

describe("o Catálogo se explica em termos do que destrava", () => {
  it("o onboarding cita a planilha oficial e a consequência de não importar", () => {
    expect(catalogView).toMatch(/Planos de Serviços/);
    expect(catalogView).toMatch(/sem ela, a obra é criada sem EAP/i);
  });

  it("o texto do formulário de fonte não afirma que a importação é futura", () => {
    // Dizia "Importação CSV/XLSX entra na próxima evolução" ao lado de um
    // formulário de upload já funcional: a tela se contradizia.
    expect(catalogView).not.toMatch(/entra na próxima evolução/i);
  });
});

describe("criação de atividades a partir da EAP", () => {
  it("exige EAP aprovada e estimativa válida antes da mutação", () => {
    // O servidor aceita o rascunho de atividades com escopo idêntico ao
    // aprovado. Exigir status approved aqui impedia criar a segunda atividade.
    expect(abaEap).toContain('planejamento.data?.canCreateActivities === true');
    expect(abaEap).toContain("prepararEntradaDuracaoAtividade");
    expect(abaEap).toContain("!entradaDuracaoAtividade.valid");
    expect(abaEap).toContain("Após aprovação da EAP");
    expect(abaEap).toContain("quantidade e produtividade");
  });
});

describe("a importação diz qual dos tres arquivos da SEINFRA chegou", () => {
  /**
   * Trecho do `catalog.importPriceSheet`: da procedure até a próxima.
   * Janela fixa de caracteres não serve — a mutation tem ~90 linhas e o
   * `aviso` do fim ficava fora dela. E não pode ser `indexOf("Procedure")`:
   * o nome da procedure está logo no início da busca.
   */
  function corpoDoImport(): string {
    const inicio = router.indexOf("importPriceSheet");
    expect(inicio, "importPriceSheet nao existe no router").toBeGreaterThan(-1);
    const resto = router.slice(inicio);
    const proxima = resto.slice(1).search(/\n {4}\w+: (protected|public)Procedure/);
    return proxima === -1 ? resto : resto.slice(0, proxima + 1);
  }

  it("reconhece a planilha antes de decidir o que fazer com ela", () => {
    expect(corpoDoImport()).toMatch(/reconhecerPlanilhaSeinfra/);
  });

  it("recusa o arquivo de Composicoes dizendo o que ele e", () => {
    // Antes devolvia "cabecalho nao identificado": verdadeiro e inutil, porque
    // aquele arquivo nao e uma tabela de precos, e um relatorio de composicoes.
    expect(corpoDoImport()).toMatch(/planilha === "composicoes"/);
    expect(corpoDoImport()).toMatch(/Planos-de-Servi/);
  });

  it("a Tabela de Insumos importa, mas avisa que nao gera EAP", () => {
    // Os 11.828 itens entram corretos e nao ha nenhum servico: sem este aviso o
    // usuario fica achando que a obra vai nascer com estrutura.
    expect(corpoDoImport()).toMatch(/planilha === "insumos"/);
    expect(corpoDoImport()).toMatch(/aviso:/);
  });

  it("a UI mostra o aviso da importacao", () => {
    expect(catalogView).toMatch(/importResult\.aviso/);
  });
});
