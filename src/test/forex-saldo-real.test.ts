import { describe, expect, it } from "vitest";
import { aplicarDeposito, aplicarSaque, atualizarSaldoReal, defaultState, handleProfit, normalizeState } from "../lib/platform/engine";
import { aplicarForex, extrairForex } from "../lib/platform/bancas";

describe("saldo real e crédito Forex", () => {
  it("reduz o bônus segundo o percentual do saque sobre saldo com lucro", () => {
    const s = defaultState();
    aplicarDeposito(s, "ouro", 500);
    atualizarSaldoReal(s, 100);
    aplicarSaque(s, "ouro", 200);
    expect(s.forexSaldoReal).toBe(400);
    expect(s.assets.ouro.bonus.bonusAtual).toBeCloseTo(333.333333, 4);
    expect(s.assets.ouro.bonus.log.at(-1)?.proporcao).toBeCloseTo(1 / 3);
  });
  it("não saca valor superior ao saldo real nem altera o bônus", () => {
    const s = defaultState();
    aplicarDeposito(s, "ouro", 500);
    aplicarSaque(s, "ouro", 600);
    expect(s.forexSaldoReal).toBe(500);
    expect(s.assets.ouro.bonus.bonusAtual).toBe(500);
  });
  it("o saldo Forex é compartilhado entre bancas", () => {
    const s = defaultState();
    aplicarDeposito(s, "ouro", 500);
    atualizarSaldoReal(s, 100);
    const other = aplicarForex(defaultState(), extrairForex(s));
    expect(other.forexSaldoReal).toBe(600);
    expect(other.assets.ouro.bonus.bonusAtual).toBe(500);
  });
  it("Profit usa o valor real informado no saldo e consome crédito só depois do dinheiro real", () => {
    const s = defaultState();
    aplicarDeposito(s, "ouro", 100);
    handleProfit(s, "ouro", -120);
    expect(s.forexSaldoReal).toBe(0);
    expect(s.assets.ouro.bonus.bonusAtual).toBe(80);
  });
  it("trata valor positivo digitado no Profit como custo e debita saldo próprio e bônus", () => {
    const s = defaultState();
    s.assets.ouro.params.taxa = 0;
    aplicarDeposito(s, "ouro", 100);
    handleProfit(s, "ouro", 120);
    expect(s.forexSaldoReal).toBe(0);
    expect(s.assets.ouro.bonus.bonusAtual).toBe(80);
    expect(s.log.at(-1)?.cfdReal).toBe(-120);
    expect(s.log.at(-1)?.custoProprioDia).toBe(100);
    expect(s.log.at(-1)?.custoBonusDia).toBe(20);
  });
  it("repara o último registro legado quando o custo do Profit foi salvo como valor positivo", () => {
    const s = defaultState();
    s.assets.ouro.params.taxa = 0;
    aplicarDeposito(s, "ouro", 100);
    handleProfit(s, "ouro", -120);
    const evento = s.log.at(-1)!;

    // Simula o registro antigo: o campo positivo foi interpretado como lucro,
    // então os saldos permaneceram iguais aos snapshots anteriores.
    s.forexSaldoReal = evento.prevForexSaldoReal!;
    for (const key of ["nasdaq", "ouro", "saque2"] as const) {
      s.assets[key].bonus = structuredClone(evento.prevBonusTodos![key]);
    }
    s.cfdBalance = evento.prevCfdBalance! + 120;
    s.assets.ouro.attempt.cycleCost = -120;
    s.assets.ouro.attempt.custoProprioAcumulado = 0;
    evento.cfdReal = 120;
    evento.custoDia = -120;
    evento.custoProprioDia = 0;
    evento.custoBonusDia = 0;
    evento.custoCiclo = -120;
    evento.delta = 120;
    evento.saldoApos = s.cfdBalance;

    const corrigido = normalizeState(s);
    const registro = corrigido.log.at(-1)!;
    expect(corrigido.forexSaldoReal).toBe(0);
    expect(corrigido.assets.ouro.bonus.bonusAtual).toBe(80);
    expect(corrigido.assets.ouro.attempt.cycleCost).toBe(120);
    expect(registro.cfdReal).toBe(-120);
    expect(registro.custoProprioDia).toBe(100);
    expect(registro.custoBonusDia).toBe(20);
    expect(registro.reparadoCustoRegistrado).toBe(true);
    expect(registro.reparadoCustoPositivo).toBe(true);
  });

  it("reconstrói o rateio quando a perda CFD já está negativa, mas próprio e bônus ficaram zerados", () => {
    const s = defaultState();
    s.assets.ouro.params.taxa = 0;
    aplicarDeposito(s, "ouro", 100);
    handleProfit(s, "ouro", -120);
    const evento = s.log.at(-1)!;

    // Simula o registro que motivou a correção: perda de 120 gravada,
    // mas o rateio próprio/bônus e os saldos ainda não foram atualizados.
    s.forexSaldoReal = evento.prevForexSaldoReal!;
    for (const key of ["nasdaq", "ouro", "saque2"] as const) {
      s.assets[key].bonus = structuredClone(evento.prevBonusTodos![key]);
    }
    s.cfdBalance = evento.prevCfdBalance! + 120;
    s.assets.ouro.attempt.cycleCost = -120;
    s.assets.ouro.attempt.custoProprioAcumulado = 0;
    evento.custoProprioDia = 0;
    evento.custoBonusDia = 0;

    const corrigido = normalizeState(s);
    const registro = corrigido.log.at(-1)!;
    expect(corrigido.forexSaldoReal).toBe(0);
    expect(corrigido.assets.ouro.bonus.bonusAtual).toBe(80);
    expect(registro.cfdReal).toBe(-120);
    expect(registro.custoProprioDia).toBe(100);
    expect(registro.custoBonusDia).toBe(20);
    expect(registro.reparadoCustoRegistrado).toBe(true);
  });

});