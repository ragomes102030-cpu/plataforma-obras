import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, CheckCircle2, Filter, ListPlus, Plus, RefreshCw, Search, Layers3 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { identificarLocalOperacional } from "@/lib/cronograma-operacional";
import { isPhysicalWeightQaEvidence } from "@shared/physical-weight-qa";
import { unidadeMedeQuantidadeFisica } from "@shared/unidade-do-plano";
import { SeletorDeUnidade } from "./SeletorDeUnidade";

type Props = { projetoId: number };

type ProposalItem = {
  eapNodeId: number;
  wbsCode: string;
  name: string;
  phase: string;
  requiresDecompositionReview: boolean;
  duration: number | null;
  /** Produtividade provisória por serviço, em unidade/dia por equipe. */
  productivity?: number | null;
  productivityProvisional?: boolean;
  /** De onde veio a duração: prazo do documento ou índice provisório. */
  durationSource?: "documento" | "indice_provisorio" | null;
  plannedQuantity: number | null;
  unit?: string | null;
  location?: string | null;
  rationale: string;
};

type Filtro = "todos" | "pendentes" | "criadas";

/** Quantidade digitada ("60", "60,5", "1.200,5") → número; vazio/inválido → null. */
function quantityDoCampo(texto: string): number | null {
  const limpo = texto.trim().replace(/\./g, "").replace(",", ".");
  if (!limpo) return null;
  const numero = Number(limpo);
  return Number.isFinite(numero) && numero > 0 ? numero : null;
}

/** Campos editáveis célula a célula na tabela de atividades. */
type CampoEditavel =
  | "frente"
  | "pavimento"
  | "inicio_obrigatorio"
  | "duracao"
  | "otimista"
  | "pessimista"
  | "quantidade"
  | "produtividade"
  | "unidade"
  | "peso_fisico";

