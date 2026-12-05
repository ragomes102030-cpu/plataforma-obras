import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, users } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * O PRIMEIRO AJUSTE NO CALENDÁRIO NÃO PODE APAGAR OS FERIADOS.
 *
 * Enquanto a obra não tem calendário próprio, o motor usa o PADRÃO brasileiro
 * (feriados calculados por ano). Na primeira vez que o engenheiro mexia num dia
 * útil, a linha do calendário era criada e o padrão deixava de valer: os
 * feriados saíam da conta e o término do plano andava para trás sem aviso —
 * foi o que apareceu na prova ao vivo da obra 42 ("16 exceções" → "0").
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("calendário da obra", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "calendario", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "CAL-1", name: "Loja", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2027-02-01T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "calendario", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("sem calendário próprio, a obra usa o padrão brasileiro com os feriados do ano", async () => {
    const calendario = await caller.planning.getCalendar({ projectId });
    expect(calendario.origem).not.toBe("obra");
    expect(calendario.ano).toBe(2027);
    expect(calendario.exceptions.length).toBeGreaterThan(0);
    expect(calendario.weekPattern.workingWeekdays).toEqual([1, 2, 3, 4, 5]);
  });

  it("o primeiro ajuste de dias úteis grava os feriados em vez de perdê-los", async () => {
    const antes = await caller.planning.getCalendar({ projectId });

    const salvo = await caller.planning.saveCalendar({
      projectId, name: "Calendário da obra", workingWeekdays: [1, 2, 3, 4, 5, 6],
    });
    expect(salvo.criado).toBe(true);

    const depois = await caller.planning.getCalendar({ projectId });
    expect(depois.origem).toBe("obra");
    expect(depois.weekPattern.workingWeekdays).toEqual([1, 2, 3, 4, 5, 6]);
    // O ponto do teste: os feriados do padrão continuam valendo.
    expect(depois.exceptions.map(item => item.date).sort()).toEqual(
      antes.exceptions.map(item => item.date).sort()
    );

    // E voltam a ser editáveis: remove-se um e os demais ficam.
    const alvo = antes.exceptions[0]!.date;
    await caller.planning.removeCalendarException({ projectId, date: alvo });
    const final = await caller.planning.getCalendar({ projectId });
    expect(final.exceptions.some(item => item.date === alvo)).toBe(false);
    expect(final.exceptions.length).toBe(antes.exceptions.length - 1);
  });

  it("registrar exceção depois do ajuste não apaga as outras", async () => {
    await caller.planning.saveCalendar({ projectId, name: "Calendário da obra", workingWeekdays: [1, 2, 3, 4, 5] });
    const antes = await caller.planning.getCalendar({ projectId });

    await caller.planning.addCalendarException({
      projectId, date: "2027-07-04", type: "facultative", name: "Feriado local",
    });
    const depois = await caller.planning.getCalendar({ projectId });
    expect(depois.exceptions).toHaveLength(antes.exceptions.length + 1);
    expect(depois.exceptions.find(item => item.date === "2027-07-04")?.name).toBe("Feriado local");
  });
});
