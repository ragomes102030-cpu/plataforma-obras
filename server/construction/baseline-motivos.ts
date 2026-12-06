import { and, desc, eq } from "drizzle-orm";
import { projectAuditEvents, scheduleBaselines } from "../../drizzle/schema";
import { getDb } from "../db";

/**
 * Baseline da obra com o motivo da captura (Fase D #7).
 *
 * O motivo é campo próprio da baseline na tela de Baseline — não vai embutido
 * no nome. Baselines capturadas antes desse registro existir ficam com
 * `motivo: null`.
 */
export type BaselineComMotivo = typeof scheduleBaselines.$inferSelect & {
  motivo: string | null;
};

/**
 * Lista as baselines da obra com o motivo de cada captura.
 *
 * O motivo é lido do evento `schedule_baseline_captured` em
 * `projectAuditEvents` — o mesmo padrão de `listPlanVersionDetails`, que lê o
 * motivo da criação da versão do evento `plan_version_created`. O evento mais
 * recente de cada baseline manda.
 */
export async function listarBaselinesComMotivo(
  projectId: number,
): Promise<BaselineComMotivo[]> {
  const db = await getDb();
  if (!db) {
    throw new Error("Banco local indisponível; DATABASE_URL não configurada ou conexão não criada.");
  }
  const [baselines, eventos] = await Promise.all([
    db
      .select()
      .from(scheduleBaselines)
      .where(eq(scheduleBaselines.projectId, projectId))
      .orderBy(desc(scheduleBaselines.createdAt)),
    db
      .select({ payload: projectAuditEvents.payload })
      .from(projectAuditEvents)
      .where(
        and(
          eq(projectAuditEvents.projectId, projectId),
          eq(projectAuditEvents.action, "schedule_baseline_captured"),
        ),
      )
      .orderBy(desc(projectAuditEvents.id)),
  ]);
  const motivoPorBaseline = new Map<number, string>();
  for (const evento of eventos) {
    const payload = evento.payload as Record<string, unknown> | null;
    const baselineId = Number(payload?.baselineId);
    if (!Number.isSafeInteger(baselineId) || motivoPorBaseline.has(baselineId)) continue;
    const motivo = typeof payload?.motivo === "string" ? payload.motivo.trim() : "";
    if (motivo) motivoPorBaseline.set(baselineId, motivo);
  }
  return baselines.map(baseline => ({
    ...baseline,
    motivo: motivoPorBaseline.get(baseline.id) ?? null,
  }));
}
