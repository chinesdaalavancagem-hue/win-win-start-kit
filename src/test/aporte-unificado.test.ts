import { describe, expect, it } from "vitest";
import { aporteMinimoComBonus, calcAporteFracionado, calcCaixaCiclo, computeAssetCalcs, defaultState } from "@/lib/platform/engine";

describe("mesma conta de aporte no card e no caixa", () => {
  it.each([
    { falta: 100, pct: 100, teto: 100, esperado: 50 },
    { falta: 100, pct: 50, teto: 10, esperado: 90 },
    { falta: 100, pct: 50, teto: 0, esperado: 100 },
    { falta: 0, pct: 100, teto: 100, esperado: 0 },
    { falta: 200, pct: 100, teto: 20, esperado: 180 },
  ])("cobre $falta com $pct% e teto $teto", ({ falta, pct, teto, esperado }) => {
    const proprio = aporteMinimoComBonus(falta, pct, teto);
    expect(proprio).toBeCloseTo(esperado);
    expect(proprio + Math.min(proprio * pct / 100, teto)).toBeGreaterThanOrEqual(falta - 0.00001);
  });
  it("usa a mesma fórmula no plano fracionado", () => {
    const r = calcAporteFracionado({ margem: 0, stopoutPct: 50, custoDia: 100, bonusPct: 50, bonusCap: 10, bancaIntegral: 100 });
    expect(r.proprio).toBe(aporteMinimoComBonus(100, 50, 10));
  });

  it("calcula o tudo-ou-nada com Stop Out de 10% e bônus de 150%", () => {
    const margem = 96.2;
    const perda = 278.72;
    const r = calcAporteFracionado({ margem, stopoutPct: 10, custoDia: perda, bonusPct: 150, bonusCap: 1000, bancaIntegral: 0 });
    expect(r.total).toBeCloseTo(288.34, 2);
    expect(r.proprio).toBeCloseTo(115.336, 3);
    expect(r.bonus).toBeCloseTo(173.004, 3);
    expect(r.proprio + r.bonus).toBeCloseTo(perda + margem * 0.1, 2);
  });

  it("usa a mesma cobertura corrigida no card do ciclo", () => {
    const a = defaultState().assets.ouro;
    a.days = [{ mnq: 1, lotes: 1, meta: 100 }];
    a.params.marginPerLot = 96.2;
    a.params.stopoutPct = 10;
    a.params.taxa = 0;
    a.bonus.bonusCap = 1000;
    const calcs = computeAssetCalcs(a, "ouro").map(c => ({ ...c, custoSePassar: 278.72 }));
    const plano = calcCaixaCiclo(a, "ouro", 150, undefined, calcs);
    expect(plano.dias[0]?.necessario).toBeCloseTo(288.34, 2);
    expect(plano.dias[0]?.deposito).toBeCloseTo(115.336, 3);
    expect(plano.dias[0]?.bonusGanho).toBeCloseTo(173.004, 3);
  });

  it("preserva o bônus nos dias de avaliação e volta a considerá-lo na financiada", async () => {
    const { projetarAportesFuturos } = await import("@/lib/platform/engine");
    const base = {
      necessidades: [1000, 1600], perdas: [200, 200], indiceAtual: 0,
      saldoReal: 300, bonusAtual: 500, bonusPct: 100, bonusCapRestante: 3000,
      preservarBonusNaAvaliacao: true, diasAvaliacao: 1,
    };
    const [avaliacao, financiada] = projetarAportesFuturos(base);
    if (!avaliacao || !financiada) throw new Error("Projeção deve conter os dois dias");
    expect(avaliacao.deposito).toBe(700);
    expect(avaliacao.bonusGanho).toBe(0);
    // Após a perda de avaliação, os US$ 500 de bônus continuam intactos.
    expect(financiada.bonusAntes).toBe(500);
    // Na financiada, o bônus passa a compor a cobertura e o depósito recebe bônus.
    expect(financiada.deposito).toBe(150);
    expect(financiada.bonusGanho).toBe(150);
  });


  it("calcula o menor aporte único para atravessar todos os dias sem novos depósitos", async () => {
    const { calcAporteUnicoCiclo } = await import("@/lib/platform/engine");
    const a = defaultState().assets.ouro;
    a.days = [{mnq:1,lotes:0,meta:100},{mnq:1,lotes:0,meta:100}];
    a.params.marginPerLot = 0;
    a.params.stopoutPct = 0;
    a.bonus.bonusCap = 0;
    const r = calcAporteUnicoCiclo(a, "ouro", 0, undefined, {
      necessidades:[100,100], perdas:[60,60],
    });
    expect(r.depositoInicial).toBe(160);
    expect(r.dias[0]?.proprioDepois).toBe(100);
    expect(r.dias[1]?.proprioDepois).toBe(40);
  });

  it("considera o bônus único, o teto e o bloqueio durante a avaliação", async () => {
    const { calcAporteUnicoCiclo } = await import("@/lib/platform/engine");
    const a = defaultState().assets.ouro;
    a.days = [{mnq:1,lotes:0,meta:100},{mnq:1,lotes:0,meta:100}];
    a.params.marginPerLot = 0;
    a.params.stopoutPct = 0;
    a.bonus.bonusCap = 100;
    a.bonusSomenteFinanciada = true;
    a.avaliacaoPorMesa = {[a.mesaFuturos ?? "tradefive"]:1};
    const r = calcAporteUnicoCiclo(a, "ouro", 100, undefined, {
      necessidades:[100,100], perdas:[50,100],
    });
    expect(r.depositoInicial).toBe(100);
    expect(r.bonusGanho).toBe(100);
    expect(r.dias[0]?.perdaBonus).toBe(0);
    expect(r.dias[1]?.perdaBonus).toBe(50);
  });

  it("não concede bônus a aporte único feito no meio da avaliação quando a preservação está ativa", async () => {
    const { calcAporteUnicoCiclo } = await import("@/lib/platform/engine");
    const a = defaultState().assets.ouro;
    a.days = [{mnq:1,lotes:0,meta:100},{mnq:1,lotes:0,meta:100}];
    a.params.marginPerLot = 0;
    a.params.stopoutPct = 0;
    a.bonus.bonusCap = 100;
    a.bonusSomenteFinanciada = true;
    a.avaliacaoPorMesa = {[a.mesaFuturos ?? "tradefive"]:2};
    const r = calcAporteUnicoCiclo(a, "ouro", 100, undefined, {
      necessidades:[100,100], perdas:[0,0],
    }, 1);
    expect(r.depositoInicial).toBe(100);
    expect(r.bonusGanho).toBe(0);
  });

  it("nunca projeta depósito negativo no ciclo com saldo inicial zero", () => {
    const a = defaultState().assets.ouro;
    const plano = calcCaixaCiclo(a, "ouro", 100);
    expect(plano.dias.every(d => d.deposito >= 0 && d.bonusGanho >= 0)).toBe(true);
  });
  it("interpreta teto de bônus zerado como ausência de bônus, sem criar crédito ilimitado", () => {
    const r = calcAporteFracionado({ margem: 0, stopoutPct: 50, custoDia: 100, bonusPct: 100, bonusCap: 0, bancaIntegral: 100 });
    expect(r.proprio).toBe(100);
    expect(r.bonus).toBe(0);
    const a = defaultState().assets.ouro;
    a.bonus.bonusCap = 0;
    const plano = calcCaixaCiclo(a, "ouro", 100);
    expect(plano.bonusTotal).toBe(0);
    expect(plano.dias.every(d => d.bonusGanho === 0)).toBe(true);
  });
});