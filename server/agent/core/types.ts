export type ArquimedesStage =
  | "DESCRITIVO" | "EAP_PROPOSTA" | "EAP_REVISAO" | "ATIVIDADES_PROPOSTA"
  | "DEPENDENCIAS_PROPOSTA" | "CPM_VALIDADO" | "CRONOGRAMA_PROPOSTO"
  | "BASELINE_PROPOSTA" | "GANTT_LOB_PROPOSTO" | "CONTROLE";

export type ArquimedesFindingSeverity = "blocker" | "alert" | "recommendation";

export interface ArquimedesProjectContext {
  projectId: number;
  planVersionId?: number | null;
  name: string;
  description?: string | null;
  tipoDeObra?: string | null;
  stage: ArquimedesStage;
  wbs: Array<{
    id: number; code: string; name: string; parentId: number | null; level: number;
    nodeType: "grupo" | "pacote" | "entrega";
    unit?: string | null; plannedQuantity?: number | string | null;
    location?: string | null; responsible?: string | null;
    description?: string | null; inclusions?: string | null; exclusions?: string | null;
    acceptanceCriteria?: string | null;
  }>;
}

export type ArquimedesSkillMode = "independente" | "mcp_assistida" | "hibrida";

export interface ArquimedesSkill {
  id: string;
  version: string;
  domain: string;
  purpose: string;
  content: string;
  mode?: ArquimedesSkillMode;
  mcpDependencies?: string[];
}

export type ArquimedesResearchEvidence = {
  query: string;
  title: string;
  url: string;
  snippet: string;
  sourceType: "official" | "standard" | "reference" | "other";
};

export type ArquimedesEapResolutionGroup = {
  id: string;
  kind: "scope_overlap" | "missing_dictionary" | "structure" | "other";
  parentCode: string | null;
  affectedCodes: string[];
  affectedNodeIds: number[];
  issueCount: number;
  problem: string;
  evidence: string[];
  requiredAction: string;
  unresolvedDecisions: string[];
};

export interface ArquimedesEapProposal {
  action: "propose_eap";
  basis: string[];
  assumptions: string[];
  missingInformation: string[];
  resolutionSummary?: string[];
  resolutionPlan?: ArquimedesEapResolutionGroup[];
  researchEvidence?: ArquimedesResearchEvidence[];
  validation?: {
    valid: boolean;
    issues: Array<{
      code: string;
      severity: "error" | "warning";
      message: string;
      entityRef?: string;
    }>;
  };
  nodes: Array<{
    operation: "create" | "update" | "move" | "remove";
    nodeId?: number;
    parentCode: string | null;
    code?: string;
    name: string;
    nodeType: "grupo" | "pacote" | "entrega";
    location?: string | null;
    /**
     * Unidade e quantidade nascem na proposta.
     *
     * Todo nó de entrega (`entrega`, ou `pacote` terminal) declara os dois
     * campos: `unit` é propriedade do serviço (m², pt, un...) e
     * `plannedQuantity` é o levantamento. A quantidade vem do escopo — par
     * número+unidade explícito; quando não houver, estima-se pela área ou
     * pela tipologia e marca-se a origem em `evidence`, com confiança baixa
     * em `confidence`; sem nenhuma base, `plannedQuantity` fica `null` e o
     * motivo vai no `rationale`. Nunca inventar. A tabela da proposta e a
     * atividade criada herdam os dois.
     */
    unit?: string | null;
    plannedQuantity?: number | null;
    /**
     * Confiança do candidato (0 a 1). Obrigatória quando a proposta vem de
     * extração automática (planta, planilha, catálogo): a tela precisa poder
     * ordenar e destacar o que é palpite. Itens abaixo da confiança mínima
     * (0,6) só entram com aceite explícito de baixa confiança.
     */
    confidence?: number | null;
    /** De onde o item veio: camada do DWG, página do PDF, item do catálogo, trecho do escopo. */
    evidence?: string | null;
    /** Prazo lido no documento de origem (planilha, memorial, cronograma). */
    plannedDurationDays?: number | null;
    description?: string | null;
    inclusions?: string | null;
    exclusions?: string | null;
    responsible?: string | null;
    acceptanceCriteria?: string | null;
    decompositionBasis?: "project" | "deliverable" | "system" | "discipline" | "location" | "phase" | "component" | "other";
    rationale: string;
  }>;
}

export interface ArquimedesLlmRequest {
  system: string;
  user: string;
  skills: ArquimedesSkill[];
  maxTokens?: number;
  databaseContext?: { projectId: number; versionId?: number | null };
  eapReviewMode?: "analisar" | "resolver_bloqueios";
  agentId?: "euclides" | "newton" | "fibonacci" | "gauss" | "hipatia";
  orchestratorId?: "arquimedes";
  eapResolutionTargets?: Array<{
    code: string;
    nodeId: number;
    name: string;
    parentCode: string | null;
    inclusions?: string | null;
    exclusions?: string | null;
    description?: string | null;
  }>;
  eapResolutionPlan?: ArquimedesEapResolutionGroup[];
  researchEvidence?: ArquimedesResearchEvidence[];
}

export interface ArquimedesLlmProvider {
  complete(request: ArquimedesLlmRequest): Promise<string>;
}
