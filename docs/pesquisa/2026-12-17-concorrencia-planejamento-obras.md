# Planejamento de obras: análise do sistema e concorrência

**Data:** 17/12/2026  
**Escopo:** analisar a plataforma de planejamento em desenvolvimento (EAP, cronograma, produção, lookahead/PPC, baseline, linha de balanço) e comparar com sistemas comerciais de planejamento/execução de obra.  
**Método:** leitura da documentação e do schema/roteiro do repositório `plataforma-obras` + páginas públicas de fornecedores. Páginas de fornecedor descrevem posicionamento e recursos; não são auditoria independente. Preços e escopos mudam; validar em demo.

---

## 1. O que o sistema faz hoje

O sistema não é um Gantt com produção anexada. Ele já tem o ciclo de planejamento e execução:

1. **Plano:** EAP/WBS → atividades → dependências (FS/SS/FF/SF) → CPM → baseline → Gantt, linha de balanço e curvas.
2. **Execução:** lançamentos de produção diários por atividade, frente, equipe e unidade; relatos de prazo (status, início/fim reais, previsão, bloqueio, observação, evidência) como eventos append-only; restrições (material, mão de obra, equipamento, permissão, frente, segurança etc.); compromissos semanais; avaliação semanal com motivo.
3. **Leitura:** tela “Hoje” (o que está previsto, feito, parado, PPC, previsão), Controle/Acompanhar (produção, lookahead/PPC), Dashboard, curva S, linha de balanço, orçamento/EVM quando houver orçamento aprovado.
4. **Replanejamento:** versões de plano, baseline, desvios e reavaliação. A atualização de campo não reescreve produção, custo, medição, CPM ou baseline; cria eventos novos.

### Evidência no repositório

- `docs/LOOKAHEAD-PPC.md`: implementação de Last Planner no pedaço que dá resultado rápido — janela de 4 semanas, `planning_constraints`, `weekly_commitments`, PPC só sobre compromissos avaliados, PPC por quantidade quando há as duas pontas, causas obrigatórias para não cumprimento.
- `docs/DECISIONS.md`, decisões 20 e 25: PPC/restrições; planejamento e atualização por prazo sem depender de orçamento; atualizações de campo como eventos append-only; invalidação de relato sem inventar estado de execução.
- `drizzle/schema.ts`: `planning_constraints`, `weekly_commitments` com CHECK de segunda-feira, motivo obrigatório para `nao_concluido`, índice único atividade+semana, e `activity_schedule_updates` com `supersedesId`.
- `client/src/components/TelaHoje.tsx`: tela diária curta, combinando grade, produção confirmada, resumo de relatos e lookahead/PPC. O comentário do componente assumia “o Ramon é o único usuário e entra aqui todo dia” — isso é premissa de uso, não limite técnico.
- `docs/PLANO-EXPANSAO-PLANEJAMENTO.md`: diagnóstico mais antigo (out/2026) de lacunas; várias foram fechadas depois (lookahead/PPC, atualizações de prazo, data sem depender de orçamento). Deve ser lido com a data.

### O que isso significa

O núcleo já responde às três perguntas do Last Planner:

- **Should:** plano mestre/EAP/CPM/baseline.
- **Can:** lookahead de 4 semanas + restrições/make-ready.
- **Will:** compromissos semanais.
- **Did:** avaliação semanal com motivo + produção diária.
- **Learn:** PPC, causas e tendência.

A diferença para a maioria dos tools de cronograma é que o sistema mede a **confiabilidade do próprio plano**, não só o avanço das atividades. É um posicionamento mais profundo que “cronograma + diário de obra”.

---

## 2. Onde o modelo é forte

- **Regras de integridade no banco, não só na tela:** PPC não conta compromisso não avaliado; semana sem avaliação retorna “—”, não 0%; cancelado sai da base; não cumprir exige motivo; uma atividade vale um voto por semana; restrição em andamento continua bloqueando. Isso reduz PPC falso e “aprendizado” vazio.
- **Auditoria e versionamento:** atualizações de prazo são eventos; correções apontam o registro original; baseline é congelada; há auditoria de integridade do plano (duplicados, unidade, peso, CPM).
- **Planejamento sem orçamento:** obra pode nascer sem orçamento e sem datas civis; durações/posições e acompanhamento por prazo continuam disponíveis. Isso é bom para o posicionamento “não é orçamento” e para pequenas obras.
- **Domínio brasileiro:** frentes, equipes, unidades, produção por atividade, linha de balanço por serviço, medição. Não é um cronograma genérico de projeto americano.
- **Separação de avanço físico/financeiro/disponibilidade de dado:** ausência de dado não vira zero; orçamento sem régua validada não vira avanço financeiro.

