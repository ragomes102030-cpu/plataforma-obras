import { describe, expect, it } from "vitest";
import {
  SKILLS,
  TOTAL_CANONICAS,
  TOTAL_OFICINA,
  TOTAL_REGISTROS,
  TOTAL_SKILLS,
} from "./catalog";

describe("acervo de skills", () => {
  it("indexa as 52 skills de engenharia do acervo", () => {
    expect(SKILLS).toHaveLength(52);
    expect(TOTAL_SKILLS).toBe(52);
    expect(new Set(SKILLS.map((skill) => skill.slug)).size).toBe(52);
  });

  it("distingue canônicas e registros", () => {
    expect(TOTAL_CANONICAS).toBe(23);
    expect(TOTAL_OFICINA).toBe(0);
    expect(TOTAL_REGISTROS).toBe(114);
    expect(SKILLS.filter((skill) => skill.canonica)).toHaveLength(23);
    expect(SKILLS.filter((skill) => skill.categoria === "oficina")).toHaveLength(0);
  });

  it("descrições e gatilhos ficam em português", () => {
    const prefixosEnglish = [
      "Use when", "Use this", "Builds", "Plans", "Audits", "Tracks", "Generates",
      "Performs", "Processes", "Produces", "Calculates", "Analyzes", "Designs",
      "Implements", "Rules", "Route", "Excel", "Scrape", "Freezes", "Validates",
      "Forecasts", "Creates", "Organizes", "Diagnoses", "Estimates",
    ];
    for (const skill of SKILLS) {
      expect(prefixosEnglish.some((prefixo) => skill.descricao.trim().startsWith(prefixo))).toBe(false);
      expect(skill.quandoUsar.every((item) => !prefixosEnglish.some((prefixo) => item.trim().startsWith(prefixo)))).toBe(true);
    }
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
