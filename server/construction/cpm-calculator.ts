import { calculateCpm, type ScheduleResult } from "../../shared/cpm";
import type {
  ScheduleEvidenceActivity,
  ScheduleEvidenceDependency,
} from "./domain-types";
import { validateDependencies } from "./dependency-validator";
import type { ValidationIssue } from "./eap-validator";

export type DeterministicCpmResult = {
  valid: boolean;
  schedule: ScheduleResult | null;
  issues: ValidationIssue[];
  /** Verdadeiro quando alguma atividade ficou com folga total negativa. */
  infeasible: boolean;
};

export function calculateDeterministicCpm(
  activities: ScheduleEvidenceActivity[],
  dependencies: ScheduleEvidenceDependency[],
  opcoes?: {
    /**
     * Como chamar uma atividade na mensagem de aviso. O motor trabalha com ids;
     * quem lê é o engenheiro, e "predecessora 1" não se acha na tela — "1.1" sim.
     */
    rotular?: (id: string) => string;
  }
): DeterministicCpmResult {
  if (activities.length === 0) {
    return {
      valid: false,
      schedule: null,
      infeasible: false,
      issues: [{
        code: "cpm_empty_network",
        severity: "error",
        message: "Não é possível calcular o CPM sem atividades operacionais.",
      }],
    };
  }

  const validation = validateDependencies(activities, dependencies);
  if (!validation.valid) {
    return { valid: false, schedule: null, issues: validation.issues, infeasible: false };
  }

  try {
    const schedule = calculateCpm(
      activities.map(activity => ({
        id: String(activity.id),
        // Marco entra na rede com duração 0 (fim = início).
        duration: activity.isMilestone ? 0 : activity.durationDays,
        isMilestone: activity.isMilestone,
        startOffsetDay: activity.startOffsetDay ?? undefined,
        mustStartOn: activity.mustStartOnDay ?? undefined,
        finishNoLaterThan: activity.finishNoLaterThanDay ?? undefined,
      })),
      dependencies.map(dependency => ({
        predecessorId: String(dependency.predecessorId),
        successorId: String(dependency.successorId),
        type: dependency.type,
        lag: dependency.lag,
      }))
    );
    const infeasible = schedule.activities.filter(activity => activity.infeasible);
    const issues: ValidationIssue[] = infeasible.map(activity => ({
      code: "cpm_constraint_conflict",
      severity: "warning" as const,
      entityRef: activity.id,
      message: `Folga total negativa (${activity.totalFloat} dias): as restrições desta atividade são incompatíveis com a rede.`,
    }));
    /**
     * Início obrigatório que a rede não sustenta.
     *
     * A data declarada foi RESPEITADA (é o que o planejador pediu) e a
     * contradição é devolvida em vez de escondida. Sem este aviso o cronograma
     * mostrava a atividade começando antes de a predecessora terminar, e quem
     * olhasse de fora concluiria que a rede está furada sem saber por quê.
     */
    for (const violacao of schedule.constraintViolations) {
      const rotulo = opcoes?.rotular ?? ((id: string) => id);
      const quem = violacao.predecessoras.length
        ? `Predecessora(s) que só liberam depois: ${violacao.predecessoras.map(rotulo).join(", ")}.`
        : "Nenhuma predecessora libera depois: a data foi fixada antes do início da obra.";
      issues.push({
        code: "cpm_must_start_violates_logic",
        severity: "warning" as const,
        entityRef: violacao.id,
        message:
          `Início obrigatório respeitado, mas a rede não o sustenta: a atividade começa no dia útil ${violacao.declarado} ` +
          `e a sequência só a liberaria no dia ${violacao.redeStart} (${violacao.diasDeConflito} dia(s) de conflito). ${quem} ` +
          `Ou a data está errada, ou a predecessora precisa terminar antes — o cronograma não escolhe por você.`,
      });
    }
    return { valid: true, schedule, issues, infeasible: infeasible.length > 0 };
  } catch (error) {
    return {
      valid: false,
      schedule: null,
      infeasible: false,
      issues: [
        {
          code: "cpm_calculation_failed",
          severity: "error",
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}
