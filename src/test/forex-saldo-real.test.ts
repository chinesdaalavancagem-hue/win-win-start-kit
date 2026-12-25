import { describe, expect, it } from "vitest";
import { aplicarDeposito, aplicarSaque, atualizarSaldoReal, ajustarLotesParaLucro, custosReaisCiclo, defaultState, handleProfit, normalizeState } from "../lib/platform/engine";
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


  it("não aumenta saldo próprio ao registrar perda CFD com saldo e bônus zerados", () => {
    const s = defaultState();
    s.assets.ouro.params.taxa = 0;
    s.forexSaldoReal = 0;
    s.assets.ouro.bonus.deposito = 0;
    s.assets.ouro.bonus.bonusAtual = 0;
    handleProfit(s, "ouro", 75);
    expect(s.forexSaldoReal).toBe(0);
    expect(s.assets.ouro.bonus.deposito).toBe(0);
    expect(s.assets.ouro.bonus.bonusAtual).toBe(0);
    expect(s.log.at(-1)?.custoProprioDia).toBe(0);
    expect(s.log.at(-1)?.custoBonusDia).toBe(0);
  });
  it("reduz o saldo próprio pelo custo CFD quando há dinheiro disponível", () => {
    const s = defaultState();
    s.assets.ouro.params.taxa = 0;
    aplicarDeposito(s, "ouro", 200);
    handleProfit(s, "ouro", 75);
    expect(s.forexSaldoReal).toBe(125);
    expect(s.assets.ouro.bonus.bonusAtual).toBe(200);
    expect(s.assets.ouro.bonus.deposito).toBe(125);
  });
  it("consome primeiro o saldo próprio e depois o bônus ao registrar Profit", () => {
    const s = defaultState();
    s.assets.ouro.params.taxa = 0;
    s.assets.ouro.bonus.percentual = 150;
    aplicarDeposito(s, "ouro", 71);
    expect(s.forexSaldoReal).toBe(71);
    expect(s.assets.ouro.bonus.bonusAtual).toBeCloseTo(106.5, 2);

    handleProfit(s, "ouro", -172.16);

    expect(s.forexSaldoReal).toBe(0);
    expect(s.assets.ouro.bonus.bonusAtual).toBeCloseTo(5.34, 2);
    expect(s.log.at(-1)?.custoProprioDia).toBe(71);
    expect(s.log.at(-1)?.custoBonusDia).toBeCloseTo(101.16, 2);
  });

  it("recalcula os lotes dos dias seguintes após Profit considerando taxa e perda CFD integral", () => {
    const s = defaultState();
    const a = s.assets.nasdaq;
    a.params.hfm = 1;
    a.params.taxa = 100;
    a.params.lucroDesejado = 100;
    a.params.spreadPontosCfd = 0;

    const planoInicial = ajustarLotesParaLucro(a, "nasdaq", 100);
    expect(planoInicial.erro).toBeUndefined();
    a.days = planoInicial.dias;
    const loteD2Antes = a.days[1]!.lotes;

    // Sem saldo próprio: a perda continua sendo dívida integral da estratégia.
    handleProfit(s, "nasdaq", 100);

    expect(s.log.at(-1)?.cfdReal).toBe(-100);
    const custos = custosReaisCiclo(s.log, "nasdaq");
    expect(custos[0]).toBe(200); // US$ 100 de perda CFD + US$ 100 de taxa
    const registroAntigo = { ...s.log.at(-1)!, cfdReal: 100 };
    expect(custosReaisCiclo([registroAntigo], "nasdaq")[0]).toBe(200); // Compatibilidade com histórico antigo
    expect(a.attempt.currentDayIndex).toBe(1);
    expect(a.days[1]!.lotes).toBeGreaterThan(loteD2Antes);
    expect(a.days[1]!.lotes).toBeCloseTo(6, 2);
  });


  it("registra slippage do Profit como diferença entre os módulos real e teórico", () => {
    const s = defaultState();
    const a = s.assets.ouro;
    a.params.taxa = 0;
    // Captura o custo teórico antes de liquidar com custo real diferente.
    const { calculosDoEstado } = require("../lib/platform/engine") as typeof import("../lib/platform/engine");
    const teorico = Math.abs(calculosDoEstado(s, "ouro")[0]!.custoSePassar);
    const real = teorico + 0.64;
    handleProfit(s, "ouro", real);
    expect(s.log.at(-1)?.spread).toBeCloseTo(0.64, 2);
  });

  it("limpar histórico zera barras, progresso e acumuladores sem apagar o caixa Forex", async () => {
    const { limparHistorico } = await import("../lib/platform/engine");
    const s = defaultState();
    s.log.push({ id: 1, ts: 1, asset: "ouro", day: 1, tipo: "profit", delta: 1, saldoApos: 1 });
    s.counts = { aprovadas: 2, reprovadas: 1 };
    s.totalGasto = 45;
    s.forexSaldoReal = 300;
    s.assets.ouro.attempt = {
      currentDayIndex: 2, cycleCost: 80, custoProprioAcumulado: 50,
      resultadosMesaEod: { "0": 800, "1": 900 },
    };
    s.assets.nasdaq.attempt.resultadosMesaEod = { "0": 500 };
    s.assets.saque2.attempt.resultadosMesaEod = { "0": 200 };
    limparHistorico(s);
    expect(s.log).toHaveLength(0);
    expect(s.counts).toEqual({ aprovadas: 0, reprovadas: 0 });
    expect(s.totalGasto).toBe(0);
    for (const key of ["ouro", "nasdaq", "saque2"] as const) {
      expect(s.assets[key].attempt).toEqual({ currentDayIndex: 0, cycleCost: 0, custoProprioAcumulado: 0 });
    }
    expect(s.forexSaldoReal).toBe(300);
  });

});