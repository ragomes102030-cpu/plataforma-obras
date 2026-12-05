import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Bot, Check, CheckCircle2, ClipboardCheck, DollarSign, FileCheck2, FileText, FileUp, Info, Layers3, LockKeyhole, Maximize2, Minimize2, PackageCheck, Pencil, Plus, Search, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { revalidarPlanejamentoDaObra } from "@/lib/revalidar-planejamento";
import { prepararEntradaDuracaoAtividade } from "@/lib/activity-duration-form";
import { consumirFoco, EVENTO_FOCO_DE_SECAO } from "@/lib/foco-de-secao";
import { UNIDADES_DE_MEDICAO_DA_EAP } from "@shared/eap-unidades";

/**
 * A aba EAP: a estrutura analítica da obra.
 *
 * POR QUE COMEÇA PELA EAP E NÃO PELO CRONOGRAMA
 *
 * Porque a EAP organiza o escopo da obra antes de prazo e orçamento. O catálogo
 * pode auxiliar com códigos, unidades e preços, mas não define sozinho o que
 * pertence ao escopo contratado. O cronograma depende de duração, e duração é
 * informada por quem planeja.
 *
 * POR QUE A ÁRVORE VEM DO BANCO E NÃO É MONTADA AQUI
 *
 * Os nós já estão em `wbs_nodes`, com pai, nível, código oficial e unidade. A
 * tela monta a hierarquia a partir de `parentId` e não cria, não renomeia e
 * não reordena nada: se a tela calculasse o nível a partir do código, existiria
 * uma segunda definição de hierarquia, e elas iam divergir no primeiro serviço
 * com três níveis de prefixo.
 */

type No = {
  id: number;
  code: string;
  name: string;
  level: number;
  nodeType: string | null;
  parentId: number | null;
  externalId: string | null;
  unit: string | null;
  plannedQuantity: string | null;
  description: string | null;
  inclusions: string | null;
  exclusions: string | null;
  location: string | null;
  responsible: string | null;
  acceptanceCriteria: string | null;
  decompositionBasis: string | null;
  scopeStatus: string;
  sortOrder: number;
};

type TipoDeObraEap = "edificio" | "reforma" | "pavimentacao" | "saneamento" | "todos";

