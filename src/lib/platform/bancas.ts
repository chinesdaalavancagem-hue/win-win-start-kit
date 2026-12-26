import { normalizarCarteira, type Carteira } from "./carteira";
import { type MesaPersonalizada, idMesaPersonalizada, normalizarMesasPersonalizadas } from "./mesas-personalizadas";
import { type State, type AssetKey, type Bonus, type MesaFuturos, defaultState, selecionarMesaGold, prepararMesaVest, prepararMesaPersonalizada, historicoTotals, isValidState, normalizeState, sincronizarParametros, podeDesfazerUltimaOperacao, tipoLabel } from "./engine";
import { challengeAccountSchema, type ChallengeAccount } from "../prop-firms";
import { mesclarPresets, type PresetStore } from "./presets";

export type BancaAtivo = "nasdaq" | "ouro";
export interface Banca { id: string; nome: string; criadaEm: number; state: State; taxaCompra?: number; mesa?: MesaFuturos; ativo?: BancaAtivo; officialAcceptedAt?: string; challengeAccount?: ChallengeAccount; contaMesa?: string | undefined; contaMesaNome?: string | undefined }
export interface ForexCompartilhado { corretora?: State["corretora"]; cfdBalance: number; forexSaldoReal?: number | undefined; bonus: Record<AssetKey, Bonus> }
export interface BancasDoc { presets?: PresetStore; carteira?: Carteira; contasArquivadas?: unknown[]; mesasPersonalizadas?: MesaPersonalizada[]; bancasVersion: 1; activeId: string; bancas: Banca[]; mesaAtiva?: MesaFuturos; activeIdsMesa?: Partial<Record<MesaFuturos, string>>; forex?: ForexCompartilhado }