---

## 3. Onde é frágil (leia como risco, não como veredito)

1. **Captura diária centralizada.** A tela “Hoje” assume um único engenheiro/registrando. Se a atualização diária depende de uma pessoa, o gargalo é adoção e tempo, não feature. Diários de campo e PPC ficam honestos só quem atualiza. Ferramentas como Raken/Touchplan permitem campo/subcontrato atualizar; é uma diferença de fluxo, não só de tela.
2. **Compromisso por atividade, não por equipe/frente.** O schema é `weekly_commitments` por `activityId` + semana. Isso evita voto duplo, mas dificulta ver “a equipe X não entregou a frente Y” e atribuir responsabilidade. O próprio `docs/LOOKAHEAD-PPC.md` lista isso como pendência.
3. **PPC por contagem; quantidade só quando informada.** O PPC principal conta compromissos; `ppcQuantidade` só usa compromissos com planejado e executado. Em serviços com grande variação de quantidade, contagem pode maquiar desempenho. Além disso, não há sinal de “compromisso fraco” (prometeu pouco) nem de “parcial” além de quantidade.
4. **PPC mede, não reprograma.** O doc diz explicitamente: o PPC mede, mas ainda não puxa a barra. Sem gatilho de replanejamento, a não execução vira indicador em reunião, não mudança de plano. O loop “não cumpriu → motivo → nova previsão/lookahead/baseline” é o próximo salto de valor.
5. **Mensal não é um ciclo formal de planejamento.** O mensal aparece como escala/relatório e como revisão executiva; não achei um ciclo formal de rolling wave com compromissos, baseline e forecast por mês. Se o uso é “montar, acompanhar diário, revisar semanal e fechar mensal”, o mensal precisa de próprio ritual e saída (revisão de PPC/causas, forecast, baseline, recursos/frentes, comunicação).
6. **Janela de 4 semanas.** Boa para a maioria; atividades/equipamentos de ciclo longo podem precisar de 6 semanas ou de uma camada de fase/marco. Não é bloqueante, é ajuste de escopo.
7. **Custo de captura.** Produção por atividade/frente/equipe/unidade é rico, mas pode ser pesado. Se o campo tiver que escolher muitos campos, a atualização diária cai. A solução não é simplificar o modelo, é fazer a captura progressiva: padrão do plano, exceções, foto/observação, confirmação em um toque; offline e mobile.
8. **Orçamento opcional é vantagem e limite.** Vantagem: foco em planejamento/execução e adoção em obra pequena. Limite: cliente incorporador/empresa grande pode querer EVM/cash flow; se o orçamento for só opcional e frágil, o sistema pode ser visto como “cronograma bonito”. Mantenha orçamento como camada opcional, mas prepare integração com medição/custo real sem transformar o núcleo em ERP.
9. **Concorrência brasileira integrada.** Vobi, Brickup e Mais Controle vendem gestão integrada (RDO, financeiro, compras, orçamento). Se você só vender “planejamento”, pode competir por uma fatia menor; se vender “plano operacional confiável”, precisa provar economia de reunião/retrabalho e adoção no campo.
10. **RDO pode duplicar lançamento.** Se o RDO do Telegram/dia for digitado à parte e a produção for digitada de novo, surge dois cadernos. Vale confirmar se o RDO escreve direto em produção/relatos ou se é só evidência/PDF.

---

## 4. Mapa de concorrentes

### 4.1 Por família

