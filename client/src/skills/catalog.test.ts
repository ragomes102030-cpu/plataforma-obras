import { describe, expect, it } from "vitest";
import {
  SKILLS,
  TOTAL_CANONICAS,
  TOTAL_OFICINA,
  TOTAL_REGISTROS,
  TOTAL_SKILLS,
} from "./catalog";

describe("acervo de skills", () => {
  it("indexa as 105 skills únicas do acervo", () => {
    expect(SKILLS).toHaveLength(105);
    expect(TOTAL_SKILLS).toBe(105);
    expect(new Set(SKILLS.map((skill) => skill.slug)).size).toBe(105);
  });

  it("distingue canônicas, registros e a oficina", () => {
    expect(TOTAL_CANONICAS).toBe(23);
    expect(TOTAL_OFICINA).toBe(53);
    expect(TOTAL_REGISTROS).toBe(167);
    expect(SKILLS.filter((skill) => skill.canonica)).toHaveLength(23);
    expect(SKILLS.filter((skill) => skill.categoria === "oficina")).toHaveLength(53);
  });

  it("toda skill tem título, descrição, origem e fonte", () => {
    for (const skill of SKILLS) {
      expect(skill.title.length).toBeGreaterThan(0);
      expect(skill.descricao.length).toBeGreaterThan(0);
      expect(skill.origem.length).toBeGreaterThan(0);
      expect(skill.fonte.length).toBeGreaterThan(0);
      expect(skill.registros).toBeGreaterThan(0);
    }
  });
});
