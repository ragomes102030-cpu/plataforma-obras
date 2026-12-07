import { useIsFetching } from "@tanstack/react-query";

type ConsultaDaObra = {
  invalidate: (input: { projectId: number }) => Promise<unknown>;
};

type LeiturasDoPlanejamento = {
  planning: {
    list: ConsultaDaObra;
    grade: ConsultaDaObra;
    compararComBaseline: ConsultaDaObra;
    lookahead: ConsultaDaObra;
    validateEngineeringCoherence: ConsultaDaObra;
    readiness: ConsultaDaObra;
    evm: ConsultaDaObra;
  };
  production: { entries: ConsultaDaObra };
  projects: { wbs: ConsultaDaObra };
  eap: { validateWbsStructure: ConsultaDaObra; eapArquimedesReview: ConsultaDaObra; eapDictionaryStandard: ConsultaDaObra };
  agent: { snapshot: ConsultaDaObra; agentPlanVersions: ConsultaDaObra };
};

/** Uma alteração versionada precisa atualizar o fluxo global e as abas abertas, incluindo produção, prontidão e valor ganho, que derivam do plano. */
export async function revalidarPlanejamentoDaObra(utils: LeiturasDoPlanejamento, projectId: number) {
  const input = { projectId };
  await Promise.all([
    utils.planning.list.invalidate(input),
    utils.planning.grade.invalidate(input),
    utils.planning.compararComBaseline.invalidate(input),
    utils.planning.lookahead.invalidate(input),
    utils.planning.validateEngineeringCoherence.invalidate(input),
    utils.planning.readiness.invalidate(input),
    utils.planning.evm.invalidate(input),
    utils.production.entries.invalidate(input),
    utils.projects.wbs.invalidate(input),
    utils.eap.validateWbsStructure.invalidate(input),
    utils.eap.eapArquimedesReview.invalidate(input),
    utils.eap.eapDictionaryStandard.invalidate(input),
    utils.agent.snapshot.invalidate(input),
    utils.agent.agentPlanVersions.invalidate(input),
  ]);
}

/**
 * Verdadeiro enquanto alguma leitura está sendo buscada de novo. Depois de
 * salvar, as invalidações disparam novas buscas; enquanto elas não voltam,
 * a tela ainda está sincronizando e não deve parecer pronta.
 */
export function usarSincronizacaoPlanejamento() {
  return useIsFetching() > 0;
}