| Família | Exemplos | O que faz bem | Profundidade de planejamento | Atualização diária | Força | Lacuna/risco |
|---|---|---|---|---|---|---|
| CPM empresarial | Oracle Primavera P6 / Primavera Cloud | Rede, CPM, recursos, custo/programa, multiusuário, integração com custo | Alta em cronograma contrato; baixa em campo diário | Painéis/interfaces; não é diário de campo | Peso, contrato, multiobra, recursos | Caro/complexo; exigem planejador; não substituem diário de obra |
| Construção residencial | Buildertrend | Gantt/CPM, dependências, baseline, mobile/offline, clientes/subcontratos, integração com faturamento | Média; mais calendário/residential que LPS/PPC | Atualização de tarefas no app; offline | Adoção residencial, comunicação, integração financeira | Não é lookahead/PPC por equipe/frente; foco custom/home |
| Diário de campo | Raken | Diários, time, segurança, fotos, relatórios segmentados, subcontratados, dashboard | Baixa; não planeja a semana | Muito forte; campo/subcontrato | Captura de campo, evidência, adoção rápida | Não é planejamento/PPC; depende de integração para virar plano |
| Lookahead/LPS | Outbuild, Touchplan | Lookahead 2–8 semanas, pull planning, restrições, compromissos, PPC/causas, progresso que sobe para o master | Alta em LPS/operacional | Forte; compromissos e atualização | Método, confiabilidade do plano, alinhamento com trades | Costuma ser comercial/enterprise, cotação; adaptação local/BR não é automática |
| Gestão integrada BR | Vobi, Brickup, Mais Controle | Obra, RDO, financeiro, orçamento, compras, cliente, app; processos prontos | Variável; planejamento pode ser derivado de orçamento/etapas | RDO/app/financeiro; depth de LPS varia | Mercado local, financeiro, implantação, tudo em um | Pode ser mais ERP/financeiro que LPS; profundidade de PPC/lookahead precisa ser validada |
| Planilha/ARES | Planilha de referência, ARES 2.0 | Flexibilidade, modelo conceitual, baixo custo | Alta no papel, baixa em sistema | Manual | Controle, transparência, adaptação | Sem integridade/adoção/uso em equipe; vira planilha solta |

### 4.2 Os três mais próximos do seu modelo

**Outbuild — lookahead + progresso que sobe para o master.**
- Lookahead de 2 a 8 semanas (default), sem lógica de rede no nível curto (de propósito), com progresso que rola para atividades do master; pull planning; PPC e reasons for variance; exportação PDF/Excel.
- Forte: a ideia de “avance no lookahead e o master se atualiza” é exatamente o loop que você quer.
- Atenção: mercado/ambiente comercial americano; validar idioma, frentes/unidades brasileiras, integração com sua EAP/SEINFRA e preço por projeto/usuário.

**Touchplan — Last Planner System digital.**
- Cobre pull planning, make-ready/lookahead, weekly work plan, daily huddle, restrições, compromissos, PPC/variance, mobile e analytics; BoardScan converte foto de quadro físico em tickets; integra master schedule a P6/Primavera/MS Project.
- Forte: é o mais fiel ao método LPS, inclusive “did/learn” e daily huddle.
- Atenção: complexidade de implantação/adoção; costuma ser enterprise/comercial; o desafio é o mesmo seu: campo atualiza.

**Raken — diário de campo como porta de entrada.**
- Diários, time, segurança, fotos, relatórios segmentados, subcontratados, dashboard em tempo real; não é planejamento.
- Forte: captura de campo e evidência; pode ser a “porta de entrada” que alimenta produção/relatos.
- Atenção: sem lookahead/PPC; se você for só planning, perde a oportunidade de ser o caderno do dia + plano.

### 4.3 Brasileiras

- **Vobi:** gestão de obras/projetos com RDO, financeiro, orçamento com composição, compras, planejamento, cobrança, portal do cliente e app; marca agentes de IA, Y Combinator, R$5 bi/ano em obras. É um concorrente de “tudo em um”, com forte presença local. A profundidade de LPS/PPC não aparece na página; validar em demo.
- **Brickup:** gestão de obras com orçamento, cronograma, compras, financeiro, RDO e execução no app; gera cronograma físico-financeiro a partir do orçamento; usa SINAPI/SETOP; marca 30 mil obras e ganhos de custo/erro. Forte em integração e ciclo orçamento→execução; o planejamento operacional diário/PPC é o ponto a testar.
- **Mais Controle:** ERP de construção, planejamento em 5 passos (atividades, quantitativos, custos diretos, cronograma físico, cronograma financeiro), integração com gestão/obras. Forte em processo/ERP e conteúdo educacional; não é evidência de LPS/PPC diário.

---

## 5. Comparação nas perguntas que importam

Legenda: Sim = o recurso é central; Parcial = existe ou é possível, mas não é o foco; Não = não é o foco/não aparece; ? = não verificado na página pública.