export function extrairForex(state: State): ForexCompartilhado {
  return { ...(state.corretora ? { corretora: structuredClone(state.corretora) } : {}), cfdBalance: state.cfdBalance, forexSaldoReal: state.forexSaldoReal, bonus: {
    nasdaq: structuredClone(state.assets.nasdaq.bonus),
    ouro: structuredClone(state.assets.ouro.bonus),
    saque2: structuredClone(state.assets.saque2.bonus),
  } };
}
export function aplicarForex(state: State, forex: ForexCompartilhado): State {
  const next = structuredClone(state);
  next.corretora = forex.corretora ? structuredClone(forex.corretora) : undefined;
  next.cfdBalance = forex.cfdBalance;
  next.forexSaldoReal = Number.isFinite(forex.forexSaldoReal) ? forex.forexSaldoReal : Object.values(forex.bonus).reduce((t, b) => t + Math.max(0, b.deposito || 0), 0);
  for (const key of ["nasdaq", "ouro", "saque2"] as AssetKey[]) {
    next.assets[key].bonus = structuredClone(forex.bonus[key]);
    next.assets[key].params.saldoInicial = forex.bonus[key].deposito + forex.bonus[key].bonusAtual;
  }
  sincronizarParametros(next);
  return next;
}
/** Comparação sem depender da ordem das propriedades recebidas do JSON. */
function serializarEstavel(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(serializarEstavel).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((key) => `${JSON.stringify(key)}:${serializarEstavel(obj[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
/** A última operação só pode reverter o Forex quando seu snapshot ainda coincide com o compartilhado. */
export function podeDesfazerBanca(doc: BancasDoc, banca: Banca): boolean {
  return podeDesfazerUltimaOperacao(banca.state) &&
    serializarEstavel(extrairForex(banca.state)) === serializarEstavel(forexDoDocumento(doc));
}

export function forexDoDocumento(doc: BancasDoc): ForexCompartilhado {
  if (doc.forex && Number.isFinite(doc.forex.cfdBalance) && ["nasdaq", "ouro", "saque2"].every((k) => doc.forex?.bonus?.[k as AssetKey])) return doc.forex;
  const ordered = [...doc.bancas].sort((a, b) => {
    const last = (x: Banca) => Math.max(x.criadaEm, ...x.state.log.map((e) => e.ts || 0), ...Object.values(x.state.assets).flatMap((asset) => asset.bonus.log.map((e) => e.ts || 0)));
    return last(b) - last(a);
  });
  return extrairForex(ordered[0]?.state ?? defaultState());
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export function novaBanca(nome: string, state: State = defaultState()): Banca {
  return { id: newId(), nome: nome.trim() || "Banca", criadaEm: Date.now(), state };
}

/** Aceita o formato antigo (um único estado) e o novo (várias bancas). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseBancas(raw: string | null): BancasDoc {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let p: any = null;
  try { p = raw ? JSON.parse(raw) : null; } catch { p = null; }
  if (p && Array.isArray(p.bancas) && (p.bancas.length || p.bancasVersion === 1)) {
    const mesasPersonalizadas = normalizarMesasPersonalizadas(p.mesasPersonalizadas);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const vestLegada = (b: any) => (b.mesa === "vest" || b.state?.assets?.ouro?.mesaFuturos === "vest") && b.state?.assets?.ouro?.vestVersion !== 1;
    const bancas: Banca[] = p.bancas.filter((b: any) => b.mesa !== "ylos" && !vestLegada(b)).map((b: any, i: number) => ({
      id: String(b.id || newId()), nome: String(b.nome || `Banca ${i + 1}`), criadaEm: Number(b.criadaEm) || Date.now(),
      state: isValidState(b.state) ? normalizeState(b.state) : defaultState(),
      mesa: b.mesa === "lucid" || b.mesa === "mff" || b.mesa === "topstep" || b.mesa === "vest" || b.mesa === "e8" || idMesaPersonalizada(b.mesa) ? b.mesa : "tradefive",
      ...(Number.isFinite(b.taxaCompra) && b.taxaCompra >= 0 ? { taxaCompra: b.taxaCompra } : {}),
      ...(b.ativo === "nasdaq" || b.ativo === "ouro" ? { ativo: b.ativo } : {}),
      ...(typeof b.officialAcceptedAt === "string" ? { officialAcceptedAt: b.officialAcceptedAt } : {}),
      ...(typeof b.contaMesa === "string" && b.contaMesa.trim() && b.contaMesa.trim().length <= 100 ? { contaMesa: b.contaMesa.trim() } : {}),
      ...(typeof b.contaMesaNome === "string" && /^[A-Za-z0-9][A-Za-z0-9_. -]{1,99}$/.test(b.contaMesaNome) ? { contaMesaNome: b.contaMesaNome } : {}),
      ...(challengeAccountSchema.safeParse(b.challengeAccount).success ? { challengeAccount: challengeAccountSchema.parse(b.challengeAccount) } : {}),
    }));
    // Mantém o antigo estudo Vest arquivado; novas contas usam unidades explicitamente.
    const legadas = p.bancas.filter(vestLegada);
    const forexLegado = legadas.length && !p.forex ? forexDoDocumento({bancasVersion:1,activeId:"",bancas:p.bancas.filter((b: any) => isValidState(b.state)).map((b: any) => ({...b,state:normalizeState(structuredClone(b.state))}))}) : undefined;
    if (!bancas.length && legadas.length) bancas.push({...novaBanca("Conta principal"), mesa:"tradefive"});
    bancas.sort((a, b) => (a.criadaEm || 0) - (b.criadaEm || 0));
    const activeId = bancas.some((b) => b.id === p.activeId) ? p.activeId : bancas[0]?.id ?? "";
    const mesaAtiva: MesaFuturos = p.mesaAtiva === "lucid" || p.mesaAtiva === "mff" || p.mesaAtiva === "topstep" || (p.mesaAtiva === "vest" && (!legadas.length || bancas.some(b => b.mesa === "vest"))) || (p.mesaAtiva === "e8" && bancas.some(b => b.mesa === "e8")) || (idMesaPersonalizada(p.mesaAtiva) && (mesasPersonalizadas.some(m => m.id === p.mesaAtiva) || bancas.some(b => b.mesa === p.mesaAtiva))) ? p.mesaAtiva : "tradefive";
    const ids = p.activeIdsMesa && typeof p.activeIdsMesa === "object" ? p.activeIdsMesa as Partial<Record<MesaFuturos, string>> : {};
    const remainingIds = { ...ids } as typeof ids & { ylos?: string; vest?: string };
    if (!bancas.some(b => b.mesa === "vest")) delete remainingIds.vest;
    delete remainingIds.ylos;
    const activeIdsMesa = { ...remainingIds, tradefive: remainingIds.tradefive ?? bancas.find((b) => b.mesa === "tradefive")?.id ?? "" };
    const contasArquivadas = [...(Array.isArray(p.contasArquivadas) ? p.contasArquivadas : []), ...legadas];
    const presets = mesclarPresets(...bancas.map(b => b.state.presets), p.presets);
    const doc: BancasDoc = { carteira: normalizarCarteira(p.carteira), contasArquivadas, bancasVersion: 1, activeId, bancas, mesaAtiva, activeIdsMesa, mesasPersonalizadas, presets };
    // Se a última operação de uma banca foi reparada na normalização e não há
    // movimentação posterior em outra banca, atualiza também o Forex compartilhado.
    const ultimaAtividade = Math.max(0, ...bancas.flatMap((b) => [
      ...b.state.log.map((e) => e.ts || 0),
      ...Object.values(b.state.assets).flatMap((a) => a.bonus.log.map((e) => e.ts || 0)),
    ]));
    const bancaReparada = bancas.find((b) => {
      const last = b.state.log.at(-1);
      return (last?.reparadoCustoRegistrado === true || last?.reparadoCustoPositivo === true) && last.ts === ultimaAtividade;
    });
    const forexReparado = bancaReparada ? extrairForex(bancaReparada.state) : undefined;
    return { ...doc, forex: forexReparado ?? (p.forex && Number.isFinite(p.forex.cfdBalance) && p.forex.bonus ? p.forex : forexLegado ?? forexDoDocumento(doc)) };
  }
  const first = novaBanca("Banca principal", isValidState(p) ? normalizeState(p) : defaultState());
  return { bancasVersion: 1, activeId: first.id, bancas: [first], mesaAtiva: "tradefive", activeIdsMesa: { tradefive: first.id }, forex: extrairForex(first.state), presets: mesclarPresets(first.state.presets) };
}

export function resumoBanca(b: Banca) {
  const t = historicoTotals(b.state);
  const encerramentos = b.state.log.filter((e) => e.tipo === "aprovada" || e.tipo === "reprovada");
  const ciclos = encerramentos.length;
  // O custo de compra é cobrado apenas nos eventos que registraram taxa.
  // Eventos de encerramento sem taxa não representam uma nova compra.
  // Corrigimos a apresentação sem modificar lançamentos, saldos ou histórico.
  const precoCorrigido = b.taxaCompra;
  const comprasRegistradas = encerramentos.filter((evento) =>
    !evento.revisadoEm && typeof evento.taxaCobrada === "number" && Number.isFinite(evento.taxaCobrada) && evento.taxaCobrada > 0
  );
  const ajusteCompra = typeof precoCorrigido === "number" && Number.isFinite(precoCorrigido)
    ? comprasRegistradas.reduce((ajuste, evento) => ajuste + evento.taxaCobrada! - precoCorrigido, 0)
    : 0;
  return {
    aprovadas: b.state.counts.aprovadas, reprovadas: b.state.counts.reprovadas, ciclos,
    lucro: t.profit + ajusteCompra, totalGasto: b.state.totalGasto - ajusteCompra, cfd: b.state.cfdBalance,
    ultima: b.state.log.length ? Math.max(...b.state.log.map((e) => e.ts || 0)) : 0,
  };
}

const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const num = (n: number) => (Number.isFinite(n) ? n : 0).toFixed(2).replace(".", ",");
const ASSET: Record<string, string> = { nasdaq: "Nasdaq", ouro: "Gold", saque2: "Saque 2" };

export function relatorioCsv(bancas: Banca[]): string {
  const rows: unknown[][] = [["RESUMO POR BANCA"], ["Banca", "Ciclos", "Aprovadas", "Reprovadas", "Lucro total ($)", "Total gasto ($)", "Saldo CFD ($)"]];
  for (const b of bancas) { const r = resumoBanca(b); rows.push([b.nome, r.ciclos, r.aprovadas, r.reprovadas, num(r.lucro), num(r.totalGasto), num(r.cfd)]); }
  rows.push([], ["HISTÓRICO"], ["Banca", "Data", "Aba", "Dia", "Evento", "Resultado ($)", "Teórico CFD ($)", "Real CFD ($)", "Slippage ($)", "Saldo após ($)"]);
  for (const b of bancas) for (const e of [...b.state.log].sort((x, y) => x.ts - y.ts))
    rows.push([b.nome, new Date(e.ts).toLocaleString("pt-BR"), ASSET[e.asset] ?? e.asset, e.day ?? 0, tipoLabel(e.tipo, e.asset), num(e.delta), typeof e.cfdTeorico === "number" ? num(e.cfdTeorico) : "", typeof e.cfdReal === "number" ? num(e.cfdReal) : "", typeof e.cfdReal === "number" && typeof e.cfdTeorico === "number" && (e.tipo === "profit" || e.tipo === "aprovada") ? num(Math.abs(e.cfdTeorico) - Math.abs(e.cfdReal)) : typeof e.spread === "number" ? num(e.spread) : "", num(e.saldoApos)]);
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\n");
}


/** Remove apenas mesas cadastradas pelo usuário e seus dados locais; mantém o Forex compartilhado. */
export function excluirMesaPersonalizada(doc: BancasDoc, mesa: MesaFuturos): BancasDoc {
  if (!idMesaPersonalizada(mesa)) throw new Error('Somente mesas personalizadas podem ser excluídas.');
  const forex = structuredClone(forexDoDocumento(doc));
  let bancas = doc.bancas.filter(b => b.mesa !== mesa);
  // O documento precisa manter uma banca válida para o endpoint de salvamento.
  if (!bancas.length) bancas = [{...novaBanca('Banca principal'), mesa:'tradefive'}];
  const activeIdsMesa = {...doc.activeIdsMesa};
  delete activeIdsMesa[mesa];
  const mesaAtiva = doc.mesaAtiva === mesa ? (bancas[0]!.mesa ?? 'tradefive') : (doc.mesaAtiva ?? 'tradefive');
  const candidata = bancas.find(b => b.id === doc.activeId && (b.mesa ?? 'tradefive') === mesaAtiva)
    ?? bancas.find(b => b.id === activeIdsMesa[mesaAtiva] && (b.mesa ?? 'tradefive') === mesaAtiva)
    ?? bancas.find(b => (b.mesa ?? 'tradefive') === mesaAtiva);
  const activeId = candidata?.id ?? '';
  activeIdsMesa[mesaAtiva] = activeId;
  return {...doc, bancas, forex, mesaAtiva, activeId, activeIdsMesa,
    mesasPersonalizadas:(doc.mesasPersonalizadas ?? []).filter(m => m.id !== mesa)};
}

/** Usa a banca selecionada da mesa, ou seu plano inicial quando ainda não há banca. */
export function referenciaDaMesa(doc: BancasDoc, mesa: MesaFuturos): State {
  const bancas = doc.bancas.filter(b => (b.mesa ?? "tradefive") === mesa);
  const banca = bancas.find(b => b.id === doc.activeIdsMesa?.[mesa])
    ?? bancas.find(b => b.id === doc.activeId) ?? bancas[0];
  const state = structuredClone(banca?.state ?? defaultState());
  const regra = doc.mesasPersonalizadas?.find(m => m.id === mesa);
  if (!banca && mesa === "vest") prepararMesaVest(state);
  else if (!banca && regra) prepararMesaPersonalizada(state, regra);
  selecionarMesaGold(state.assets.ouro, mesa);
  return state;
}

/** Converte a mesa personalizada E8 Markets em item oficial, sem recriar bancas nem alterar operações. */
export function migrarE8Markets(doc: BancasDoc): BancasDoc {
  const config = (doc.mesasPersonalizadas ?? []).find(m => m.nome.trim().toLocaleLowerCase() === "e8 markets");
  if (!config) return doc;
  const antiga = config.id;
  const bancas = doc.bancas.map(b => {
    if (b.mesa !== antiga) return b;
    const state = structuredClone(b.state);
    for (const key of ["nasdaq", "ouro", "saque2"] as const) {
      const asset = state.assets[key];
      if (asset.mesaFuturos === antiga) asset.mesaFuturos = "e8";
      if (asset.diasPorMesa?.[antiga]) {
        asset.diasPorMesa = { ...asset.diasPorMesa, e8: asset.diasPorMesa[antiga] };
        delete asset.diasPorMesa[antiga];
      }
      if (asset.avaliacaoPorMesa?.[antiga] !== undefined) {
        asset.avaliacaoPorMesa = { ...asset.avaliacaoPorMesa, e8: asset.avaliacaoPorMesa[antiga] };
        delete asset.avaliacaoPorMesa[antiga];
      }
    }
    return { ...b, mesa: "e8" as MesaFuturos, state };
  });
  const activeIdsMesa: Partial<Record<MesaFuturos, string>> & Record<string, string | undefined> = { ...doc.activeIdsMesa, e8: doc.activeIdsMesa?.[antiga as MesaFuturos] ?? bancas.find(b => b.mesa === "e8")?.id ?? "" };
  delete activeIdsMesa[antiga];
  return {
    ...doc,
    bancas,
    mesasPersonalizadas: (doc.mesasPersonalizadas ?? []).filter(m => m.id !== antiga),
    mesaAtiva: doc.mesaAtiva === antiga ? "e8" : doc.mesaAtiva ?? "tradefive",
    activeIdsMesa,
  };
}
