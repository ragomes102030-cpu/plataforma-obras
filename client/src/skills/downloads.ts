export type SkillDownload = {
  slug: string;
  title: string;
  description: string;
  zip: string;
};

export const SKILL_DOWNLOADS: SkillDownload[] = [
  {
    slug: "baseline-scurve-evm",
    title: "Linha de base, curva S e EVM",
    description:
      "Congela o plano, calcula PV/EV/AC, SPI/CPI, EAC/ETC/VAC e prevê custo e prazo.",
    zip: "/downloads/skills/baseline-scurve-evm.zip",
  },
  {
    slug: "budget-composition-service",
    title: "Composição de serviços para orçamento",
    description:
      "Monta orçamento por composição: insumos, coeficientes, produtividade, BDI e versões de preço.",
    zip: "/downloads/skills/budget-composition-service.zip",
  },
  {
    slug: "budget-variance-analyzer",
    title: "Análise de variação de orçamento",
    description:
      "Compara orçado x realizado, identifica estouros, atribui causas e prevê o custo final.",
    zip: "/downloads/skills/budget-variance-analyzer.zip",
  },
  {
    slug: "cash-flow-forecaster",
    title: "Previsão de fluxo de caixa",
    description:
      "Projeta desembolsos, curva S financeira, necessidade de caixa e liberação de recursos.",
    zip: "/downloads/skills/cash-flow-forecaster.zip",
  },
  {
    slug: "chronos-agent",
    title: "Agente de cronograma",
    description:
      "Planeja e controla cronograma: CPM, caminho crítico, Gantt, curva S, EPP/ALOP e produtividade.",
    zip: "/downloads/skills/chronos-agent.zip",
  },
  {
    slug: "civil-tutor",
    title: "Tutor de engenharia civil",
    description:
      "Roteia pedidos de engenharia civil para o especialista certo e agrega o relatório.",
    zip: "/downloads/skills/civil-tutor.zip",
  },
  {
    slug: "constraint-risk-action",
    title: "Restrições, riscos e ações",
    description:
      "Registra restrições, riscos e decisões em ciclo fechado, com responsável, evidência e impacto.",
    zip: "/downloads/skills/constraint-risk-action.zip",
  },
  {
    slug: "construction-cost-control",
    title: "Controle de custos em Excel",
    description:
      "Mantém controle de custos: orçado, comprometido, realizado, saldo, desvios e EAP/serviços.",
    zip: "/downloads/skills/construction-cost-control.zip",
  },
  {
    slug: "cost-estimation-resource",
    title: "Estimativa de custo por recursos",
    description:
      "Estima custo pelo método de recursos, com quebra por insumos e ajuste regional.",
    zip: "/downloads/skills/cost-estimation-resource.zip",
  },
  {
    slug: "cpm-network-validator",
    title: "Validador de rede CPM",
    description:
      "Valida redes de cronograma, detecta ciclos, calcula folgas e identifica o caminho crítico.",
    zip: "/downloads/skills/cpm-network-validator.zip",
  },
  {
    slug: "daily-progress-report",
    title: "Relatório diário de obra (RDO)",
    description:
      "Gera RDO/diário de obra a partir de trabalho executado, mão de obra, equipamentos e clima.",
    zip: "/downloads/skills/daily-progress-report.zip",
  },
  {
    slug: "docbuild-agent",
    title: "Agente de documentação técnica",
    description:
      "Elabora orçamento, BDI, memorial, especificações e análise normativa conforme NBRs.",
    zip: "/downloads/skills/docbuild-agent.zip",
  },
  {
    slug: "eap-work-breakdown",
    title: "EAP/WBS",
    description:
      "Cria, edita e audita EAP/WBS: pacotes, codificação, roll-up e validação estrutural.",
    zip: "/downloads/skills/eap-work-breakdown.zip",
  },
  {
    slug: "gantt-chart",
    title: "Gráfico de Gantt",
    description:
      "Cria Gantt com escala temporal, baseline x realizado, dependências e barras dinâmicas.",
    zip: "/downloads/skills/gantt-chart.zip",
  },
  {
    slug: "kpi-dashboard",
    title: "Painel de KPIs de obra",
    description:
      "Monta painel com CPI, SPI, progresso físico, qualidade e segurança.",
    zip: "/downloads/skills/kpi-dashboard.zip",
  },
  {
    slug: "lob-line-of-balance",
    title: "Linha de balanço (LOB)",
    description:
      "Planeja e valida LOB para obras repetitivas, com ritmo, frentes e interferências.",
    zip: "/downloads/skills/lob-line-of-balance.zip",
  },
  {
    slug: "oce-scheduling-4d5d",
    title: "Cronograma 4D e custo 5D",
    description:
      "Cronograma 4D e custo 5D no OpenConstructionERP, com vínculo BIM/BOQ e acumulação.",
    zip: "/downloads/skills/oce-scheduling-4d5d.zip",
  },
  {
    slug: "pathoscan-agent",
    title: "Agente de patologia predial",
    description:
      "Diagnostica fissuras, umidade, corrosão, eflorescência e classifica risco de reparo.",
    zip: "/downloads/skills/pathoscan-agent.zip",
  },
  {
    slug: "production-control",
    title: "Controle de produção",
    description:
      "Controla planejado x executado, avanço físico, frente de trabalho, período e produtividade.",
    zip: "/downloads/skills/production-control.zip",
  },
  {
    slug: "production-measurement-control",
    title: "Controle de produção e medição",
    description:
      "Acompanha produção diária e medição contratual, com trilha de aprovação e boletim.",
    zip: "/downloads/skills/production-measurement-control.zip",
  },
  {
    slug: "project-kpi-dashboard",
    title: "Painel de KPIs de portfólio",
    description:
      "Cria painel comparando vários projetos em cronograma, custo, qualidade e segurança.",
    zip: "/downloads/skills/project-kpi-dashboard.zip",
  },
  {
    slug: "structuro-agent",
    title: "Agente estrutural",
    description:
      "Projeta e verifica estruturas de concreto, aço e fundações conforme NBR 6118/6155/8681.",
    zip: "/downloads/skills/structuro-agent.zip",
  },
  {
    slug: "topobot-agent",
    title: "Agente topográfico",
    description:
      "Processa levantamento topográfico: curvas, volumes, DXF/GeoJSON, UTM/SIRGAS e cotas.",
    zip: "/downloads/skills/topobot-agent.zip",
  },
];

export const TOTAL_SKILL_DOWNLOADS = SKILL_DOWNLOADS.length;