| Pergunta | P6 | Buildertrend | Raken | Outbuild | Touchplan | Vobi/Brickup/MC | Seu sistema |
|---|---|---|---|---|---|---|---|
| Plano mestre com CPM/baseline | Sim | Sim | Não | Sim (master) | Sim (integra master) | Sim/parcial | Sim |
| Lookahead curto com restrições | Parcial (recursos/restrições) | Não | Não | Sim (2–8 sem) | Sim (make-ready/lookahead) | ? | Sim (4 sem) |
| Compromisso semanal | Não | Não | Não | Sim | Sim | ? | Sim (por atividade) |
| “Did” diário | Não | Não | Sim (diário) | Sim (progresso lookahead) | Sim (daily huddle) | RDO/app | Sim (produção + relatos + Hoje) |
| PPC/causas | Não | Não | Não | Sim | Sim | ? | Sim (contagem + quantidade) |
| Responsável por equipe/frente | Parcial (recursos) | Parcial (trades) | Parcial | Parcial (trades) | Sim (roles/equipes) | ? | Parcial (por atividade) |
| Orçamento/EVM | Sim (integrado) | Sim (integração) | Não | Não central | Não central | Sim | Opcional |
| Mobile/offline/subcontrato | Parcial | Sim (offline) | Sim (campo/sub) | Sim/collaborative | Sim/mobile | Sim/app | A validar (web/mobile) |
| Foco brasileiro/frentes/unidades | Genérico | Genérico | Genérico | Genérico | Genérico | Forte | Forte |

Não trate esta tabela como auditoria: páginas comerciais não provam profundidade de implementação, limites de licença ou qualidade de dados. A pergunta a fazer em demo é “mostre um PPC real com motivo e um replanejamento que saiu dele”.

---

## 6. Onde se posicionar

**Posição recomendada:** não ser “outro cronograma” nem “ERP de obra”. Ser o **plano operacional confiável**: o que fazer esta semana, quem se comprometeu, o que travou, por que não aconteceu e o que isso muda no prazo e no próximo mês.

Promessa possível:
> “No segunda-feira você sabe o que está pronto para executar; no fim da semana você sabe o que foi cumprido, por que não foi e o que muda no plano.”

Por que isso é defensável:
- Você já tem o loop LPS no data model, com regras de integridade mais rígidas que a maioria dos tools de cronograma.
- O diferencial não é “ter Gantt”; é medir a confiabilidade do plano e fechar com replanejamento.
- Foco fora de orçamento permite adoção em obra pequena e engenharia de planejamento; orçamento pode ser camada opcional.
- Domínio brasileiro (frentes, equipes, unidades, produção) é barreira prática contra tool genérica.

Evite:
- Clone do P6 (peso, complexidade, cliente errado).
- Ser só diário de obra (Raken já faz; sem plano, vira caderno).
- Ser só dashboard de avanço (o valor está no compromisso/replanejamento).
- Prometer PPC como KPI de gestão sem explicar limites (PPC por contagem pode ser gamed/ruidoso).

---

## 7. Recomendações priorizadas

1. **Definir o ritmo operacional antes de mais features.**
   - Diário: 10–15 min, registrar o dia e destravar o que está travado.
   - Semanal: 30 min, revisar avanço, causas, compromissos e comprometer a semana.
   - Mensal: revisão de replanejamento — PPC/causas, forecast, baseline, lookahead, frentes/recursos, comunicação.
   - Definir quem é o “last planner” (quem está mais perto do trabalho e tem autoridade para comprometer), quem planeja e quem decide mudar baseline.

2. **Tornar a tela “Hoje” a porta de captura de campo.**
   - Pré-preenchida com o plano do dia; captura rápida por atividade/frente/equipe/unidade; quantidade/unidade; foto/observação; offline.
   - Exceção em vez de planilha: “sem dado” não deve ser 0%; “não executa” deve ter motivo.
   - Se possível, entrada por foremão/equipe, não só pelo engenheiro. Comece com dois usuários (engenheiro + foremão) para testar adoção.

3. **Compromissos por equipe/frente e com quantidade.**
   - Permitir múltiplas frentes/equipes por atividade ou compromisso por frente/equipe; manter a regra de um voto por semana por unidade de compromisso.
   - PPC por contagem e por quantidade; mostrar quando a base é fraca (poucos compromissos, sem quantidade).
   - Medir “qualidade do compromisso”: prometeu pouco? foi parcial? foi cancelado? Isso é tão útil quanto PPC.