export function AbaEap({ projetoId, tipoDeObra }: { projetoId: number; tipoDeObra: TipoDeObraEap | "" }) {
  const wbs = trpc.projects.wbs.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  // Os grupos de primeiro nivel começam abertos: uma EAP com tudo fechado
  // exige um clique por grupo antes de se ver qualquer serviço.
  const [aberto, setAberto] = useState<Set<number>>(new Set());
  const [busca, setBusca] = useState("");
  const [editor, setEditor] = useState<EditorEap | null>(null);
  const [controleAberto, setControleAberto] = useState(true);
  const [densidade, setDensidade] = useState<"compacta" | "normal" | "confortavel">("compacta");
  const [validacaoAberta, setValidacaoAberta] = useState(false);
  const [modoRevisao, setModoRevisao] = useState(false);
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const [filtroEap, setFiltroEap] = useState<"todos" | "grupos" | "folhas" | "pendencias">("todos");
  const [atividadeAlvoId, setAtividadeAlvoId] = useState<number | null>(null);
  const [duracaoAtividade, setDuracaoAtividade] = useState("");
  const [quantidadeAtividade, setQuantidadeAtividade] = useState("");
  const [produtividadeAtividade, setProdutividadeAtividade] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [avisoVersao, setAvisoVersao] = useState<string | null>(null);
  const [confirmarPropostaArquimedes, setConfirmarPropostaArquimedes] = useState(false);
  const [confirmandoAprovacao, setConfirmandoAprovacao] = useState(false);
  const [quantitativoDoPacote, setQuantitativoDoPacote] = useState<{ unidade: string; quantidade: string }>({ unidade: "", quantidade: "" });

  const utils = trpc.useUtils();
  const dicionarioPadrao = trpc.eap.eapDictionaryStandard.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const decidirDicionario = trpc.eap.decideEapDictionaryStandard.useMutation({
    onSuccess: async () => {
      await dicionarioPadrao.refetch();
      await utils.eap.validateWbsStructure.invalidate({ projectId: projetoId });
      await revisaoArquimedes.refetch();
    },
  });
  const revisaoArquimedes = trpc.eap.eapArquimedesReview.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const recarregar = () => utils.projects.wbs.invalidate({ projectId: projetoId });

  // Completar o dicionário em lote com o texto do template da tipologia:
  // sem isso a EAP não é aprovada e a obra não sai do lugar (32 folhas × 4
  // campos digitados à mão). Não sobrescreve o que o engenheiro já escreveu.
  const [responsavelDicionario, setResponsavelDicionario] = useState("");
  const completarDicionario = trpc.eap.completarDicionarioDasFolhas.useMutation({
    onSuccess: async () => { await revalidarPlanejamentoDaObra(utils, projetoId); },
  });

  const criarNo = trpc.projects.createWbsNode.useMutation({
    onSuccess: async () => { setEditor(null); await revalidarPlanejamentoDaObra(utils, projetoId); },
  });

  const editarNo = trpc.projects.updateWbsNode.useMutation({
    onSuccess: async () => { setEditor(null); await revalidarPlanejamentoDaObra(utils, projetoId); },
  });

  /** Cria uma atividade vinculada à folha somente com estimativa fundamentada. */
  const trazer = trpc.planning.criarAtividadeDaFolha.useMutation({
    onSuccess: async () => {
      setAtividadeAlvoId(null);
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
  });

  // Quais folhas já viraram atividade. Vem do cronograma, e sem isso o botão
  // ficaria ativo em linha que já está lá e o erro seria "já está no
  // cronograma" — uma viagem de ida e volta para aprender o que a tela podia
  // ter dito.
  const grade = trpc.planning.grade.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const planejamento = trpc.planning.list.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const coordenador = trpc.agent.snapshot.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const versoes = trpc.agent.agentPlanVersions.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const aprovarEap = trpc.agent.recordDecision.useMutation({
    onSuccess: async () => {
      setErro(null);
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    // Approval has multiple server-side gates. Keep the rejection visible so
    // an engineer can resolve the actual blocker instead of seeing a silent
    // return to the draft button.
    onError: error => setErro(error.message),
  });
  const aprovarVersaoDeTrabalho = trpc.planning.aprovarVersaoDeTrabalho.useMutation({
    onSuccess: async resultado => {
      setErro(null);
      // O revínculo da produção acontece na aprovação; dizer o número evita a
      // leitura de que as medições ficaram no plano anterior.
      setAvisoVersao(
        resultado.revinculo.relinked > 0
          ? `Versão v${resultado.versionNumber} aprovada. ${resultado.revinculo.relinked} medição(ões) religada(s) ao plano aprovado pelo código da EAP.`
          : null
      );
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
    onError: error => setErro(error.message),
  });
  const enviarEapParaRevisao = trpc.eap.enviarEapParaRevisao.useMutation({
    onSuccess: async () => {
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
  });
  const validacao = trpc.eap.validateWbsStructure.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  const codigosNoCronograma = new Set(
    (grade.data?.linhas ?? []).map((l: { codigo: string }) => l.codigo)
  );
  const jaNoCronograma = (codigo: string) => codigosNoCronograma.has(codigo);
  const nos = (wbs.data ?? []) as No[];
  const atividadeAlvo = nos.find(no => no.id === atividadeAlvoId) ?? null;
  const entradaDuracaoAtividade = prepararEntradaDuracaoAtividade({
    duracaoDias: duracaoAtividade,
    quantidade: quantidadeAtividade,
    produtividade: produtividadeAtividade,
  });
  const selecionado = nos.find(no => no.id === selecionadoId) ?? null;
  // A ficha mostra e edita o quantitativo da folha selecionada. O rascunho
  // local segue o nó quando ele muda (troca de seleção, refetch depois de
  // salvar), para não exibir número velho em campo de edição.
  useEffect(() => {
    setQuantitativoDoPacote({
      unidade: selecionado?.unit ?? "",
      quantidade: selecionado?.plannedQuantity == null ? "" : String(selecionado.plannedQuantity),
    });
  }, [selecionado?.id, selecionado?.unit, selecionado?.plannedQuantity]);
  const versaoEmUso = versoes.data?.[0];
  const podeCriarAtividade = planejamento.data?.canCreateActivities === true;
  const versaoAprovada = versoes.data?.find(v => v.status === "approved");
  const navegar = (aba: string) => window.dispatchEvent(new CustomEvent("abrir-aba", { detail: { aba } }));
  const abrirEstimativaAtividade = (id: number) => {
    if (!podeCriarAtividade) return;
    const no = nos.find(item => item.id === id);
    if (!no) return;
    setDuracaoAtividade("");
    setQuantidadeAtividade(no.plannedQuantity ?? "");
    setProdutividadeAtividade("");
    setAtividadeAlvoId(id);
  };

  const idsComFilhos = new Set(nos.filter(n => n.parentId !== null).map(n => n.parentId as number));
  const folhasEap = nos.filter(n => !idsComFilhos.has(n.id));
  const pacotesTrabalho = nos.filter(n => n.nodeType === "pacote" && !idsComFilhos.has(n.id));
  const requiredDictionaryFields = (dicionarioPadrao.data?.status === "approved" ? dicionarioPadrao.data.requiredFields : []) as string[];
  const dictionaryValue = (node: No, field: string) => {
    const value = node[field as keyof No];
    return value !== null && value !== undefined && String(value).trim() !== "";
  };
  const folhasSemDicionario = requiredDictionaryFields.length
    ? folhasEap.filter(n => requiredDictionaryFields.some(field => !dictionaryValue(n, field)))
    : [];
  const dicionarioPendenteDecisao = dicionarioPadrao.data?.status !== "approved";
  const folhasSemQuantidade = dicionarioPendenteDecisao ? [] : folhasEap.filter(n => !n.unit || n.plannedQuantity == null);
  // Quantitativos não bloqueiam a baseline da EAP. Eles pertencem à etapa
  // seguinte: levantamento quantitativo. A EAP só precisa ter estrutura e
  // dicionário de escopo suficientemente definidos para aprovação.
  const eapProntaParaAprovacao = Boolean(validacao.data?.valid) &&
    !dicionarioPendenteDecisao &&
    folhasSemDicionario.length === 0 &&
    (coordenador.data?.blockerCount ?? 0) === 0;
  const podeAprovarEap = eapProntaParaAprovacao && !aprovarEap.isPending && !aprovarVersaoDeTrabalho.isPending;

  // Motivo explícito do bloqueio. Botão desabilitado sem dizer o que falta
  // obriga o engenheiro a caçar o problema nos contadores da governança.
  const motivoBloqueioAprovacao = (() => {
    if (dicionarioPendenteDecisao) return "Aprove o padrão do dicionário antes de aprovar a versão.";
    if (!validacao.data?.valid) {
      const erros = (validacao.data?.issues ?? []).filter(i => i.severity === "error").length;
      return `A estrutura da EAP tem ${erros} erro(s) a corrigir.`;
    }
    if (folhasSemDicionario.length) {
      return `${folhasSemDicionario.length} folha(s) com dicionário incompleto: ${requiredDictionaryFields.filter(f => !dictionaryValue(folhasSemDicionario[0]!, f)).join(", ")} (ex.: ${folhasSemDicionario[0]!.code}).`;
    }
    if ((coordenador.data?.blockerCount ?? 0) > 0) return `${coordenador.data?.blockerCount} bloqueio(s) do coordenador do planejamento.`;
    return null;
  })();

  /**
   * Refazer a EAP do zero.
   *
   * Existe por causa de um estado sem saída que o botão "Gerar" produzia antes
   * da transação: se uma gravação falhasse no meio, os nós ficavam gravados, a
   * guarda de idempotência respondia "a obra já tem estrutura" para sempre, e
   * o único botão que geraria a EAP era justamente o que recusava. Não havia
   * rota, botão nem script que tirasse a obra de lá.
   *
   * Isto apaga o que a geração anterior gravou e refaz, na mesma transação.
   * Apaga a árvore, as atividades e a versão de orçamento que o seeder criou —
   * e nada mais: uma versão de orçamento criada à mão não é tocada.
   */
  const refazer = trpc.eap.generateEapFromCatalog.useMutation({
    onSuccess: async () => {
      await recarregar();
      await coordenador.refetch();
      await utils.planning.grade.invalidate({ projectId: projetoId });
    },
  });

  // Erro visível das duas ações. Sem isto: clique, nada acontece, silêncio.
  useEffect(() => {
    if (trazer.isError) setErro(trazer.error.message);
  }, [trazer.isError, trazer.error]);
  useEffect(() => {
    if (refazer.isError) setErro(refazer.error.message);
  }, [refazer.isError, refazer.error]);
  useEffect(() => {
    if (trazer.isSuccess || refazer.isSuccess) setErro(null);
  }, [trazer.isSuccess, refazer.isSuccess]);

  // Os níveis estruturais começam abertos para que a raiz e os sistemas da obra
  // fiquem visíveis sem esconder a árvore atrás de vários cliques.
  const jaViu = useRef<No[] | null>(null);  useEffect(() => {
    if (jaViu.current === nos) return;
    jaViu.current = nos;
    if (nos.length === 0) return;
    const paisComFilhos = new Set(nos.flatMap(no => no.parentId === null ? [] : [no.parentId]));
    const idsDosGrupos = nos
      .filter(no => paisComFilhos.has(no.id) && no.nodeType !== "entrega")
      .map(no => no.id);
    setAberto(antigo => {
      const expandido = new Set(antigo);
      for (const id of idsDosGrupos) expandido.add(id);
      return expandido;
    });
  }, [nos]);

  // "Revisar e aprovar EAP" levava à aba e parava aí: o botão que aprova mora
  // dentro de "Governança da EAP", fechada e abaixo da dobra. Agora o pedido de
  // foco abre o bloco, rola até ele e põe o cursor no resumo.
  const governancaRef = useRef<HTMLDetailsElement>(null);
  const focarGovernanca = () => {
    setControleAberto(true);
    requestAnimationFrame(() => {
      governancaRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      governancaRef.current?.querySelector("summary")?.focus({ preventScroll: true });
    });
  };
  useEffect(() => {
    if (consumirFoco("eap-governanca")) focarGovernanca();
    const aoFocar = () => {
      if (!consumirFoco("eap-governanca")) return;
      focarGovernanca();
    };
    window.addEventListener(EVENTO_FOCO_DE_SECAO, aoFocar);
    return () => window.removeEventListener(EVENTO_FOCO_DE_SECAO, aoFocar);
    // `focarGovernanca` só usa estado estável declarado acima.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const arvore = useMemo(() => montarArvore(nos), [nos]);
  const filtrada = useMemo(
    () => (busca.trim() ? filtrarArvore(arvore, busca.trim().toLowerCase()) : arvore),
    [arvore, busca]
  );
  const filtradaPorTipo = useMemo(() => {
    if (filtroEap === "todos") return filtrada;
    const match = (ramo: Ramo): Ramo | null => {
      const filhos = ramo.filhos.map(match).filter((item): item is Ramo => Boolean(item));
      const eGrupo = ramo.no.nodeType === "grupo";
      const eFolha = !ramo.filhos.length || ramo.no.nodeType === "entrega" || ramo.no.nodeType === "pacote";
      const pendente = requiredDictionaryFields.length > 0 && requiredDictionaryFields.some(field => !dictionaryValue(ramo.no, field));
      const bate = filtroEap === "grupos" ? eGrupo : filtroEap === "folhas" ? eFolha : pendente;
      if (bate || filhos.length) return { no: ramo.no, filhos };
      return null;
    };
    return filtrada.map(match).filter((item): item is Ramo => Boolean(item));
  }, [filtrada, filtroEap, requiredDictionaryFields.length]);


  const expandirTudo = () => setAberto(new Set(nos.filter(n => n.nodeType !== "entrega").map(n => n.id)));
  const recolherTudo = () => setAberto(new Set());
  const propostaArquimedes = revisaoArquimedes.data?.proposal;
  const ultimaRevisaoArquimedes = revisaoArquimedes.data?.createdAt ?? null;
  const modoUltimaRevisaoArquimedes = revisaoArquimedes.data?.mode ?? "analisar";
  const resumoCorrecao = propostaArquimedes?.resolutionSummary ?? [];
  const evidenciasPesquisa = propostaArquimedes?.researchEvidence ?? [];
  const planoResolucao = propostaArquimedes?.resolutionPlan ?? [];
  const propostaMudancas = useMemo(() => {
    const campos = [
      ["name", "Nome"],
      ["description", "Descrição"],
      ["inclusions", "Inclusões"],
      ["exclusions", "Exclusões"],
      ["acceptanceCriteria", "Critério de aceitação"],
      ["responsible", "Responsável"],
      ["location", "Local"],
      ["unit", "Unidade"],
      ["plannedQuantity", "Quantidade planejada"],
      ["decompositionBasis", "Base de decomposição"],
    ] as const;
    const mostrar = (value: unknown) => value == null || String(value).trim() === "" ? "Não informado" : String(value);

    return (propostaArquimedes?.nodes ?? []).map(item => {
      const atual = item.nodeId == null ? undefined : nos.find(node => node.id === item.nodeId);
      const mudancas = campos.flatMap(([key, label]) => {
        const depois = item[key];
        if (depois === undefined) return [];
        const antes = atual?.[key];
        if (atual && String(antes ?? "") === String(depois ?? "")) return [];
        return [{ label, antes: atual ? mostrar(antes) : null, depois: mostrar(depois) }];
      });
      return { item, atual, mudancas };
    });
  }, [nos, propostaArquimedes]);
  const cicloRevisao = revisaoArquimedes.data?.resolutionCycle as {
    before?: { summary?: { errors?: number; warnings?: number }; issues?: Array<{ code: string; message: string; entityRef?: string }> };
    after?: { summary?: { errors?: number; warnings?: number }; issues?: Array<{ code: string; message: string; entityRef?: string }> };
    resolved?: Array<{ code: string; message: string; entityRef?: string }>;
    remaining?: Array<{ code: string; message: string; entityRef?: string }>;
    newlyDetected?: Array<{ code: string; message: string; entityRef?: string }>;
    counts?: {
      beforeErrors?: number;
      afterErrors?: number;
      resolved?: number;
      remaining?: number;
      newlyDetected?: number;
    };
    appliedAt?: string;
  } | null;
  const cicloRevisaoAplicado = Boolean(cicloRevisao?.appliedAt);
  const bloqueiosAposCorrecao = cicloRevisao?.counts?.afterErrors ?? cicloRevisao?.after?.summary?.errors ?? validacao.data?.summary.errors ?? 0;

  const issuesUnicos = useMemo(() => {
    const issues = validacao.data?.issues ?? [];
    return Array.from(new Map(issues.map(issue => [issue.code + "|" + (issue.entityRef ?? "") + "|" + issue.message.trim(), issue])).values());
  }, [validacao.data?.issues]);

  const resumoApontamentos = useMemo(() => {
    const issues = issuesUnicos;
    const grupos = [
      {
        label: "Estrutura",
        codes: new Set([
          "eap_root_count_invalid",
          "eap_level_code_mismatch",
          "eap_child_of_delivery",
          "eap_delivery_has_children",
          "eap_work_package_has_children",
          "duplicate_eap_id",
          "duplicate_eap_code",
          "empty_eap_name",
          "orphan_eap_node",
          "eap_parent_code_mismatch",
          "eap_cycle",
        ]),
      },
      {
        label: "Dicionário",
        codes: new Set(["eap_leaf_not_ready"]),
      },
      {
        label: "Decomposição",
        codes: new Set([
          "eap_decomposition_basis_missing",
          "eap_group_without_decomposition",
          "eap_mixed_decomposition_basis",
        ]),
      },
      {
        label: "Escopo",
        codes: new Set([
          "possible_scope_overlap",
          "eap_scope_overlap_evidence",
          "eap_child_outside_parent_scope",
          "eap_scope_coverage_not_evidenced",
          "eap_child_scope_not_evidenced",
        ]),
      },
      {
        label: "Quantitativos",
        codes: new Set([
          "negative_eap_quantity",
          "eap_quantity_rollup_mismatch",
        ]),
      },
      {
        label: "Orçamento",
        codes: new Set([
          "wbs_leaf_without_cost",
          "wbs_double_counted_cost",
          "wbs_group_without_any_cost",
        ]),
      },
    ] as Array<{ label: string; codes: Set<string> }>;

    const conhecidos = new Set(grupos.flatMap(grupo => Array.from(grupo.codes)));
    const resultado = grupos
      .map(grupo => ({
        label: grupo.label,
        count: issues.filter(issue => grupo.codes.has(issue.code)).length,
      }))
      .filter(grupo => grupo.count > 0);

    const outros = issues.filter(issue => !conhecidos.has(issue.code)).length;
    if (outros > 0) resultado.push({ label: "Outros", count: outros });
    return resultado;
  }, [issuesUnicos]);

  const totalApontamentos = issuesUnicos.filter(issue => issue.severity === "warning").length;
  const pendenciasOrcamento = issuesUnicos.filter(issue => issue.code === "wbs_leaf_without_cost" || issue.code === "wbs_double_counted_cost" || issue.code === "wbs_group_without_any_cost").length;
  const alertasEap = issuesUnicos.filter(issue => issue.severity === "warning" && !issue.code.startsWith("wbs_")).length;


  const aplicarPropostaEap = trpc.eap.aplicarPropostaEap.useMutation({
    onSuccess: async () => {
      await revalidarPlanejamentoDaObra(utils, projetoId);
    },
  });
  const gerarPropostaEap = trpc.eap.analisarEapComArquimedes.useMutation({
    onSuccess: async () => {
      setErro(null);
      await revisaoArquimedes.refetch();
    },
    onError: error => setErro(error.message),
  });



  if (wbs.isPending) {
    return <div className="xl-vazia-folha"><h3>Carregando a estrutura…</h3></div>;
  }

  if (wbs.isError) {
    return (
      <div className="xl-vazia-folha" role="alert">
        <h3>Não foi possível carregar a EAP.</h3>
        <p>A estrutura não foi consultada. Tente novamente para conferir a obra sem criar uma EAP vazia por engano.</p>
        <button type="button" className="eap-workspace-btn secondary" onClick={() => { void wbs.refetch(); }}>
          Tentar novamente
        </button>
      </div>
    );
  }

  if (nos.length === 0) {
    return <EapVazia projetoId={projetoId} tipoDeObra={tipoDeObra} />;
  }

  const total = nos.length;
  const grupos = nos.filter(n => n.nodeType === "grupo").length;
  const folhas = folhasEap.length;

  return (
    <div className={`eap eap-densidade-${densidade}`}>
      <header className="eap-workspace-header">
        <div className="eap-workspace-title">
          <div className="eap-workspace-kicker"><Layers3 size={13} /> PLANEJAMENTO · EAP</div>
          <h1>Estrutura Analítica da Obra</h1>
          <p>Defina e revise o escopo antes de transformar pacotes de trabalho em atividades do cronograma.</p>
        </div>
        <div className="eap-workspace-actions">
          <button type="button" className="eap-workspace-btn secondary" onClick={() => navegar("escopo")}><FileText size={13}/> Voltar ao Escopo</button>
          <button type="button" className="eap-workspace-btn secondary" onClick={() => window.dispatchEvent(new CustomEvent("abrir-arquimedes"))}><Bot size={13} /> Analisar com Arquimedes</button>
          <button type="button" className="eap-workspace-btn secondary" aria-pressed={modoRevisao} onClick={() => setModoRevisao(v => !v)}><Pencil size={13} /> {modoRevisao ? "Encerrar edição manual" : "Editar manualmente"}</button>
          <button type="button" className="eap-workspace-btn secondary" onClick={expandirTudo}><Maximize2 size={13} /> Expandir</button>
          <button type="button" className="eap-workspace-btn secondary" onClick={recolherTudo}><Minimize2 size={13} /> Recolher</button>
        </div>
      </header>
      <section className="ct-eap-etapa" aria-label="Contexto e versão da EAP">
        <div>
          <span className="ct-eap-kicker">ETAPA 02 · ESTRUTURA ANALÍTICA</span>
          <strong>{versaoEmUso ? "Versão " + versaoEmUso.versionNumber + " · " + (versaoEmUso.status === "approved" ? "Aprovada" : "Em elaboração") : "Versão ainda não disponível"}</strong>
          <p>A proposta do agente é revisada pelo engenheiro. A edição manual ocorre em uma versão de trabalho; a versão aprovada e as medições anteriores permanecem rastreáveis.</p>
        </div>
        <div className="ct-eap-versao">
          {versaoAprovada && <span>Referência aprovada: v{versaoAprovada.versionNumber}</span>}
          <span>{modoRevisao ? "Modo de edição manual" : "Modo de inspeção"}</span>
        </div>
      </section>
      <div className="ct-eap-modos" aria-label="Modos de trabalho na EAP">
        <button type="button" className={!modoRevisao ? "ativo" : ""} aria-pressed={!modoRevisao} onClick={() => setModoRevisao(false)}><BookOpen size={16}/> Inspecionar pacotes</button>
        <button type="button" className={modoRevisao ? "ativo" : ""} aria-pressed={modoRevisao} onClick={() => setModoRevisao(true)}><Pencil size={16}/> Editar manualmente</button>
        <button type="button" disabled={gerarPropostaEap.isPending} onClick={() => gerarPropostaEap.mutate({ projectId: projetoId, mode: "resolver_bloqueios" })}><Bot size={16}/>{gerarPropostaEap.isPending ? "Analisando EAP…" : "Gerar proposta do Arquimedes"}</button>
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("abrir-arquimedes"))}><Bot size={16}/> Pedir revisão ao Arquimedes</button>
      </div>
      <div className="eap-workspace-flow"><span className="done"><CheckCircle2 size={13} /> Escopo</span><span>→</span><strong>EAP</strong><span>→</span><span>Planejamento integrado: quantitativos e custos + atividades e dependências</span><span>→</span><span>CPM</span><span>→</span><span>Revisão e baseline do cronograma</span></div>
      <div className="eap-workspace-metrics">
        <div><span>Nós da EAP</span><strong>{total}</strong><small>estrutura completa</small></div>
        <div><span>Pacotes de trabalho</span><strong>{pacotesTrabalho.length}</strong><small>folhas controláveis</small></div>
        <div className={folhasSemDicionario.length ? "attention" : ""}><span>Dicionário</span><strong>{dicionarioPendenteDecisao ? "—" : `${folhasEap.length - folhasSemDicionario.length}/${folhasEap.length}`}</strong><small>{dicionarioPendenteDecisao ? "padrão aguardando decisão" : "folhas conformes"}</small></div>
        <div className={validacao.data?.valid ? "ok" : "attention"}><span>Validação</span><strong>{validacao.data?.summary.errors ?? "—"}</strong><small>{validacao.data?.valid ? "sem bloqueios estruturais" : "bloqueios estruturais"}</small></div>
      </div>
      <div className="eap-workspace-toolbar">
        <label className="eap-workspace-search"><Search size={15} /><input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Pesquisar código, nome, escopo ou referência…" aria-label="Pesquisar na EAP" /></label>
        <div className="eap-workspace-filters"><span><Layers3 size={13} /> FILTRAR</span>{([["todos",`Todos · ${total}`],["grupos",`Grupos · ${grupos}`],["folhas",`Folhas · ${folhas}`],["pendencias",`Pendências · ${folhasSemDicionario.length}`]] as const).map(([id,label])=><button key={id} type="button" className={filtroEap===id?"ativo":""} onClick={()=>setFiltroEap(id)}>{label}</button>)}</div>
        <button type="button" className="eap-workspace-btn principal" onClick={() => { setModoRevisao(true); setEditor({mode:"create",parentId:null}); }}><Plus size={14}/> Adicionar manualmente</button>
      </div>
      {erro && <div className="eap-workspace-alert erro" role="alert">{erro}<button type="button" onClick={()=>setErro(null)}>fechar</button></div>}
      {avisoVersao && !erro && <div className="eap-workspace-alert ok" role="status" data-testid="aviso-versao-aprovada">{avisoVersao}<button type="button" onClick={()=>setAvisoVersao(null)}>fechar</button></div>}
      <div className={`eap-workspace-validation ${validacao.data?.valid ? "ok" : "attention"}`}>
        <div><strong>{validacao.data?.valid ? <CheckCircle2 size={14}/> : <AlertTriangle size={14}/>} Validação da EAP</strong><span>{validacao.isPending?"Analisando estrutura…":validacao.data?`${validacao.data.summary.nodes} nós · ${validacao.data.summary.leaves} folhas · ${validacao.data.summary.errors} bloqueios · ${alertasEap} apontamentos`:"Validação indisponível"}</span></div>
        <div className="eap-workspace-validation-actions">{!!validacao.data?.issues.length&&<button type="button" onClick={()=>setValidacaoAberta(v=>!v)}>{validacaoAberta?"Ocultar apontamentos":`Ver ${validacao.data.issues.length} apontamentos`}</button>}<span className="eap-workspace-agent"><Bot size={12}/> Arquimedes coordena a análise</span></div>
      </div>
      {validacaoAberta&&!!validacao.data?.issues.length&&<div className="eap-workspace-issues">{validacao.data.issues.slice(0,12).map((issue,index)=><div key={`${issue.code}-${issue.entityRef??"obra"}-${index}`}><span>{issue.severity==="error"?"BLOQUEIO":"ATENÇÃO"}</span><p>{issue.message}</p></div>)}{validacao.data.issues.length>12&&<small>+ {validacao.data.issues.length-12} apontamentos adicionais.</small>}</div>}
      {coordenador.data?.stage==="EAP_PROPOSTA"&&<div className="eap-workspace-stage"><div><strong>Proposta pronta para revisão</strong><span>A EAP foi estruturada. O próximo passo é a revisão técnica antes da aprovação.</span></div><button type="button" className="eap-workspace-btn principal" disabled={!coordenador.data?.canAdvance||enviarEapParaRevisao.isPending} onClick={()=>enviarEapParaRevisao.mutate({projectId:projetoId})}>{enviarEapParaRevisao.isPending?"Enviando…":"Enviar para revisão"}</button></div>}
      {coordenador.data?.stage==="EAP_REVISAO"&&<div className="eap-workspace-stage review"><div><strong>EAP em revisão técnica</strong><span>Gere uma proposta do Arquimedes, revise as alterações e aplique somente como rascunho. O chat orienta, mas não grava mudanças diretamente.</span></div>{propostaArquimedes?<span className="eap-stage-status"><CheckCircle2 size={13}/> Análise registrada</span>:<span className="eap-stage-status"><Info size={13}/> Aguardando análise coordenada</span>}</div>}
      {propostaArquimedes&&<details className="eap-workspace-details"><summary><Bot size={14}/> Revisão técnica do Arquimedes <span>{propostaArquimedes.nodes.length} ações · {propostaArquimedes.missingInformation.length} pendências</span></summary><div className="eap-workspace-details-body">
        <div className="eap-workspace-review-kpis"><div><span>Ações propostas</span><strong>{propostaArquimedes.nodes.length}</strong></div><div><span>Decisões pendentes</span><strong>{propostaArquimedes.missingInformation.length}</strong></div><div><span>Bloqueios após correção</span><strong>{bloqueiosAposCorrecao}</strong></div></div>
        {propostaMudancas.length>0&&<section className="eap-workspace-proposal-changes" aria-label="Alterações propostas antes de aplicar"><h3>Confira cada alteração antes de aplicar</h3>{propostaMudancas.map(({item,atual,mudancas},index)=><article key={`${item.operation}-${item.nodeId??item.code??index}`}><header><strong>{atual?.code??item.code??`Novo item sob ${item.parentCode??"raiz"}`} · {atual?.name??item.name}</strong><span>{item.operation==="create"?"CRIAR":"ATUALIZAR"}</span></header>{mudancas.length>0?<ul>{mudancas.map(mudanca=><li key={mudanca.label}><b>{mudanca.label}</b>{mudanca.antes!==null&&<><span className="eap-proposal-before">{mudanca.antes}</span><span aria-hidden="true">→</span></>}<span className="eap-proposal-after">{mudanca.depois}</span></li>)}</ul>:<p>Sem diferença de campo em relação ao cadastro atual.</p>}<p className="eap-proposal-rationale">Motivo: {item.rationale}</p></article>)}</section>}
        {!!resumoCorrecao.length&&<div className="eap-workspace-review-list">{resumoCorrecao.map((item,index)=><div key={index}><span>{String(index+1).padStart(2,"0")}</span><p>{item}</p></div>)}</div>}
        {propostaArquimedes.missingInformation.length>0&&<div className="eap-workspace-pending"><strong>Decisões do engenheiro</strong><span>{propostaArquimedes.missingInformation.join(" · ")}</span></div>}
        {propostaArquimedes.nodes.length>0&&!cicloRevisaoAplicado&&propostaArquimedes.validation?.valid!==false&&propostaArquimedes.nodes.every(item=>item.operation==="create"||item.operation==="update")&&<div className="eap-workspace-apply"><button type="button" className="eap-workspace-btn principal" disabled={aplicarPropostaEap.isPending} onClick={()=>setConfirmarPropostaArquimedes(true)} data-testid="aplicar-proposta-arquimedes">{aplicarPropostaEap.isPending?"Aplicando rascunho…":"Aplicar proposta como rascunho"}</button></div>}
        {confirmarPropostaArquimedes&&propostaArquimedes&&(
          <ConfirmacaoDeAplicacao
            titulo={`Aplicar a proposta do Arquimedes (${propostaArquimedes.nodes.length} ações) como rascunho?`}
            consequencia="A EAP continuará editável e não será aprovada nem congelada."
            rotulo="Aplicar proposta"
            ocupado={aplicarPropostaEap.isPending}
            onCancelar={()=>setConfirmarPropostaArquimedes(false)}
            onConfirmar={()=>{
              setConfirmarPropostaArquimedes(false);
              aplicarPropostaEap.mutate({projectId:projetoId,confirm:true,proposal:propostaArquimedes});
            }}
          />
        )}</div></details>}
      {atividadeAlvo&&<form className="eap-activity-estimate" onSubmit={event=>{event.preventDefault();if(!podeCriarAtividade||!entradaDuracaoAtividade.valid)return;trazer.mutate({projectId:projetoId,wbsNodeId:atividadeAlvo.id,...entradaDuracaoAtividade.payload,...(atividadeAlvo.unit?{unit:atividadeAlvo.unit}:{})});}}>
        <div className="eap-activity-estimate-copy"><strong>Estimativa da atividade · {atividadeAlvo.code} {atividadeAlvo.name}</strong><span>Informe duração em dias úteis ou quantidade e produtividade. A conversão depende de uma produtividade compatível com a unidade do pacote.</span></div>
        <label>Duração (dias úteis)<input type="number" min="1" step="1" inputMode="numeric" value={duracaoAtividade} onChange={event=>setDuracaoAtividade(event.target.value)} placeholder="Ex.: 5" /></label>
        <span className="eap-activity-estimate-or">ou</span>
        <label>Quantidade {atividadeAlvo.unit?`(${atividadeAlvo.unit})`:""}<input type="number" min="0.001" step="any" value={quantidadeAtividade} onChange={event=>setQuantidadeAtividade(event.target.value)} placeholder="Quantidade do pacote" /></label>
        <label>Produtividade / dia<input type="number" min="0.001" step="any" value={produtividadeAtividade} onChange={event=>setProdutividadeAtividade(event.target.value)} placeholder="Quantidade por dia" /></label>
        {!entradaDuracaoAtividade.valid&&<span className="eap-activity-estimate-error" role="status">{entradaDuracaoAtividade.error}</span>}
        {trazer.isError&&<span className="eap-activity-estimate-error" role="alert">{trazer.error.message}</span>}
        <div className="eap-activity-estimate-actions"><button type="button" className="eap-workspace-btn secondary" onClick={()=>setAtividadeAlvoId(null)}>Cancelar</button><button type="submit" className="eap-workspace-btn principal" disabled={!podeCriarAtividade||!entradaDuracaoAtividade.valid||trazer.isPending}>{trazer.isPending?"Criando…":"Criar atividade"}</button></div>
      </form>}
      <div className="ct-eap-inspection-layout">
      <div className="eap-workspace-grid">
        <div className="eap-workspace-grid-head"><span className="rownum">#</span><span className="tree-col"></span><span>EAP</span><span>ESCOPO / ENTREGÁVEL</span><span>TIPO</span><span>RESPONSÁVEL</span><span>LOCAL</span><span>STATUS</span></div>
        <div className="eap-workspace-grid-body" role="tree" aria-label="Estrutura analítica da obra">
          {filtradaPorTipo.map(no=><NoDaArvore key={no.no.id} ramo={no} abertos={busca.trim()||filtroEap!=="todos"?new Set(nos.map(n=>n.id)):aberto} onAlternar={id=>setAberto(antigo=>{const novo=new Set(antigo);if(novo.has(id))novo.delete(id);else novo.add(id);return novo;})} aoTrazer={abrirEstimativaAtividade} aoAdicionar={id=>setEditor({mode:"create",parentId:id})} aoEditar={id=>setEditor({mode:"edit",nodeId:id})} modoRevisao={modoRevisao} jaNoCronograma={jaNoCronograma} podeCriarAtividade={podeCriarAtividade} profundidade={0} selecionadoId={selecionadoId} aoSelecionar={setSelecionadoId}/>)}
          {filtradaPorTipo.length===0&&<div className="eap-workspace-empty"><strong>Nenhum item encontrado.</strong><span>Ajuste a pesquisa ou o filtro para localizar outra parte da EAP.</span></div>}
        </div>
      </div>
      <aside className="ct-eap-ficha" aria-label="Ficha de inspeção do escopo">
        <div className="ct-eap-ficha-cabecalho">
          <span>FICHA TÉCNICA / EAP</span>
          <h3>{selecionado ? selecionado.name : "Selecione um pacote"}</h3>
          <p>{selecionado ? selecionado.code + " · " + (selecionado.nodeType === "grupo" ? "Etapa estrutural" : "Pacote / entregável") : "Clique em um elemento da árvore para examinar seu escopo e os módulos relacionados."}</p>
        </div>
        {selecionado ? <div className="ct-eap-ficha-corpo">
          <h4>IDENTIDADE DO ESCOPO</h4>
          <dl>
            <div><dt>Responsável</dt><dd>{selecionado.responsible || "Não informado"}</dd></div>
            <div><dt>Localização</dt><dd>{selecionado.location || "Não informada"}</dd></div>
            <div><dt>Situação do escopo</dt><dd>{selecionado.scopeStatus || "Não definida"}</dd></div>
            <div><dt>Versão</dt><dd>{versaoEmUso ? "v" + versaoEmUso.versionNumber : "Não identificada"}</dd></div>
          </dl>
          <h4>DICIONÁRIO DO PACOTE</h4>
          <div className="ct-eap-ficha-campo"><strong>Descrição</strong><p>{selecionado.description || "Descrição pendente."}</p></div>
          <details><summary>Inclusões e exclusões</summary>
            <div className="ct-eap-ficha-campo"><strong>Inclusões</strong><p>{selecionado.inclusions || "Não informadas."}</p></div>
            <div className="ct-eap-ficha-campo"><strong>Exclusões</strong><p>{selecionado.exclusions || "Não informadas."}</p></div>
          </details>
          <details><summary>Critérios de aceitação</summary><p>{selecionado.acceptanceCriteria || "Não informados."}</p></details>
          {/* Unidade e quantidade do pacote. Antes a ficha só dizia "etapa
              própria": o engenheiro tinha de abrir Atividades e digitar de novo
              o que já sabia — e a folha da EAP ficava sem quantitativo. */}
          {selecionado.nodeType !== "grupo" && (
            <>
              <h4>QUANTITATIVO DO PACOTE</h4>
              <form
                className="ct-eap-quantitativo"
                id="eap-ficha-quantitativo"
                onSubmit={event => {
                  event.preventDefault();
                  const quantidade = quantitativoDoPacote.quantidade.trim() === ""
                    ? undefined
                    : Math.round(Number(quantitativoDoPacote.quantidade.replace(",", ".")) * 1000) / 1000;
                  editarNo.mutate({
                    projectId: projetoId,
                    nodeId: selecionado.id,
                    code: selecionado.code,
                    name: selecionado.name,
                    nodeType: selecionado.nodeType as "grupo" | "pacote" | "entrega",
                    unit: quantitativoDoPacote.unidade || undefined,
                    ...(quantidade == null || !Number.isFinite(quantidade) ? {} : { plannedQuantity: quantidade }),
                  });
                }}
              >
                <label>Unidade
                  <select
                    aria-label={`Unidade do pacote ${selecionado.code}`}
                    value={quantitativoDoPacote.unidade}
                    onChange={event => setQuantitativoDoPacote(atual => ({ ...atual, unidade: event.target.value }))}
                  >
                    <option value="">—</option>
                    {UNIDADES_DE_MEDICAO_DA_EAP.map(opcao => <option key={opcao} value={opcao}>{opcao}</option>)}
                  </select>
                </label>
                <label>Quantidade
                  <input
                    type="number"
                    min={0}
                    step="0.001"
                    inputMode="decimal"
                    aria-label={`Quantidade do pacote ${selecionado.code}`}
                    value={quantitativoDoPacote.quantidade}
                    onChange={event => setQuantitativoDoPacote(atual => ({ ...atual, quantidade: event.target.value }))}
                  />
                </label>
                <button type="submit" className="ct-eap-editar" disabled={editarNo.isPending}>
                  {editarNo.isPending ? "Salvando…" : "Salvar quantitativo"}
                </button>
              </form>
              <p className="ct-eap-ficha-aviso">
                A atividade criada a partir desta folha herda unidade e quantidade. Sem as duas, o Controle recusa lançamento de produção.
              </p>
            </>
          )}
          <h4>VÍNCULOS DE PLANEJAMENTO</h4>
          <p className="ct-eap-ficha-status">{jaNoCronograma(selecionado.code) ? "Atividade correspondente encontrada no cronograma vigente." : "Sem atividade correspondente no cronograma vigente."}</p>
          <div className="ct-eap-atalhos">
            <button type="button" onClick={() => navegar("atividades")}>Abrir atividades <span>↗</span></button>
            <button type="button" onClick={() => navegar("financeiro")}>Abrir orçamento <span>↗</span></button>
            <button type="button" onClick={() => navegar("cpm")}>Abrir CPM <span>↗</span></button>
          </div>
          <p className="ct-eap-ficha-aviso">Os atalhos abrem os módulos da obra. Nenhum filtro por pacote é aplicado automaticamente nesta etapa.</p>
          <button type="button" className="ct-eap-editar" onClick={() => { setModoRevisao(true); setEditor({mode:"edit",nodeId:selecionado.id}); }}><Pencil size={14}/> Editar este elemento manualmente</button>
        </div> : <div className="ct-eap-ficha-vazia"><BookOpen size={24}/><p>A estrutura é navegável e continua editável mesmo que o agente esteja indisponível.</p></div>}
      </aside>
      </div>
      {editor&&<EditorEapPanel key={editor.mode==="edit"?`edit-${editor.nodeId}`:`create-${editor.parentId??"root"}`} editor={editor} nos={nos} busy={criarNo.isPending||editarNo.isPending} error={criarNo.isError?criarNo.error.message:editarNo.isError?editarNo.error.message:null} onCancel={()=>setEditor(null)} onCreate={dados=>criarNo.mutate({projectId:projetoId,...(editor.mode==="create" && editor.parentId !== null ? { parentId: editor.parentId } : {}),...dados})} onUpdate={dados=>{if(editor.mode!=="edit")return;const no=nos.find(n=>n.id===editor.nodeId);if(!no)return;editarNo.mutate({projectId:projetoId,nodeId:no.id,code:no.code,...dados});}}/>}
      <details
        ref={governancaRef}
        className="eap-workspace-control"
        id="eap-governanca"
        open={controleAberto}
        onToggle={event => setControleAberto((event.currentTarget as HTMLDetailsElement).open)}
      ><summary><ClipboardCheck size={14}/> Governança da EAP <span>{dicionarioPendenteDecisao?"padrão aguardando decisão":folhasSemDicionario.length?`${folhasSemDicionario.length} folhas fora do padrão`:"dicionário conforme"}</span></summary><div className="eap-workspace-control-body"><div className="eap-workspace-control-grid"><div><span>Pacotes de trabalho</span><strong>{pacotesTrabalho.length}</strong><small>folhas terminais controláveis</small></div><div className={folhasSemQuantidade.length?"attention":""}><span>Quantitativos</span><strong>{dicionarioPendenteDecisao?"—":`${folhasEap.length-folhasSemQuantidade.length}/${folhasEap.length}`}</strong><small>{dicionarioPendenteDecisao?"dicionário aguardando decisão":folhasSemQuantidade.length?`${folhasSemQuantidade.length} folha(s) sem unidade ou quantidade`:"unidade e quantidade em todas as folhas"}</small></div><div><span>Critérios de parada</span><strong>{validacao.data?.valid?"OK":"REVISAR"}</strong><small>prontidão estrutural</small></div><div><span>Referência</span><strong>{versaoAprovada?"APROVADA":"EM REVISÃO"}</strong><small>{versaoAprovada?`v${versaoAprovada.versionNumber}${versaoEmUso&&versaoEmUso.id!==versaoAprovada.id?` · trabalho em v${versaoEmUso.versionNumber}`:""}`:"nenhuma versão aprovada"}</small></div></div>{!dicionarioPendenteDecisao&&folhasSemQuantidade.length>0&&<div className="eap-workspace-dictionary"><div><strong>Preencher quantitativo</strong><span>{folhasSemQuantidade.length} folha(s) sem unidade ou quantidade. A atividade herda o que estiver na folha; sem isso o Controle recusa o lançamento.</span></div><button type="button" className="eap-workspace-btn secondary" onClick={()=>{const alvo=folhasSemQuantidade[0]!;setSelecionadoId(alvo.id);requestAnimationFrame(()=>document.getElementById("eap-ficha-quantitativo")?.scrollIntoView({behavior:"smooth",block:"center"}));}}>Preencher {folhasSemQuantidade[0]!.code}</button></div>}{dicionarioPadrao.data?.status!=="approved"&&<div className="eap-workspace-dictionary"><div><strong>Padrão de dicionário</strong><span>Defina quais campos serão obrigatórios nesta obra.</span></div><button type="button" className="eap-workspace-btn principal" disabled={decidirDicionario.isPending} onClick={()=>decidirDicionario.mutate({projectId:projetoId,decision:"approved",requiredFields:["description","inclusions","exclusions","acceptanceCriteria","responsible","scopeStatus","decompositionBasis"],conditionalFields:["location","unit","plannedQuantity"],summary:"Padrão proposto pelo Arquimedes aprovado pelo engenheiro para esta obra."})}>Aprovar padrão</button></div>}{!dicionarioPendenteDecisao&&folhasSemDicionario.length>0&&<div className="eap-workspace-dictionary"><div><strong>Completar dicionário</strong><span>{folhasSemDicionario.length} folha(s) sem os campos exigidos. Copia do template da tipologia o que você ainda não escreveu — não sobrescreve o que já está preenchido.</span></div><input className="eap-input" value={responsavelDicionario} onChange={e=>setResponsavelDicionario(e.target.value)} placeholder="Responsável (ex.: Engenharia de planejamento)" aria-label="Responsável aplicado às folhas"/><button type="button" className="eap-workspace-btn principal" disabled={completarDicionario.isPending} onClick={()=>completarDicionario.mutate({projectId:projetoId,responsavel:responsavelDicionario.trim()||undefined})}>{completarDicionario.isPending?"Completando…":"Completar do template"}</button></div>}{completarDicionario.data&&<p className="eap-workspace-hint" role="status">{completarDicionario.data.message}</p>}{completarDicionario.isError&&<p className="eap-workspace-hint" role="alert">{completarDicionario.error.message}</p>}<div className="eap-workspace-baseline"><div><LockKeyhole size={14}/><div><strong>Baseline da EAP</strong><span>{versoes.data?.[0]?`v${versoes.data[0].versionNumber} · ${versoes.data[0].status}${versoes.data[0].approvedAt?` · ${new Date(versoes.data[0].approvedAt).toLocaleString("pt-BR")}`:""}`:"Ainda não existe versão do plano."}</span></div></div>{versoes.data?.[0]?.status==="approved"?<span className="eap-stage-status"><CheckCircle2 size={13}/> EAP aprovada · seguir para Atividades</span>:confirmandoAprovacao?<div className="eap-approval-confirm" role="group" aria-label="Confirmar aprovação da EAP"><span>Congelar a versão atual e registrar a aprovação?</span><button type="button" className="eap-workspace-btn principal" disabled={aprovarVersaoDeTrabalho.isPending} onClick={()=>{setConfirmandoAprovacao(false);aprovarVersaoDeTrabalho.mutate({projectId:projetoId});}}>{aprovarVersaoDeTrabalho.isPending?"Concluindo…":"Confirmar aprovação"}</button><button type="button" className="eap-workspace-btn secondary" disabled={aprovarVersaoDeTrabalho.isPending} onClick={()=>setConfirmandoAprovacao(false)}>Cancelar</button></div>:<><button type="button" className="eap-workspace-btn principal" disabled={!podeAprovarEap} title={motivoBloqueioAprovacao ?? "Congela a versão atual da EAP e registra a aprovação."} onClick={()=>{if(podeAprovarEap)setConfirmandoAprovacao(true);}}>Aprovar EAP e congelar versão</button>{!podeAprovarEap&&motivoBloqueioAprovacao&&<span className="eap-workspace-hint" role="status">{motivoBloqueioAprovacao}</span>}</>}</div></div></details>
      <div className="eap-workspace-footer"><span><Layers3 size={13}/> EAP = fonte oficial do escopo · atividade = unidade executável do cronograma</span><span>{total} nós · {folhas} folhas · profundidade {Math.max(...nos.map(n=>n.level),1)}</span></div>
    </div>
  );
}

type Ramo = { no: No; filhos: Ramo[] };
type EditorEap =
  | { mode: "create"; parentId: number | null }
  | { mode: "edit"; nodeId: number };

type EapBasis =
  | "project"
  | "deliverable"
  | "system"
  | "discipline"
  | "location"
  | "phase"
  | "component"
  | "other";

type DadosEditorEap = {
  name: string;
  nodeType: "grupo" | "pacote" | "entrega";
  decompositionBasis?: EapBasis;
  unit?: string;
  plannedQuantity?: number;
  description?: string;
  inclusions?: string;
  exclusions?: string;
  location?: string;
  responsible?: string;
  acceptanceCriteria?: string;
};

/** Monta a hierarquia a partir de `parentId`. Sem recursão sobre o código. */
function montarArvore(nos: No[]): Ramo[] {
  const porId = new Map<number, No>();
  for (const n of nos) porId.set(n.id, n);

  const filhosDe = new Map<number | null, No[]>();
  for (const n of nos) {
    const chave = n.parentId;
    const lista = filhosDe.get(chave) ?? [];
    lista.push(n);
    filhosDe.set(chave, lista);
  }
  for (const lista of filhosDe.values()) {
    lista.sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code, "pt-BR"));
  }

  const paraRamo = (no: No): Ramo => ({
    no,
    filhos: (filhosDe.get(no.id) ?? []).map(paraRamo),
  });

  return (filhosDe.get(null) ?? []).map(paraRamo);
}

/**
 * Filtro que mantém o ancestral de qualquer nó que casou.
 *
 * Filtrar a lista plana esconderia o grupo de uma folha que o usuário procurou:
 * ele acharia "Concreto armado" e não veria a qual capítulo ele pertence. Aqui
 * o caminho inteiro vem junto.
 */
function filtrarArvore(ramos: Ramo[], termo: string): Ramo[] {
  const out: Ramo[] = [];
  for (const ramo of ramos) {
    const filhos = filtrarArvore(ramo.filhos, termo);
    const proprio = ramo.no.name.toLowerCase().includes(termo) ||
      ramo.no.code.toLowerCase().includes(termo) ||
      (ramo.no.externalId ?? "").toLowerCase().includes(termo);
    if (proprio || filhos.length) out.push({ no: ramo.no, filhos });
  }
  return out;
}

/**
 * Um nó e seus filhos.
 *
 * O grupo começa aberto: a EAP é gerada em duas camadas (grupo → folha) e
 * fechar tudo por padrão esconde a obra inteira atrás de um clique. O estado de
 * aberto é do pai (Home), não deste componente, para que a busca possa abrir o
 * caminho inteiro de uma vez.
 */
export function NoDaArvore({
  ramo,
  abertos,
  onAlternar,
  aoTrazer,
  aoAdicionar,
  aoEditar,
  modoRevisao,
  jaNoCronograma,
  podeCriarAtividade,
  profundidade,
  selecionadoId,
  aoSelecionar,
}: {
  ramo: Ramo;
  abertos: Set<number>;
  onAlternar: (id: number) => void;
  aoTrazer: (id: number) => void;
  aoAdicionar: (id: number) => void;
  aoEditar: (id: number) => void;
  modoRevisao: boolean;
  jaNoCronograma: (codigo: string) => boolean;
  podeCriarAtividade: boolean;
  profundidade: number;
  selecionadoId: number | null;
  aoSelecionar: (id: number) => void;
}) {
  const { no, filhos } = ramo;
  const temFilhos = filhos.length > 0;
  const terminal = (no.nodeType === "pacote" || no.nodeType === "entrega") && !temFilhos;
  const aberto = abertos.has(no.id);

  return (
    <div role="treeitem" aria-expanded={temFilhos ? aberto : undefined}>
      <div
        className={`eap-linha eap-nivel-${no.level}${terminal ? " eap-folha" : " eap-grupo"}${no.id === selecionadoId ? " ct-eap-selecionado" : ""}`}
        title="Clique para inspecionar; a edição requer modo manual"
        onClick={() => aoSelecionar(no.id)}
        onDoubleClick={() => { if (modoRevisao) aoEditar(no.id); }}
      >
        <span className="eap-rownum" aria-hidden="true">{no.code}</span>
        <span className="eap-indent" style={{ paddingLeft: profundidade * 18 }}>
          {temFilhos ? (
            <button
              type="button"
              className={`eap-seta${aberto ? " aberta" : ""}`}
              onClick={() => onAlternar(no.id)}
              aria-label={aberto ? `Fechar ${no.name}` : `Abrir ${no.name}`}
            />
          ) : (
            <span className="eap-seta eap-seta-vazia" aria-hidden="true" />
          )}
        </span>
        <span className="eap-codigo">{no.code}</span>
        <span
          className="eap-nome"
          title={`${no.name} · Duplo clique para abrir a ficha do escopo`}
        >
          {no.name}
        </span>
        <span className="eap-tipo">{no.nodeType === "grupo" ? "FASE / GRUPO" : no.nodeType === "pacote" ? "PACOTE DE TRABALHO" : "ENTREGA"}</span>
        <span className="eap-responsavel">{no.responsible || "—"}</span>
        <span className="eap-local">{no.location || "—"}</span>
        <span className="eap-status-cell">
          {terminal ? (
            jaNoCronograma(no.code) ? (
              <span className="eap-no-crono">No cronograma</span>
            ) : !podeCriarAtividade ? (
              <span className="eap-no-crono" title="Aprove a versão vigente da EAP antes de criar atividades">Após aprovação da EAP</span>
            ) : (
              <button
                type="button"
                className="eap-trazer"
                onClick={() => aoTrazer(no.id)}
                title="Definir duração, ou quantidade e produtividade, para criar a atividade"
              >
                + Atividade
              </button>
            )
          ) : (
            <span className="eap-grupo-label">{temFilhos ? `${filhos.length} itens` : "Grupo"}</span>
          )}
          {!modoRevisao && <button type="button" className="ct-eap-inspecionar" onClick={() => aoSelecionar(no.id)}>Ficha</button>}
          {modoRevisao && (
            <span className="eap-acoes-linha eap-acoes-revisao">
              {no.nodeType === "grupo" && (
                <button type="button" className="eap-acao-linha eap-acao-revisao" onClick={() => aoAdicionar(no.id)} title="Adicionar item filho">
                  <Plus size={12} /> <span>Adicionar</span>
                </button>
              )}
              <button type="button" className="eap-acao-linha eap-acao-revisao" onClick={() => aoEditar(no.id)} title="Editar item">
                <Pencil size={12} /> <span>Editar</span>
              </button>
            </span>
          )}
        </span>
      </div>

      {temFilhos && aberto && (
        <div role="group">
          {filhos.map(f => (
            <NoDaArvore
              key={f.no.id}
              ramo={f}
              abertos={abertos}
              onAlternar={onAlternar}
              aoTrazer={aoTrazer}
              aoAdicionar={aoAdicionar}
              aoEditar={aoEditar}
              modoRevisao={modoRevisao}
              jaNoCronograma={jaNoCronograma}
              podeCriarAtividade={podeCriarAtividade}
              profundidade={profundidade + 1}
              selecionadoId={selecionadoId}
              aoSelecionar={aoSelecionar}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function EditorEapPanel({
  editor,
  nos,
  busy,
  error,
  onCancel,
  onCreate,
  onUpdate,
}: {
  editor: EditorEap;
  nos: No[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onCreate: (dados: DadosEditorEap) => void;
  onUpdate: (dados: DadosEditorEap) => void;
}) {
  const atual = editor.mode === "edit" ? nos.find(n => n.id === editor.nodeId) : undefined;
  const pai = editor.mode === "create" ? nos.find(n => n.id === editor.parentId) : undefined;
  const [name, setName] = useState(atual?.name ?? "");
  const [nodeType, setNodeType] = useState<"grupo" | "pacote" | "entrega">(
    atual?.nodeType === "entrega" ? "entrega" : atual?.nodeType === "grupo" ? "grupo" : "pacote"
  );
  const [decompositionBasis, setDecompositionBasis] = useState<EapBasis>(
    (atual?.decompositionBasis as EapBasis | null) ??
      (editor.mode === "create" && editor.parentId === null ? "project" : "deliverable")
  );
  const unit = atual?.unit ?? "";
  const quantity = atual?.plannedQuantity == null ? "" : String(atual.plannedQuantity);
  const [description, setDescription] = useState(atual?.description ?? "");
  const [inclusions, setInclusions] = useState(atual?.inclusions ?? "");
  const [exclusions, setExclusions] = useState(atual?.exclusions ?? "");
  const [location, setLocation] = useState(atual?.location ?? "");
  const [responsible, setResponsible] = useState(atual?.responsible ?? "");
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(atual?.acceptanceCriteria ?? "");

  const salvar = () => {
    const nome = name.trim();
    if (!nome) return;
    const dados: DadosEditorEap = {
      name: nome,
      nodeType,
      decompositionBasis,
      unit: unit.trim() || undefined,
      plannedQuantity: quantity.trim() ? Number(quantity) : undefined,
      description: description.trim() || undefined,
      inclusions: inclusions.trim() || undefined,
      exclusions: exclusions.trim() || undefined,
      location: location.trim() || undefined,
      responsible: responsible.trim() || undefined,
      acceptanceCriteria: acceptanceCriteria.trim() || undefined,
    };
    if (editor.mode === "create") onCreate(dados);
    else onUpdate(dados);
  };

  return (
    <div className="eap-editor" role="region" aria-label={editor.mode === "create" ? "Novo item da EAP" : "Editar item da EAP"}>
      <div className="eap-editor-titulo">
        <div>
          <strong>{editor.mode === "create" ? "Adicionar item à EAP" : "Editar item da EAP"}</strong>
          <span>{editor.mode === "create"
            ? pai ? `Pai: ${pai.code} · ${pai.name}` : "Novo item no nível raiz"
            : atual ? `${atual.code} · código preservado para manter os vínculos` : "Item não encontrado"}</span>
        </div>
        <button type="button" className="eap-editor-fechar" onClick={onCancel} aria-label="Cancelar"><X size={15} /></button>
      </div>
      <div className="eap-editor-contexto">
        <span>{editor.mode === "edit" ? "FICHA DO ESCOPO" : "NOVO ITEM"}</span>
        <small>{atual?.nodeType === "entrega" ? "Pacote terminal / entrega controlável" : atual ? "Elemento estrutural da EAP" : "Defina primeiro a posição e o papel do novo item."}</small>
      </div>
      <div className="eap-editor-campos">
        <div className="eap-editor-secao"><strong>Identidade do escopo</strong><span>Campos que definem a estrutura e o significado do item.</span></div>
        <label>
          <span>Nome do elemento</span>
          <input value={name} onChange={e => setName(e.target.value)} autoFocus maxLength={220} />
        </label>
        <label>
          <span>Tipo</span>
          <select value={nodeType} onChange={e => setNodeType(e.target.value as typeof nodeType)}>
            <option value="grupo">Grupo</option>
            <option value="pacote">Pacote de trabalho</option>
            <option value="entrega">Entrega / serviço</option>
          </select>
        </label>
        <label>
          <span>Base de decomposição</span>
          <select value={decompositionBasis} onChange={e => setDecompositionBasis(e.target.value as EapBasis)}>
            <option value="project">Projeto / escopo total</option>
            <option value="deliverable">Entrega</option>
            <option value="system">Sistema</option>
            <option value="discipline">Disciplina</option>
            <option value="location">Localização</option>
            <option value="phase">Fase</option>
            <option value="component">Componente</option>
            <option value="other">Outro critério explícito</option>
          </select>
        </label>
        <div className="eap-editor-secao"><strong>Informações de controle</strong><span>Responsabilidade e localização ajudam a tornar o pacote controlável; quantitativos ficam na etapa própria.</span></div>
        <label><span>Localização</span><input value={location} onChange={e => setLocation(e.target.value)} maxLength={180} placeholder="ex.: Torre A · pavimento 04" /></label>
        <label><span>Responsável</span><input value={responsible} onChange={e => setResponsible(e.target.value)} maxLength={180} placeholder="Responsável pelo pacote" /></label>
        <div className="eap-editor-secao"><strong>Dicionário do escopo</strong><span>O que está dentro, fora e como a entrega será aceita.</span></div>
        <label><span>Descrição / escopo</span><textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} rows={3} /></label>
        <label><span>Inclusões</span><textarea value={inclusions} onChange={e => setInclusions(e.target.value)} maxLength={5000} rows={2} /></label>
        <label><span>Exclusões</span><textarea value={exclusions} onChange={e => setExclusions(e.target.value)} maxLength={5000} rows={2} /></label>
        <label><span>Critério de aceitação</span><textarea value={acceptanceCriteria} onChange={e => setAcceptanceCriteria(e.target.value)} maxLength={5000} rows={2} /></label>
        <div className="eap-editor-secao"><strong>Integrações posteriores</strong><span>Unidade e quantidade pertencem aos quantitativos; custo ao orçamento; duração e datas ao cronograma.</span></div>
        <div className="eap-editor-integracoes">
          <span>Quantitativos <b>{unit || "unidade não definida"}{quantity ? ` · ${quantity}` : ""}</b></span>
          <span>Orçamento <b>etapa própria</b></span>
          <span>Atividades <b>etapa própria</b></span>
        </div>
        <div className="eap-editor-acoes">
          <button type="button" className="eap-btn-secundario" onClick={onCancel} disabled={busy}><X size={13} /> Cancelar</button>
          <button type="button" className="eap-btn" onClick={salvar} disabled={busy || !name.trim()}><Check size={13} /> {busy ? "Salvando…" : "Salvar"}</button>
        </div>
      </div>
      {error && <div className="eap-editor-erro">{error}</div>}
    </div>
  );
}

/**
 * Confirmação de aplicação NA TELA, não em `window.confirm`.
 *
 * O botão "Aplicar N aceitos como rascunho" não fazia nada: o clique abria um
 * `window.confirm`, e quando o navegador está com "impedir diálogos adicionais"
 * — ou quando a página é dirigida por automação, que descarta o diálogo — o
 * `confirm` devolve `false` e a aplicação simplesmente não acontece, sem erro
 * nenhum. Cinco cliques, nenhuma resposta. A decisão precisa ser visível,
 * cancelável e registrada na própria página.
 */
function ConfirmacaoDeAplicacao({
  titulo, consequencia, rotulo, ocupado, onConfirmar, onCancelar,
}: {
  titulo: string;
  consequencia: string;
  rotulo: string;
  ocupado: boolean;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  return (
    <div className="eap-confirmacao" role="alertdialog" aria-label={titulo} data-testid="confirmacao-aplicacao">
      <div>
        <strong>{titulo}</strong>
        <span>{consequencia}</span>
      </div>
      <div className="eap-confirmacao-acoes">
        <button type="button" className="eap-btn" onClick={onConfirmar} disabled={ocupado} data-testid="confirmar-aplicacao">
          {ocupado ? "Aplicando…" : rotulo}
        </button>
        <button type="button" className="eap-btn-secundario" onClick={onCancelar} disabled={ocupado}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

/** Estado vazio: o escopo vem primeiro; o catálogo pode apenas sugerir uma semente. */
function EapVazia({ projetoId, tipoDeObra }: { projetoId: number; tipoDeObra: TipoDeObraEap | "" }) {
  const utils = trpc.useUtils();
  // Fila de revisão da extração: o que o extrator propõe só entra se for aceito.
  const [rejeitados, setRejeitados] = useState<Set<string>>(() => new Set());
  const [aceitarBaixaConfianca, setAceitarBaixaConfianca] = useState(false);
  const [confirmacao, setConfirmacao] = useState<"proposta" | "template" | null>(null);
  // Unidade e quantidade da proposta: nascem AQUI, antes da aprovação. O pacote
  // sem unidade não vira atividade lançável no Controle, e corrigir depois de
  // aprovar abriria versão nova por um dado que já podia estar certo.
  const [unidadesProposta, setUnidadesProposta] = useState<Record<string, string>>({});
  const [quantidadesProposta, setQuantidadesProposta] = useState<Record<string, string>>({});
  const revisaoArquimedes = trpc.eap.eapArquimedesReview.useQuery({ projectId: projetoId }, { enabled: projetoId > 0 });
  const analisar = trpc.eap.analisarEapComArquimedes.useMutation({
    onSuccess: async () => {
      setUnidadesProposta({});
      setQuantidadesProposta({});
      await revisaoArquimedes.refetch();
    },
  });
  const aplicarProposta = trpc.eap.aplicarPropostaEap.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.projects.wbs.invalidate({ projectId: projetoId }),
        utils.eap.validateWbsStructure.invalidate({ projectId: projetoId }),
        utils.eap.eapArquimedesReview.invalidate({ projectId: projetoId }),
      ]);
    },
  });
  const criarRaiz = trpc.projects.createWbsNode.useMutation({
    onSuccess: () => utils.projects.wbs.invalidate({ projectId: projetoId }),
  });
  const gerar = trpc.eap.generateEapFromCatalog.useMutation({
    onSuccess: () => utils.projects.wbs.invalidate({ projectId: projetoId }),
  });
  // Planta (DXF) e planilha de serviços: o extrator lê o arquivo e grava a
  // proposta como 'proposed', que é a mesma que esta tela revisa abaixo.
  const arquivoRef = useRef<HTMLInputElement>(null);
  const [leitura, setLeitura] = useState<{
    arquivo: string;
    fonte: string;
    servicos: number;
    resumo: { camadas: number; camadasComGeometria: number; blocos: number; textos: number; ambientes: string[] };
    pendencias: string[];
  } | null>(null);
  const subirDocumento = trpc.documents.upload.useMutation();
  const extrairProposta = trpc.documents.proporEapDaExtracao.useMutation({
    onSuccess: async (dados) => {
      setRejeitados(new Set());
      setAceitarBaixaConfianca(false);
      setUnidadesProposta({});
      setQuantidadesProposta({});
      setLeitura({
        arquivo: dados.arquivo,
        fonte: dados.fonte,
        servicos: dados.proposta.nodes.filter(node => node.nodeType === "pacote").length,
        resumo: dados.resumo,
        pendencias: dados.pendencias,
      });
      await revisaoArquimedes.refetch();
    },
  });

  const extraindo = subirDocumento.isPending || extrairProposta.isPending;
  const erroDaExtracao = subirDocumento.error?.message ?? extrairProposta.error?.message ?? null;

  const trazerDoArquivo = async (file: File) => {
    setLeitura(null);
    extrairProposta.reset();
    subirDocumento.reset();
    const base64 = await new Promise<string>((resolve, reject) => {
      const leitor = new FileReader();
      leitor.onerror = () => reject(new Error("Não foi possível ler o arquivo selecionado."));
      leitor.onload = () => {
        const resultado = String(leitor.result ?? "");
        resolve(resultado.includes(",") ? resultado.slice(resultado.indexOf(",") + 1) : resultado);
      };
      leitor.readAsDataURL(file);
    });
    const documento = await subirDocumento.mutateAsync({
      projectId: projetoId,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      contentBase64: base64,
    });
    await extrairProposta.mutateAsync({ projectId: projetoId, documentId: documento.id });
  };
  const [tipo, setTipo] = useState<TipoDeObraEap | "">(tipoDeObra);
  const [pendenciasAbertas, setPendenciasAbertas] = useState(true);

  useEffect(() => setTipo(tipoDeObra), [projetoId, tipoDeObra]);

  // Enquanto uma nova proposta é gerada, a anterior sai da tela: manter a
  // árvore antiga visível ao lado de "Montando..." faz o engenheiro revisar
  // um escopo que não corresponde ao que está sendo calculado agora.
  const proposal = analisar.isPending
    ? undefined
    : (analisar.data?.proposal ?? revisaoArquimedes.data?.proposal);
  const proposalStats = useMemo(() => {
    if (!proposal) {
      return { creates: 0, updates: 0, moves: 0, removes: 0, roots: 0 };
    }
    const nodes = proposal.nodes ?? [];
    return {
      creates: nodes.filter(node => node.operation === "create").length,
      updates: nodes.filter(node => node.operation === "update").length,
      moves: nodes.filter(node => node.operation === "move").length,
      removes: nodes.filter(node => node.operation === "remove").length,
      roots: nodes.filter(node => !node.parentCode).length,
    };
  }, [proposal]);

  const proposalNodes = proposal?.nodes ?? [];
  const proposalBasis = proposal?.basis ?? [];
  const proposalAssumptions = proposal?.assumptions ?? [];
  const proposalMissingInformation = proposal?.missingInformation ?? [];
  const proposalValidationIssues = proposal?.validation?.issues ?? [];

  // Fila de revisão da extração: nada é aplicado sem passar por aqui.
  const CONFIANCA_MINIMA = 0.6;
  const chaveDoNo = (item: { code?: string }, index: number) => item.code ?? `#${index}`;
  const aceitosDaProposta = proposalNodes.filter((item, index) => !rejeitados.has(chaveDoNo(item, index)));
  const aceitosDeBaixaConfianca = aceitosDaProposta.filter(item => {
    const confianca = (item as { confidence?: number }).confidence;
    return typeof confianca === "number" && confianca < CONFIANCA_MINIMA;
  });

  return (
    <div className="eap-inicial">
      <div className="eap-inicial-hero">
        <div className="eap-inicial-identity">
          <div className="eap-inicial-mark"><Layers3 size={18} /></div>
          <div>
            <span className="eap-section-kicker">PLANEJAMENTO · EAP</span>
            <h2>Proposta inicial da estrutura analítica</h2>
            <p>O Arquimedes lê a natureza da obra e a descrição do escopo e propõe uma EAP para você revisar. Nada é gravado até você aplicar. O template padrão, que não depende de análise, fica nas opções abaixo.</p>
          </div>
        </div>
        <div className="eap-inicial-actions">
          <input
            ref={arquivoRef}
            type="file"
            accept=".dxf,.xlsx,.xls,.csv,.txt,.md,.dwg,.pdf"
            style={{ display: "none" }}
            onChange={(evento) => {
              const file = evento.target.files?.[0];
              evento.target.value = "";
              if (file) void trazerDoArquivo(file);
            }}
          />
          <button
            type="button"
            className="eap-btn eap-tool-agent"
            disabled={extraindo}
            onClick={() => arquivoRef.current?.click()}
          >
            <FileUp size={14} />
            {extraindo ? "Lendo o documento…" : "Trazer serviços da planta"}
          </button>
          <button
            type="button"
            className="eap-btn eap-tool-agent"
            disabled={analisar.isPending}
            onClick={() => analisar.mutate({ projectId: projetoId })}
          >
            <Bot size={14} />
            {analisar.isPending ? "Montando proposta…" : "Montar proposta de EAP"}
          </button>
          <button
            type="button"
            className="eap-btn-secundario"
            disabled={criarRaiz.isPending}
            onClick={() =>
              criarRaiz.mutate({
                projectId: projetoId,
                name: "Escopo da obra",
                nodeType: "grupo",
                decompositionBasis: "project",
                description: "Nó-raiz da EAP. Defina objetivo e fronteiras do escopo antes de detalhar os entregáveis.",
              })
            }
          >
            {criarRaiz.isPending ? "Criando…" : "Montar manualmente"}
          </button>
        </div>
      </div>

      <div className="eap-inicial-note">
        <Info size={14} />
        <div>
          <strong>Fluxo de aprovação</strong>
          <span>Aprovar a versão da EAP; depois, estruturar atividades. A baseline do cronograma vem após o CPM, na aba Baseline.</span>
        </div>
      </div>

      {leitura && (
        <div className="eap-inicial-note" data-testid="extracao-resumo">
          <FileText size={14} />
          <div>
            <strong>{leitura.servicos} serviço(s) reconhecido(s) em {leitura.arquivo}</strong>
            <span>
              {leitura.fonte === "dxf"
                ? `${leitura.resumo.camadas} camada(s), ${leitura.resumo.camadasComGeometria} com geometria, ${leitura.resumo.blocos} bloco(s)`
                : `${leitura.resumo.textos} linha(s) lida(s)`}
              {leitura.resumo.ambientes.length > 0 ? ` · ambientes no desenho: ${leitura.resumo.ambientes.slice(0, 8).join(", ")}` : ""}
            </span>
            {leitura.pendencias.length > 0 && (
              <ul className="eap-extracao-pendencias">
                {leitura.pendencias.map(item => <li key={item}>{item}</li>)}
              </ul>
            )}
          </div>
        </div>
      )}

      {erroDaExtracao && (
        <div className="eap-inicial-error" role="alert">
          <AlertTriangle size={15} />
          <div><strong>Não foi possível extrair serviços do documento.</strong><span>{erroDaExtracao}</span></div>
        </div>
      )}

      {!proposal && !analisar.isPending && (
        <div className="eap-inicial-empty">
          <div className="eap-inicial-empty-icon"><FileCheck2 size={22} /></div>
          <div>
            <strong>Ainda não existe uma proposta para esta obra.</strong>
            <p>O sistema usa a tipologia e o escopo informado para propor uma estrutura inicial por regras. Nenhum nó será criado até sua decisão.</p>
          </div>
        </div>
      )}

      {analisar.isPending && (
        <div className="eap-inicial-loading">
          <div className="eap-inicial-loading-mark"><Bot size={18} /></div>
          <div>
            <strong>Montando a estrutura-base</strong>
            <span>Organizando as etapas construtivas compatíveis com a tipologia e as palavras do escopo.</span>
          </div>
        </div>
      )}

      {analisar.error && (
        <div className="eap-inicial-error" role="alert">
          <AlertTriangle size={15} />
          <div><strong>Não foi possível gerar a proposta.</strong><span>{analisar.error.message}</span></div>
        </div>
      )}
      {criarRaiz.isError && <div className="eap-inicial-error" role="alert"><AlertTriangle size={15} /><div><strong>Falha ao criar a raiz.</strong><span>{criarRaiz.error.message}</span></div></div>}
      {gerar.isError && <div className="eap-inicial-error" role="alert"><AlertTriangle size={15} /><div><strong>Falha ao montar a estrutura-base.</strong><span>{gerar.error.message}</span></div></div>}

      {proposal && (
        <div className="eap-proposta">
          <header className="eap-proposta-head">
            <div>
              <span className="eap-section-kicker">REVISÃO TÉCNICA · ESTRUTURA-BASE</span>
              <h3>Estrutura analítica proposta</h3>
              <p>Esta é a proposta do Arquimedes — a mesma que o botão "Aplicar como rascunho" grava. Revise a árvore antes de aplicar.</p>
            </div>
            <span className="eap-proposta-status"><span /> RASCUNHO · NÃO APLICADA</span>
          </header>

          <div className="eap-proposta-kpis">
            <div><span>NÓS PROPOSTOS</span><strong>{proposalNodes.length}</strong><small>estrutura inicial</small></div>
            <div><span>RAÍZES</span><strong>{proposalStats.roots}</strong><small>blocos principais</small></div>
            <div><span>CRIAÇÕES</span><strong>{proposalStats.creates}</strong><small>novos nós</small></div>
            <div className={proposal.validation?.valid === false ? "attention" : "ok"}><span>ESTRUTURA</span><strong>{proposal.validation?.valid === false ? "BLOQUEADA" : "OK"}</strong><small>{proposal.validation?.valid === false ? (proposalValidationIssues.filter(item => item.severity === "error").length + " erro(s) estrutural(is)") : "Estrutura-base — revise antes de aplicar"}</small></div>
          </div>

          <div className="eap-proposta-grid">
            <section className="eap-proposta-card eap-proposta-estrutura">
              <div className="eap-proposta-card-head">
                <div><Layers3 size={15} /><div><strong>Estrutura proposta</strong><span>Visão resumida da árvore gerada por regras</span></div></div>
                <span>{proposalNodes.length} nós</span>
              </div>

              <div className="eap-proposta-tree-head">
                <span>CÓDIGO</span><span>ESCOPO / ENTREGÁVEL</span><span>TIPO</span><span>UN.</span><span>QTDE</span><span>JUSTIFICATIVA</span>
              </div>
              <div className="eap-proposta-tree">
                {proposalNodes.map((item, index) => {
                  const depth = Math.max((item.code ?? "").split(".").length - 1, 0);
                  const type = item.nodeType === "grupo" ? "GRUPO" : item.nodeType === "pacote" ? "PACOTE" : "ENTREGA";
                  const chave = item.code ?? `#${index}`;
                  const aceito = !rejeitados.has(chave);
                  const extras = item as { confidence?: number; evidence?: string };
                  const confianca = typeof extras.confidence === "number" ? extras.confidence : null;
                  // Pacote/entrega é quem vira atividade: é nele que unidade e
                  // quantidade precisam existir antes da aprovação.
                  const eFolha = item.nodeType !== "grupo";
                  const unidade = unidadesProposta[chave] ?? item.unit ?? "";
                  const quantidade = quantidadesProposta[chave] ?? (item.plannedQuantity == null ? "" : String(item.plannedQuantity));
                  return (
                    <div className={`eap-proposta-tree-row depth-${Math.min(depth, 4)}${aceito ? "" : " eap-proposta-recusada"}`} key={chave}>
                      {/* O aceite e a confiança ficam dentro das colunas que já
                          existem, para não quebrar a grade do preview. */}
                      <span className="eap-proposta-code">
                        <label className="eap-proposta-aceite" title={aceito ? "Incluir na EAP" : "Não incluir na EAP"}>
                          <input
                            type="checkbox"
                            checked={aceito}
                            onChange={() => setRejeitados(atual => {
                              const proximo = new Set(atual);
                              if (proximo.has(chave)) proximo.delete(chave); else proximo.add(chave);
                              return proximo;
                            })}
                            aria-label={`Incluir ${chave} na EAP`}
                          />
                          {item.code ?? "—"}
                        </label>
                      </span>
                      <span className="eap-proposta-name">{item.name}</span>
                      <span className="eap-proposta-type">{type}</span>
                      <span className="eap-proposta-quantitativo">
                        {eFolha ? (
                          <select
                            aria-label={`Unidade de ${item.name}`}
                            value={unidade}
                            onChange={event => setUnidadesProposta(atual => ({ ...atual, [chave]: event.target.value }))}
                          >
                            <option value="">—</option>
                            {UNIDADES_DE_MEDICAO_DA_EAP.map(opcao => <option key={opcao} value={opcao}>{opcao}</option>)}
                          </select>
                        ) : "—"}
                      </span>
                      <span className="eap-proposta-quantitativo">
                        {eFolha ? (
                          <input
                            type="number"
                            min={0}
                            step="0.001"
                            inputMode="decimal"
                            aria-label={`Quantidade de ${item.name}`}
                            value={quantidade}
                            placeholder="qtde"
                            onChange={event => setQuantidadesProposta(atual => ({ ...atual, [chave]: event.target.value }))}
                          />
                        ) : "—"}
                      </span>
                      <span className="eap-proposta-rationale">
                        {confianca == null ? "" : `confiança ${Math.round(confianca * 100)}% · `}
                        {extras.evidence ? `${item.rationale} · origem: ${extras.evidence}` : item.rationale}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            <aside className="eap-proposta-side">
              <section className="eap-proposta-card">
                <div className="eap-proposta-card-head">
                  <div><ClipboardCheck size={15} /><div><strong>Fundamentação</strong><span>Base usada para construir a proposta</span></div></div>
                </div>
                <div className="eap-proposta-copy">
                  {proposalBasis.length ? proposalBasis.map((item, i) => <p key={i}>{item}</p>) : <p className="muted">Nenhuma fundamentação adicional registrada.</p>}
                </div>
              </section>

              <section className="eap-proposta-card">
                <div className="eap-proposta-card-head">
                  <div><Info size={15} /><div><strong>Premissas</strong><span>Condições consideradas sem confirmação formal</span></div></div>
                </div>
                <div className="eap-proposta-copy">
                  {proposalAssumptions.length ? proposalAssumptions.map((item, i) => <p key={i}>{item}</p>) : <p className="muted">Nenhuma premissa registrada.</p>}
                </div>
              </section>

              <section className="eap-proposta-card eap-proposta-pendencias">
                <button type="button" className="eap-proposta-collapse" onClick={() => setPendenciasAbertas(value => !value)}>
                  <div><AlertTriangle size={15} /><div><strong>Informações pendentes</strong><span>Dados que o engenheiro ainda precisa confirmar</span></div></div>
                  <span className="eap-proposta-count">{proposalMissingInformation.length}</span>
                </button>
                {pendenciasAbertas && (
                  <div className="eap-proposta-pendencias-lista">
                    {proposalMissingInformation.length ? proposalMissingInformation.map((item, i) => <div key={i}><span>{String(i + 1).padStart(2, "0")}</span><p>{item}</p></div>) : <p className="muted">Não há pendências registradas.</p>}
              {proposal.validation && !proposal.validation.valid && (
                <div className="eap-inicial-error">
                  <AlertTriangle size={15} />
                  <div>
                    <strong>Erro estrutural da proposta</strong>
                    {proposalValidationIssues.filter(item => item.severity === "error").slice(0, 6).map((item, i) => (
                      <span key={i}>{item.message}</span>
                    ))}
                  </div>
                </div>
              )}
                  </div>
                )}
              </section>
            </aside>
          </div>

          <footer className="eap-proposta-footer">
            <div className="eap-proposta-footer-copy">
              <FileCheck2 size={16} />
              <div>
                <strong>A proposta é somente uma recomendação técnica.</strong>
                <span>O engenheiro deve revisar a estrutura, ajustar o necessário e pedir nova análise antes da aprovação. Aplicar como rascunho não cria baseline.</span>
              </div>
            </div>
            <div className="eap-proposta-footer-actions">
              <button
                type="button"
                className="eap-btn-secundario"
                disabled={analisar.isPending}
                onClick={() => analisar.mutate({ projectId: projetoId, mode: "analisar" })}
              >
                <Bot size={13} /> Nova análise
              </button>
              {proposal.validation?.valid !== false && proposal.nodes.every(item => item.operation === "create" || item.operation === "update") ? (
                <>
                  <span className="eap-proposta-contagem" role="status">
                    {aceitosDaProposta.length} de {proposal.nodes.length} aceitos
                    {rejeitados.size > 0 && ` · ${rejeitados.size} recusado(s)`}
                    {aceitosDeBaixaConfianca.length > 0 && ` · ${aceitosDeBaixaConfianca.length} de baixa confiança`}
                  </span>
                  {aceitosDeBaixaConfianca.length > 0 && (
                    <label className="eap-proposta-confirmacao">
                      <input type="checkbox" checked={aceitarBaixaConfianca} onChange={evento => setAceitarBaixaConfianca(evento.target.checked)} />
                      Confirmo aplicar {aceitosDeBaixaConfianca.length} item(ns) com confiança abaixo de {Math.round(CONFIANCA_MINIMA * 100)}%
                    </label>
                  )}
                  <button
                    type="button"
                    className="eap-btn"
                    disabled={aplicarProposta.isPending || aceitosDaProposta.length === 0 || (aceitosDeBaixaConfianca.length > 0 && !aceitarBaixaConfianca)}
                    onClick={() => setConfirmacao("proposta")}
                  >
                    {aplicarProposta.isPending ? "Aplicando rascunho…" : `Aplicar ${aceitosDaProposta.length} aceitos como rascunho`}
                  </button>
                </>
              ) : (
                // Sem esta linha o botão simplesmente desaparecia e a tela
                // ficava sem saída: o engenheiro via a proposta, não conseguia
                // aplicá-la e não sabia por quê.
                <span className="eap-proposta-bloqueio" role="status">
                  {proposal.validation?.valid === false
                    ? `Proposta não aplicável: ${proposalValidationIssues.filter(item => item.severity === "error").length} erro(s) estrutural(is) — veja "Ajustes necessários".`
                    : "Proposta com movimentações ou remoções: ajuste a rede manualmente antes de aplicar."}
                </span>
              )}
            </div>
          </footer>

          {confirmacao === "proposta" && (
            <ConfirmacaoDeAplicacao
              titulo={`Aplicar ${aceitosDaProposta.length} de ${proposal.nodes.length} itens como rascunho?`}
              consequencia="A EAP continuará editável e não será aprovada nem congelada."
              rotulo={`Aplicar ${aceitosDaProposta.length} itens`}
              ocupado={aplicarProposta.isPending}
              onCancelar={() => setConfirmacao(null)}
              onConfirmar={() => {
                setConfirmacao(null);
                aplicarProposta.mutate({
                  projectId: projetoId,
                  confirm: true,
                  proposal: {
                    ...proposal,
                    // Unidade e quantidade digitadas na revisão viajam junto:
                    // é o único momento em que o pacote ainda pode nascer com
                    // quantitativo sem abrir versão nova depois.
                    nodes: proposal.nodes.map(node => {
                      const chave = node.code ?? "";
                      if (node.nodeType === "grupo" || !chave) return node;
                      const unidade = (unidadesProposta[chave] ?? node.unit ?? "").trim();
                      const quantidadeTexto = quantidadesProposta[chave] ?? (node.plannedQuantity == null ? "" : String(node.plannedQuantity));
                      const quantidade = quantidadeTexto.trim() === "" ? null : Number(quantidadeTexto.replace(",", "."));
                      return {
                        ...node,
                        unit: unidade === "" ? null : unidade,
                        plannedQuantity: quantidade != null && Number.isFinite(quantidade) ? quantidade : null,
                      };
                    }),
                    rejeitados: Array.from(rejeitados),
                    confiancaMinima: CONFIANCA_MINIMA,
                    aceitarBaixaConfianca,
                  },
                });
              }}
            />
          )}

          {aplicarProposta.error && (
            <div className="eap-inicial-error"><AlertTriangle size={15} /><div><strong>Aplicação não concluída.</strong><span>{aplicarProposta.error.message}</span></div></div>
          )}
          {aplicarProposta.isSuccess && (
            <div className="eap-inicial-success" role="status" data-testid="proposta-aplicada">
              <CheckCircle2 size={15} />
              <span>
                {aplicarProposta.data.created} nó(s) criado(s) e {aplicarProposta.data.updated} atualizado(s) na versão
                v{aplicarProposta.data.versionNumber}. A EAP continua em rascunho, editável e não aprovada.
              </span>
            </div>
          )}
        </div>
      )}

      {gerar.isSuccess && (
        <div className="eap-inicial-success">
          <CheckCircle2 size={15} />
          <span>{gerar.data.semeadura.nosCriados} nós criados a partir do template de escopo.</span>
        </div>
      )}

      {gerar.error && (
        <div className="eap-inicial-error" role="alert">
          <AlertTriangle size={15} />
          <div><strong>Template não aplicado.</strong><span>{gerar.error.message}</span></div>
        </div>
      )}

      <div className="eap-inicial-secondary">
        <div>
          <span className="eap-section-kicker">ALTERNATIVA · TEMPLATE PADRÃO</span>
          <strong>Estrutura-base genérica</strong>
          <p>
            Não usa a proposta acima: aplica direto o template da natureza da obra, com todos os
            pacotes do modelo. Serve para começar do zero quando não houver escopo descrito.
          </p>
        </div>
        <div className="eap-acoes">
          <select className="eap-select" value={tipo} onChange={e => setTipo(e.target.value as typeof tipo)} aria-label="Tipo de estrutura-base">
            <option value="">Selecione a natureza da obra</option>
            <option value="edificio">Edifício / construção nova</option>
            <option value="reforma">Reforma</option>
            <option value="pavimentacao">Pavimentação</option>
            <option value="saneamento">Saneamento</option>
            <option value="todos">Todos os grupos</option>
          </select>
          <button
            type="button"
            className="eap-btn-secundario"
            disabled={gerar.isPending || !tipo}
            onClick={() => setConfirmacao("template")}
            title="Aplica o template padrão da natureza da obra. Não é a proposta do Arquimedes exibida acima."
          >
            {gerar.isPending ? "Aplicando template…" : "Aplicar template genérico"}
          </button>
          {confirmacao === "template" && (
            <ConfirmacaoDeAplicacao
              titulo={`Aplicar o template genérico de ${tipo}?`}
              consequencia="Ele substitui a estrutura atual da versão de trabalho e não aproveita a proposta do Arquimedes."
              rotulo="Aplicar template"
              ocupado={gerar.isPending}
              onCancelar={() => setConfirmacao(null)}
              onConfirmar={() => {
                setConfirmacao(null);
                gerar.mutate({ projectId: projetoId, tipoDeObra: tipo || undefined });
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}


