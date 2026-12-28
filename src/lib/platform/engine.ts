import { normalizarMovimentacoes } from "@/lib/platform/movimentacoes-mesa";
import { type MesaPersonalizada, validarMesaPersonalizada, metasAvaliacao } from "./mesas-personalizadas";
// Lógica da plataforma Win or Win (portada 1:1 do HTML original).
// O formato do estado salvo em app_data NÃO deve mudar — mantém os dados dos usuários.

export type AssetKey = "nasdaq" | "ouro" | "saque2";
export type TabKey = AssetKey | "historico";

/** mll opcional: limite geral EOD de reprovação só deste dia; sem ele usa params.mll. */
export interface Day { stopPlanejadoTopstep?: number; mnq: number; vestExposicaoUsd?: number; vestMgcContratos?: number; vestVariacaoFavoravelPontos?: number; vestVariacaoContrariaPontos?: number; lotes: number; meta: number; mll?: number }
export const dayMll = (a: Asset, d: Day) => (typeof d.mll === "number" && d.mll > 0 ? d.mll : a.params.mll);
export interface Params {
  /** Débito bruto da mesa no saque; ausente usa o recebimento esperado (legado). */
  saqueDebitadoMesa?: number;
  /** Comissão total de entrada + saída por contrato; ausente mantém o legado sem desconto. */
  comissaoPorContrato?: number;
  /** Nome informativo da corretora CFD; não implica cotação automática. */
  corretoraCfd?: "manual" | "hfm" | "fot" | "outra";
  /** Spread efetivo em pontos do ativo de referência usado nos cálculos CFD (não ticks da mesa). */
  spreadPontosCfd?: number;
  /** Percentual do lucro solicitado que pertence ao trader. Legado: 90%. */
  splitPct?: number;
  mnq: number; hfm: number; mll: number; saldoInicial: number; taxa: number; lucroDesejado: number;
  alavancagem?: number;
  /** Margem da mesa Vest, independente da corretora CFD. */
  vestAlavancagem?: number;
  vestPrecoIndice?: number;
  marginPerLot: number; stopoutPct: number; saqueAprovada: number; folgaExtraPct: number; ativoReal?: "ouro" | "nasdaq";
}
/** Meta do card é bruta: mantém o movimento de preço usado no hedge. */
export function percentualSplit(a: Asset): number {
  const v = a.params.splitPct;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100 ? v : 90;
}
export function definirSplit(s: State, valor: number): void {
  if (!Number.isFinite(valor) || valor < 0 || valor > 100) return;
  for (const key of ASSETS) s.assets[key].params.splitPct = valor;
}
export function maxAlavancagemVest(a: Asset, key: AssetKey): number {
  return (key === "nasdaq" || (key === "saque2" && a.params.ativoReal === "nasdaq")) ? 50 : 25;
}
export function alavancagemVest(a: Asset, key: AssetKey): number {
  const v = a.params.vestAlavancagem, max = maxAlavancagemVest(a, key);
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max ? v : max;
}
export function margemVest(a: Asset, key: AssetKey, exposicaoUsd: number): number | undefined {
  if (!Number.isFinite(exposicaoUsd) || exposicaoUsd < 0) return undefined;
  return exposicaoUsd / alavancagemVest(a, key);
}
export function definirParametroVest(s: State, key: AssetKey, campo: "vestAlavancagem" | "vestPrecoIndice", valor: number): void {
  const origem = key === "saque2" ? (s.assets.saque2.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro") : key;
  if (!Number.isFinite(valor) || (campo === "vestPrecoIndice" ? valor < 0 : !Number.isInteger(valor) || valor < 1 || valor > maxAlavancagemVest(s.assets[origem], origem))) return;
  s.assets[origem].params[campo] = valor;
  sincronizarParametros(s);
}
export function exposicaoVestUsd(a: Asset, d: Day): number {
  const preco = a.params.vestPrecoIndice ?? 0;
  // Novo fluxo: o usuário informa contratos equivalentes MGC; a Vest recebe USD.
  if (typeof d.vestMgcContratos === "number") {
    if (!Number.isFinite(d.vestMgcContratos) || d.vestMgcContratos < 0 || preco <= 0) return 0;
    return Math.round(d.vestMgcContratos * 10 * preco * 100) / 100;
  }
  // Compatibilidade com planos antigos que ainda guardam a variação favorável.
  const favoravel = d.vestVariacaoFavoravelPontos ?? 0;
  if (preco > 0 && favoravel > 0 && d.meta > 0) return Math.round((d.meta * preco / favoravel) * 100) / 100;
  return Math.max(0, d.vestExposicaoUsd ?? 0);
}
/** Equivalência nocional aproximada em contratos Micro Gold (MGC de 10 oz).
 * A Vest continua recebendo tamanho de ordem em USD; MGC é apenas referência CME.
 */
export function contratosMgcEquivalentesVest(exposicaoUsd: number, precoOuroUsd: number): number | undefined {
  if (!Number.isFinite(exposicaoUsd) || exposicaoUsd < 0 || !Number.isFinite(precoOuroUsd) || precoOuroUsd <= 0) return undefined;
  return exposicaoUsd / (10 * precoOuroUsd);
}

export function taxasMesaDia(a: Asset, d: Day): number {
  if (a.mesaFuturos === "vest") return Math.round(exposicaoVestUsd(a, d) * 0.00005 * 10000) / 10000;
  const taxa = a.params.comissaoPorContrato;
  return typeof taxa === "number" && Number.isFinite(taxa) && taxa >= 0
    ? Math.round(Math.max(0, d.mnq) * taxa * 100) / 100 : 0;
}
export function metaLiquidaDia(a: Asset, d: Day): number {
  return Math.round((d.meta - taxasMesaDia(a, d)) * 100) / 100;
}
/** Resultado informado já é líquido; inclusive zero e prejuízo são preservados. */
export function resultadoMesaDia(a: Asset, indice: number): number {
  return a.attempt.resultadosMesaEod?.[indice] ?? metaLiquidaDia(a, a.days[indice]!);
}
export interface Attempt { resultadosMesaEod?: Record<string, number>; currentDayIndex: number; cycleCost: number; custoProprioAcumulado: number }
export interface ReversaoDeposito { saldoAntes: number; depositoAntes: number; bonusAntes: number; ganhoAntes: number; assinatura: string }
export interface BonusLog { reversaoDeposito?: ReversaoDeposito; ts: number; tipo: "deposito" | "saque" | "reset" | "ajuste_credito" | "reinicio_ciclo"; valor: number; dia?: number; bonusGanho?: number; proporcao?: number; bonusReduzido?: number; depositoZerado?: number }
export interface Bonus { percentual?: number; deposito: number; bonusAtual: number; bonusGanhoTotal: number; bonusCap: number; log: BonusLog[] }
export type MesaFuturos = "tradefive" | "lucid" | "mff" | "topstep" | "vest" | "e8" | MesaPersonalizada["id"];
export const MESAS_FUTUROS: Record<MesaFuturos, { nome: string; consistencia: number; consistenciaFinanciada: number; avaliacao: number; payout: number }> = {
  tradefive: { nome: "Tradeify", consistencia: 40, consistenciaFinanciada: 40, avaliacao: 3, payout: 5 },
  lucid: { nome: "Lucid Trading", consistencia: 50, consistenciaFinanciada: 50, avaliacao: 2, payout: 5 },
  mff: { nome: "My Funded Futures (MFF)", consistencia: 30, consistenciaFinanciada: 30, avaliacao: 4, payout: 5 },
  vest: { nome: "Vest Markets · 10K 1-Step", consistencia: 0, consistenciaFinanciada: 0, avaliacao: 1, payout: 1 },
  topstep: { nome: "Topstep", consistencia: 55, consistenciaFinanciada: 40, avaliacao: 2, payout: 5 },
  e8: { nome: "E8 Markets", consistencia: 0, consistenciaFinanciada: 0, avaliacao: 1, payout: 1 },
};
export interface Asset { vestVersion?: 1; mesaConfig?: MesaPersonalizada; params: Params; days: Day[]; attempt: Attempt; bonus: Bonus; mesaFuturos?: MesaFuturos; diasPorMesa?: Partial<Record<MesaFuturos, Day[]>>; avaliacaoPorMesa?: Partial<Record<MesaFuturos, number>> }
export interface ContinuacaoSaque {
  origem: "ouro" | "nasdaq"; numero: number;
  saldoAntes: number; saldoDepois: number; bruto: number; liquido: number;
  resultadoAcumulado: number; divida: number;
  forexProprio: number; forexBonus: number; bonusUtilizado: number; bonusCap: number;
}
export interface LogEntry {
  /** Fotografia do encerramento; desfazer remove também esta continuidade. */
  continuacaoSaque?: ContinuacaoSaque;
  origemSaque?: "ouro" | "nasdaq";
  resultadoMesa?: number;
  prevAttempt?: Attempt;
  /** Fotografia do outro ativo, pois Gold e Nasdaq compartilham o dia atual. */
  prevOtherAssetAttempt?: Attempt;
  prevResultadosMesaEod?: Record<string, number>;
  revisadoEm?: number;
  /** Marca a reconstrução do rateio próprio/bônus a partir dos snapshots da operação. */
  reparadoCustoRegistrado?: boolean;
  /** Marca o ajuste do resultado de reprovação para descontar somente o custo próprio. */
  reparadoResultadoReprovacao?: boolean;
  /** Compatibilidade com a correção antiga de valores positivos. */
  reparadoCustoPositivo?: boolean;
  id: number; ts: number; asset: AssetKey; day: number; tipo: "profit" | "aprovada" | "reprovada"; delta: number; saldoApos: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  custoDia?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  custoCiclo?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  taxaCobrada?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  saque?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  proporcaoPropria?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  custoProprioDia?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  custoBonusDia?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  custoProprioCiclo?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  resultadoReal?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bruto?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevCfdBalance?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevCounts?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevDayIndex?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevCycleCost?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevCustoProprioAcumulado?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevTotalGasto?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevBonusDeposito?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prevBonusAtual?: any;
  prevForexSaldoReal?: number | undefined;
  prevBonusTodos?: Record<AssetKey, Bonus>;
  /** Registro real de saída: valor teórico sugerido, valor real liquidado e a diferença (spread/slippage). */
  cfdTeorico?: number; cfdReal?: number; spread?: number;
  /** Assinatura do Forex compartilhado após a operação, para reversão segura. */
  assinaturaForexApos?: string;
}
export interface PayoutRegistro { status: "elegivel" | "solicitado" | "recebido"; valorRecebido?: number; atualizadoEm: number }
export interface State {
  /** Confirmações manuais, por ID do evento de fechamento na mesma banca. Nunca alteram o histórico original. */
  payoutRegistros?: Record<string, PayoutRegistro>;
  /** Movimentações reais da mesa (informativo); não participa de nenhum cálculo operacional. */
  movimentacoesMesa?: import("@/lib/platform/movimentacoes-mesa").MovimentacoesMesaStore;
  presets?: import("@/lib/platform/presets").PresetStore;
  /** Último dia aberto no Card Matriz por ativo, independente do dia operacional real. */
  matrizDiaSelecionado?: Partial<Record<AssetKey, number>>;
  corretora?: { stopoutPct: number; bonusPct: number; bonusCap?: number } | undefined;
  revisoesHistorico?: { ts: number; anteriores: LogEntry[] }[];
  activeTab: TabKey; assets: Record<AssetKey, Asset>; log: LogEntry[]; cfdBalance: number; totalGasto: number;
  forexSaldoReal?: number | undefined;
  counts: { aprovadas: number; reprovadas: number };
}

export const ASSETS: AssetKey[] = ["nasdaq", "ouro", "saque2"];

const defaultAssetsBase = {
  nasdaq: {
    params: { mnq: 2, hfm: 1, mll: 2000, saldoInicial: 2000, taxa: 100, lucroDesejado: 100, marginPerLot: 59, stopoutPct: 50, saqueAprovada: 0, folgaExtraPct: 20 },
    days: [
      { mnq: 20, lotes: 4.0, meta: 1500 }, { mnq: 20, lotes: 7.0, meta: 1500 },
      { mnq: 10, lotes: 6.2, meta: 1000 }, { mnq: 10, lotes: 9.3, meta: 1000 },
      { mnq: 3, lotes: 4.2, meta: 150 }, { mnq: 3, lotes: 4.5, meta: 150 }, { mnq: 3, lotes: 4.8, meta: 150 },
    ],
  },
  ouro: {
    params: { mnq: 10, hfm: 100, mll: 2000, saldoInicial: 416, taxa: 100, lucroDesejado: 100, marginPerLot: 873, stopoutPct: 50, saqueAprovada: 1700, folgaExtraPct: 20 },
    days: [
      { mnq: 20, lotes: 0.21, meta: 1080 },
      { mnq: 20, lotes: 0.33, meta: 1080 },
      { mnq: 20, lotes: 0.51, meta: 1080 },
      { mnq: 20, lotes: 0.80, meta: 3000 },
      { mnq: 2, lotes: 0.19, meta: 200 },
      { mnq: 2, lotes: 0.21, meta: 200 },
      { mnq: 2, lotes: 0.23, meta: 200 },
      { mnq: 2, lotes: 0.25, meta: 200 },
    ],
  },
  saque2: {
    params: { mnq: 10, hfm: 100, mll: 2000, saldoInicial: 732, taxa: 0, lucroDesejado: 0, marginPerLot: 873, stopoutPct: 50, saqueAprovada: 1300, folgaExtraPct: 20, ativoReal: "ouro" },
    days: [
      { mnq: 5, lotes: 0.03, meta: 200 },
      { mnq: 5, lotes: 0.03, meta: 200 },
      { mnq: 5, lotes: 0.03, meta: 200 },
      { mnq: 5, lotes: 0.04, meta: 200 },
      { mnq: 5, lotes: 0.04, meta: 200 },
    ],
  },
};

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
export function diasAvaliacaoGold(asset: Asset): number {
  const mesa = asset.mesaFuturos ?? "tradefive";
  return Math.max(0, Math.min(asset.days.length, asset.avaliacaoPorMesa?.[mesa] ?? asset.mesaConfig?.avaliacao ?? MESAS_FUTUROS[mesa]?.avaliacao ?? 3));
}

export function removerDiaGold(asset: Asset, indice: number): void {
  if (indice < 0 || indice >= asset.days.length) return;
  const mesa = asset.mesaFuturos ?? "tradefive";
  const avaliacao = diasAvaliacaoGold(asset);
  asset.days.splice(indice, 1);
  asset.avaliacaoPorMesa = { ...asset.avaliacaoPorMesa, [mesa]: indice < avaliacao ? avaliacao - 1 : avaliacao };
  if (indice < asset.attempt.currentDayIndex) asset.attempt.currentDayIndex--;
  asset.attempt.currentDayIndex = Math.min(asset.attempt.currentDayIndex, Math.max(0, asset.days.length - 1));
}

export function adicionarDiaGold(asset: Asset, fase: "avaliacao" | "financiada"): void {
  const mesa = asset.mesaFuturos ?? "tradefive";
  const avaliacao = diasAvaliacaoGold(asset);
  const modelo = asset.days[fase === "avaliacao" ? Math.max(0, avaliacao - 1) : asset.days.length - 1] ?? { mnq: 1, lotes: 1, meta: 150 };
  const posicao = fase === "avaliacao" ? avaliacao : asset.days.length;
  asset.days.splice(posicao, 0, structuredClone(modelo));
  asset.avaliacaoPorMesa = { ...asset.avaliacaoPorMesa, [mesa]: avaliacao + (fase === "avaliacao" ? 1 : 0) };
  if (posicao <= asset.attempt.currentDayIndex && asset.days.length > 1) asset.attempt.currentDayIndex++;
}

/** Atualiza apenas o plano operacional. Não altera resultados realizados, caixa ou histórico. */
export function aplicarParametrosDia(asset: Asset, indice: number, plano: Day, repetirFinanciada = false, avaliacaoDias = 0): number {
  if (indice < asset.attempt.currentDayIndex || indice >= asset.days.length || indice < 0) return 0;
  const valido = (valor: number) => Number.isFinite(valor) && valor >= 0;
  if (![plano.mnq, plano.lotes, plano.meta].every(valido)) return 0;
  const copiar = (destino: Day) => {
    destino.mnq = plano.mnq;
    destino.lotes = plano.lotes;
    destino.meta = plano.meta;
    for (const campo of ["mll", "stopPlanejadoTopstep", "vestExposicaoUsd"] as const) {
      const valor = plano[campo];
      if (valor !== undefined && valido(valor)) destino[campo] = valor;
      else delete destino[campo];
    }
  };
  const limite = repetirFinanciada && indice === avaliacaoDias + 1 ? asset.days.length : indice + 1;
  for (let i = indice; i < limite; i++) copiar(asset.days[i]!);
  return limite - indice;
}

/** Preserva a programação de cada mesa, inclusive valores editados pelo usuário. */
export function selecionarMesaGold(asset: Asset, mesa: MesaFuturos): void {
  if (!MESAS_FUTUROS[mesa]) return;
  const anterior = asset.mesaFuturos ?? "tradefive";
  if (anterior === mesa) { asset.mesaFuturos = mesa; return; }
  const atual = structuredClone(asset.days);
  const versoes = asset.diasPorMesa ?? {};
  versoes[anterior] = atual;
  if (!versoes[mesa]) {
    const configuracao = asset.mesaConfig?.nome.trim().toLocaleLowerCase() === "e8 markets" ? asset.mesaConfig : undefined;
    const avaliacao = configuracao?.avaliacao ?? MESAS_FUTUROS[mesa].avaliacao;
    const referencia = versoes.tradefive ?? atual;
    const baseAval = referencia.slice(0, Math.min(3, referencia.length));
    const primeiro = baseAval[0] ?? { mnq: 20, lotes: 0.2, meta: 1080 };
    // A meta do quarto dia deve respeitar o limite de consistência de 30%.
    const ultimoAval = baseAval[baseAval.length - 1] ?? primeiro;
    const diasAvaliacao = Array.from({ length: avaliacao }, (_, i) => structuredClone(baseAval[i] ?? ultimoAval));
    const ultimosCinco = referencia.length === 8 ? referencia.slice(-4) : referencia.slice(-5);
    const primeiroPayout = ultimosCinco[0] ?? { mnq: 2, lotes: 0.2, meta: 200 };
    const diasPayout = Array.from({ length: 5 }, (_, i) => structuredClone(ultimosCinco[i] ?? primeiroPayout));
    // Limites EOD de uma mesa não devem ser herdados automaticamente por outra.
    diasPayout.forEach((dia, i) => { if (i > 0) delete dia.mll; });
    versoes[mesa] = [...diasAvaliacao, ...diasPayout];
    if (mesa === "topstep") {
      // Duas metas de 1.500 somam o alvo de avaliação de US$ 3.000,
      // mantendo o maior dia em 50% (abaixo do limite de 55%).
      versoes[mesa] = [
        ...diasAvaliacao.map((dia) => ({ ...dia, meta: 1500, mll: 2000 })),
        ...diasPayout.map((dia) => ({ ...dia, meta: 150 })),
      ];
    }
  }
  asset.diasPorMesa = versoes;
  asset.days = structuredClone(versoes[mesa]!);
  asset.mesaFuturos = mesa;
  asset.attempt.currentDayIndex = Math.min(asset.attempt.currentDayIndex, asset.days.length - 1);
}

/** Aplica regras apenas ao criar uma banca nova. Não reescreve planos existentes. */
export function prepararMesaPersonalizada(state: State, mesa: MesaPersonalizada, referencia?: State): void {
  const erro = validarMesaPersonalizada(mesa);
  if (erro) throw new Error(erro);
  for (const key of ASSETS) {
    const asset = state.assets[key];
    asset.mesaConfig = structuredClone(mesa);
    asset.mesaFuturos = mesa.id;
    const avaliacao = key === "saque2" ? [] : metasAvaliacao(mesa);
    asset.avaliacaoPorMesa = {[mesa.id]: avaliacao.length};
    const origem = referencia?.assets[key];
    const diasAvaliacaoOrigem = origem ? diasAvaliacaoAtivo(origem, key) : 0;
    asset.days = [...avaliacao, ...Array.from({length: mesa.payout}, () => mesa.metaFinanciada)]
      .map((meta, i) => {
        // Associa D1 avaliação a D1 avaliação e D1 financiada a D1 financiada.
        const fase = origem?.days.slice(i < avaliacao.length ? 0 : diasAvaliacaoOrigem,
          i < avaliacao.length ? diasAvaliacaoOrigem : undefined);
        const dia = fase?.[i < avaliacao.length ? i : i - avaliacao.length];
        return {mnq: dia?.mnq ?? 0, lotes: dia?.lotes ?? 0, meta, mll: mesa.lossLimit};
      });
    asset.params.mll = mesa.lossLimit;
    asset.params.saqueAprovada = mesa.saque;
    asset.attempt = freshAttempt();
  }
}
/** Cenário novo; nunca aplicado sobre uma conta existente ou seu histórico. */
export function prepararMesaVest(state: State): void {
  state.activeTab = "ouro";
  for (const key of ASSETS) {
    const a = state.assets[key];
    a.vestVersion = 1;
    a.mesaFuturos = "vest";
    delete a.mesaConfig;
    a.params.mnq = 1;
    a.params.mll = 600;
    a.params.taxa = key === "saque2" ? 0 : 108.30;
    a.params.lucroDesejado = key === "saque2" ? 0 : 108.30;
    a.params.comissaoPorContrato = 0;
    a.params.saqueAprovada = 180;
    a.params.ativoReal = key === "nasdaq" ? "nasdaq" : "ouro";
    a.avaliacaoPorMesa = {vest: key === "saque2" ? 0 : 1};
    const unidade = key === "nasdaq" ? 2 : 10;
    const lote = key === "nasdaq" ? 0.8 : 0.04;
    a.days = [...(key === "saque2" ? [] : [{mnq: unidade, lotes: lote, meta: 2000}]),
      {mnq: unidade, lotes: lote, meta: 200}];
    a.diasPorMesa = {vest: structuredClone(a.days)};
    a.attempt = freshAttempt();
  }
  sincronizarParametros(state);
}

/** Vest 10K: patrimônio reinicia na financiada; piso estático, inclusive após saques. */
export function limitesVest(a: Asset, key: AssetKey, indice: number) {
  const avaliacao = diasAvaliacaoAtivo(a, key);
  let saldo = 10000;
  for (let i = indice < avaliacao ? 0 : avaliacao; i < indice; i++) saldo += resultadoMesaDia(a, i);
  const piso = 10000 - a.params.mll;
  return {saldo, piso, distancia: Math.max(0, Math.round((saldo - piso) * 100) / 100)};
}

export function diasAvaliacaoAtivo(asset: Asset, key: AssetKey): number {
  return key === "saque2" ? 0 : diasAvaliacaoGold(asset);
}
export function nomeMesa(mesa: MesaFuturos, config?: MesaPersonalizada): string {
  return config?.id === mesa ? config.nome : MESAS_FUTUROS[mesa]?.nome ?? "Mesa personalizada";
}

export const freshAttempt = (): Attempt => ({ currentDayIndex: 0, cycleCost: 0, custoProprioAcumulado: 0 });

/** Apaga somente o histórico operacional e seus indicadores derivados; preserva caixa, bônus e depósitos reais. */
export function limparHistorico(s: State): void {
  s.log = [];
  s.totalGasto = 0;
  s.counts = { aprovadas: 0, reprovadas: 0 };
  for (const key of ASSETS) s.assets[key].attempt = freshAttempt();
}

export const percentualBonus = (b: Bonus): number => typeof b.percentual === "number" && Number.isFinite(b.percentual) && b.percentual >= 0 ? b.percentual : 100;
export const freshBonus = (): Bonus => ({ percentual: 100, deposito: 0, bonusAtual: 0, bonusGanhoTotal: 0, bonusCap: 3000, log: [] });

export function defaultState(): State {
  const assets = clone(defaultAssetsBase) as unknown as Record<AssetKey, Asset>;
  for (const k of ASSETS) { assets[k].attempt = freshAttempt(); assets[k].bonus = freshBonus(); assets[k].params.splitPct = 90; }
  return { activeTab: "nasdaq", assets, log: [], cfdBalance: 0, totalGasto: 0, forexSaldoReal: 0, counts: { aprovadas: 0, reprovadas: 0 } };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function isValidState(p: any): boolean {
  return !!(p && p.assets && p.assets.nasdaq && p.assets.ouro && Array.isArray(p.assets.nasdaq.days) && Array.isArray(p.assets.ouro.days));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** A primeira configuração calibra a margem existente; mudanças seguintes a estimam por proporção. */
export function definirAlavancagem(s: State, key: AssetKey, valor: number): void {
  if (!Number.isFinite(valor) || valor < 1) return;
  const origem = key === "saque2" ? (s.assets.saque2.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro") : key;
  const p = s.assets[origem].params;
  if (p.alavancagem && p.alavancagem > 0) p.marginPerLot = p.marginPerLot * p.alavancagem / valor;
  p.alavancagem = valor;
  sincronizarParametros(s);
}

/** Compartilha condições da corretora sem modificar dinheiro ou histórico. */
export function sincronizarParametros(s: State, anterior?: State): void {
  const origem = s.assets.saque2.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro";
  const referencia = s.assets[origem].params;
  if (referencia.alavancagem) {
    s.assets.saque2.params.alavancagem = referencia.alavancagem;
    s.assets.saque2.params.marginPerLot = referencia.marginPerLot;
  } else delete s.assets.saque2.params.alavancagem;
  s.assets.saque2.params.splitPct = percentualSplit(s.assets[origem]);
  for (const campo of ["vestAlavancagem", "vestPrecoIndice"] as const) {
    const valor = referencia[campo];
    if (valor === undefined) delete s.assets.saque2.params[campo];
    else s.assets.saque2.params[campo] = valor;
  }
  // O Saque 2 acompanha as condições CFD do ativo real; sem afetar outros ativos.
  for (const campo of ["corretoraCfd", "spreadPontosCfd"] as const) {
    const valor = referencia[campo];
    if (valor === undefined) delete s.assets.saque2.params[campo];
    else (s.assets.saque2.params as unknown as Record<string, string | number>)[campo] = valor;
  }
  const comissao = referencia.comissaoPorContrato;
  if (comissao === undefined) delete s.assets.saque2.params.comissaoPorContrato;
  else s.assets.saque2.params.comissaoPorContrato = comissao;
  const alterado = anterior && ASSETS.find(k =>
    s.assets[k].params.stopoutPct !== anterior.assets[k].params.stopoutPct ||
    percentualBonus(s.assets[k].bonus) !== percentualBonus(anterior.assets[k].bonus) ||
    s.assets[k].bonus.bonusCap !== anterior.assets[k].bonus.bonusCap);
  if (alterado) s.corretora = {
    stopoutPct: s.assets[alterado].params.stopoutPct,
    bonusPct: percentualBonus(s.assets[alterado].bonus),
    bonusCap: s.assets[alterado].bonus.bonusCap,
  };
  if (s.corretora && (!Number.isFinite(s.corretora.stopoutPct) || s.corretora.stopoutPct < 0 ||
    !Number.isFinite(s.corretora.bonusPct) || s.corretora.bonusPct < 0 ||
    (s.corretora.bonusCap !== undefined && (!Number.isFinite(s.corretora.bonusCap) || s.corretora.bonusCap < 0)))) delete s.corretora;
  // Backups antigos adotam o ativo de origem; os saldos continuam separados.
  const config = {
    stopoutPct: s.corretora?.stopoutPct ?? s.assets[origem].params.stopoutPct,
    bonusPct: s.corretora?.bonusPct ?? percentualBonus(s.assets[origem].bonus),
    bonusCap: s.corretora?.bonusCap ?? s.assets[origem].bonus.bonusCap,
  };
  if (s.corretora && s.corretora.bonusCap === undefined) s.corretora = { ...s.corretora, bonusCap: config.bonusCap };
  for (const k of s.corretora ? ASSETS : ["saque2"] as AssetKey[]) {
    s.assets[k].params.stopoutPct = config.stopoutPct;
    s.assets[k].bonus.percentual = config.bonusPct;
    // Backups sem configuração global preservam os tetos locais antigos.
    if (s.corretora) s.assets[k].bonus.bonusCap = config.bonusCap;
  }
}

function repararUltimoProfitComCustoRegistrado(p: any): void {
  const evento = Array.isArray(p.log) ? p.log.at(-1) : undefined;
  if (!evento || (evento.tipo !== "profit" && evento.tipo !== "aprovada") ||
      evento.reparadoCustoRegistrado === true || evento.reparadoCustoPositivo === true ||
      !(typeof evento.cfdReal === "number" && Number.isFinite(evento.cfdReal) && evento.cfdReal !== 0) ||
      Math.abs(Number(evento.custoProprioDia) || 0) > 0.0001 ||
      Math.abs(Number(evento.custoBonusDia) || 0) > 0.0001) return;

  // O valor negativo do CFD é a perda real registrada. Os snapshots preservam
  // exatamente o saldo próprio e os bônus disponíveis antes dessa operação.
  const valorFoiSalvoPositivo = evento.cfdReal > 0;
  const custo = Math.abs(evento.cfdReal);
  const saldoAnteriorRegistrado = evento.prevForexSaldoReal;
  const bonusAnterior = evento.prevBonusTodos as Record<AssetKey, Bonus> | undefined;
  const saldoCfdAnterior = evento.prevCfdBalance;
  if (!Number.isFinite(saldoCfdAnterior) || !bonusAnterior ||
      !ASSETS.every((key) => bonusAnterior[key] &&
        Number.isFinite(bonusAnterior[key].bonusAtual) && Number.isFinite(bonusAnterior[key].deposito))) return;
  const saldoAnterior = Number.isFinite(saldoAnteriorRegistrado)
    ? saldoAnteriorRegistrado
    : ASSETS.reduce((total, key) => total + Math.max(0, bonusAnterior[key].deposito || 0), 0);

  const bonusRestaurado = structuredClone(bonusAnterior);
  const proprio = Math.min(custo, Math.max(0, saldoAnterior));
  let restante = custo - proprio;
  let bonusConsumido = 0;
  for (const key of [evento.asset as AssetKey, ...ASSETS.filter((x) => x !== evento.asset)]) {
    const bonus = bonusRestaurado[key];
    const debito = Math.min(Math.max(0, bonus.bonusAtual), restante);
    bonus.bonusAtual = Math.max(0, bonus.bonusAtual - debito);
    restante -= debito;
    bonusConsumido += debito;
    if (restante <= 0) break;
  }
  bonusRestaurado[evento.asset as AssetKey].deposito = Math.max(
    0, (bonusRestaurado[evento.asset as AssetKey].deposito || 0) - proprio,
  );
  for (const key of ASSETS) p.assets[key].bonus = bonusRestaurado[key];

  const taxa = Math.max(0, Number(evento.taxaCobrada) || 0);
  const saque = Math.max(0, Number(evento.saque) || 0);
  const novoDelta = saque - custo - taxa;
  p.forexSaldoReal = Math.max(0, saldoAnterior - custo);
  p.cfdBalance = saldoCfdAnterior + novoDelta;
  evento.cfdReal = -custo;
  evento.custoDia = custo;
  evento.custoProprioDia = proprio + taxa;
  evento.custoBonusDia = bonusConsumido;
  evento.proporcaoPropria = custo > 0 ? proprio / custo : 1;
  evento.custoCiclo = (Number(evento.prevCycleCost) || 0) + custo + taxa;
  evento.delta = novoDelta;
  evento.saldoApos = p.cfdBalance;
  evento.spread = -custo - (Number.isFinite(evento.cfdTeorico) ? evento.cfdTeorico : -custo);
  evento.reparadoCustoRegistrado = true;
  if (valorFoiSalvoPositivo) evento.reparadoCustoPositivo = true;
  if (evento.tipo === "aprovada") {
    const custoProprioCiclo = (Number(evento.prevCustoProprioAcumulado) || 0) + proprio + taxa;
    evento.custoProprioCiclo = custoProprioCiclo;
    evento.resultadoReal = saque - custoProprioCiclo;
  }

  const tentativa = p.assets[evento.asset as AssetKey].attempt;
  if (evento.tipo === "profit") {
    tentativa.cycleCost = evento.custoCiclo;
    tentativa.custoProprioAcumulado = (Number(evento.prevCustoProprioAcumulado) || 0) + proprio + taxa;
  }
  evento.assinaturaForexApos = assinaturaForex(p as State);
}

export function normalizeState(p: any): State {
  delete p.vestStudy;
  delete p.vestAccount;
  if (p.revisoesHistorico !== undefined && !Array.isArray(p.revisoesHistorico)) delete p.revisoesHistorico;
  if (!p.assets.saque2) p.assets.saque2 = clone(defaultAssetsBase.saque2);
  for (const k of ASSETS) {
    const a = p.assets[k];
    if (a.vestVersion !== 1) delete a.vestVersion;
    if (a.mesaConfig && validarMesaPersonalizada(a.mesaConfig)) delete a.mesaConfig;
    if (!a.attempt) a.attempt = freshAttempt();
    if (a.attempt.resultadosMesaEod !== undefined) {
      const valores = a.attempt.resultadosMesaEod;
      a.attempt.resultadosMesaEod = Object.fromEntries(Object.entries(valores && typeof valores === "object" ? valores : {})
        .filter(([k,v]) => (k === "posSaque" || /^\d+$/.test(k)) && typeof v === "number" && Number.isFinite(v)));
    }
    if (typeof a.attempt.cycleCost !== "number") a.attempt.cycleCost = 0;
    if (typeof a.attempt.custoProprioAcumulado !== "number") a.attempt.custoProprioAcumulado = 0;
    if (!a.bonus) a.bonus = freshBonus();
    a.bonus.percentual = percentualBonus(a.bonus);
    for (const evento of a.bonus.log ?? []) {
      const r = evento.reversaoDeposito;
      if (r !== undefined && (!r || typeof r.assinatura !== "string" ||
        ![r.saldoAntes, r.depositoAntes, r.bonusAntes, r.ganhoAntes].every(v => typeof v === "number" && Number.isFinite(v) && v >= 0))) delete evento.reversaoDeposito;
    }
    a.params.splitPct = percentualSplit(a);
    if (a.params.vestAlavancagem !== undefined && (typeof a.params.vestAlavancagem !== "number" || !Number.isInteger(a.params.vestAlavancagem) || a.params.vestAlavancagem < 1 || a.params.vestAlavancagem > maxAlavancagemVest(a, k))) delete a.params.vestAlavancagem;
    if (a.params.vestPrecoIndice !== undefined && (typeof a.params.vestPrecoIndice !== "number" || !Number.isFinite(a.params.vestPrecoIndice) || a.params.vestPrecoIndice < 0)) delete a.params.vestPrecoIndice;
    if (a.params.saqueDebitadoMesa !== undefined && (!Number.isFinite(a.params.saqueDebitadoMesa) || a.params.saqueDebitadoMesa < 0)) delete a.params.saqueDebitadoMesa;
    if (a.params.comissaoPorContrato !== undefined && (typeof a.params.comissaoPorContrato !== "number" || !Number.isFinite(a.params.comissaoPorContrato) || a.params.comissaoPorContrato < 0)) delete a.params.comissaoPorContrato;
    if (a.params.spreadPontosCfd !== undefined && (!Number.isFinite(a.params.spreadPontosCfd) || a.params.spreadPontosCfd < 0)) delete a.params.spreadPontosCfd;
    if (a.params.corretoraCfd !== undefined && !["manual", "hfm", "fot", "outra"].includes(a.params.corretoraCfd)) delete a.params.corretoraCfd;
    if (a.params.alavancagem !== undefined && (typeof a.params.alavancagem !== "number" || !Number.isFinite(a.params.alavancagem) || a.params.alavancagem < 1)) delete a.params.alavancagem;
    const d = defaultAssetsBase[k].params;
    if (typeof a.params.marginPerLot !== "number") a.params.marginPerLot = d.marginPerLot;
    if (typeof a.params.stopoutPct !== "number") a.params.stopoutPct = d.stopoutPct;
    if (typeof a.params.saqueAprovada !== "number") a.params.saqueAprovada = 0;
    if (typeof a.params.folgaExtraPct !== "number") a.params.folgaExtraPct = d.folgaExtraPct;
  }
  if (p.assets.saque2.params.ativoReal !== "ouro" && p.assets.saque2.params.ativoReal !== "nasdaq") p.assets.saque2.params.ativoReal = "ouro";
  if (p.payoutRegistros !== undefined) {
    const entradas = p.payoutRegistros && typeof p.payoutRegistros === "object" && !Array.isArray(p.payoutRegistros) ? Object.entries(p.payoutRegistros) : [];
    p.payoutRegistros = Object.fromEntries(entradas.filter(([id, registro]) => {
      const r = registro as PayoutRegistro | null;
      return /^\d+$/.test(id) && r && ["elegivel", "solicitado", "recebido"].includes(r.status) &&
        Number.isFinite(r.atualizadoEm) && (r.valorRecebido === undefined || (Number.isFinite(r.valorRecebido) && r.valorRecebido >= 0));
    }));
  }
  if (!Array.isArray(p.log)) p.log = [];
  for (const e of p.log) {
    if (e.continuacaoSaque !== undefined) {
      const c = e.continuacaoSaque;
      const campos = ["numero", "saldoAntes", "saldoDepois", "bruto", "liquido", "resultadoAcumulado", "divida", "forexProprio", "forexBonus", "bonusUtilizado", "bonusCap"];
      if (!c || !["ouro", "nasdaq"].includes(c.origem) || !campos.every(k => Number.isFinite(c[k])) || !Number.isInteger(c.numero) || c.numero < 2) delete e.continuacaoSaque;
    }
    // Corrige registros antigos de reprovação: o bônus recuperado vira dinheiro
    // sacável, portanto não deve ser descontado do resultado líquido do usuário.
    if (e.tipo === "reprovada" && e.reparadoResultadoReprovacao !== true &&
        typeof e.bruto === "number" && Number.isFinite(e.bruto) &&
        typeof e.custoProprioCiclo === "number" && Number.isFinite(e.custoProprioCiclo)) {
      if (e.day === 1) e.custoProprioCiclo += Math.max(0, Number(e.taxaCobrada) || 0);
      e.resultadoReal = Math.round((e.bruto - Math.max(0, e.custoProprioCiclo)) * 100) / 100;
      e.reparadoResultadoReprovacao = true;
    }
  }
  if (typeof p.cfdBalance !== "number") p.cfdBalance = 0;
  if (!Number.isFinite(p.forexSaldoReal)) p.forexSaldoReal = ASSETS.reduce((v, k) => v + Math.max(0, p.assets[k].bonus.deposito || 0), 0);
  if (!p.counts) p.counts = { aprovadas: 0, reprovadas: 0 };
  repararUltimoProfitComCustoRegistrado(p);
  if (typeof p.totalGasto !== "number") p.totalGasto = 0;
  if (!p.activeTab) p.activeTab = "nasdaq";
  if (p.movimentacoesMesa !== undefined) {
    const m = normalizarMovimentacoes(p.movimentacoesMesa);
    if (m) p.movimentacoesMesa = m; else delete p.movimentacoesMesa;
  }
  sincronizarParametros(p as State);
  return p as State;
}

export const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const fmtSigned = (n: number) => (n >= 0 ? "+" : "-") + "$" + fmt(Math.abs(n));
export function parseNum(s: unknown): number {
  if (typeof s !== "string") return parseFloat(String(s)) || 0;
  const n = parseFloat(s.trim().replace(",", "."));
  return isNaN(n) ? 0 : n;
}

/** Interpreta quantias inseridas manualmente sem converter entradas inválidas em zero.
 * Aceita 1200,50, 1.200,50 e 1200.50; rejeita texto, Infinity e negativos.
 */
export function parseValorFinanceiro(input: string): number | null {
  const value = input.trim().replace(/\s/g, "");
  if (!value) return null;
  const brasileiro = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(value);
  const simples = /^\d+(?:[.,]\d+)?$/.test(value);
  if (!brasileiro && !simples) return null;
  const normalizado = brasileiro ? value.replace(/\./g, "").replace(",", ".") : value.replace(",", ".");
  const n = Number(normalizado);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Resultado CFD pode ser negativo (perda); rejeita quantias malformadas. */
export function parseResultadoCfd(input: string): number | null {
  const s = input.trim();
  const negative = s.startsWith("-");
  const unsigned = s.startsWith("-") || s.startsWith("+") ? s.slice(1) : s;
  const value = parseValorFinanceiro(unsigned);
  if (value === null) return null;
  return negative ? -value : value;
}

export function clampDayIndex(a: Asset): number {
  if (a.days.length === 0) { a.attempt.currentDayIndex = 0; return -1; }
  if (a.attempt.currentDayIndex >= a.days.length) a.attempt.currentDayIndex = a.days.length - 1;
  if (a.attempt.currentDayIndex < 0) a.attempt.currentDayIndex = 0;
  return a.attempt.currentDayIndex;
}

export interface DayCalc {
  limiteDoCard?: number;
  ticksReprova?: number | undefined;
  valorTickMesa?: number;
  pontos: number; custoSePassar: number; passa: number; pontosReprova: number; reprova: number;
  dividaHoje: number; alvoBruto: number; liquidoSeReprovar: number; bateuAlvo: boolean;
}

/** Topstep 50K. Valores de abertura de cada sessão, após o ajuste EOD anterior. */
export function limitesTopstep(a: Asset, key: AssetKey, indice: number) {
  const avaliacao = diasAvaliacaoAtivo(a, key);
  const inicial = indice < avaliacao ? 50000 : 0;
  const resultados = a.attempt.resultadosMesaEod ?? {};
  const posSaque = key === "saque2";
  let saldo = posSaque ? resultados.posSaque ?? 0 : inicial;
  let piso = posSaque ? 0 : inicial - a.params.mll;
  for (let i = indice < avaliacao ? 0 : avaliacao; i < indice; i++) {
    const resultado = resultadoMesaDia(a, i);
    saldo = Math.round((saldo + resultado) * 100) / 100;
    piso = Math.max(piso, Math.min(inicial, Math.round((saldo - a.params.mll) * 100) / 100));
  }
  return { saldo, piso, distancia: Math.max(0, Math.round((saldo - piso) * 100) / 100) };
}

/** Tradeify 50K: avaliação móvel sem trava; Sim Funded trava em 50.100. */
export function limitesTradeify(a: Asset, key: AssetKey, indice: number) {
  const avaliacao = diasAvaliacaoAtivo(a, key);
  const financiada = indice >= avaliacao;
  const resultados = a.attempt.resultadosMesaEod ?? {};
  const posSaque = key === "saque2";
  let piso = posSaque ? 50100 : 50000 - a.params.mll;
  let saldo = posSaque ? resultados.posSaque ?? piso : 50000;
  for (let i = financiada ? avaliacao : 0; i < indice; i++) {
    saldo = Math.round((saldo + (resultadoMesaDia(a, i))) * 100) / 100;
    const novoPiso = Math.round((saldo - a.params.mll) * 100) / 100;
    piso = Math.max(piso, financiada ? Math.min(50100, novoPiso) : novoPiso);
  }
  return { saldo, piso, distancia: Math.max(0, Math.round((saldo - piso) * 100) / 100) };
}

/** Lucid Flex: valores relativos ao saldo nominal, válidos também para 25K. */
export function limitesLucid(a: Asset, key: AssetKey, indice: number) {
  const avaliacao = diasAvaliacaoAtivo(a, key);
  let saldo = 0, piso = -a.params.mll;
  for (let i = indice < avaliacao ? 0 : avaliacao; i < indice; i++) {
    saldo = Math.round((saldo + (resultadoMesaDia(a, i))) * 100) / 100;
    piso = Math.max(piso, Math.min(100, saldo - a.params.mll));
  }
  return {saldo, piso, distancia: Math.max(0, Math.round((saldo - piso) * 100) / 100)};
}

/** Projeção sobre metas planejadas, não um limite efetivo confirmado pela mesa. */
export function lossLimitGoldProjetado(a: Asset, indice: number): number {
  if (a.mesaFuturos === "vest") return limitesVest(a, "ouro", indice).distancia;
  if (a.mesaFuturos === "lucid") return limitesLucid(a, "ouro", indice).distancia;
  if (a.mesaFuturos === "topstep") return limitesTopstep(a, "ouro", indice).distancia;
  
  if (a.mesaConfig) return a.params.mll;
  if ((a.mesaFuturos ?? "tradefive") === "tradefive") return limitesTradeify(a, "ouro", indice).distancia;
  const avaliacao = diasAvaliacaoGold(a);
  if (indice <= avaliacao) return a.params.mll;
  const metasAnteriores = a.days.slice(avaliacao, indice).reduce((soma, _dia, i) => soma + resultadoMesaDia(a, avaliacao + i), 0);
  return Math.max(0, a.params.mll * (1 + metasAnteriores / 50000));
}

export function lossLimitGoldEfetivo(a: Asset, indice: number): number {
  if (a.mesaFuturos === "topstep") return limitesTopstep(a, "ouro", indice).distancia;
  
  if (a.mesaConfig) return dayMll(a, a.days[indice] ?? {mnq:0, lotes:0, meta:0});
  const manual = a.days[indice]?.mll;
  return typeof manual === "number" && Number.isFinite(manual) && manual > 0 ? manual : lossLimitGoldProjetado(a, indice);
}

/** Custos CFD realmente liquidados nos dias já avançados do ciclo ainda aberto. */
/** Progresso comum da conta da mesa entre ouro e Nasdaq no ciclo aberto. */
export function indiceCompartilhadoMesa(s: State): number {
  let ultimoFechamento = -1;
  for (let i = s.log.length - 1; i >= 0; i--) {
    const e = s.log[i]!;
    if ((e.asset === "ouro" || e.asset === "nasdaq") && e.tipo !== "profit") { ultimoFechamento = i; break; }
  }
  const avancados = s.log.slice(ultimoFechamento + 1).filter(e =>
    (e.asset === "ouro" || e.asset === "nasdaq") && e.tipo === "profit").length;
  return avancados || Math.max(s.assets.ouro.attempt.currentDayIndex, s.assets.nasdaq.attempt.currentDayIndex);
}

/** Custos próprios reais do ciclo aberto, somando dias operados em ouro e Nasdaq. */
export function custosReaisCiclo(log: LogEntry[], key: AssetKey): Record<number, number> {
  const compartilhado = key === "ouro" || key === "nasdaq";
  const ativos = compartilhado ? ["ouro", "nasdaq"] : [key];
  let ultimoFechamento = -1;
  for (let i = log.length - 1; i >= 0; i--) {
    if (ativos.includes(log[i]!.asset) && log[i]!.tipo !== "profit") { ultimoFechamento = i; break; }
  }
  const custos: Record<number, number> = {};
  for (const evento of log.slice(ultimoFechamento + 1)) {
    if (!ativos.includes(evento.asset) || evento.tipo !== "profit" || !Number.isFinite(evento.cfdReal)) continue;
    // A dívida da estratégia considera a perda CFD integral, mesmo quando parte
    // dela foi coberta pelo bônus, e soma a taxa da mesa cobrada no dia.
    const perdaCfd = Math.abs(Number(evento.cfdReal));
    const taxaMesa = Math.max(0, Number(evento.taxaCobrada) || 0);
    custos[evento.day - 1] = (custos[evento.day - 1] ?? 0) + perdaCfd + taxaMesa;
  }
  return custos;
}

export function computeAssetCalcs(a: Asset, key: AssetKey, continuidade?: { divida: number; limites: number[] }, custosReaisPorDia: Record<number, number> = {}): DayCalc[] {
  const { mnq: mnqPt, hfm: hfmPt, taxa, lucroDesejado } = a.params;
  const incluiPretensao = key === "saque2";
  const spread = Number.isFinite(a.params.spreadPontosCfd) ? Math.max(0, a.params.spreadPontosCfd ?? 0) : 0;
  // Quando D1 já foi liquidado, custoProprioDia inclui a taxa inicial; não somá-la novamente.
  const taxaInicialPendente = Number.isFinite(custosReaisPorDia[0]) ? 0 : taxa;
  let divida = taxaInicialPendente + (continuidade?.divida ?? 0);
  return a.days.map((d) => {

    // GC-PERP: exposição nocional em USD; variação em pontos relativa ao preço de entrada.
    const precoVest = a.params.vestPrecoIndice ?? 0;
    const exp = a.mesaFuturos === "vest" ? (precoVest > 0 ? exposicaoVestUsd(a, d) / precoVest : 0) : d.mnq * mnqPt;
    const pontos = exp > 0 ? d.meta / exp : 0;
    // Spread de ida e volta: custo adicional na aprovação e redução do ganho na reprovação.
    // O valor informado já representa o custo efetivo total, para não cobrar duas vezes.
    const custoSePassar = (pontos + spread) * d.lotes * hfmPt;
    const indice = a.days.indexOf(d);
    const stopManual = d.stopPlanejadoTopstep;
    const limiteAutomatico = continuidade?.limites[indice];
    const limite = limiteAutomatico !== undefined && !(Number.isFinite(d.mll) && (d.mll ?? 0) > 0) && !(Number.isFinite(d.stopPlanejadoTopstep) && (d.stopPlanejadoTopstep ?? 0) > 0) ? limiteAutomatico : a.mesaFuturos === "topstep" ? (typeof stopManual === "number" && Number.isFinite(stopManual) && stopManual > 0
      ? stopManual : limitesTopstep(a, key, indice).distancia) : a.mesaFuturos === "tradefive" && !d.mll ? limitesTradeify(a, key, indice).distancia
      : a.mesaFuturos === "lucid" && d.mll === undefined ? limitesLucid(a, key, indice).distancia
      : a.mesaFuturos === "vest" && d.mll === undefined ? limitesVest(a, key, indice).distancia
      : key === "ouro" || a.mesaConfig ? lossLimitGoldEfetivo(a, indice) : dayMll(a, d);
    const pontosAtePiso = exp > 0 ? Math.max(0, limite - (a.mesaFuturos === "vest" ? taxasMesaDia(a, d) : 0)) / exp : 0;
    const ativo = key === "saque2" ? (a.params.ativoReal ?? "ouro") : key;
    const ticksPorPonto = ativo === "ouro" ? 10 : 4;
    // Primeiro tick negociável que toca ou atravessa o piso da mesa.
    const ticksReprova = exp > 0 && a.mesaFuturos !== "vest"
      ? Math.ceil(Number((pontosAtePiso * ticksPorPonto).toFixed(10))) : undefined;
    const pontosReprovaPeloPiso = ticksReprova === undefined ? pontosAtePiso : ticksReprova / ticksPorPonto;
    // No GC-PERP, a variação contrária informada define o movimento de referência
    // para o hedge, mas nunca pode ultrapassar a distância real até o piso da conta.
    // Assim, a Vest quebra no primeiro limite atingido: stop informado ou loss limit.
    const movimentoContraVest = a.mesaFuturos === "vest" && typeof d.vestMgcContratos !== "number" && Number.isFinite(d.vestVariacaoContrariaPontos)
      ? Math.max(0, d.vestVariacaoContrariaPontos ?? 0) : 0;
    const pontosReprova = movimentoContraVest > 0
      ? Math.min(movimentoContraVest, pontosReprovaPeloPiso)
      : pontosReprovaPeloPiso;
    const reprova = (pontosReprova - spread) * d.lotes * hfmPt;
    const dividaReal = divida;
    const dividaHoje = incluiPretensao ? dividaReal + lucroDesejado : dividaReal;
    const alvoBruto = incluiPretensao ? dividaHoje : dividaReal + lucroDesejado;
    const liquidoSeReprovar = reprova - dividaReal;
    // Dias já liquidados usam o custo CFD real (incluindo spread/slippage efetivo);
    // dias atuais e futuros continuam usando a estimativa configurada.
    divida += Number.isFinite(custosReaisPorDia[indice]) ? custosReaisPorDia[indice]! : custoSePassar;
    return { pontos, limiteDoCard: limite, ticksReprova, valorTickMesa: exp / ticksPorPonto, custoSePassar, passa: -custoSePassar, pontosReprova, reprova, dividaHoje, alvoBruto, liquidoSeReprovar, bateuAlvo: liquidoSeReprovar >= lucroDesejado * 0.98 };
  });
}

/** Calcula lotes CFD sequencialmente para atingir o lucro desejado em qualquer reprovação.
 * Não altera o ativo recebido; preserva dias anteriores ao dia operacional atual.
 * O spread informado é custo efetivo total, em pontos do mesmo ativo usado no cálculo CFD.
 */
export function ajustarLotesParaLucro(a: Asset, key: AssetKey, alvo: number, custosReaisPorDia: Record<number, number> = {}): { dias: Day[]; erro?: string } {
  if (!Number.isFinite(alvo) || alvo < 0) return { dias: a.days, erro: "Informe um lucro desejado válido." };
  const copia: Asset = { ...a, params: { ...a.params, lucroDesejado: alvo }, days: a.days.map(d => ({ ...d })) };
  const spread = Math.max(0, copia.params.spreadPontosCfd ?? 0);
  const inicio = Math.max(0, copia.attempt.currentDayIndex);
  for (let i = inicio; i < copia.days.length; i++) {
    const dia = copia.days[i]!;
    const calculo = computeAssetCalcs(copia, key, undefined, custosReaisPorDia)[i];
    if (!calculo || !Number.isFinite(calculo.pontosReprova) || calculo.pontosReprova <= spread || copia.params.hfm <= 0) {
      return { dias: a.days, erro: `D${i + 1}: o limite e o spread não permitem projetar ganho no CFD.` };
    }
    // alvoBruto incorpora taxa da mesa, perdas CFD dos dias anteriores e lucro pretendido.
    const coeficiente = (calculo.pontosReprova - spread) * copia.params.hfm;
    const ideal = calculo.alvoBruto / coeficiente;
    if (!Number.isFinite(ideal) || ideal < 0 || ideal > 1000) return { dias: a.days, erro: `D${i + 1}: lote calculado fora da faixa válida.` };
    // Arredonda para cima em passos de 0,01; o lucro fica no mínimo próximo ao alvo.
    dia.lotes = Math.max(0.01, Math.ceil((ideal - 1e-9) * 100) / 100);
  }
  return { dias: copia.days };
}

export function nextLogId(s: State) { return s.log.reduce((m, e) => Math.max(m, e.id || 0), 0) + 1; }
/** Serialização estável: a ordem das propriedades não pode bloquear um desfazimento válido. */
function serializarEstavel(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(serializarEstavel).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((key) => `${JSON.stringify(key)}:${serializarEstavel(obj[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
/** Inclui saldo, resultado CFD, crédito, depósitos e logs de movimentação. */
function dadosAssinaturaForex(s: State) {
  return {
    cfdBalance: s.cfdBalance, forexSaldoReal: s.forexSaldoReal,
    bonus: ASSETS.map((key) => s.assets[key].bonus),
  };
}
function assinaturaForex(s: State): string {
  return serializarEstavel(dadosAssinaturaForex(s));
}
function pushLog(s: State, e: Omit<LogEntry, "id" | "ts">) {
  s.log.push({ ...e, id: nextLogId(s), ts: Date.now(), assinaturaForexApos: assinaturaForex(s) } as LogEntry);
}
export function podeDesfazerUltimaOperacao(s: State): boolean {
  const last = s.log.at(-1);
  // Sem assinatura (registros antigos), não há como garantir que o saldo não mudou.
  if (!last?.assinaturaForexApos) return false;
  try {
    // Aceita registros antigos com JSON não ordenado, mas exige igualdade real dos valores.
    return serializarEstavel(JSON.parse(last.assinaturaForexApos)) === serializarEstavel(dadosAssinaturaForex(s));
  } catch {
    return false;
  }
}

/**
 * Quando ainda não há depósito próprio registrado, estima a divisão da perda
 * usando o aporte recomendado do dia. É apenas um registro contábil: não
 * credita saldo nem bônus fictícios no Forex.
 */
function estimarCustoProprioSemDeposito(s: State, key: AssetKey, indice: number, custo: number) {
  const a = s.assets[key];
  const saldoReal = Math.max(0, s.forexSaldoReal ?? ASSETS.reduce(
    (total, k) => total + Math.max(0, s.assets[k].bonus.deposito || 0), 0,
  ));
  if (saldoReal > 0 || !(custo > 0)) return null;

  const dia = a.days[indice];
  if (!dia) return null;
  const margem = Math.max(0, a.params.marginPerLot || 0) * Math.max(0, dia.lotes || 0);
  const stopout = Math.max(0, a.params.stopoutPct ?? 30) / 100;
  const necessario = Math.max(margem, margem * stopout + custo);
  const bonusAtual = ASSETS.reduce(
    (total, k) => total + Math.max(0, s.assets[k].bonus.bonusAtual || 0), 0,
  );
  const falta = Math.max(0, necessario - saldoReal - bonusAtual);
  const pct = percentualBonus(a.bonus);
  const capRestante = Math.max(0, (a.bonus.bonusCap || 0) - (a.bonus.bonusGanhoTotal || 0));
  const aporteRecomendado = aporteMinimoComBonus(falta, pct, capRestante);
  const bonusNovo = Math.min(aporteRecomendado * pct / 100, capRestante);

  // Aporte próprio virtual é considerado antes do bônus, como ocorreria após
  // o depósito recomendado; o valor nunca ultrapassa a perda efetiva do CFD.
  const proprio = Math.min(custo, saldoReal + aporteRecomendado);
  const bonus = Math.min(Math.max(0, custo - proprio), bonusAtual + bonusNovo);
  return { custoProprio: proprio, custoBonus: bonus };
}

function debitarCustoDoBonus(s: State, key: AssetKey, custo: number) {
  if (!(custo > 0)) return { proporcaoPropria: 1, custoProprio: 0, custoBonus: 0 };
  const saldoReal = Math.max(0, s.forexSaldoReal ?? 0);
  const custoProprio = Math.min(custo, saldoReal);
  let restante = custo - custoProprio;
  const custoBonus = restante;
  // O crédito da corretora é compartilhado: nunca consumir bônus enquanto houver saldo real.
  for (const k of [key, ...ASSETS.filter((x) => x !== key)]) {
    const b = s.assets[k].bonus;
    const deducao = Math.min(Math.max(0, b.bonusAtual), restante);
    b.bonusAtual = Math.max(0, b.bonusAtual - deducao);
    restante -= deducao;
    if (restante <= 0) break;
  }
  const b = s.assets[key].bonus;
  b.deposito = Math.max(0, (b.deposito || 0) - custoProprio);
  return { proporcaoPropria: custoProprio / custo, custoProprio, custoBonus: custoBonus - restante };
}

/** realCfd: valor real liquidado no CFD (perda negativa). Sem ele, usa o teórico. */
export function handleProfit(s: State, key: AssetKey, realCfd?: number) {
  sincronizarParametros(s);
  const a = s.assets[key];
  const idx = key === "ouro" || key === "nasdaq"
    ? Math.min(a.days.length - 1, Math.max(0, indiceCompartilhadoMesa(s)))
    : clampDayIndex(a);
  if (idx < 0) return;
  a.attempt.currentDayIndex = idx;
  const calc = { ...calculosDoEstado(s, key)[idx]! };
  const teorico = -calc.custoSePassar;
  if (typeof realCfd === "number" && Number.isFinite(realCfd)) calc.custoSePassar = -Math.abs(realCfd);
  const isLast = idx === a.days.length - 1;
  const prev = { prevAttempt: structuredClone(a.attempt), ...((key === "ouro" || key === "nasdaq") ? { prevOtherAssetAttempt: structuredClone(s.assets[key === "ouro" ? "nasdaq" : "ouro"].attempt) } : {}), ...(a.attempt.resultadosMesaEod ? { prevResultadosMesaEod: {...a.attempt.resultadosMesaEod} } : {}), prevBonusTodos: Object.fromEntries(ASSETS.map((k) => [k, structuredClone(s.assets[k].bonus)])) as Record<AssetKey, Bonus>, prevForexSaldoReal: s.forexSaldoReal, prevCfdBalance: s.cfdBalance, prevCounts: { ...s.counts }, prevDayIndex: a.attempt.currentDayIndex, prevCycleCost: a.attempt.cycleCost || 0, prevCustoProprioAcumulado: a.attempt.custoProprioAcumulado || 0, prevTotalGasto: s.totalGasto, prevBonusDeposito: a.bonus.deposito || 0, prevBonusAtual: a.bonus.bonusAtual || 0 };
  const taxaCobrada = idx === 0 ? a.params.taxa : 0;
  const custoDoDia = calc.custoSePassar + taxaCobrada;
  const resultadoMesa = resultadoMesaDia(a, idx);
  // Mantém os resultados da etapa concluída mesmo quando o último card reinicia a tentativa.
  // Ao iniciar um novo ciclo após aprovação/reprovação, descarta o mapa da etapa anterior.
  const ultimoEventoMesa = [...s.log].reverse().find((evento) => evento.asset === "ouro" || evento.asset === "nasdaq");
  const resultadosAnteriores = idx === 0 && ultimoEventoMesa?.tipo !== "profit"
    ? {}
    : (a.attempt.resultadosMesaEod ?? {});
  const resultadosAtualizados = { ...resultadosAnteriores, [String(idx)]: resultadoMesa };
  const continuacao = key === "saque2" ? simularSaque2(s, percentualBonus(a.bonus), {indice: idx, custo: calc.custoSePassar, resultadoMesa}) : null;
  const saque = isLast
    ? key === "saque2" ? continuacao?.segundo.saque ?? 0
      : projetarPrimeiroPayout(a, key).liquido
    : 0;
  const delta = saque - custoDoDia;
  const cicloCusto = prev.prevCycleCost + custoDoDia;
  const custoCfdAbsoluto = Math.abs(calc.custoSePassar);
  const deb = debitarCustoDoBonus(s, key, custoCfdAbsoluto);
  // custoSePassar é negativo quando há perda; aplicar o próprio delta evita creditar o saldo por engano.
  atualizarSaldoReal(s, calc.custoSePassar);
  const estimativaSemDeposito = estimarCustoProprioSemDeposito(s, key, idx, custoCfdAbsoluto);
  const custoProprioCfd = estimativaSemDeposito?.custoProprio ?? deb.custoProprio;
  const custoBonusCfd = estimativaSemDeposito?.custoBonus ?? deb.custoBonus;
  const proporcaoPropria = custoCfdAbsoluto > 0 ? custoProprioCfd / custoCfdAbsoluto : 1;
  const custoProprioDia = taxaCobrada + custoProprioCfd;
  const custoProprioAcumulado = prev.prevCustoProprioAcumulado + custoProprioDia;
  const resultadoReal = isLast ? saque - custoProprioAcumulado : null;
  let tipo: "profit" | "aprovada";
  if (isLast) {
    tipo = "aprovada"; s.counts.aprovadas++;
    a.attempt = freshAttempt();
    a.attempt.resultadosMesaEod = resultadosAtualizados;
    if (key === "ouro" || key === "nasdaq") {
      const outroAtivo = s.assets[key === "ouro" ? "nasdaq" : "ouro"];
      outroAtivo.attempt = freshAttempt();
      outroAtivo.attempt.resultadosMesaEod = resultadosAtualizados;
    }
  } else {
    // Persiste o resultado realizado do dia para as barras de meta e consistência.
    a.attempt.resultadosMesaEod = resultadosAtualizados;
    tipo = "profit"; a.attempt.currentDayIndex = idx + 1; a.attempt.cycleCost = cicloCusto; a.attempt.custoProprioAcumulado = custoProprioAcumulado;
    if (key === "ouro" || key === "nasdaq") {
      const outroAtivo = s.assets[key === "ouro" ? "nasdaq" : "ouro"];
      outroAtivo.attempt.currentDayIndex = idx + 1;
      outroAtivo.attempt.resultadosMesaEod = resultadosAtualizados;
    }
  }
  s.cfdBalance += delta;
  s.totalGasto += taxaCobrada;
  const registroSaque = continuacao && isLast ? {
    origem: continuacao.origemKey, numero: continuacao.numeroCiclo,
    saldoAntes: continuacao.baseSaque2, saldoDepois: continuacao.baseSaque2 - continuacao.saque2Bruto!,
    bruto: continuacao.saque2Bruto!, liquido: saque,
    resultadoAcumulado: continuacao.resultadoAcumulado,
    divida: Math.max(0, continuacao.dividaAnterior - continuacao.segundo.resultadoFinal),
    forexProprio: continuacao.segundo.proprioRecuperavel, forexBonus: continuacao.segundo.bonusRestante,
    bonusUtilizado: continuacao.bonusUtilizado + continuacao.segundo.bonusTotal, bonusCap: continuacao.segundo.bonusCap,
  } satisfies ContinuacaoSaque : undefined;
  pushLog(s, { ...(continuacao ? {origemSaque: continuacao.origemKey, resultadoMesa} : {}), ...(registroSaque ? {continuacaoSaque: registroSaque} : {}), asset: key, day: idx + 1, tipo, delta, saldoApos: s.cfdBalance, custoDia: calc.custoSePassar, custoCiclo: cicloCusto, taxaCobrada, saque, proporcaoPropria, custoProprioDia, custoBonusDia: custoBonusCfd, custoProprioCiclo: isLast ? custoProprioAcumulado : null, resultadoReal, cfdTeorico: teorico, cfdReal: calc.custoSePassar, spread: Math.abs(teorico) - Math.abs(calc.custoSePassar), ...prev });

  // Ao avançar por Profit, recalcula automaticamente os lotes dos dias restantes.
  // A nova dívida inclui a taxa inicial e a perda CFD integral já realizada,
  // independentemente de ela ter sido paga com saldo próprio ou bônus.
  if (!isLast && a.params.lucroDesejado > 0) {
    const custosRealizados = custosReaisCiclo(s.log, key);
    const recalculo = ajustarLotesParaLucro(a, key, a.params.lucroDesejado, custosRealizados);
    if (!recalculo.erro) a.days = recalculo.dias;
  }
}

export function handleStop(s: State, key: AssetKey, realCfd?: number) {
  const a = s.assets[key];
  const idx = key === "ouro" || key === "nasdaq"
    ? Math.min(a.days.length - 1, Math.max(0, indiceCompartilhadoMesa(s)))
    : clampDayIndex(a);
  if (idx < 0) return;
  a.attempt.currentDayIndex = idx;
  const calc = { ...calculosDoEstado(s, key)[idx]! };
  const teorico = calc.reprova;
  if (typeof realCfd === "number" && Number.isFinite(realCfd)) calc.reprova = realCfd;
  const taxaCobrada = idx === 0 ? a.params.taxa : 0;
  const delta = calc.reprova - taxaCobrada;
  const prev = { prevAttempt: structuredClone(a.attempt), ...((key === "ouro" || key === "nasdaq") ? { prevOtherAssetAttempt: structuredClone(s.assets[key === "ouro" ? "nasdaq" : "ouro"].attempt) } : {}), ...(a.attempt.resultadosMesaEod ? { prevResultadosMesaEod: {...a.attempt.resultadosMesaEod} } : {}), prevBonusTodos: Object.fromEntries(ASSETS.map((k) => [k, structuredClone(s.assets[k].bonus)])) as Record<AssetKey, Bonus>, prevForexSaldoReal: s.forexSaldoReal, prevCfdBalance: s.cfdBalance, prevCounts: { ...s.counts }, prevDayIndex: a.attempt.currentDayIndex, prevCycleCost: a.attempt.cycleCost || 0, prevCustoProprioAcumulado: a.attempt.custoProprioAcumulado || 0, prevTotalGasto: s.totalGasto, prevBonusDeposito: a.bonus.deposito || 0, prevBonusAtual: a.bonus.bonusAtual || 0 };
  const custoTotalCiclo = prev.prevCycleCost + taxaCobrada;
  const deb = calc.reprova < 0
    ? debitarCustoDoBonus(s, key, -calc.reprova)
    : { proporcaoPropria: 1, custoProprio: 0, custoBonus: 0 };
  if (calc.reprova >= 0) a.bonus.deposito = (a.bonus.deposito || 0) + calc.reprova;
  atualizarSaldoReal(s, calc.reprova);
  const custoProprioDia = deb.custoProprio;
  // Reconstrói o custo próprio do ciclo pelos lançamentos deste ciclo.
  // O acumulador da tentativa pode estar desatualizado em dados legados/reparados.
  const ultimoFechamento = [...s.log].reverse().find(e =>
    e.asset === key && (e.tipo === "aprovada" || e.tipo === "reprovada"));
  const profitsDoCiclo = s.log.filter(e =>
    e.asset === key && e.tipo === "profit" &&
    (!ultimoFechamento || e.id > ultimoFechamento.id));
  const custoProprioAnterior = profitsDoCiclo.reduce((total, e) =>
    total + (typeof e.custoProprioDia === "number" && Number.isFinite(e.custoProprioDia)
      ? Math.max(0, e.custoProprioDia) : 0), 0);
  const taxaInicialAindaNaoRegistrada = profitsDoCiclo.length === 0 && idx === 0 ? taxaCobrada : 0;
  const custoProprioCiclo = custoProprioAnterior + custoProprioDia + taxaInicialAindaNaoRegistrada;
  const resultadoReal = Math.round((calc.reprova - custoProprioCiclo) * 100) / 100;
  s.cfdBalance += delta;
  s.totalGasto += taxaCobrada;
  s.counts.reprovadas++;
  a.attempt = freshAttempt();
  if (key === "ouro" || key === "nasdaq") s.assets[key === "ouro" ? "nasdaq" : "ouro"].attempt = freshAttempt();
  pushLog(s, { ...(key === "saque2" ? {origemSaque: a.params.ativoReal === "nasdaq" ? "nasdaq" as const : "ouro" as const} : {}), asset: key, day: idx + 1, tipo: "reprovada", delta, saldoApos: s.cfdBalance, bruto: calc.reprova, taxaCobrada, custoCiclo: custoTotalCiclo, proporcaoPropria: deb.proporcaoPropria, custoProprioDia, custoBonusDia: deb.custoBonus, custoProprioCiclo, resultadoReal, custoProprioDia, custoBonusDia: deb.custoBonus, reparadoResultadoReprovacao: true, cfdTeorico: teorico, cfdReal: calc.reprova, spread: calc.reprova - teorico, ...prev });
}

export function undoLast(s: State) {
  if (!podeDesfazerUltimaOperacao(s)) return;
  const last = s.log[s.log.length - 1];
  if (!last) return;
  if (typeof last.prevCfdBalance === "number") s.cfdBalance = last.prevCfdBalance;
  if (typeof last.prevForexSaldoReal === "number") s.forexSaldoReal = last.prevForexSaldoReal;
  if (last.prevBonusTodos) for (const k of ASSETS) s.assets[k].bonus = structuredClone(last.prevBonusTodos[k]);
  if (last.prevCounts) s.counts = last.prevCounts;
  if (typeof last.prevTotalGasto === "number") s.totalGasto = last.prevTotalGasto;
  const a = s.assets[last.asset];
  if (last.prevAttempt) a.attempt = structuredClone(last.prevAttempt);
  if (last.prevResultadosMesaEod) a.attempt.resultadosMesaEod = {...last.prevResultadosMesaEod};
  if (last.prevOtherAssetAttempt && (last.asset === "ouro" || last.asset === "nasdaq")) {
    s.assets[last.asset === "ouro" ? "nasdaq" : "ouro"].attempt = structuredClone(last.prevOtherAssetAttempt);
  }
  if (typeof last.prevDayIndex === "number") a.attempt.currentDayIndex = last.prevDayIndex;
  if (typeof last.prevCycleCost === "number") a.attempt.cycleCost = last.prevCycleCost;
  if (typeof last.prevCustoProprioAcumulado === "number") a.attempt.custoProprioAcumulado = last.prevCustoProprioAcumulado;
  if (typeof last.prevBonusDeposito === "number") a.bonus.deposito = last.prevBonusDeposito;
  if (typeof last.prevBonusAtual === "number") a.bonus.bonusAtual = last.prevBonusAtual;
  s.log.pop();
}

export function tipoLabel(tipo: string, asset: string) {
  if (tipo === "profit") return "profit (avançou)";
  if (tipo === "aprovada") return asset === "saque2" ? "saque gerado" : "conta aprovada";
  if (tipo === "reprovada") return "conta reprovada";
  return tipo;
}

/** Resultado efetivo do ciclo: quando o payout foi confirmado, usa o valor líquido recebido,
 * descontando o custo próprio histórico. Antes da confirmação, mantém a projeção gravada.
 */
export function resultadoHistoricoCiclo(s: State, fechamento: LogEntry, custoProprio = fechamento.custoProprioCiclo): number | null {
  if (fechamento.tipo === "reprovada") {
    // Recalcula reprovação com o bruto recebido menos o custo próprio real
    // dos Profits deste ciclo e o custo próprio da liquidação final.
    const anterior = [...s.log].reverse().find(e =>
      e.asset === fechamento.asset && e.id < fechamento.id &&
      (e.tipo === "aprovada" || e.tipo === "reprovada"));
    const profits = s.log.filter(e => e.asset === fechamento.asset && e.tipo === "profit" &&
      (!anterior || e.id > anterior.id) && e.id < fechamento.id);
    const custoAnterior = profits.reduce((total, e) =>
      total + (typeof e.custoProprioDia === "number" && Number.isFinite(e.custoProprioDia)
        ? Math.max(0, e.custoProprioDia) : 0), 0);
    const custoFinal = typeof fechamento.custoProprioDia === "number" && Number.isFinite(fechamento.custoProprioDia)
      ? Math.max(0, fechamento.custoProprioDia) : 0;
    const taxaInicial = profits.length === 0 && fechamento.day === 1 && Number.isFinite(fechamento.taxaCobrada)
      ? Math.max(0, fechamento.taxaCobrada) : 0;
    const bruto = typeof fechamento.bruto === "number" && Number.isFinite(fechamento.bruto)
      ? fechamento.bruto : null;
    if (bruto !== null) return Math.round((bruto - custoAnterior - custoFinal - taxaInicial) * 100) / 100;
    return typeof fechamento.resultadoReal === "number" && Number.isFinite(fechamento.resultadoReal)
      ? fechamento.resultadoReal : null;
  }
  if (fechamento.tipo !== "aprovada") {
    return typeof fechamento.resultadoReal === "number" && Number.isFinite(fechamento.resultadoReal) ? fechamento.resultadoReal : null;
  }
  const payout = s.payoutRegistros?.[String(fechamento.id)];
  if (payout?.status === "recebido" && typeof payout.valorRecebido === "number" &&
      Number.isFinite(payout.valorRecebido) && typeof custoProprio === "number" && Number.isFinite(custoProprio)) {
    return Math.round((payout.valorRecebido - Math.max(0, custoProprio)) * 100) / 100;
  }
  if (typeof fechamento.resultadoReal === "number" && Number.isFinite(fechamento.resultadoReal)) return fechamento.resultadoReal;
  if (typeof custoProprio === "number" && Number.isFinite(custoProprio)) {
    return Math.round(((fechamento.saque ?? 0) - Math.max(0, custoProprio)) * 100) / 100;
  }
  return null;
}

export function historicoTotals(s: State) {
  const ciclos = s.log.filter((e) => e.tipo === "aprovada" || e.tipo === "reprovada");
  // Usar valores históricos; payout recebido substitui a projeção somente após confirmação.
  const profit = ciclos.reduce((total, e) => {
    const resultado = resultadoHistoricoCiclo(s, e);
    return resultado === null ? total : total + resultado;
  }, 0);
  const resultadoReal = ciclos.reduce((total, e) => {
    if (e.tipo === "reprovada") {
      const corrigido = resultadoHistoricoCiclo(s, e);
      return total + (corrigido !== null ? corrigido : 0);
    }
    return total + (typeof e.resultadoReal === "number" && Number.isFinite(e.resultadoReal) ? e.resultadoReal : 0);
  }, 0);
  // Um Profit pertence ao ciclo encerrado seguinte; não pode ser somado
  // novamente por fora do custoProprioCiclo do fechamento.
  const profitsAbertos = s.log.filter(e => e.tipo === "profit" &&
    !s.log.some(f => f.asset === e.asset &&
      (f.tipo === "aprovada" || f.tipo === "reprovada") && f.id > e.id));
  const custoProprioDiasAbertos = profitsAbertos.reduce((total, e) =>
    total + (typeof e.custoProprioDia === "number" && Number.isFinite(e.custoProprioDia)
      ? Math.max(0, e.custoProprioDia) : 0), 0);
  const custoProprio = custoProprioDiasAbertos + ciclos.reduce((total, e) => {
    const fechamentoAnterior = [...s.log].reverse().find(f =>
      f.asset === e.asset && (f.tipo === "aprovada" || f.tipo === "reprovada") && f.id < e.id);
    const profitsDoCiclo = s.log.filter(p => p.asset === e.asset && p.tipo === "profit" &&
      (!fechamentoAnterior || p.id > fechamentoAnterior.id) && p.id < e.id);
    const custoDosProfits = profitsDoCiclo.reduce((soma, p) =>
      soma + (typeof p.custoProprioDia === "number" && Number.isFinite(p.custoProprioDia)
        ? Math.max(0, p.custoProprioDia) : 0), 0);
    const custoFechamento = typeof e.custoProprioDia === "number" && Number.isFinite(e.custoProprioDia)
      ? Math.max(0, e.custoProprioDia) : 0;
    const taxaInicial = profitsDoCiclo.length === 0 && e.day === 1 && Number.isFinite(e.taxaCobrada)
      ? Math.max(0, e.taxaCobrada) : 0;
    const custoCalculado = custoDosProfits + custoFechamento + taxaInicial;
    const custoRegistrado = typeof e.custoProprioCiclo === "number" && Number.isFinite(e.custoProprioCiclo)
      ? Math.max(0, e.custoProprioCiclo) : 0;
    return total + (profitsDoCiclo.length || typeof e.custoProprioDia === "number" ? custoCalculado : custoRegistrado);
  }, 0);
  return { profit, resultadoReal, custoProprio };
}

export function projetarZeragemBonus(s: State, key: AssetKey, bonusAtual: number) {
  if (!(bonusAtual > 0)) return null;
  const amostra = s.log.filter((e) => e.asset === key && typeof e.custoBonusDia === "number" && e.custoBonusDia > 0).slice(-5);
  if (!amostra.length) return null;
  const media = amostra.reduce((t, e) => t + e.custoBonusDia, 0) / amostra.length;
  if (!(media > 0)) return null;
  return { dias: bonusAtual / media, media, amostras: amostra.length };
}

export function atualizarSaldoReal(s: State, delta: number) {
  if (!Number.isFinite(delta)) return;
  s.forexSaldoReal = Math.max(0, (s.forexSaldoReal ?? 0) + delta);
}

/** Detecta movimentações posteriores, inclusive em outros ativos que usam o saldo global. */
function assinaturaCaixa(s: State): string {
  return JSON.stringify([s.forexSaldoReal, s.cfdBalance, s.totalGasto, s.log.map(e => [e.id, e.delta]),
    ASSETS.map(k => { const b = s.assets[k].bonus; return [b.deposito, b.bonusAtual, b.bonusGanhoTotal, b.bonusCap,
      b.log.map(e => [e.ts, e.tipo, e.valor, e.bonusGanho, e.bonusReduzido])]; })]);
}
export function podeReverterDeposito(s: State, key: AssetKey): boolean {
  const ultimo = s.assets[key].bonus.log.at(-1);
  const r = ultimo?.reversaoDeposito;
  return ultimo?.tipo === "deposito" && !!r &&
    [r.saldoAntes, r.depositoAntes, r.bonusAntes, r.ganhoAntes].every(v => Number.isFinite(v) && v >= 0) &&
    r.assinatura === assinaturaCaixa(s);
}
export function reverterDeposito(s: State, key: AssetKey): boolean {
  if (!podeReverterDeposito(s, key)) return false;
  const b = s.assets[key].bonus, r = b.log.at(-1)!.reversaoDeposito!;
  s.forexSaldoReal = r.saldoAntes;
  b.deposito = r.depositoAntes; b.bonusAtual = r.bonusAntes; b.bonusGanhoTotal = r.ganhoAntes;
  b.log.pop();
  return true;
}

export function aplicarDeposito(s: State, key: AssetKey, valor: number) {
  if (!Number.isFinite(valor) || valor <= 0) return;
  const b = s.assets[key].bonus;
  const espaco = Math.max(0, b.bonusCap - b.bonusGanhoTotal);
  const ganho = Math.min(valor * percentualBonus(b) / 100, espaco);
  const reversaoDeposito: ReversaoDeposito = {saldoAntes: s.forexSaldoReal ?? 0, depositoAntes: b.deposito, bonusAntes: b.bonusAtual, ganhoAntes: b.bonusGanhoTotal, assinatura: ""};
  atualizarSaldoReal(s, valor);
  b.deposito += valor; b.bonusAtual += ganho; b.bonusGanhoTotal += ganho;
  b.log.push({ ts: Date.now(), tipo: "deposito", valor, dia: s.assets[key].attempt.currentDayIndex + 1, bonusGanho: ganho, reversaoDeposito });
  reversaoDeposito.assinatura = assinaturaCaixa(s);
}

export function aplicarSaque(s: State, key: AssetKey, valor: number) {
  if (!Number.isFinite(valor) || valor <= 0) return;
  const b = s.assets[key].bonus;
  const saldoAntes = s.forexSaldoReal ?? 0;
  if (saldoAntes <= 0 || valor > saldoAntes) return;
  const proporcao = Math.min(1, valor / saldoAntes);
  const bonusReduzido = ASSETS.reduce((total, k) => {
    const credito = s.assets[k].bonus;
    const reduzido = credito.bonusAtual * proporcao;
    credito.bonusAtual = Math.max(0, credito.bonusAtual - reduzido);
    return total + reduzido;
  }, 0);
  atualizarSaldoReal(s, -valor);
  // O saldo real é global. Reduzir apenas o depósito do ativo selecionado
  // deixa valores antigos disponíveis em outros ativos e distorce os indicadores.
  // Os campos "deposito" são parcelas históricas de capital próprio, não
  // representam todo o saldo Forex (que também incorpora lucros/prejuízos).
  for (const assetKey of ASSETS) {
    const credit = s.assets[assetKey].bonus;
    credit.deposito = Math.max(0, credit.deposito * (1 - proporcao));
  }
  b.log.push({ ts: Date.now(), tipo: "saque", valor, proporcao, bonusReduzido });
}

/** Ajuste de conciliação, sem reescrever saques nem depósitos históricos. */
export function conciliarCreditoForex(s: State, key: AssetKey, creditoConfirmado: number) {
  if (!Number.isFinite(creditoConfirmado) || creditoConfirmado < 0) return;
  const anterior = ASSETS.reduce((total, k) => total + Math.max(0, s.assets[k].bonus.bonusAtual), 0);
  let diferenca = creditoConfirmado - anterior;
  if (diferenca >= 0) s.assets[key].bonus.bonusAtual += diferenca;
  else {
    for (const k of [key, ...ASSETS.filter((x) => x !== key)]) {
      const b = s.assets[k].bonus;
      const reduzido = Math.min(b.bonusAtual, -diferenca);
      b.bonusAtual -= reduzido;
      diferenca += reduzido;
      if (diferenca >= 0) break;
    }
  }
  s.assets[key].bonus.log.push({ ts: Date.now(), tipo: "ajuste_credito", valor: creditoConfirmado - anterior });
}

/** Reinicia apenas o acumulado promocional; saldos e lançamentos anteriores são preservados. */
export function reiniciarCicloBonus(s: State, key: AssetKey) {
  const b = s.assets[key].bonus;
  if (!(b.bonusGanhoTotal > 0)) return;
  b.log.push({ ts: Date.now(), tipo: "reinicio_ciclo", valor: b.bonusGanhoTotal });
  b.bonusGanhoTotal = 0;
}

export function resetBonus(s: State, key: AssetKey) {
  const b = s.assets[key].bonus;
  if (!(b.bonusAtual || 0) && !(b.deposito || 0) && !(b.bonusGanhoTotal || 0)) return;
  b.log.push({ ts: Date.now(), tipo: "reset", valor: b.bonusAtual, depositoZerado: b.deposito || 0 });
  b.bonusAtual = 0; b.deposito = 0; b.bonusGanhoTotal = 0;
}

/** Dinheiro novo mínimo que cobre a falta, contando somente bônus ainda concedível. */
export function aporteMinimoComBonus(falta: number, bonusPct: number, espacoBonus: number): number {
  const necessidade = Math.max(0, Number.isFinite(falta) ? falta : 0);
  const taxa = Math.max(0, Number.isFinite(bonusPct) ? bonusPct : 0) / 100;
  const teto = Math.max(0, Number.isFinite(espacoBonus) ? espacoBonus : 0);
  if (necessidade === 0 || taxa === 0 || teto === 0) return necessidade;
  return Math.max(necessidade / (1 + taxa), necessidade - teto);
}

/** Projeta depósitos sobre o Forex compartilhado, consumindo o teto promocional uma única vez. */
export function projetarAportesFuturos(o: {
  necessidades: number[]; perdas: number[]; indiceAtual: number;
  saldoReal: number; bonusAtual: number; bonusPct: number; bonusCapRestante: number;
}) {
  let proprio = Math.max(0, o.saldoReal || 0);
  let bonus = Math.max(0, o.bonusAtual || 0);
  let capRestante = Math.max(0, o.bonusCapRestante || 0);
  const taxa = Math.max(0, o.bonusPct || 0) / 100;
  return o.necessidades.map((necessario, indice) => {
    const proprioAntes = proprio, bonusAntes = bonus;
    const saldoAntes = proprioAntes + bonusAntes;
    if (indice < o.indiceAtual) return { proprioAntes, bonusAntes, saldoAntes, deposito: 0, bonusGanho: 0 };
    const falta = Math.max(0, necessario - saldoAntes);
    const deposito = aporteMinimoComBonus(falta, o.bonusPct, capRestante);
    const bonusGanho = Math.min(deposito * taxa, capRestante);
    capRestante = Math.max(0, capRestante - bonusGanho);
    const perda = Math.max(0, o.perdas[indice] || 0);
    const restante = Math.max(0, perda - (proprio + deposito));
    proprio = Math.max(0, proprio + deposito - perda);
    bonus = Math.max(0, bonus + bonusGanho - restante);
    return { proprioAntes, bonusAntes, saldoAntes, deposito, bonusGanho };
  });
}

/** Aporte fracionado: deposita só a parte que, somada ao bônus (pct% do depósito, limitado ao teto), cobre o necessário do dia. */
export function calcAporteFracionado(o: { margem: number; stopoutPct: number; custoDia: number; bonusPct: number; bonusCap: number; bancaIntegral: number }) {
  const margem = Math.max(0, o.margem || 0);
  // A margem precisa estar disponível para abrir a posição; depois da perda,
  // basta manter o patrimônio no nível de Stop Out (percentual da margem).
  // Não somar a margem inteira novamente à perda, pois isso superestima o caixa.
  const stopOut = Math.max(0, o.stopoutPct || 0) / 100;
  const perda = Math.max(0, o.custoDia || 0);
  const total = Math.max(margem, margem * stopOut + perda);
  const cap = Number.isFinite(o.bonusCap) ? Math.max(0, o.bonusCap) : 0;
  const proprio = aporteMinimoComBonus(total, o.bonusPct, cap);
  const bonus = total - proprio;
  const economia = Math.max(0, (o.bancaIntegral || 0) - proprio);
  return { total, proprio, bonus, economia };
}

/** Mesma base da Meta geral: até cinco dias financiados, sem lucro da avaliação.
 * Projeção 50%/90%; Lucid limita o saque bruto projetado a US$ 2.000.
 * Elegibilidade efetiva deve ser conferida na mesa.
 */
export function projetarPrimeiroPayout(a: Asset, key: AssetKey) {
  const avaliacao = diasAvaliacaoAtivo(a, key);
  const lucro = a.days.slice(avaliacao, a.mesaFuturos === "vest" ? undefined : avaliacao + 5).reduce((total, d, i) =>
    total + resultadoMesaDia(a, avaliacao + i), 0);
  const brutoSemTeto = Math.round(Math.max(0, lucro) * (a.mesaFuturos === "vest" ? 1 : 0.5) * 100) / 100;
  const bruto = a.mesaFuturos === "lucid" ? Math.min(2000, brutoSemTeto) : brutoSemTeto;
  const liquido = Math.round(bruto * percentualSplit(a)) / 100;
  return {lucro, bruto, liquido};
}

export interface CaixaDia { dia: number; necessario: number; saldoAntes: number; proprioAntes: number; bonusAntes: number; proprioDisponivel: number; bonusDisponivel: number; excedenteProprioSacavel: number; deposito: number; bonusGanho: number; perda: number; perdaPropria: number; perdaBonus: number; proprioRestante: number; bonusRestante: number; caixaAcumulado: number }
/** Caixa do ciclo completo: simula passar em todos os dias (pior caso de caixa) com aporte fracionado e bônus com teto. */
export function calcCaixaCiclo(a: Asset, key: AssetKey, bonusPct: number, inicio?: { proprio: number; bonus: number; bonusUtilizado: number }, calcs = computeAssetCalcs(a, key), saqueProjetado?: number, indiceAtual = 0) {
  const p = Math.max(0, bonusPct || 0) / 100;
  const cap = Number.isFinite(a.bonus.bonusCap) ? Math.max(0, a.bonus.bonusCap) : 0;
  const taxa = a.params.taxa || 0;
  const proprioInicial = Math.max(0, inicio?.proprio ?? 0);
  let proprio = proprioInicial, bonus = Math.max(0, inicio?.bonus ?? 0), bonusTotal = 0, depositado = 0, perdaPropriaTotal = 0, perdaBonusTotal = 0;
  const dias: CaixaDia[] = a.days.map((d, i) => {
    const perda = Math.max(0, calcs[i]?.custoSePassar ?? 0);
    const margem = Math.max(0, a.params.marginPerLot || 0) * d.lotes;
    const stopOut = Math.max(0, a.params.stopoutPct || 0) / 100;
    const necessario = Math.max(margem, margem * stopOut + perda);
    const proprioAntes = proprio;
    const bonusAntes = bonus;
    const saldoAntes = proprioAntes + bonusAntes;
    // No Saque 2, o saldo inicial já é o caixa real de hoje. Dias anteriores
    // já foram liquidados e debitados do Forex; simulá-los novamente duplica
    // a perda e pode gerar um aporte indevido no dia atual.
    if (i < indiceAtual) {
      const folgaTotal = Math.max(0, proprioAntes + bonusAntes - necessario);
      const excedenteProprioSacavel = proprioAntes > 0
        ? Math.min(proprioAntes, folgaTotal / (1 + bonusAntes / proprioAntes))
        : 0;
      return { dia: i + 1, necessario, saldoAntes, proprioAntes, bonusAntes,
        proprioDisponivel: proprioAntes, bonusDisponivel: bonusAntes,
        excedenteProprioSacavel, deposito: 0, bonusGanho: 0, perda: 0,
        perdaPropria: 0, perdaBonus: 0, proprioRestante: proprioAntes,
        bonusRestante: bonusAntes, caixaAcumulado: taxa + depositado };
    }
    const falta = Math.max(0, necessario - saldoAntes);
    const espaco = Math.max(0, cap - (inicio?.bonusUtilizado ?? 0) - bonusTotal);
    const deposito = aporteMinimoComBonus(falta, bonusPct, espaco);
    const bonusGanho = Math.min(deposito * p, espaco);
    proprio += deposito; bonus += bonusGanho; bonusTotal += bonusGanho; depositado += deposito;
    const proprioDisponivel = proprioAntes + deposito;
    const bonusDisponivel = bonusAntes + bonusGanho;
    // Estima o saque máximo do saldo próprio sem deixar a cobertura abaixo do necessário.
    // O saque também reduz o bônus proporcionalmente, conforme aplicarSaque:
    // bônusReduzido = bônusDisponível * (saque / saldoPróprioDisponível).
    // Portanto, cada real sacado reduz o saldo total em (1 + bônus/próprio).
    const folgaTotal = Math.max(0, proprioDisponivel + bonusDisponivel - necessario);
    const excedenteProprioSacavel = proprioDisponivel > 0
      ? Math.min(proprioDisponivel, folgaTotal / (1 + bonusDisponivel / proprioDisponivel))
      : 0;
    const deProprio = Math.min(perda, proprio);
    const deBonus = Math.min(Math.max(0, perda - deProprio), bonus);
    perdaPropriaTotal += deProprio;
    perdaBonusTotal += deBonus;
    proprio -= deProprio;
    bonus = Math.max(0, bonus - deBonus);
    return { dia: i + 1, necessario, saldoAntes, proprioAntes, bonusAntes, proprioDisponivel, bonusDisponivel, excedenteProprioSacavel, deposito, bonusGanho, perda, perdaPropria: deProprio, perdaBonus: deBonus, proprioRestante: proprio, bonusRestante: bonus, caixaAcumulado: taxa + depositado };
  });
  const saque = saqueProjetado ?? (key !== "saque2" ? projetarPrimeiroPayout(a, key).liquido : a.params.saqueAprovada || 0);
  const caixaMaximo = taxa + depositado;
  const recuperado = proprio + saque;
  const totalPerda = dias.reduce((acc, d) => acc + d.perda, 0);
  return { dias, taxa, totalDepositado: depositado, totalPerda, perdaPropriaTotal, perdaBonusTotal, caixaMaximo, proprioRecuperavel: proprio, saque, recuperado, resultadoFinal: recuperado - caixaMaximo - proprioInicial, bonusTotal, bonusRestante: bonus, bonusCap: cap };
}


export interface AporteUnicoDia {
  dia: number; necessario: number; saldoAntes: number; proprioAntes: number;
  bonusAntes: number; perda: number; perdaPropria: number; perdaBonus: number;
  proprioDepois: number; bonusDepois: number;
}
/**
 * Encontra o menor depósito próprio feito antes do primeiro dia que mantém
 * a cobertura de todo o ciclo sem novos depósitos. O bônus do depósito único
 * é creditado no início, respeita o teto e fica bloqueado durante a avaliação
 * quando essa opção está ativa.
 */
export function calcAporteUnicoCiclo(
  a: Asset,
  key: AssetKey,
  bonusPct: number,
  inicio?: { proprio: number; bonus: number; bonusUtilizado: number },
  projecao?: { necessidades: number[]; perdas: number[] },
  indiceAtual = 0,
) {
  const p = Math.max(0, bonusPct || 0) / 100;
  const cap = Number.isFinite(a.bonus.bonusCap) ? Math.max(0, a.bonus.bonusCap) : 0;
  const proprioInicial = Math.max(0, inicio?.proprio ?? 0);
  const bonusInicial = Math.max(0, inicio?.bonus ?? 0);
  const espacoBonus = Math.max(0, cap - (inicio?.bonusUtilizado ?? 0));
  const necessidades = a.days.map((d, i) => projecao?.necessidades[i] ??
    (a.params.marginPerLot || 0) * d.lotes * (1 + Math.max(0, a.params.stopoutPct || 0) / 100) +
      Math.max(0, computeAssetCalcs(a, key)[i]?.custoSePassar ?? 0));
  const perdas = a.days.map((_, i) => Math.max(0, projecao?.perdas[i] ??
    computeAssetCalcs(a, key)[i]?.custoSePassar ?? 0));
  const simular = (deposito: number) => {
    let proprio = proprioInicial + deposito;
    const bonusGanho = Math.min(deposito * p, espacoBonus);
    let bonus = bonusInicial + bonusGanho;
    let perdaPropriaTotal = 0, perdaBonusTotal = 0;
    const dias: AporteUnicoDia[] = [];
    for (let i = 0; i < a.days.length; i++) {
      const proprioAntes = proprio, bonusAntes = bonus;
      const necessario = necessidades[i] ?? 0;
      if (i < indiceAtual) {
        dias.push({dia:i+1, necessario, saldoAntes:proprio+bonus, proprioAntes, bonusAntes,
          perda:0, perdaPropria:0, perdaBonus:0, proprioDepois:proprio, bonusDepois:bonus});
        continue;
      }
      const disponivel = proprio + bonus;
      if (disponivel + 0.000001 < necessario) return {viavel:false, bonusGanho, dias};
      const perda = perdas[i] ?? 0;
      const perdaPropria = Math.min(perda, proprio);
      const perdaBonus = Math.min(Math.max(0, perda - perdaPropria), bonus);
      proprio = Math.max(0, proprio - perdaPropria);
      bonus = Math.max(0, bonus - perdaBonus);
      perdaPropriaTotal += perdaPropria;
      perdaBonusTotal += perdaBonus;
      dias.push({dia:i+1, necessario, saldoAntes:proprioAntes+bonusAntes, proprioAntes, bonusAntes,
        perda, perdaPropria, perdaBonus, proprioDepois:proprio, bonusDepois:bonus});
    }
    return {viavel:true, bonusGanho, dias, perdaPropriaTotal, perdaBonusTotal,
      proprioRestante:proprio, bonusRestante:bonus};
  };
  let minimo = 0, maximo = 1;
  while (!simular(maximo).viavel && maximo < 1_000_000_000) maximo *= 2;
  for (let i = 0; i < 60; i++) {
    const meio = (minimo + maximo) / 2;
    if (simular(meio).viavel) maximo = meio;
    else minimo = meio;
  }
  const depositoInicial = Math.ceil(maximo * 100) / 100;
  const resultado = simular(depositoInicial);
  const taxa = a.params.taxa || 0;
  return {
    viavel: resultado.viavel,
    depositoInicial,
    bonusGanho: resultado.bonusGanho,
    totalPerda: perdas.slice(indiceAtual).reduce((s, v) => s + v, 0),
    perdaPropriaTotal: resultado.perdaPropriaTotal,
    perdaBonusTotal: resultado.perdaBonusTotal,
    proprioRecuperavel: resultado.proprioRestante,
    bonusRestante: resultado.bonusRestante,
    caixaMaximo: taxa + depositoInicial,
    taxa,
    dias: resultado.dias,
  };
}


/** Continuidade apenas calculada: não grava saldo, bônus, histórico ou depósitos reais. */
export function simularSaque2(s: State, bonusPct = percentualBonus(s.assets.saque2.bonus), operacao?: {indice: number; custo: number; resultadoMesa: number}) {
  s = structuredClone(s);
  sincronizarParametros(s);
  const segundo = s.assets.saque2;
  const origemKey: "ouro" | "nasdaq" = segundo.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro";
  const origem = s.assets[origemKey];
  // O Saque 2 usa o mesmo teto promocional do ativo que originou a continuidade.
  segundo.bonus.bonusCap = s.corretora?.bonusCap ?? origem.bonus.bonusCap;
  const payout = projetarPrimeiroPayout(origem, origemKey);
  const primeiro = calcCaixaCiclo(origem, origemKey, bonusPct);
  const retirada = payout.bruto;
  const lucroMesa = payout.lucro;
  const mesa = origem.mesaFuturos ?? "tradefive";
  // Valores relativos ao saldo nominal: assim 25K e 50K usam a mesma regra.
  const pisoTravado = mesa === "vest" ? -origem.params.mll : mesa === "topstep" ? 0 : mesa === "lucid" || mesa === "tradefive" ? 100 : undefined;
  const anteriores = s.log.filter(e => e.asset === "saque2" && e.origemSaque === origemKey);
  const fechamento = [...anteriores].reverse().find(e => e.tipo !== "profit");
  const ultimo = fechamento?.tipo === "aprovada" ? fechamento.continuacaoSaque : undefined;
  const numeroCiclo = ultimo ? ultimo.numero + 1 : 2;
  const saldoMesaInicial = ultimo?.saldoDepois ?? lucroMesa - retirada;
  const resultadoAnterior = ultimo?.resultadoAcumulado ?? primeiro.resultadoFinal;
  const dividaAnterior = ultimo?.divida ?? Math.max(0, -primeiro.resultadoFinal);
  // Todos os dias do ciclo usam a mesma fonte de verdade exibida em
  // Bônus e saques: o saldo Forex e os créditos compartilhados atuais.
  // O snapshot do fechamento anterior serve somente para transportar o
  // consumo acumulado do teto promocional, nunca para congelar o caixa do D1.
  const forexProprioCompartilhado = s.forexSaldoReal ?? ASSETS.reduce(
    (total, k) => total + Math.max(0, s.assets[k].bonus.deposito || 0), 0);
  const forexBonusCompartilhado = ASSETS.reduce(
    (total, k) => total + Math.max(0, s.assets[k].bonus.bonusAtual || 0), 0);
  const forexProprioInicial = Math.max(0, forexProprioCompartilhado);
  const forexBonusInicial = forexBonusCompartilhado;
  const bonusUtilizado = ultimo
    ? Math.max(0, ultimo.bonusUtilizado)
    : Math.max(0, origem.bonus.bonusGanhoTotal || 0);
  const diasRegistrados = anteriores.filter(e => e.tipo === "profit" && (!fechamento || e.id > fechamento.id));
  const resultados = {...segundo.attempt.resultadosMesaEod};
  for (const e of diasRegistrados) if (Number.isFinite(e.resultadoMesa)) resultados[e.day - 1] = e.resultadoMesa!;
  if (operacao) resultados[operacao.indice] = operacao.resultadoMesa;
  let saldoMesa = saldoMesaInicial;
  const limites = segundo.days.map((d, i) => {
    const folga = pisoTravado === undefined ? dayMll(segundo, d) : Math.max(0, Math.round((saldoMesa - pisoTravado) * 100) / 100);
    saldoMesa += resultados[i] ?? metaLiquidaDia(segundo, d);
    return folga;
  });
  // Transporta o resultado próprio líquido: o payout já recupera custos do ciclo 1.
  // Perda coberta pelo bônus não é dívida do usuário; saldo CFD restante não é perda.
  // Resultado positivo do ciclo 1 não gera crédito para as metas do ciclo 2.
  // Apenas o déficit próprio não recuperado pelo primeiro saque é transportado.
  const divida = dividaAnterior;
  const calcs = computeAssetCalcs(segundo, "saque2", {divida, limites});
  // Os dias efetivamente cadastrados compõem o ciclo; por padrão são cinco.
  const lucroSegundoCiclo = segundo.days.reduce((total, d, i) => total + (resultados[i] ?? metaLiquidaDia(segundo, d)), 0);
  const baseSaque2 = Math.max(0, saldoMesaInicial + lucroSegundoCiclo);
  const saque2Bruto = Math.min(mesa === "lucid" ? 2000 : Infinity, Math.round(baseSaque2 * (mesa === "vest" ? 1 : 0.5) * 100) / 100);
  const saque2Liquido = Math.round(saque2Bruto * percentualSplit(origem)) / 100;
  const calcsCaixa = calcs.map((c, i) => {
    const registro = diasRegistrados.find(e => e.day === i + 1);
    const custo = operacao?.indice === i ? operacao.custo : typeof registro?.cfdReal === "number" ? -registro.cfdReal : c.custoSePassar;
    return {...c, custoSePassar: custo};
  });
  const segundoCaixa = calcCaixaCiclo(segundo, "saque2", bonusPct, {
    proprio: forexProprioInicial, bonus: forexBonusInicial, bonusUtilizado,
  }, calcsCaixa, saque2Liquido, segundo.attempt.currentDayIndex);
  return { numeroCiclo, saldoMesaInicial, resultadoAnterior, dividaAnterior, forexProprioInicial, forexBonusInicial, bonusUtilizado, origemKey, primeiro, segundo: segundoCaixa, calcs, limites, lucroMesa, retirada, lucroSegundoCiclo, baseSaque2, saque2Bruto, saque2Liquido,
    resultadoAcumulado: resultadoAnterior + segundoCaixa.resultadoFinal };
}

export function calculosDoEstado(s: State, key: AssetKey): DayCalc[] {
  return key === "saque2" ? simularSaque2(s).calcs
    : computeAssetCalcs(s.assets[key], key, undefined, custosReaisCiclo(s.log, key));
}