export function PainelPlanejamento({ projetoId }: Props) {
  const utils = trpc.useUtils();
  const plano = trpc.planning.list.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );
  // O plano audita a si mesmo: unidades, medições, relatos, pesos e CPM.
  const integridade = trpc.planning.integridade.useQuery(
    { projectId: projetoId },
    { enabled: projetoId > 0 }
  );

  const [proposta, setProposta] = useState<ProposalItem[]>([]);
  const [propostaAprovada, setPropostaAprovada] = useState(false);
  const [fonteAprovada, setFonteAprovada] = useState(false);
  const [versaoDaProposta, setVersaoDaProposta] = useState<number | null>(null);
  const [duracoes, setDuracoes] = useState<Record<number, string>>({});
  const [unidadesProposta, setUnidadesProposta] = useState<Record<number, string>>({});
  const [quantidadesProposta, setQuantidadesProposta] = useState<Record<number, string>>({});
  const [confirmacaoLote, setConfirmacaoLote] = useState<{ semDuracao: number; semUnidade: number } | null>(null);
  const [edicoes, setEdicoes] = useState<Record<string, string>>({});
  const [liberandoPesosQa, setLiberandoPesosQa] = useState(false);
  // Base do peso para a obra inteira. Antes era um checkbox que MISTURAVA
  // esforço e duração no mesmo 100% — a soma fechava e a medida não existia.
  const [baseDoPeso, setBaseDoPeso] = useState<"hh" | "duracao">("hh");
  const [busca, setBusca] = useState("");
  const [localDosServicos, setLocalDosServicos] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [mensagem, setMensagem] = useState<string | null>(null);
  const propostaAutoDisparada = useRef(false);

  const gerarProposta = trpc.planning.generateFromEap.useMutation({
    onSuccess: result => {
      const itens = result.proposal as ProposalItem[];
      setProposta(itens);
      setPropostaAprovada(result.canCreateFromApprovedEap);
      setFonteAprovada(result.sourceApproved);
      setVersaoDaProposta(result.sourceVersionNumber);
      // A duração calculada pelo índice provisório já vem preenchida: o
      // engenheiro confirma ou corrige, em vez de digitar 12 linhas em branco.
        // A atualização mescla com o que já foi digitado: "Atualizar proposta"
      // não apaga as durações em edição. O valor digitado vale mais que o
        // calculado, e só as linhas novas ganham a duração do servidor.
      setDuracoes(anterior => ({ ...Object.fromEntries(itens.filter(item => item.duration != null).map(item => [item.eapNodeId, String(item.duration)])), ...anterior }));
      // Unidade e quantidade digitadas também sobrevivem à atualização: os mapas
            // só guardam o que o engenheiro digitou (a exibição usa o valor do pacote
            // quando o mapa não tem a linha), então não há o que zerar aqui.
            setConfirmacaoLote(null);
      setMensagem(result.message);
    },
    onError: error => setMensagem(error.message),
  });

  const criarAtividade = trpc.planning.criarAtividadeDaFolha.useMutation({
    onSuccess: async result => {
      const nodeId = criarAtividade.variables?.wbsNodeId;
      if (nodeId) setProposta(atual => atual.filter(item => item.eapNodeId !== nodeId));
      setMensagem("Atividade adicionada ao cronograma. Revise a lógica na etapa Dependências.");
      await Promise.all([
        utils.planning.list.invalidate({ projectId: projetoId }),
        utils.planning.grade.invalidate({ projectId: projetoId }),
      ]);
    },
    onError: error => setMensagem(error.message),
  });

  const criarEmLote = trpc.planning.criarAtividadesDaProposta.useMutation({
    onSuccess: async resultado => {
      const criadas = resultado.criadas.length;
      const ignoradas = resultado.ignoradas.length;
      const rede = resultado.dependenciasCriadas > 0
        ? ` Rede de execução criada com ${resultado.dependenciasCriadas} precedência(s) em ${resultado.fases.length} fase(s): ${resultado.fases.map(fase => fase.rotulo).join(" → ")}. Revise a rede antes de aprovar.`
        : "";
      const semFase = resultado.semFase.length > 0
        ? ` ${resultado.semFase.length} atividade(s) sem fase reconhecida ficaram sem vínculo — informe a precedência à mão.`
        : "";
      setMensagem(
        `${criadas} atividade(s) criada(s)${ignoradas ? ` · ${ignoradas} ignorada(s): ${resultado.ignoradas.slice(0, 3).map(item => `${item.codigo} (${item.motivo})`).join("; ")}` : ""}.${rede}${semFase}`
      );
      await Promise.all([
        utils.planning.list.invalidate({ projectId: projetoId }),
        utils.planning.grade.invalidate({ projectId: projetoId }),
      ]);
      gerarProposta.mutate({ projectId: projetoId });
    },
    onError: error => setMensagem(error.message),
  });
  const atualizarAtividade = trpc.planning.atualizarAtividade.useMutation({    onSuccess: async resultado => {
      // Solta só a célula salva. O servidor pode ter ajustado o valor (ao mudar
      // a duração para fora da faixa otimista/pessimista ele alarga o lado
      // curto), e o texto digitado mascararia o valor real vindo do banco.
      const vars = atualizarAtividade.variables;
      if (vars) {
        const key = vars.atividadeId + "|" + vars.campo;
        setEdicoes(atual => {
          const evidenceKey = vars.atividadeId + "|evidencia_peso_fisico";
          if (!(key in atual) && !(vars.campo === "peso_fisico" && evidenceKey in atual)) return atual;
          const next = { ...atual };
          delete next[key];
          if (vars.campo === "peso_fisico") delete next[evidenceKey];
          return next;
        });
      }
      // O que mudou e em qual versão. Antes a tela dizia só "salvo", e o
      // engenheiro descobria depois que a versão aprovada estava congelada —
      // ou que uma versão nova tinha nascido sem ele pedir.
      const partes = [
        resultado.cpmInvalidated
          ? "Atividade atualizada. O CPM ficou desatualizado e precisa ser recalculado."
          : `Alterado na versão v${resultado.versaoEmVigor ?? "—"} (em vigor).`,
      ];
      if (resultado.resumo) partes.push(resultado.resumo);
      // A cascata quantidade → duração → CPM precisa ser dita. Sem isso o
      // engenheiro muda a quantidade, vê o prazo mudar e procura o defeito.
      if (resultado.duracaoRecalculada) {
        partes.push(`A duração foi recalculada de ${resultado.duracaoRecalculada.antes} para ${resultado.duracaoRecalculada.depois} dias (quantidade ÷ produtividade).`);
      }
      if (resultado.avisoDeProducaoConfirmada) {
        partes.push("Esta atividade já tem produção confirmada: o avanço medido passa a ser lido sobre a nova base — confira o Controle.");
      }
      if (resultado.alteraReferenciaDaBaseline) {
        partes.push("A baseline vigente não muda; a divergência aparece na comparação com a baseline.");
      }
      setMensagem(partes.join(" "));
      await Promise.all([
        utils.planning.list.invalidate({ projectId: projetoId }),
        utils.planning.grade.invalidate({ projectId: projetoId }),
      ]);
    },
    onError: error => {
      // A edição não foi gravada: devolve a célula ao valor do banco em vez de
      // deixar na tela um texto que não existe em lugar nenhum. Antes, o campo
      // mantinha o valor digitado e a mensagem ficava no topo, fora de vista —
      // o usuário só descobria no recarregamento.
      const vars = atualizarAtividade.variables;
      if (vars) {
        const key = vars.atividadeId + "|" + vars.campo;
        const evidenceKey = vars.atividadeId + "|evidencia_peso_fisico";
        setEdicoes(atual => {
          if (!(key in atual) && !(evidenceKey in atual)) return atual;
          const next = { ...atual };
          delete next[key];
          delete next[evidenceKey];
          return next;
        });
      }
      setMensagem(`Edição não gravada: ${error.message}`);
    },
  });
  const proporPesos = trpc.planning.proporPesosFisicos.useMutation({
    onSuccess: async resultado => {
      const base = resultado.basis === "duracao" ? "duração (dias da atividade)" : "esforço (quantidade × hh por unidade)";
      const partes = [`${resultado.propostos} peso(s) calculado(s) pela base ${base} — soma ${resultado.somaPesos}%.`];
      if (resultado.semQuantidade.length) partes.push(`Sem quantidade: ${resultado.semQuantidade.join(", ")}.`);
      if (resultado.semIndice.length) {
        partes.push(
          `Fora do cálculo: ${resultado.semIndice.join(", ")} — `
          + (resultado.basis === "hh"
            ? "sem índice de esforço para a unidade; preencha o índice ou troque a base para duração (vale para a obra inteira)."
            : "sem duração válida."),
        );
      }
      partes.push("Uma base por obra: aprovar com bases diferentes não mede avanço e é recusado.");
      setMensagem(partes.join(" "));
      await Promise.all([
        utils.planning.list.invalidate({ projectId: projetoId }),
        utils.planning.grade.invalidate({ projectId: projetoId }),
      ]);
    },
    onError: error => setMensagem(error.message),
  });
  const definirLocal = trpc.planning.definirLocalDosServicos.useMutation({
    onSuccess: async resultado => {
      setMensagem(
        `Local "${localDosServicos.trim()}" aplicado em ${resultado.atividadesAtualizadas} atividade(s)`
        + ` e ${resultado.eapAtualizadas} pacote(s) da EAP`
        + `${resultado.unidadeCriada ? "; unidade física cadastrada" : ""}.`
        + " Revise a Linha de Balanço se a obra tiver repetição por unidade.",
      );
      setLocalDosServicos("");
      await Promise.all([
        utils.planning.list.invalidate({ projectId: projetoId }),
        utils.planning.grade.invalidate({ projectId: projetoId }),
        utils.planning.readiness.invalidate({ projectId: projetoId }),
      ]);
    },
    onError: error => setMensagem(error.message),
  });
  const aprovarPesos = trpc.planning.aprovarPesosFisicos.useMutation({
    onSuccess: async () => {
      setMensagem(
        "Pesos físicos aprovados na base única da obra. A curva e o Controle passam a somar a mesma medida — "
        + "correção de quantidade ou duração depois disso não reescreve o peso aprovado.",
      );
      await Promise.all([utils.planning.list.invalidate({ projectId: projetoId }), utils.planning.grade.invalidate({ projectId: projetoId })]);
    },
    onError: error => setMensagem(error.message),
  });
  const recalcularCpm = trpc.planning.calculateCpm.useMutation({ onError: error => setMensagem(error.message) });
  const aprovarPesosQa = trpc.planning.aprovarPesosFisicosQa.useMutation({
    onSuccess: async resultado => {
      let cpmValido = false;
      try {
        const cpm = await recalcularCpm.mutateAsync({ projectId: projetoId });
        cpmValido = cpm.valid;
      } catch {
        // A liberação já foi gravada em transação; deixe claro se o recálculo
        // posterior falhar em vez de sugerir que a gravação também falhou.
      }
      await Promise.all([
        utils.planning.list.invalidate({ projectId: projetoId }),
        utils.planning.grade.invalidate({ projectId: projetoId }),
        utils.planning.readiness.invalidate({ projectId: projetoId }),
      ]);
      setMensagem(cpmValido
        ? `Cenário QA liberado na versão atual: ${resultado.activityCount} pesos registrados, ${resultado.unitLinksFromEap} unidades vinculadas por correspondência exata e ${resultado.unresolvedLobActivities} atividades com local a revisar. CPM recalculado; nenhuma versão foi criada.`
        : "Os pesos QA foram gravados na versão atual. O CPM não fechou; revise as dependências antes de usar prazo ou baseline.");
    },
    onError: error => setMensagem(error.message),
    onSettled: () => setLiberandoPesosQa(false),
  });

  const activities = plano.data?.activities ?? [];

  const valorEdicao = (activity: any, campo: CampoEditavel) => {
    const key = activity.id + "|" + campo;
    if (key in edicoes) return edicoes[key];
    if (campo === "frente") return activity.phase ?? "";
    if (campo === "pavimento") return activity.pavimento ?? "";
    // `mustStartOn` chega como Date serializada; o input type="date" só aceita
    // "YYYY-MM-DD". Cortar a string evita o deslocamento de fuso que fazia a
    // data aparecer um dia antes.
    if (campo === "inicio_obrigatorio") {
      if (!activity.mustStartOn) return "";
      const iso = activity.mustStartOn instanceof Date
        ? activity.mustStartOn.toISOString()
        : String(activity.mustStartOn);
      return iso.slice(0, 10);
    }
    if (campo === "duracao") return String(activity.durationDays ?? "");
    if (campo === "otimista") return activity.durationOptimisticDays == null ? "" : String(activity.durationOptimisticDays);
    if (campo === "pessimista") return activity.durationPessimisticDays == null ? "" : String(activity.durationPessimisticDays);
    if (campo === "quantidade") return activity.plannedQuantity == null ? "" : String(activity.plannedQuantity);
    if (campo === "produtividade") return activity.productivity == null ? "" : String(activity.productivity);
    if (campo === "peso_fisico") return activity.physicalWeight == null ? "" : String(activity.physicalWeight);
    return activity.unit ?? "";
  };

  /**
   * `valor` explícito existe por causa do seletor de unidade (11/12/2026).
   *
   * O seletor grava no `onChange`: `setEdicoes` é assíncrono, então ler
   * `edicoes[key]` logo depois devolvia o valor ANTERIOR — escolher "m³" gravava
   * "vb" e a tela não mudava. Quem salva no blur (duração, quantidade) continua
   * usando o estado, que nesse momento já está atualizado.
   */
  const salvarEdicao = (activityId: number, campo: CampoEditavel, valor?: string) => {
    const key = activityId + "|" + campo;
    const novo = valor ?? edicoes[key];
    if (novo === undefined) return;
    atualizarAtividade.mutate({ projectId: projetoId, atividadeId: activityId, campo, valor: novo });
  };

  const salvarPesoFisico = (activity: (typeof activities)[number]) => {
    const pesoKey = activity.id + "|peso_fisico";
    const evidenciaKey = activity.id + "|evidencia_peso_fisico";
    const valor = edicoes[pesoKey] ?? (activity.physicalWeight == null ? "" : String(activity.physicalWeight));
    const evidencia = (edicoes[evidenciaKey] ?? activity.physicalWeightEvidence ?? "").trim();
    if (!valor.trim()) { setMensagem(`Informe o peso físico de ${activity.name}.`); return; }
    if (evidencia.length < 12) { setMensagem(`Inclua a fonte e o critério de medição do peso de ${activity.name}.`); return; }
    atualizarAtividade.mutate({ projectId: projetoId, atividadeId: activity.id, campo: "peso_fisico", valor, evidenciaPesoFisico: evidencia });
  };

  useEffect(() => {
    if (
      plano.isPending ||
      plano.isError ||
      propostaAutoDisparada.current ||
      proposta.length > 0 ||
      gerarProposta.isPending
    ) return;

    // A prévia também mostra as lacunas da EAP em elaboração. A gravação
    // continua bloqueada até que essa versão seja aprovada.
    if (plano.data?.currentVersionNumber == null) return;

    propostaAutoDisparada.current = true;
    gerarProposta.mutate({ projectId: projetoId });
  }, [
    activities.length,
    gerarProposta.isPending,
    gerarProposta.mutate,
    plano.data?.currentVersionNumber,
    plano.isError,
    plano.isPending,
    proposta.length,
    projetoId,
  ]);

  const resumo = useMemo(() => {    const total = activities.length + proposta.length;
    const prontas = activities.length;
    const pendentes = proposta.length;
    const decomposicoes = proposta.filter(item => item.requiresDecompositionReview).length;
    return { total, prontas, pendentes, decomposicoes };
  }, [activities.length, proposta]);
  const resumoSemLocal = activities.filter(activity => !activity.pavimento?.trim()).length;
  const resumoPesos = useMemo(() => {
    const operacionais = activities.filter(activity => Number(activity.exemplo ?? 0) !== 1);
    const soma = operacionais.reduce((total, activity) => total + Number(activity.physicalWeight ?? 0), 0);
    const completos = operacionais.filter(activity => Number(activity.physicalWeight ?? 0) > 0).length;
    const comEvidencia = operacionais.filter(activity => (activity.physicalWeightEvidence?.trim().length ?? 0) >= 12).length;
    const comQuantidade = operacionais.filter(activity => Number(activity.plannedQuantity ?? 0) > 0).length;
    const aprovados = operacionais.length > 0 && completos === operacionais.length && comEvidencia === operacionais.length && operacionais.every(activity => activity.physicalWeightApprovedAt != null) && Math.abs(soma - 100) <= 0.01;
    const cenarioQa = aprovados && operacionais.every(activity => isPhysicalWeightQaEvidence(activity.physicalWeightEvidence));
    return { total: operacionais.length, completos, comEvidencia, comQuantidade, soma, aprovados, cenarioQa };
  }, [activities]);

  /** Serviços reais medidos em verba: registram andamento, não produtividade. */
  const servicosEmVerba = useMemo(
    () => activities.filter(activity =>
      Number(activity.exemplo ?? 0) !== 1
      && unidadeMedeQuantidadeFisica(activity.unit ?? null) === false).length,
    [activities]
  );

  const propostaFiltrada = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase("pt-BR");
    return proposta.filter(item => {
      const texto = `${item.wbsCode} ${item.name} ${item.phase}`.toLocaleLowerCase("pt-BR");
      return !termo || texto.includes(termo);
    });
  }, [busca, proposta]);

  const atividadesFiltradas = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase("pt-BR");
    return activities.filter(activity => {
      const texto = `${activity.wbsCode} ${activity.name}`.toLocaleLowerCase("pt-BR");
      return !termo || texto.includes(termo);
    });
  }, [activities, busca]);

    // Monta os itens do lote a partir da proposta e do que o engenheiro digitou:
    // a duração digitada vale; sem ela, vale a duração calculada da proposta.
    const montarItensDoLote = () => proposta.map(item => {
          const duracao = Number(duracoes[item.eapNodeId] ?? item.duration ?? 0);
          const unidade =(unidadesProposta[item.eapNodeId] ?? item.unit ?? "").trim();
          const quantidadeTexto = quantidadesProposta[item.eapNodeId] ?? (item.plannedQuantity == null ? "" : String(item.plannedQuantity));
          const quantidade = quantityDoCampo(quantidadeTexto);
          return {
                  codigo: item.wbsCode,
                  durationDays: Number.isInteger(duracao) && duracao > 0 ? duracao : undefined,
                  plannedQuantity: quantidade ?? undefined,
                  productivity: item.productivity ?? undefined,
                  unit: unidade || undefined,
          };
    });
  
  const adicionarAtividade = (item: ProposalItem) => {
    if (!propostaAprovada) return;
    const raw = (duracoes[item.eapNodeId] ?? (item.duration != null ? String(item.duration) : "")).trim();
    const durationDays = raw ? Number(raw) : undefined;
    if (!durationDays || !Number.isInteger(durationDays) || durationDays < 1) {
      setMensagem(`Informe a duração em dias para ${item.wbsCode}.`);
      return;
    }

    criarAtividade.mutate({
      projectId: projetoId,
      wbsNodeId: item.eapNodeId,
      durationDays,
      plannedQuantity: quantityDoCampo(quantidadesProposta[item.eapNodeId] ?? (item.plannedQuantity == null ? "" : String(item.plannedQuantity))) ?? undefined,
      unit: (unidadesProposta[item.eapNodeId] ?? item.unit ?? "").trim() || undefined,
      // Vai junto a produtividade que gerou a duração: assim a atividade nasce
      // com a memória do cálculo, e não só com o número final.
      productivity: item.productivity ?? undefined,
    });
  };

  if (plano.isPending) {
    return (
      <section className="pl-atividades-page">
        <div className="pl-atividades-loading"><RefreshCw size={15} className="pl-spin" /> Carregando atividades…</div>
      </section>
    );
  }

  if (plano.isError) {
    return (
      <section className="pl-atividades-page">
        <div className="pl-atividades-alerta erro">{plano.error.message}</div>
      </section>
    );
  }

  const mostrarPropostas = filtro !== "criadas";
  const mostrarCriadas = filtro !== "pendentes";
  const temLinhasVisiveis =
    (mostrarPropostas && propostaFiltrada.length > 0) ||
    (mostrarCriadas && atividadesFiltradas.length > 0);

  return (
    <section className="pl-atividades-page">
      <header className="pl-atividades-header">
        <div className="pl-atividades-title">
          <div className="pl-atividades-kicker"><Activity size={13} /> CRONOGRAMA · ATIVIDADES</div>
          <h1>Atividades</h1>
          <p>Revise as folhas da EAP vigente e transforme as aprovadas em atividades do cronograma.</p>
        </div>
        <div className="pl-atividades-header-actions">
          {proposta.length > 0 && propostaAprovada && (
            <button
              type="button"
              className="pl-atividades-btn"
              disabled={criarEmLote.isPending}
              title="Cria todas as linhas da proposta com a duração mostrada na tabela. A criação é feita pelo código do pacote, então nada se perde se a versão mudar no meio."
              onClick={() => {
                const itens = montarItensDoLote();
                const semDuracao = itens.filter(item => item.durationDays == null).length;
                const semUnidade = itens.filter(item => !item.unit).length;
                setMensagem(null);
                setConfirmacaoLote(null);
                if (semDuracao === itens.length) {
                  // Todas sem duração: erro em página, sem chamar a mutação.
                  setMensagem("Nenhuma linha tem duração: informe a duração em dias de ao menos uma linha antes de criar as atividades.");
                  return;
                }
                if (semDuracao > 0 || semUnidade > 0) {
                  // Só algumas linhas têm problema: confirmação em página, dizendo
                  // quantas serão ignoradas, em vez do window.confirm.
                  setConfirmacaoLote({ semDuracao, semUnidade });
                  return;
                }
                criarEmLote.mutate({ projectId: projetoId, itens });
              }}
            >
              <Layers3 size={14} />
              {criarEmLote.isPending ? "Criando atividades…" : `Criar ${proposta.length} atividades da proposta`}
            </button>
          )}
          {confirmacaoLote && (
      <div className="pl-atividades-alerta" role="alert" data-testid="confirmacao-lote">
        {confirmacaoLote.semDuracao > 0 && `${confirmacaoLote.semDuracao} linha(s) sem duração serão ignoradas. `}
        {confirmacaoLote.semUnidade > 0 && `${confirmacaoLote.semUnidade} linha(s) sem unidade: o Controle vai recusar lançamento até você definir. `}
        Criar as demais?
        <br />
        <button
          type="button"
          className="pl-atividades-btn"
          disabled={criarEmLote.isPending}
          onClick={() => {
            const itens = montarItensDoLote();
            setConfirmacaoLote(null);
            setMensagem(null);
            criarEmLote.mutate({ projectId: projetoId, itens });
          }}
          >
        Criar as demais</button>{" "}
        <button type="button" className="pl-atividades-btn secondary" onClick={() => setConfirmacaoLote(null)}>Cancelar</button>
          </div>
      )}
          <button
            type="button"
            className="pl-atividades-btn secondary"
            onClick={() => {
              setMensagem(null);
              gerarProposta.mutate({ projectId: projetoId });
            }}
            disabled={gerarProposta.isPending}
          >
            <RefreshCw size={14} className={gerarProposta.isPending ? "pl-spin" : ""} />
            {gerarProposta.isPending ? "Lendo EAP…" : "Atualizar proposta"}
          </button>
        </div>
      </header>

      <div className="pl-atividades-flow">
        <span className={propostaAprovada ? "done" : ""}><CheckCircle2 size={13} /> {fonteAprovada ? "EAP aprovada" : propostaAprovada ? "EAP igual à versão aprovada" : `EAP v${versaoDaProposta ?? plano.data?.currentVersionNumber ?? "—"} em elaboração`}</span>
        <span>→</span>
        <strong>Atividades</strong>
        <span>→</span>
        <span>Dependências</span>
        <span>→</span>
        <span>CPM</span>
        <span>→</span>
        <span>Baseline</span>
      </div>

      <div className="pl-atividades-metrics">
        <div><span>Atividades criadas</span><strong>{resumo.prontas}</strong><small>unidades executáveis</small></div>
        <div className={resumo.pendentes ? "attention" : ""}><span>Aguardando revisão</span><strong>{resumo.pendentes}</strong><small>folhas elegíveis da EAP</small></div>
        <div><span>Decomposição</span><strong>{resumo.decomposicoes}</strong><small>pacotes que pedem análise</small></div>
        <div><span>Próxima etapa</span><strong>Dependências</strong><small>após definir a rede lógica</small></div>
      </div>

      {/*
        SERVIÇO MEDIDO EM VERBA (11/12/2026).
        Na obra 26, cinco serviços de fundação ficaram em "vb": dá para registrar
        andamento, mas não dá para medir produtividade nem ritmo por unidade — e
        foi exatamente o que travou o acompanhamento diário da semana simulada.
        A pendência aparece aqui, na tela onde se corrige, em vez de virar
        surpresa no Controle.
      */}
      {servicosEmVerba > 0 && (
        <p className="pl-unidade-pendencia" role="note">
          <strong>{servicosEmVerba} serviço(s) medidos em verba.</strong> Verba registra andamento,
          não produtividade: para acompanhar ritmo e avanço físico, troque a unidade na coluna
          <em> Unidade</em> (m², m³, m, un, pt ou kg) e informe a quantidade correspondente.
        </p>
      )}

      {/* Integridade do plano: o sistema aponta o que hoje faria o número mentir.
          Só aparece quando há achado — plano limpo não ganha banner. */}
      {integridade.data?.resumo && (
        <div className="pl-integridade" role="status">
          <strong>Integridade do plano: {integridade.data.resumo}</strong>
          <ul>
            {integridade.data.achados.map(achado => (
              <li key={achado.tipo} className={achado.severidade === "critico" ? "critico" : "atencao"}>
                <span className="pl-integridade-tipo">{achado.severidade === "critico" ? "CRÍTICO" : "ATENÇÃO"}</span>
                {achado.mensagem}
                {achado.codigos.length > 0 && (
                  <em> ({achado.codigos.join(", ")}{achado.total > achado.codigos.length ? "…" : ""})</em>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Local de execução: obra de unidade única tem UM local para todos os
          serviços. Sem isso, cada atividade ficava "Local a definir" e a leitura
          operacional (e a LOB) não fechava. */}
      <section className="pl-local-servicos" aria-label="Local de execução dos serviços">
        <div>
          <strong>Local de execução</strong>
          <span>
            {resumoSemLocal > 0
              ? `${resumoSemLocal} atividade(s) sem local. Obra de unidade única usa um local só — aplique aqui em vez de abrir ficha por ficha.`
              : "Todas as atividades têm local definido."}
          </span>
        </div>
        <div className="pl-local-servicos-form">
          <input
            value={localDosServicos}
            onChange={evento => setLocalDosServicos(evento.target.value)}
            placeholder="ex.: Térreo, Loja, Bloco A"
            aria-label="Local de execução aplicado aos serviços"
          />
          {plano.data?.currentVersionStatus === "approved" ? (
            <button
              type="button"
              className="pl-atividades-btn"
              disabled={localDosServicos.trim().length < 2 || definirLocal.isPending}
              title="Local é identificação do serviço: grava na própria versão, com auditoria, sem abrir versão de trabalho."
              onClick={() => {
                setMensagem(null);
                definirLocal.mutate({ projectId: projetoId, local: localDosServicos.trim() });
              }}
            >
              {definirLocal.isPending ? "Aplicando…" : "Aplicar a todos os serviços"}
            </button>
          ) : (
            <button
              type="button"
              className="pl-atividades-btn"
              disabled={localDosServicos.trim().length < 2 || definirLocal.isPending}
              onClick={() => {
                setMensagem(null);
                definirLocal.mutate({ projectId: projetoId, local: localDosServicos.trim() });
              }}
            >
              {definirLocal.isPending ? "Aplicando…" : "Aplicar a todos os serviços"}
            </button>
          )}
        </div>
      </section>

      <div className="pl-atividades-toolbar">
        <label className="pl-atividades-search">
          <Search size={15} />
          <input
            value={busca}
            onChange={event => setBusca(event.target.value)}
            placeholder="Pesquisar código, EAP ou atividade…"
            aria-label="Pesquisar atividades"
          />
        </label>
        <div className="pl-atividades-filtros">
          <Filter size={14} />
          {([
            ["todos", `Todos · ${resumo.total}`],
            ["pendentes", `Revisar · ${resumo.pendentes}`],
            ["criadas", `Criadas · ${resumo.prontas}`],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={filtro === id ? "ativo" : ""}
              onClick={() => setFiltro(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {plano.data && !plano.data.hasApprovedEap && resumo.total === 0 && (
        <div className="pl-atividades-alerta">
          A EAP desta obra ainda não foi aprovada. Aprove a EAP na aba{" "}
          <strong>EAP</strong> para liberar a proposta de atividades — a etapa
          anterior é a que está pendente.
        </div>
      )}
      {mensagem && <div className="pl-atividades-alerta" role="alert" data-testid="mensagem-atividades">{mensagem}</div>}
      {plano.data?.currentVersionStatus === "approved" && activities.length > 0 && (
        <div className="pl-atividades-alerta" role="status">
          <strong>Uma versão só, editável no que precisar.</strong> Unidade, quantidade, duração, produtividade, peso,
          início declarado e dependência corrigem aqui mesmo, na versão em vigor, sem abrir versão e sem nova baseline —
          fica registrado na auditoria com a versão em que a mudança caiu. Com produção já confirmada, a medição continua
          ligada pelo código da EAP: o avanço passa a ser lido sobre a nova base, mas o realizado não é reescrito nem
          duplicado.
        </div>
      )}
      {activities.length > 0 && <details className="pl-atividades-fisico-opcional">
        <summary>Avanço físico (opcional) · {resumoPesos.completos}/{resumoPesos.total} pesos informados</summary><p className="pl-tabela-legenda">Uma base por obra: <b>esforço</b> (quantidade × hh/unidade, precisa de índice por serviço) ou <b>duração</b> (dias da atividade ÷ dias da obra, serve para fase macro). Misturar as duas fecha 100% e não mede avanço — o sistema recusa a aprovação.</p>
        <div className="pl-atividades-alerta" role="status">
        <strong>{resumoPesos.cenarioQa ? "CENÁRIO QA — " : ""}Pesos físicos: {resumoPesos.completos}/{resumoPesos.total} informados · {resumoPesos.comQuantidade}/{resumoPesos.total} quantidades · {resumoPesos.comEvidencia}/{resumoPesos.total} evidências · soma {resumoPesos.soma.toFixed(2)}% · {resumoPesos.aprovados ? (resumoPesos.cenarioQa ? "premissas QA liberadas" : "aprovados") : "aguardando validação"}.</strong>{" "}
        {resumoPesos.cenarioQa
          ? `Pesos sintéticos para teste, não medição real. ${plano.data?.lobQaUnresolvedCount ?? 0} atividade(s) têm histórico QA de local não confirmado. A classificação operacional depende de revisão.`
          : "Pesos reais exigem memória rastreável com fonte, revisão/localização e critério de medição. Rateio uniforme só pode ser liberado no fluxo específico de cenário QA."}
        <div className="pl-atividades-header-actions">
          {/* BASE DO PESO: uma por obra. Misturar esforço e duração fecha 100% e
              não mede avanço — era o defeito da obra 49 (3 por esforço, 4 por
              duração). O engenheiro escolhe aqui, e o servidor recusa mistura. */}
          {!resumoPesos.aprovados && (
            <label className="pl-base-do-peso" title="Base do peso para a obra inteira. Esforço exige índice por serviço; duração serve para fase macro, mas é mais grosseira.">
              Base do peso
              <select
                value={baseDoPeso}
                onChange={event => setBaseDoPeso(event.target.value as "hh" | "duracao")}
                disabled={proporPesos.isPending}
                aria-label="Base do peso físico"
              >
                <option value="hh">Esforço (quantidade × hh/unidade)</option>
                <option value="duracao">Duração (dias da atividade)</option>
              </select>
            </label>
          )}
          {plano.data?.currentVersionStatus === "approved" && !resumoPesos.aprovados && (
            <button
              type="button"
              className="pl-atividades-btn secondary"
              disabled={proporPesos.isPending}
              title="Calcula o peso pela base escolhida, na própria versão aprovada, com a memória de cálculo. Depois você aprova."
              onClick={() => { setMensagem(null); proporPesos.mutate({ projectId: projetoId, basis: baseDoPeso }); }}
            >
              {proporPesos.isPending ? "Calculando pesos…" : "Calcular pesos"}
            </button>
          )}
          {plano.data?.currentVersionStatus !== "approved" && !resumoPesos.aprovados && (
            <button
              type="button"
              className="pl-atividades-btn secondary"
              disabled={proporPesos.isPending}
              title="Calcula o peso pela base escolhida e grava a memória de cálculo. Depois você aprova."
              onClick={() => { setMensagem(null); proporPesos.mutate({ projectId: projetoId, basis: baseDoPeso }); }}
            >
              {proporPesos.isPending ? "Calculando pesos…" : "Calcular pesos"}
            </button>
          )}
          {!resumoPesos.aprovados && <button type="button" className="pl-atividades-btn" disabled={resumoPesos.aprovados || resumoPesos.completos !== resumoPesos.total || resumoPesos.comQuantidade !== resumoPesos.total || resumoPesos.comEvidencia !== resumoPesos.total || Math.abs(resumoPesos.soma - 100) > 0.01 || aprovarPesos.isPending} onClick={() => aprovarPesos.mutate({ projectId: projetoId })}>Aprovar pesos físicos</button>}
          {plano.data?.currentVersionStatus === "approved" && !resumoPesos.aprovados && <button type="button" className="pl-atividades-btn secondary"
            disabled={liberandoPesosQa}
            onClick={() => {
              if (liberandoPesosQa) return;
              const confirmado = window.confirm("Liberar cenário QA nesta versão aprovada? O sistema substituirá pesos sem evidência por rateio uniforme, preservará quantidades, vinculará apenas locais com correspondência exata na EAP e classificará atividades sem unidade como fora da LOB. Isso não é medição real. A versão de planejamento e o orçamento atuais serão mantidos.");
              if (confirmado) {
                setLiberandoPesosQa(true);
                aprovarPesosQa.mutate({ projectId: projetoId, confirmarPremissasQa: true });
              }
            }}>
            {liberandoPesosQa ? "Liberando cenário QA…" : "Liberar pesos do cenário QA"}
          </button>}
        </div>
        </div>
      </details>}
      {!propostaAprovada && proposta.length > 0 && <div className="pl-atividades-alerta">A prévia mostra as lacunas da EAP v{versaoDaProposta}. As atividades ficam disponíveis para criação depois da aprovação desta versão.</div>}

      <div className="pl-atividades-table-wrap">
        <table className="pl-atividades-table">
          <thead>
            <tr>
              <th className="check-col"> </th>
              <th className="id-col">ID</th>
              <th className="wbs-col">EAP / WBS</th>
              <th className="name-col">Atividade</th>
              <th className="frente-col">Frente / disciplina</th>
              <th className="pavimento-col">Local físico</th>
              <th className="type-col">Tipo</th>
              <th className="dur-col">Início obrig.</th>
              <th className="dur-col">Duração</th>
              <th className="unit-col">Unidade</th>
              <th className="prod-col">Produtividade</th>
              <th className="qtd-col">Quantidade</th>
              <th className="qtd-col">Avanço físico (opcional)</th>
              <th className="status-col">Estado</th>
              <th className="action-col">Observação</th>
            </tr>
          </thead>
          <tbody>
            {mostrarCriadas && atividadesFiltradas.map((activity, index) => (
              <tr key={`activity-${activity.id}`} className={Number(activity.critical) === 1 ? "critical-row" : ""}>
                <td className="check-col"><input type="checkbox" aria-label={`Selecionar ${activity.name}`} /></td>
                <td className="id-col mono">{activity.id}</td>
                <td className="wbs-col mono">{activity.wbsCode}</td>
                <td className="name-col"><strong>{activity.name}</strong></td>
                <td className="frente-col">
                  <input className="pl-duracao-input" type="text" value={valorEdicao(activity, "frente")}
                    onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|frente"]: event.target.value }))}
                    onBlur={() => salvarEdicao(activity.id, "frente")}
                    aria-label={"Frente ou disciplina de " + activity.name} title="Área ou disciplina de trabalho; não é o pavimento físico" />
                </td>
                <td className="pavimento-col">
                  <input className="pl-duracao-input" type="text" value={valorEdicao(activity, "pavimento")}
                    onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|pavimento"]: event.target.value }))}
                    onBlur={() => salvarEdicao(activity.id, "pavimento")}
                    aria-label={"Unidade física de " + activity.name}
                    placeholder={identificarLocalOperacional({atividade:activity.name,pavimento:activity.pavimentoIsProductionUnit?activity.pavimento:activity.wbsLocationIsProductionUnit?activity.wbsLocation:null,localEap:activity.wbsLocation,localDeclarado:activity.pavimento,isMilestone:activity.isMilestone,lobApplicability:activity.lobApplicability,lobApplicabilityReason:activity.lobApplicabilityReason}).rotulo} title={identificarLocalOperacional({atividade:activity.name,pavimento:activity.pavimentoIsProductionUnit?activity.pavimento:activity.wbsLocationIsProductionUnit?activity.wbsLocation:null,localEap:activity.wbsLocation,localDeclarado:activity.pavimento,isMilestone:activity.isMilestone,lobApplicability:activity.lobApplicability,lobApplicabilityReason:activity.lobApplicabilityReason}).detalhe} />
                  {activity.wbsLocation&&!activity.wbsLocationIsProductionUnit&&<small className="pl-local-eap" title={activity.wbsLocation}>Escopo EAP: {activity.wbsLocation}</small>}
                </td>
                <td className="type-col"><span className="pl-atividade-tag">Task</span></td>
                {/* Início obrigatório: a data aqui VENCE a rede. É o que faz
                    "este serviço começa em 09/12" valer, em vez de o cronograma
                    jogar a atividade para 2027 por causa da predecessora. */}
                <td className="dur-col">
                  <input
                    className="pl-duracao-input"
                    type="date"
                    value={valorEdicao(activity, "inicio_obrigatorio")}
                    onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|inicio_obrigatorio"]: event.target.value }))}
                    onBlur={() => salvarEdicao(activity.id, "inicio_obrigatorio")}
                    aria-label={`Início obrigatório de ${activity.name}`}
                    title="Data em que o serviço DEVE começar. Vence a rede; se a predecessora liberar depois, o CPM mantém a data e avisa o conflito."
                  />
                  {activity.mustStartOn && (
                    <small className="pl-local-eap" title="Restrição ativa">
                      obrigatório
                    </small>
                  )}
                </td>
                <td className="dur-col">
                  <input
                    className="pl-duracao-input"
                    type="number"
                    min={1}
                    step={1}
                    value={valorEdicao(activity, "duracao")}
                    onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|duracao"]: event.target.value }))}
                    onBlur={() => salvarEdicao(activity.id, "duracao")}
                    aria-label={"Duração de " + activity.name}
                    title="Duração mais provável (a que o CPM usa)"
                  />
                  {/* Faixa do Monte Carlo. Vazia = a atividade cai na incerteza
                      percentual do painel; preenchida, é ela que manda. */}
                  <div className="pl-faixa-inputs">
                    <input
                      className="pl-faixa-input"
                      type="number"
                      min={1}
                      step={1}
                      value={valorEdicao(activity, "otimista")}
                      onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|otimista"]: event.target.value }))}
                      onBlur={() => salvarEdicao(activity.id, "otimista")}
                      aria-label={`Duração otimista de ${activity.name}`}
                      placeholder="otim."
                      title="Duração otimista: se tudo correr bem"
                    />
                    <input
                      className="pl-faixa-input"
                      type="number"
                      min={1}
                      step={1}
                      value={valorEdicao(activity, "pessimista")}
                      onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|pessimista"]: event.target.value }))}
                      onBlur={() => salvarEdicao(activity.id, "pessimista")}
                      aria-label={`Duração pessimista de ${activity.name}`}
                      placeholder="pess."
                      title="Duração pessimista: se o pior plausível acontecer"
                    />
                  </div>
                </td>
                <td className="unit-col">
                  {/* Lista fechada: o campo era texto livre e "vb" era o que
                      sobrava para quem não sabia o símbolo — serviço de concreto
                      acabava medido em verba. */}
                  <SeletorDeUnidade
                    valor={valorEdicao(activity, "unidade")}
                    rotulo={`Unidade de ${activity.name}`}
                    aoMudar={valor => setEdicoes(atual => ({ ...atual, [activity.id + "|unidade"]: valor }))}
                    aoConfirmar={valor => salvarEdicao(activity.id, "unidade", valor)}
                    testId={`unidade-${activity.id}`}
                  />
                </td>
                <td className="prod-col">
                  <input
                    className="pl-duracao-input"
                    type="number"
                    min={0}
                    step="0.001"
                    value={valorEdicao(activity, "produtividade")}
                    onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|produtividade"]: event.target.value }))}
                    onBlur={() => salvarEdicao(activity.id, "produtividade")}
                    aria-label={"Produtividade de " + activity.name}
                    placeholder="prod./dia"
                  />
                </td>
                <td className="qtd-col">
                  <input
                    className="pl-duracao-input"
                    type="number"
                    min={0}
                    step="0.001"
                    value={valorEdicao(activity, "quantidade")}
                    onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|quantidade"]: event.target.value }))}
                    onBlur={() => salvarEdicao(activity.id, "quantidade")}
                    aria-label={"Quantidade de " + activity.name}
                    title={Number(activity.productivity) > 0 ? "Com produtividade informada, alterar a quantidade recalcula a duração e invalida o CPM se o prazo mudar." : "Quantidade planejada; sem produtividade, a duração permanece uma entrada manual."}
                  />
                </td>
                <td className="qtd-col">
                  <details className="pl-peso-opcional">
                    <summary>Editar peso</summary>
                    <div className="pl-peso-editor">
                    <input className="pl-duracao-input" type="number" min="0.000001" max="100" step="0.000001"
                      value={valorEdicao(activity, "peso_fisico")}
                      onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|peso_fisico"]: event.target.value }))}
                      aria-label={"Peso físico percentual de " + activity.name}
                      title="Participação desta atividade no avanço físico total." />
                    <input className="pl-duracao-input" type="text"
                      value={edicoes[activity.id + "|evidencia_peso_fisico"] ?? activity.physicalWeightEvidence ?? ""}
                      onChange={event => setEdicoes(atual => ({ ...atual, [activity.id + "|evidencia_peso_fisico"]: event.target.value }))}
                      aria-label={"Evidência do peso físico de " + activity.name}
                      placeholder="Fonte/revisão/folha e critério"
                      title="Informe documento e revisão, localização ou página, e critério de medição que justificam este peso." />
                    <button type="button" className="pl-atividades-btn secondary"
                      disabled={atualizarAtividade.isPending}
                      onClick={() => salvarPesoFisico(activity)}>Salvar peso e evidência</button>
                    </div>
                  </details>
                </td>
                <td className="status-col"><span className="pl-status-badge criada">Criada</span></td>
                <td className="action-col">
                  {activity.planningEvidence?.source ? (
                    <details className="pl-row-evidence">
                      <summary>{Number(activity.critical) === 1 ? "Crítica · premissa" : "Premissa registrada"}</summary>
                      <p>{String(activity.planningEvidence.source)}</p>
                      {typeof activity.planningEvidence.premise === "string" && <p><strong>Base:</strong> {activity.planningEvidence.premise}</p>}
                      {typeof activity.planningEvidence.evidenceLevel === "string" && <p><strong>Nível:</strong> {activity.planningEvidence.evidenceLevel}</p>}
                    </details>
                  ) : (
                    <span className="pl-row-note">{Number(activity.critical) === 1 ? "Crítica" : "Cronograma"}</span>
                  )}
                </td>
              </tr>
            ))}

            {mostrarPropostas && propostaFiltrada.map(item => (
              <tr key={`proposal-${item.eapNodeId}`} className="proposal-row">
                <td className="check-col"><input type="checkbox" aria-label={`Selecionar ${item.name}`} disabled /></td>
                <td className="id-col mono">novo</td>
                <td className="wbs-col mono">{item.wbsCode}</td>
                <td className="name-col">
                  <div className="pl-proposta-nome"><strong>{item.name}</strong><small>{item.phase}</small></div>
                  {item.requiresDecompositionReview && (
                    <span className="pl-decompor-flag"><Layers3 size={11} /> revisar decomposição</span>
                  )}
                </td>
                <td className="frente-col">{item.phase || "—"}</td>
                <td className="pavimento-col"><span title={identificarLocalOperacional({atividade:item.name,pavimento:null,localEap:item.location}).detalhe}>{identificarLocalOperacional({atividade:item.name,pavimento:null,localEap:item.location}).rotulo}</span>{item.location&&<small className="pl-local-eap">{item.location}</small>}</td>
                <td className="type-col"><span className="pl-atividade-tag proposta">Proposta</span></td>
                <td className="dur-col">
                  <input
                    className="pl-duracao-input"
                    type="number"
                    min={1}
                    step={1}
                    value={duracoes[item.eapNodeId] ?? (item.duration != null ? String(item.duration) : "")}
                    onChange={event => setDuracoes(atual => ({ ...atual, [item.eapNodeId]: event.target.value }))}
                    disabled={!propostaAprovada}
                    placeholder="dias"
                    aria-label={`Duração de ${item.name}`}
                  />
                </td>
                <td className="unit-col">
                  {/* Unidade e quantidade nascem AQUI, antes da aprovação: o
                      Controle recusa lançamento sem unidade planejada. Depois de
                      aprovada, a correção continua possível na própria versão
                      (sem produção confirmada) — ver edicao-em-vigor. */}
                  <SeletorDeUnidade
                    valor={unidadesProposta[item.eapNodeId] ?? item.unit ?? ""}
                    rotulo={`Unidade de ${item.name}`}
                    aoMudar={valor => setUnidadesProposta(atual => ({ ...atual, [item.eapNodeId]: valor }))}
                    permiteVazio={false}
                    testId={`unidade-proposta-${item.eapNodeId}`}
                  />
                </td>
                <td className="prod-col">{item.durationSource === "documento"
                  ? <span title="Prazo lido no documento enviado; confira contra a sua produtividade antes de aprovar.">prazo do documento</span>
                  : item.productivity != null
                    ? <span title={item.rationale}>{item.productivity} {item.unit ?? ""}/dia{item.productivityProvisional ? " · provisório" : ""}</span>
                    : "—"}</td>
                <td className="qtd-col">
                  <input
                    className="pl-duracao-input"
                    type="number"
                    min={0}
                    step="0.001"
                    value={quantidadesProposta[item.eapNodeId] ?? (item.plannedQuantity == null ? "" : String(item.plannedQuantity))}
                    onChange={event => setQuantidadesProposta(atual => ({ ...atual, [item.eapNodeId]: event.target.value }))}
                    disabled={!propostaAprovada}
                    placeholder="qtde"
                    aria-label={`Quantidade de ${item.name}`}
                  />
                </td>
                <td className="qtd-col">—</td>
                <td className="status-col"><span className="pl-status-badge revisar">Revisar</span></td>
                <td className="action-col">
                  <button
                    type="button"
                    className="pl-row-action"
                    onClick={() => adicionarAtividade(item)}
                    disabled={(criarAtividade.isPending && criarAtividade.variables?.wbsNodeId === item.eapNodeId) || !propostaAprovada}
                    title={propostaAprovada ? "Criar atividade com a duração informada" : "Aprove esta versão da EAP antes de criar a atividade"}
                  >
                    <Plus size={13} /> Adicionar
                  </button>
                </td>
              </tr>
            ))}

            {!temLinhasVisiveis && (
              <tr>
                <td colSpan={14} className="pl-atividades-empty">
                  <strong>{busca ? "Nenhum resultado encontrado." : filtro === "pendentes" ? "Nenhuma atividade aguardando revisão." : "Nenhuma atividade criada ainda."}</strong>
                  <span>{busca ? "Ajuste a pesquisa para localizar outro item." : "As atividades aparecem aqui quando forem adicionadas a partir da EAP aprovada."}</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <footer className="pl-atividades-footer">
        <span><ListPlus size={13} /> A EAP é a fonte do escopo. A atividade é a unidade que entra no cronograma.</span>
        <span>{activities.length} criadas · {proposta.length} pendentes</span>
      </footer>
    </section>
  );
}
