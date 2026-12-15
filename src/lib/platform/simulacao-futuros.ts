export const TICKS_FUTUROS = { MGC: 0.1, MNQ: 0.25 } as const;
export function precosFuturos(entrada: number, alvo: number, stop: number, tick: number, compra: boolean) {
  if (![entrada, alvo, stop, tick].every(Number.isFinite) || entrada <= 0 || tick <= 0 || alvo < 0 || stop < 0 || !Number.isInteger(alvo) || !Number.isInteger(stop)) return null;
  const unidades = entrada / tick;
  if (Math.abs(unidades - Math.round(unidades)) > 0.000001) return null;
  const sinal = compra ? 1 : -1;
  const resultado = { alvo: Number(((Math.round(unidades) + sinal * alvo) * tick).toFixed(8)), stop: Number(((Math.round(unidades) - sinal * stop) * tick).toFixed(8)) };
  return resultado.alvo > 0 && resultado.stop > 0 ? resultado : null;
}
export type AtivoCfd = "XAUUSD" | "NASDAQ";
export interface EntradaCfd { ativo: AtivoCfd; direcao: "compra" | "venda"; entrada: number; lotes: number; alvo: number; stop: number; spread: number; saldoProprio: number; bonus: number; alavancagem: number; stopoutPct: number; }
export interface ResultadoCfd { margem: number; capitalOperacional: number; patrimonioInicial: number; margemLivre: number; nivelMargem: number; ganhoAlvo: number; perdaStop: number; prejuizoStopOut: number; precoAlvo: number; precoStop: number; precoStopOut: number | null; distanciaStopStopOut: number | null; valorPorPonto: number; }
export function calcularCfd(v: EntradaCfd): ResultadoCfd | null {
  const nums = [v.entrada,v.lotes,v.alvo,v.stop,v.spread,v.saldoProprio,v.bonus,v.alavancagem,v.stopoutPct];
  if (!nums.every(Number.isFinite) || v.entrada <= 0 || v.lotes <= 0 || v.alvo <= 0 || v.stop <= 0 || v.spread < 0 || v.saldoProprio < 0 || v.bonus < 0 || v.alavancagem <= 0 || v.stopoutPct < 0 || v.stopoutPct > 100 || v.saldoProprio + v.bonus <= 0) return null;
  // Premissas: XAUUSD = 100 oz/lote; Nasdaq CFD = US$1 por ponto/lote.
  const unidadeContrato = v.ativo === "XAUUSD" ? 100 : 1;
  const valorPorPonto = unidadeContrato * v.lotes;
  const margem = v.entrada * unidadeContrato * v.lotes / v.alavancagem;
  const custoSpread = v.spread * unidadeContrato * v.lotes;
  const capitalOperacional = v.saldoProprio + v.bonus;
  const nivelMargem = capitalOperacional / margem * 100;
  const patrimonioStopOut = margem * v.stopoutPct / 100;
  const perdaAteStopOut = capitalOperacional - patrimonioStopOut;
  const capacidadePerdaPreco = perdaAteStopOut - custoSpread;
  const distanciaStopOut = capacidadePerdaPreco <= 0 ? 0 : capacidadePerdaPreco / valorPorPonto;
  const precoStopOut = v.direcao === "compra" ? v.entrada - distanciaStopOut : v.entrada + distanciaStopOut;
  return {
    margem, capitalOperacional, patrimonioInicial: capitalOperacional, margemLivre: capitalOperacional - margem, nivelMargem,
    ganhoAlvo: Math.abs(v.alvo - v.entrada) * valorPorPonto - custoSpread, perdaStop: Math.abs(v.stop - v.entrada) * valorPorPonto + custoSpread, prejuizoStopOut: Math.max(0, perdaAteStopOut),
    precoAlvo: v.alvo, precoStop: v.stop, precoStopOut: precoStopOut > 0 ? precoStopOut : null,
    distanciaStopStopOut: precoStopOut > 0 ? Math.abs(v.stop - precoStopOut) : null, valorPorPonto,
  };
}
