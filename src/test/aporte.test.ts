import { describe, it, expect } from "vitest";
import { calcAporteFracionado } from "@/lib/platform/engine";

describe("aporte fracionado", () => {
  it("considera a margem de abertura e o nível de Stop Out após a perda", () => {
    const r = calcAporteFracionado({ margem: 500, stopoutPct: 20, custoDia: 400, bonusPct: 100, bonusCap: 3000, bancaIntegral: 1200 });
    // 500 de margem × 20% de Stop Out + 400 de perda = 500.
    expect(r.total).toBe(500);
    expect(r.proprio).toBe(250);
    expect(r.bonus).toBe(250);
    expect(r.economia).toBe(950);
  });
  it("respeita o teto do bônus", () => {
    const r = calcAporteFracionado({ margem: 1000, stopoutPct: 0, custoDia: 0, bonusPct: 100, bonusCap: 200, bancaIntegral: 0 });
    expect(r.proprio).toBe(800);
    expect(r.bonus).toBe(200);
  });
});