4. **Fechar o loop de replanejamento.**
   - Não cumprimento → motivo → sugestão de ação (datar, reduzir quantidade, trocar recurso, criar restrição) → aprovação → nova versão/forecast.
   - Mostrar impacto em prazo/folga/caminho crítico e no lookahead; não mover baseline silenciosamente.
   - Uma tela “o que muda no plano por causa do que não aconteceu” é mais valiosa que mais um gráfico.

5. **Formalizar o mensal como rolling wave.**
   - Revisão mensal com pauta fixa: PPC/causas, aderência ao baseline, forecast de término, carga por frente/equipe, riscos/restrições abertas, comunicação.
   - Produzir uma versão/forecast do próximo mês e manter o baseline original para comparação.
   - Usar rolling wave: detalhe curto, menos detalhe longo; não refazer todo o cronograma todo mês.

6. **Medir adoção e qualidade de dado, não só PPC.**
   - % de dias com atualização; % de atividades com relato corrente; % de compromissos avaliados; distribuição de causas; tempo para atualizar; quantas vezes o plano mudou e por quê.
   - PPC alto com entrada tarde/manual pode ser ilusão; PPC baixo com captura consistente é informação.

7. **Validar com piloto antes de ampliar.**
   - Uma obra, 4–6 semanas, 1–2 equipes; medir antes/depois: aderência ao plano, PPC, tempo de atualização, nº de reuniões, atrasos, previsão de término.
   - Teste o fluxo com o usuário real no campo, não só no escritório. Se a atualização diária não acontece, nenhuma feature resolve.

8. **Posicionamento comercial.**
   - Porta de entrada: RDO/diário + “Hoje” (baixo custo, uso diário).
   - Núcleo pago: lookahead, restrições, compromissos, PPC, replanejamento.
   - Orçamento/EVM como módulo opcional ou integração, não como promessa central.
   - Precificação por projeto/usuário ou por obra; validar com 5–10 construtoras/escritórios.

---

## 8. Riscos e o que não fazer

- **Não construir clone do P6 nem ERP de obra.** O mercado já tem soluções pesadas e integradas; seu espaço é o loop operacional diário/semanal com dados confiáveis.
- **Não tratar PPC como única métrica.** Ele mede cumprimento de compromissos, não qualidade do plano, produtividade ou causa raiz.
- **Não assumir que o campo atualiza.** A adoção é o produto. Se a captura depende de uma pessoa, o sistema é um diário centralizado, não um plano colaborativo.
- **Não mover baseline sem decisão.** Baseline é comparação; mover silenciosamente destrói o valor do histórico.
- **Não confiar em página de fornecedor como prova de profundidade.** Faça demo com dado real e peça o loop completo: compromisso → não cumprimento → motivo → replanejamento → impacto.

---

## 9. Fontes

- Outbuild, Lookahead Software: https://www.outbuild.com/construction-lookahead-software
- Touchplan, Lean Construction Planning: https://touchplan.io/digitize-lean-construction-planning/
- Lean Construction Institute, Last Planner System: https://leanconstruction.org/lean-topics/last-planner-system/
- Oracle, Primavera P6: https://www.oracle.com/construction-engineering/primavera-p6/
- Buildertrend, Construction Scheduling: https://buildertrend.com/project-management/schedule/
- Raken, Daily Reports: https://www.rakenapp.com/features/daily-reports
- Vobi: https://www.vobi.com.br/
- Brickup: https://brickup.app/
- Mais Controle, Planejamento de obras em 5 passos: https://maiscontroleerp.com.br/planejamento-de-obras-5-passos/
- PMI, Rolling Wave Approach: https://www.pmi.org/learning/library/rolling-wave-approach-project-management-10514
- Repositório: `docs/LOOKAHEAD-PPC.md`, `docs/DECISIONS.md`, `docs/PLANO-EXPANSAO-PLANEJAMENTO.md`, `drizzle/schema.ts`, `client/src/components/TelaHoje.tsx`.

**Ressalva:** dados de Vobi/Brickup/Mais Controle são divulgação das empresas (metas, clientes, escala). Não foram independentemente verificados. Recursos de P6/Buildertrend/Raken/Outbuild/Touchplan vêm das páginas públicas; escopos e preços mudam e podem não refletir a versão atual.