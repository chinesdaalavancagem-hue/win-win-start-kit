import { SimulacaoFuturos } from "./SimulacaoFuturos";
import { CockpitOverview } from "./CockpitOverview";
import { HistoricoSaques } from "./HistoricoSaques";
import { MovimentacoesMesa } from "./MovimentacoesMesa";
import type { Banca } from "@/lib/platform/bancas";
import { calcularCoberturaSimultanea } from "@/lib/platform/caixa-consolidado";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { Undo2, FileText, Layers, Target, TrendingUp, ShieldCheck, Wallet, ChevronRight, Crosshair, Calculator, Check, ChartNoAxesCombined, Landmark, History, Menu, X, SlidersHorizontal, Gift, CircleDollarSign, ChartPie, Building2, LogOut, Sparkles, UserCheck, Send, ScrollText, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { registrarAuditoria } from "@/lib/auditoria-registro";
import { applyOfficialParams, buildOfficialParams, isOfficialParams } from "@/lib/platform/official-params";
import { applyPreset, capturePreset, isStrategyPreset, PRESET_LABELS, type PresetSlot } from "@/lib/platform/presets";
import {
  type AssetKey, type State, type TabKey, type Asset, type MesaFuturos, MESAS_FUTUROS, nomeMesa, diasAvaliacaoAtivo, diasAvaliacaoGold, limitesTradeify, limitesTopstep, limitesVest, adicionarDiaGold, removerDiaGold, aplicarParametrosDia,
  alavancagemVest, maxAlavancagemVest, margemVest, exposicaoVestUsd, contratosMgcEquivalentesVest, definirParametroVest, percentualSplit, definirSplit, percentualBonus, podeReverterDeposito, reverterDeposito, taxasMesaDia, metaLiquidaDia, projetarPrimeiroPayout, simularSaque2, aplicarDeposito, aplicarSaque, projetarAportesFuturos, calcAporteUnicoCiclo, conciliarCreditoForex, calcAporteFracionado, calcCaixaCiclo, clampDayIndex, computeAssetCalcs, defaultState, fmt, fmtSigned, handleProfit, handleStop,
  ajustarLotesParaLucro, historicoTotals, isValidState, normalizeState, sincronizarParametros, definirAlavancagem, parseNum, parseValorFinanceiro, parseResultadoCfd, custosReaisCiclo, podeDesfazerUltimaOperacao, indiceCompartilhadoMesa, projetarZeragemBonus, reiniciarCicloBonus, resetBonus, tipoLabel, undoLast,
} from "@/lib/platform/engine";

type Section = "operacoes" | "parametros" | "bonus" | "aporte" | "caixa" | "meta" | "simulacao" | "movimentacoes";
type Sync = { mode: "ok" | "busy" | "err"; text: string };

const TABS: { key: TabKey; label: string; dot: string }[] = [
  { key: "nasdaq", label: "Nasdaq", dot: "bg-primary" },
  { key: "ouro", label: "Gold", dot: "bg-brand-gold" },
  { key: "saque2", label: "Saque 2", dot: "bg-brand-violet" },
  { key: "historico", label: "Histórico", dot: "bg-muted-foreground" },
];
const ASSET_NAME: Record<AssetKey, string> = { nasdaq: "NASDAQ", ouro: "GOLD", saque2: "SAQUE 2" };
const rotuloDia = (asset: Asset, key: AssetKey, indice: number) => { const avaliacao = diasAvaliacaoAtivo(asset, key); return `D${indice < avaliacao ? indice + 1 : indice - avaliacao + 1} ${indice < avaliacao ? "Avaliação" : "Financiada"}`; };

export function Platform({ onOpenCarteira, onPublishOfficial, onSignOut, mesasDisponiveis = MESAS_FUTUROS, load, save, isAdmin, officialAcceptedAt, allBancas, bancasGlobais, bancaAtivaId, contaMesa, podeDesfazerForex = true, mesaAtiva = "tradefive", onMesaChange = () => {} }: { onOpenCarteira?: () => void; onPublishOfficial?: () => void; onSignOut?: () => void; mesasDisponiveis?: typeof MESAS_FUTUROS; load: () => Promise<string | null>; save: (v: string, acceptedAt?: string) => Promise<boolean>; isAdmin: boolean; officialAcceptedAt: string | null; allBancas?: Banca[]; bancasGlobais?: Banca[] | undefined; bancaAtivaId?: string | undefined; contaMesa?: string | undefined; podeDesfazerForex?: boolean; mesaAtiva?: MesaFuturos; onMesaChange?: (mesa: MesaFuturos) => void }) {
  const catalogoMesas = mesasDisponiveis ?? MESAS_FUTUROS;
  const [state, setState] = useState<State | null>(null);
  const [section, setSection] = useState<Section>("operacoes");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [mostrarMesas, setMostrarMesas] = useState(false);
  const [sync, setSync] = useState<Sync>({ mode: "busy", text: "carregando…" });
  const [tentativaSalvar, repetirSalvamento] = useState(0);
  const [syncTarget, setSyncTarget] = useState<HTMLElement | null>(null);
  const heroRef = useRef<HTMLElement>(null);
  const [headerHeight, setHeaderHeight] = useState(112);
  useEffect(() => {
    const header = document.querySelector("header.sticky");
    if (!header) return;
    const measure = () => setHeaderHeight(Math.ceil(header.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileMenuOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileMenuOpen]);
  useEffect(() => { setSyncTarget(document.getElementById("wow-header-sync")); }, []);
  const dirty = useRef(false);

  useEffect(() => {
    const recordButtonClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest("button");
      if (!button || button.disabled) return;
      const label = (button.getAttribute("aria-label") || button.innerText || button.textContent || "button")
        .replace(/\s+/g, " ").trim().slice(0, 100);
      void registrarAuditoria({
        category: "ui",
        action: "ui.button_clicked",
        outcome: "started",
        details: { page: "platform", button: label },
      });
    };
    document.addEventListener("click", recordButtonClick, true);
    return () => document.removeEventListener("click", recordButtonClick, true);
  }, []);

  useEffect(() => {
    let alive = true;
    load()
      .then(async (raw) => {
        let s = defaultState();
        if (raw) { try { const p = JSON.parse(raw); if (isValidState(p)) s = normalizeState(p); } catch { /* usa padrão */ } }

        // O estado persistido é a fonte de verdade. Os números padrão são usados
        // apenas quando ainda não existe um estado válido salvo para esta conta.

        if (alive) {
          setState(s);
          setSync({ mode: "ok", text: "sincronizado (nuvem)" });
        }
      })
      .catch(() => { if (alive) { setState(defaultState()); setSync({ mode: "err", text: "falha ao carregar" }); } });
    return () => { alive = false; };
  }, [load]);

  useEffect(() => {
    if (!state || !dirty.current) return;
    setSync({ mode: "busy", text: "salvando…" });
    let atual = true;
    const t = setTimeout(async () => {
      const ok = await save(JSON.stringify(state)).catch(() => false);
      if (atual) setSync(ok ? { mode: "ok", text: "salvo (nuvem)" } : { mode: "err", text: "falha ao salvar" });
    }, 500);
    return () => { atual = false; clearTimeout(t); };
  }, [state, save, tentativaSalvar]);

  const mutate = useCallback((fn: (s: State) => void) => {
    dirty.current = true;
    setState((prev) => {
      if (!prev) return prev;
      const n: State = structuredClone(prev);
      fn(n);
      sincronizarParametros(n, prev);
      for (const k of ["nasdaq", "ouro", "saque2"] as AssetKey[]) {
        const b = n.assets[k].bonus;
        n.assets[k].params.saldoInicial = (b.deposito || 0) + (b.bonusAtual || 0);
        clampDayIndex(n.assets[k]);
      }
      return n;
    });
  }, []);

  if (!state) return <p className="m-auto text-muted-foreground">Carregando plataforma…</p>;
  const tab = state.activeTab;
  const lastOperation = state.log.at(-1);
  const sections: [Section, string][] = [
    ["operacoes", "Operações"],
    ["parametros", "Parâmetros"],
    ["bonus", "Bônus e saques"],
    ["aporte", "Aporte fracionado"],
    ["caixa", "Caixa do ciclo"],
    ["meta", "Meta geral"],
    ["simulacao", "Simulação"],
    ["movimentacoes", "Movimentações da Mesa"],
  ];



  return (
    <div className={cn("w-full px-3 py-3 transition-[padding] duration-200 sm:px-5 lg:py-3", desktopCollapsed ? "lg:pl-[88px]" : "lg:pl-[264px]")}>
      {syncTarget && createPortal(
        <span role="status" className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] text-blue-100/75">
          <span className={cn("size-2 rounded-full", sync.mode === "ok" && "bg-emerald-400", sync.mode === "busy" && "bg-amber-400", sync.mode === "err" && "bg-rose-400")} />
          {sync.text}
          {sync.text === "falha ao salvar" && <button type="button" className="underline" onClick={() => repetirSalvamento(n => n + 1)}>Tentar salvar</button>}
        </span>, syncTarget)}
      <section ref={heroRef} className="relative mb-3 overflow-hidden rounded-2xl border border-cyan-700/60 bg-[radial-gradient(ellipse_at_90%_30%,rgba(0,190,255,0.14),transparent_45%),linear-gradient(135deg,#07152a_0%,#030b17_65%,#041321_100%)] p-4 shadow-[0_20px_55px_rgba(0,0,0,0.25)] sm:p-6">
        <div className="pointer-events-none absolute -right-12 top-8 h-40 w-64 rounded-full border border-cyan-400/10 blur-sm" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="flex max-w-xl items-start gap-3">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-cyan-400/25 bg-gradient-to-br from-blue-700/80 to-cyan-950 shadow-[0_0_28px_rgba(0,150,255,0.18)]">
              <TrendingUp className="size-7 text-cyan-300" />
            </div>
            <div>
              <h1 className="font-heading text-2xl font-extrabold tracking-tight text-slate-50 sm:text-3xl">{tab === "historico" ? "Histórico" : `${sections.find(([k]) => k === section)?.[1] ?? "Operações"} · ${ASSET_NAME[tab]}`}</h1>
              <p className="mt-2 max-w-lg text-sm leading-relaxed text-blue-100/75 sm:text-base">Win or Win Platform · {tab === "historico" ? "Acompanhe os resultados registrados." : "Planejamento e monitoramento do ciclo."}</p>
            </div>
          </div>

        </div>
      </section>


      <button type="button" className="fixed bottom-4 left-3 z-50 flex size-11 items-center justify-center rounded-xl border border-cyan-500/60 bg-[#061322] text-cyan-200 shadow-xl lg:hidden" aria-label={mobileMenuOpen ? "Fechar menu" : "Abrir menu"} aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(v => !v)}>{mobileMenuOpen ? <X /> : <Menu />}</button>
      {mobileMenuOpen && <button type="button" aria-label="Fechar navegação" className="fixed inset-0 z-40 bg-black/65 lg:hidden" onClick={() => setMobileMenuOpen(false)} />}
      <aside className={cn("fixed bottom-0 left-0 z-40 flex flex-col border-r border-cyan-900/70 bg-[#04101f] shadow-2xl transition-[width,transform] duration-200", "w-[260px] lg:translate-x-0", desktopCollapsed ? "lg:w-[76px]" : "lg:w-[248px]", mobileMenuOpen ? "translate-x-0" : "-translate-x-full")} style={{ top: headerHeight }} aria-label="Navegação principal">
        <div className="flex items-center justify-between border-b border-cyan-950 px-3 py-3">
          {!desktopCollapsed && <span className="hidden min-w-0 items-center gap-2 truncate text-sm font-extrabold text-white lg:flex"><span aria-hidden="true" className="flex h-7 shrink-0 items-end gap-[3px]"><i className="h-2 w-[5px] rounded-t-sm bg-cyan-500 shadow-[0_0_8px_#06b6d4]" /><i className="h-4 w-[5px] rounded-t-sm bg-sky-400 shadow-[0_0_8px_#38bdf8]" /><i className="h-6 w-[5px] rounded-t-sm bg-cyan-300 shadow-[0_0_8px_#67e8f9]" /></span><span>Win or <span className="text-cyan-400">Win</span><span className="ml-1 text-[9px] font-normal text-amber-300">{isAdmin ? "MASTER" : "PLATAFORMA"}</span></span></span>}
          <button type="button" className="hidden size-9 items-center justify-center rounded-lg text-cyan-300 hover:bg-cyan-900/40 lg:flex" aria-label={desktopCollapsed ? "Expandir menu lateral" : "Recolher menu lateral"} onClick={() => setDesktopCollapsed(v => !v)}>{desktopCollapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}</button>
          <button type="button" className="ml-auto text-cyan-200 lg:hidden" aria-label="Fechar menu" onClick={() => setMobileMenuOpen(false)}><X size={20} /></button>
        </div>
        <nav className="wow-thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3" aria-label="Menu unificado">
          <div><p className={cn("mb-2 px-2 text-[10px] font-bold tracking-[.18em] text-slate-500", desktopCollapsed && "lg:sr-only")}>MERCADOS</p>
            {TABS.map(t => {
              const Icon = t.key === "nasdaq" ? TrendingUp : t.key === "saque2" ? Landmark : History;
              const color = { nasdaq: "text-cyan-400 drop-shadow-[0_0_5px_#06b6d4]", ouro: "text-amber-400 drop-shadow-[0_0_5px_#f59e0b]", saque2: "text-violet-400 drop-shadow-[0_0_5px_#a78bfa]", historico: "text-sky-300" }[t.key];
              return <button key={t.key} type="button" title={t.label} aria-pressed={tab === t.key} onClick={() => { mutate(s => { s.activeTab = t.key; }); setMobileMenuOpen(false); }} className={cn("mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors", tab === t.key ? "border border-cyan-500/50 bg-cyan-700/20 font-semibold text-cyan-200" : "text-slate-300 hover:bg-blue-950")}>
                {t.key === "ouro" ? <svg aria-hidden="true" viewBox="0 0 24 24" className={cn("size-[19px] shrink-0", color)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M6 4h8l2 5H4l2-5Z"/><path d="M3 13h8l2 6H1l2-6Z"/><path d="M15 13h7l2 6H13l2-6Z"/><path d="M6 6h8M4 15h7M15 15h7" strokeWidth="0.8" /></svg> : <Icon className={cn("size-[18px] shrink-0", color)} />}
                <span className={cn(desktopCollapsed && "lg:sr-only")}>{t.label}</span></button>;
            })}
          </div>
          <div><p className={cn("mb-2 px-2 text-[10px] font-bold tracking-[.18em] text-slate-500", desktopCollapsed && "lg:sr-only")}>GESTÃO</p>
            {sections.map(([k, label]) => {
              const icons: Record<Section, typeof Target> = { operacoes: Crosshair, parametros: SlidersHorizontal, bonus: Gift, aporte: Layers, caixa: Wallet, meta: Target, simulacao: Calculator, movimentacoes: ScrollText };
              const Icon = icons[k];
              const colors: Record<Section, string> = { operacoes: "text-cyan-400", parametros: "text-sky-400", bonus: "text-emerald-400", aporte: "text-violet-400", caixa: "text-amber-400", meta: "text-rose-400", simulacao: "text-indigo-300", movimentacoes: "text-teal-300" };
              return <button key={k} type="button" title={label} aria-pressed={tab !== "historico" && section === k} onClick={() => { setSection(k); if (tab === "historico") mutate(s => { s.activeTab = "ouro"; }); setMobileMenuOpen(false); }} className={cn("mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors", tab !== "historico" && section === k ? "border border-cyan-500/50 bg-cyan-700/20 font-semibold text-cyan-200" : "text-slate-300 hover:bg-blue-950")}><Icon className={cn("size-[18px] shrink-0", colors[k])} /><span className={cn(desktopCollapsed && "lg:sr-only")}>{label}</span></button>;
            })}
            <button type="button" title="Escolher mesa" aria-expanded={mostrarMesas} onClick={() => { setMostrarMesas(true); setMobileMenuOpen(false); }} className="mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-amber-200 hover:bg-amber-950/30"><Building2 className="size-[18px] shrink-0 text-amber-400" /><span className={cn(desktopCollapsed && "lg:sr-only")}>Escolher mesa</span></button>
            {onOpenCarteira && <button type="button" title="Carteira pessoal" onClick={() => { onOpenCarteira(); setMobileMenuOpen(false); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-300 hover:bg-blue-950"><Wallet className="size-[18px] shrink-0 text-emerald-300" /><span className={cn(desktopCollapsed && "lg:sr-only")}>Carteira pessoal</span></button>}
          </div>
          <div><p className={cn("mb-2 px-2 text-[10px] font-bold tracking-[.18em] text-slate-500", desktopCollapsed && "lg:sr-only")}>ADMINISTRAÇÃO</p>
            {([{to:"/integracao",label:"Integração",icon:Layers,color:"text-sky-400"},{to:"/analise-ia",label:"Análise de IA",icon:Sparkles,color:"text-violet-400"},...(isAdmin ? [{to:"/admin",label:"Aprovar cadastros",icon:UserCheck,color:"text-emerald-400"},{to:"/auditoria",label:"Auditoria",icon:ScrollText,color:"text-amber-400"}] : [])] as const).map(({to,label,icon:Icon,color}) => <Link key={to} to={to as "/integracao" | "/analise-ia" | "/admin" | "/auditoria"} title={label} onClick={() => setMobileMenuOpen(false)} className="mb-1 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-300 hover:bg-blue-950"><Icon className={cn("size-[18px] shrink-0",color)} /><span className={cn(desktopCollapsed && "lg:sr-only")}>{label}</span></Link>)}
            {isAdmin && onPublishOfficial && <button type="button" title="Enviar parâmetros" onClick={() => { onPublishOfficial(); setMobileMenuOpen(false); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-cyan-200 hover:bg-cyan-950/50"><Send className="size-[18px] shrink-0 text-cyan-400" /><span className={cn(desktopCollapsed && "lg:sr-only")}>Enviar parâmetros</span></button>}
          </div>
        </nav>
        {onSignOut && <button type="button" title="Sair da plataforma" onClick={onSignOut} className="m-2 flex items-center gap-3 rounded-lg border-t border-cyan-950 px-3 py-3 text-left text-sm text-rose-300 hover:bg-rose-950/30"><LogOut className="size-[18px] shrink-0" /><span className={cn(desktopCollapsed && "lg:sr-only")}>Sair da plataforma</span></button>}
      </aside>
      {mostrarMesas && (
        <aside className="fixed left-1/2 top-1/2 z-50 w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-amber-500/40 bg-[#091525] p-4 shadow-2xl lg:right-20" aria-label="Escolher mesa de futuros">
          <div className="mb-3 flex items-center justify-between gap-2"><h3 className="font-bold text-amber-200">Mesa de futuros · Gold</h3><button type="button" aria-label="Fechar seleção de mesa" className="text-slate-300 hover:text-white" onClick={() => setMostrarMesas(false)}>✕</button></div>
          <label className="block text-xs text-slate-300">Mesa utilizada nesta banca</label>
          <select className="mt-2 w-full rounded-lg border border-amber-800/70 bg-[#06101f] p-3 text-sm text-white" value={mesaAtiva} onChange={(e) => onMesaChange(e.target.value as MesaFuturos)}>
            {Object.entries(catalogoMesas).map(([id, m]) => <option key={id} value={id}>{m.nome} · {m.consistencia === 0 ? "Sem consistência" : `${m.consistencia}%`}</option>)}
          </select>
          <p className="mt-3 text-xs leading-relaxed text-slate-300">{(() => { const m = catalogoMesas[mesaAtiva] ?? MESAS_FUTUROS.tradefive; const avaliacao = diasAvaliacaoGold(state.assets.ouro); return `${avaliacao} dias de avaliação + ${state.assets.ouro.days.length - avaliacao} dias de conta financiada = ${state.assets.ouro.days.length} cards (padrão da mesa: ${m.avaliacao}+${m.payout}).`; })()}</p>
          <div className="mt-3 rounded-lg border border-amber-900/60 bg-black/20 p-3 text-xs text-slate-200">
            {(() => {
              const mesa = catalogoMesas[mesaAtiva] ?? MESAS_FUTUROS.tradefive;
              const dias = state.assets.ouro.days.slice(0, diasAvaliacaoGold(state.assets.ouro));
              const totalMetas = dias.reduce((v, dia) => v + Math.max(0, metaLiquidaDia(state.assets.ouro, dia)), 0);
              const percentualMaiorDia = totalMetas > 0 ? Math.max(...dias.map((dia) => Math.max(0, metaLiquidaDia(state.assets.ouro, dia)))) / totalMetas * 100 : 0;
              const custom = state.assets.ouro.mesaConfig;
              if (custom) return <><p>Avaliação: target <strong>${fmt(custom.target)}</strong> · loss limit geral <strong>${fmt(custom.lossLimit)}</strong> · consistência <strong>{custom.consistencia ? `${custom.consistencia}%` : "sem regra"}</strong>.</p><p className="mt-1">Maior meta diária: {fmt(percentualMaiorDia)}% do total{custom.consistencia > 0 && percentualMaiorDia > custom.consistencia ? " — atenção: acima da consistência." : "."}</p><p className="mt-1">Financiada: {custom.payout} dias · meta diária ${fmt(custom.metaFinanciada)} · consistência {custom.consistenciaFinanciada ? `${custom.consistenciaFinanciada}%` : "sem regra"}.</p></>;
              
              if (mesaAtiva === "topstep") return <><p>Avaliação: meta de <strong>US$ 3.000</strong>, loss limit de <strong>US$ 2.000</strong> e consistência máxima de <strong>55%</strong> (possível concluir em 2 dias).</p><p className="mt-1">Maior meta diária / soma das metas: <strong>{fmt(percentualMaiorDia)}%</strong> · {percentualMaiorDia > 55 ? "Atenção: acima da consistência." : "Dentro da consistência planejada."}</p><p className="mt-1">Financiada: <strong>sem consistência</strong>. Para pedir saque: <strong>5 dias operados com lucro mínimo de US$ 150 em cada dia</strong>.</p></>;
              if (mesaAtiva === "vest") return <p>Vest 10K · 1 fase · alvo líquido US$ 2.000 · perda máxima US$ 600 · piso fixo US$ 9.400 · sem DLL. Financiada: split {fmt(percentualSplit(state.assets.ouro))}% e pedidos de lucro sob demanda. Os cards representam o plano, não uma exigência de dias mínimos.</p>;
              if (mesa.consistencia === 0) return <p>Sem regra de consistência. Saque: 7 dias úteis com lucro mínimo de US$ 50 por dia (condição separada da avaliação).</p>;
              return <><p>Consistência máxima: <strong className="text-amber-200">{mesa.consistencia}%</strong></p><p className="mt-1">Maior meta diária / soma das metas: <strong>{fmt(percentualMaiorDia)}%</strong></p><p className={cn("mt-1", percentualMaiorDia > mesa.consistencia ? "text-rose-300" : "text-emerald-300")}>{totalMetas <= 0 ? "Configure as metas da avaliação." : percentualMaiorDia > mesa.consistencia ? "Atenção: metas ultrapassam o limite de consistência." : "Metas compatíveis com o limite informado."}</p></>;
            })()}
          </div>
          <p className="mt-2 text-[11px] text-amber-200/80">Cada mesa mantém seus próprios lotes, metas e cards nesta banca. O percentual acima é projeção das metas, não valida ganhos efetivos nem outras regras da firma.</p>
        </aside>
      )}
      {section === "operacoes" && tab !== "historico" && <div className="sticky z-20 mb-3 rounded-xl border border-cyan-950/80 bg-[#06101f]/95 p-2 shadow-lg backdrop-blur-md sm:p-3" style={{ top: headerHeight + 8 }}>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-base font-semibold text-blue-100">
          <span className="size-2.5 rounded-full bg-amber-400 shadow-[0_0_10px_rgba(255,190,40,0.4)]" />
          <span>{lastOperation ? `${ASSET_NAME[lastOperation.asset]} · ${rotuloDia(state.assets[lastOperation.asset], lastOperation.asset, Math.max(0, lastOperation.day - 1))} · ${tipoLabel(lastOperation.tipo, lastOperation.asset)}` : "Nenhuma operação registrada"}</span>
        </div>
        <Button type="button" variant="outline" className="w-full justify-start rounded-xl border-cyan-900/80 bg-[#071426] text-blue-100 hover:border-cyan-400 hover:bg-blue-950/60 sm:w-auto" disabled={!lastOperation || !podeDesfazerForex || !podeDesfazerUltimaOperacao(state)} title={!lastOperation ? "Nenhuma operação para desfazer" : !podeDesfazerForex || !podeDesfazerUltimaOperacao(state) ? "Saldo Forex alterado ou registro antigo: desfazer bloqueado para proteger os saldos" : "Desfazer a última operação"} onClick={() => mutate((s) => {
          const last = s.log.at(-1);
          if (!last || !podeDesfazerForex || !podeDesfazerUltimaOperacao(s)) return;
          undoLast(s);
          s.activeTab = last.asset;
        })}>
          <Undo2 aria-hidden="true" /> Desfazer última operação
        </Button>
      </div>}

      {section === "simulacao" && tab !== "historico" ? <SimulacaoFuturos /> : section === "movimentacoes" && tab !== "historico" ? <MovimentacoesMesa key={`${bancaAtivaId}:${tab}`} state={state} tab={tab} mutate={mutate} /> : tab === "historico" ? <Historico state={state} mutate={mutate} bancas={allBancas} bancasGlobais={bancasGlobais} mesaAtiva={mesaAtiva} bancaAtivaId={bancaAtivaId} podeDesfazerForex={podeDesfazerForex} /> : (
        <AssetView key={tab} state={state} mesasDisponiveis={catalogoMesas} bancasGlobais={bancasGlobais} bancaAtivaId={bancaAtivaId} contaMesa={contaMesa} mesaAtiva={mesaAtiva} assetKey={tab} section={section} mutate={mutate} isAdmin={isAdmin} />
      )}

      <BackupMenu state={state} mutate={mutate} save={save} onApplied={setState} isAdmin={isAdmin} officialAcceptedAt={officialAcceptedAt} mesaAtiva={mesaAtiva} />
      <StrategyNotes />
    </div>
  );
}

/* ---------- pequenos componentes ---------- */

function NumField({ label, value, onChange, readOnly, helper, placeholder, cockpit, commitOnBlur, subtle, displayValue }: { label: ReactNode; value: number; onChange?: (n: number) => void; readOnly?: boolean; helper?: ReactNode; placeholder?: string; cockpit?: boolean; commitOnBlur?: boolean; subtle?: boolean; displayValue?: string }) {
  const [text, setText] = useState(displayValue ?? String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(displayValue ?? String(value)); }, [value, displayValue]);
  return (
    <label className="block min-w-0">
      <span className={cn("mb-1 block text-xs text-muted-foreground", cockpit && "flex items-center gap-1.5 text-blue-100/90")}>{label}</span>
      <input type="text" inputMode="decimal" value={text} readOnly={readOnly} placeholder={placeholder}
        enterKeyHint="done"
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
        onFocus={() => { focused.current = true; }} onBlur={() => { focused.current = false; if (commitOnBlur) { const n = parseValorFinanceiro(text); if (n !== null && n >= 1) { onChange?.(n); setText(String(n)); } else setText(String(value)); } else setText(String(value)); }}
        onChange={(e) => { setText(e.target.value); if (!commitOnBlur) onChange?.(parseNum(e.target.value)); }}
        className={subtle
          ? "w-full rounded-md border border-transparent bg-transparent px-0 py-0.5 font-mono text-sm text-slate-100 outline-none focus:border-blue-500/70 focus:bg-[#081320] focus:px-1.5"
          : cockpit
          ? "w-full rounded-md border border-transparent bg-transparent px-0 py-0.5 font-mono text-2xl font-bold text-slate-50 outline-none transition-colors hover:border-[#19334f] focus:border-blue-500/70 focus:bg-[#081320] focus:px-1.5 sm:text-[28px]"
          : cn("w-full rounded-md border bg-input/40 px-3 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-ring", readOnly && "opacity-70")} />
      {helper && <span className="mt-1 block font-mono text-[11px] text-muted-foreground">{helper}</span>}
    </label>
  );
}

function ConfirmButton({ children, confirmText, onConfirm, className, variant = "outline", needsConfirm = true, disabled = false }: { children: ReactNode; confirmText: string; onConfirm: () => void; className?: string; variant?: "outline" | "default" | "destructive" | "ghost"; needsConfirm?: boolean; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  return (
    <Button type="button" variant={variant} className={className} disabled={disabled}
      onClick={() => { if (!needsConfirm || armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>
      {armed ? confirmText : children}
    </Button>
  );
}

/** Registro real da saída no CFD: sugere o valor teórico e permite ajustar pelo slippage. */
function Settle({ risco, custo, reprova, onProfit, onStop }: { risco: boolean; custo: number; reprova: number; onProfit: (real: number) => void; onStop: (real: number) => void }) {
  const [modo, setModo] = useState<null | "profit" | "stop">(null);
  const [valor, setValor] = useState("");
  const teorico = modo === "profit" ? -custo : reprova;
  const valorPreenchido = valor.trim() !== "";
  const valorConvertido = valorPreenchido ? parseResultadoCfd(valor) : teorico;
  const valorInvalido = valorConvertido === null;
  const real = valorConvertido ?? teorico;
  const spread = valorInvalido ? null : real - teorico;
  const abrir = (m: "profit" | "stop") => { setModo(m); setValor(String(Math.round((m === "profit" ? -custo : reprova) * 100) / 100)); };
  if (!modo) return (
    <div className="mt-3 grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-1.5 sm:grid-cols-2 sm:gap-2">
      <Button data-wow-settle-profit className="h-10 min-h-9 min-w-0 w-full whitespace-nowrap px-1 text-[10px] leading-snug sm:h-9 sm:px-4 sm:text-sm" type="button" onClick={() => abrir("profit")}>✅ Profit (bateu a meta)</Button>
      <Button data-wow-settle-stop className="h-10 min-h-9 min-w-0 w-full whitespace-nowrap px-1 text-[10px] leading-snug sm:h-9 sm:px-4 sm:text-sm" type="button" variant="destructive" onClick={() => abrir("stop")}>🛑 Stop (reprovou)</Button>
    </div>
  );
  return (
    <div className="mt-3 rounded-lg border border-primary/50 bg-secondary p-3">
      <p className="text-sm font-semibold">{modo === "profit" ? "✅ Registrar Profit" : "🛑 Registrar reprovação"}</p>
      <p className="mt-1 font-mono text-xs text-muted-foreground">Valor teórico no CFD: <span className={teorico >= 0 ? "text-market-up" : "text-market-down"}>{fmtSigned(teorico)}</span></p>
      <label className="mt-2 block text-xs text-muted-foreground" htmlFor="valor-real">Valor real liquidado no CFD ($, use − para perda)</label>
      <input id="valor-real" inputMode="decimal" enterKeyHint="done" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (valorInvalido) return; setModo(null); (modo === "profit" ? onProfit : onStop)(real); } else if (e.key === "Escape") setModo(null); }}
        className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 font-mono text-foreground" />
      <p className="mt-1 font-mono text-xs">slippage: <span className={spread === null ? "text-market-down" : spread >= 0 ? "text-market-up" : "text-market-down"}>{spread === null ? "Valor CFD inválido" : fmtSigned(spread)}</span></p>
      {modo === "profit" && risco && <p className="mt-1 text-xs text-market-down">⚠️ margem em risco</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button type="button" variant={modo === "stop" ? "destructive" : "default"} disabled={valorInvalido} onClick={() => { if (valorInvalido) return; setModo(null); (modo === "profit" ? onProfit : onStop)(real); }}>confirmar</Button>
        <Button type="button" variant="ghost" onClick={() => setModo(null)}>cancelar</Button>
      </div>
    </div>
  );
}

function Panel({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="mb-4 rounded-lg border bg-card p-4">
      {title && <p className="mb-3 font-mono text-xs uppercase tracking-wider text-muted-foreground">{title}</p>}
      {children}
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: ReactNode; tone?: "pos" | "neg" | undefined }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-cyan-950/80 bg-[radial-gradient(ellipse_at_top_right,rgba(0,190,255,0.09),transparent_58%),linear-gradient(135deg,#0b1725,#060d17)] p-4 shadow-[0_10px_28px_rgba(0,0,0,0.18)] sm:p-5">
      <p className="flex items-center gap-2 text-sm text-blue-100/65"><Target className="size-4 text-cyan-400" />{label}</p>
      <p className={cn("mt-2 font-mono text-2xl font-bold tracking-tight text-slate-100 sm:text-3xl", tone === "pos" && "text-emerald-400", tone === "neg" && "text-rose-400")}>{value}</p>
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="mt-3 font-mono text-[11px] leading-relaxed text-muted-foreground">{children}</p>;

/* ---------- aba de ativo ---------- */

function StrategyPresets({ state, assetKey, mesaAtiva, mutate }: { state: State; assetKey: AssetKey; mesaAtiva: MesaFuturos; mutate: (fn: (s: State) => void) => void }) {
  const key = `${mesaAtiva}:${assetKey}`;
  const slots = state.presets?.[key] ?? {};
  const [message, setMessage] = useState("");
  return (
    <section className="rounded-2xl border border-cyan-700/60 bg-[#07182b] p-4 sm:p-5" aria-label="Presets de estratégia">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold text-cyan-100">Meus presets de estratégia</h3>
          <p className="mt-1 text-xs text-slate-400">Salve e restaure os parâmetros e dias de {ASSET_NAME[assetKey]} nesta mesa. Os presets ficam na nuvem e podem ser usados em outras bancas da mesma mesa e ativo.</p>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {PRESET_LABELS.map((label, index) => {
          const slot = index as PresetSlot;
          const stored = slots[slot];
          const valid = isStrategyPreset(stored);
          return <div key={label} className="rounded-xl border border-cyan-950 bg-[#061322] p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-100">{label}</p>
              <span className="text-[10px] text-slate-400">{valid ? "Salvo" : "Vazio"}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => {
                if (valid && !window.confirm(`Substituir o preset “${label}” pelos parâmetros atuais?`)) return;
                mutate((s) => {
                  s.presets ??= {};
                  s.presets[key] ??= {};
                  s.presets[key][slot] = capturePreset(s.assets[assetKey], slot);
                });
                setMessage(`Preset “${label}” atualizado. Aguardando sincronização com a nuvem.`);
              }}>{valid ? "Atualizar preset" : "Salvar neste preset"}</Button>
              <Button type="button" size="sm" disabled={!valid} onClick={() => {
                if (!valid || !window.confirm(`Aplicar “${label}” em ${ASSET_NAME[assetKey]}? O plano atual será substituído; saldos e histórico serão preservados.`)) return;
                mutate((s) => applyPreset(s, assetKey, stored));
                setMessage(`Preset “${label}” aplicado. Aguardando sincronização com a nuvem.`);
              }}>Aplicar</Button>
            </div>
          </div>;
        })}
      </div>
      {message && <p role="status" className="mt-3 text-xs text-cyan-300">{message} Confira o status de salvamento no cabeçalho.</p>}
    </section>
  );
}

function AssetView({ state, mesasDisponiveis, bancasGlobais, bancaAtivaId, contaMesa, mesaAtiva, assetKey, section, mutate, isAdmin }: { state: State; mesasDisponiveis: typeof MESAS_FUTUROS; bancasGlobais?: Banca[] | undefined; bancaAtivaId?: string | undefined; contaMesa?: string | undefined; mesaAtiva: MesaFuturos; assetKey: AssetKey; section: Section; mutate: (fn: (s: State) => void) => void; isAdmin: boolean }) {
  // Cotação pública GC-PERP: estado de apresentação, não altera app_data a cada atualização.
  const [cotacaoVest, setCotacaoVest] = useState<{price:number;asOf:number;source:string}|null>(null);
  const [cotacaoErro, setCotacaoErro] = useState(false);
  const [quoteClock, setQuoteClock] = useState(Date.now());
  useEffect(() => {
    if (mesaAtiva !== "vest" || (assetKey === "saque2" && state.assets.saque2.params.ativoReal === "nasdaq") || assetKey === "nasdaq") {
      setCotacaoVest(null);setCotacaoErro(false);return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const res = await fetch("/api/cotacoes/vest-gc", { signal: controller.signal, cache: "no-store" });
        const data: unknown = await res.json();
        const q = data as {ok?:unknown;price?:unknown;asOf?:unknown;source?:unknown};
        if (!res.ok || q.ok !== true || typeof q.price !== "number" || !Number.isFinite(q.price) || q.price <= 0 || typeof q.asOf !== "number") throw new Error("cotacao_indisponivel");
        if (!cancelled) { setCotacaoVest({price:q.price,asOf:q.asOf,source:typeof q.source === "string" ? q.source : "referência externa"});setCotacaoErro(false);setQuoteClock(Date.now()); }
      } catch { if (!cancelled) {setCotacaoVest(null);setCotacaoErro(true);setQuoteClock(Date.now());} }
    };
    void refresh();
    const interval = window.setInterval(() => {setQuoteClock(Date.now());void refresh();}, 45000);
    return () => {cancelled=true;controller.abort();window.clearInterval(interval);};
  }, [mesaAtiva, assetKey, state.assets.saque2.params.ativoReal]);
  const precoAuto = cotacaoVest && quoteClock - cotacaoVest.asOf >= 0 && quoteClock - cotacaoVest.asOf <= 120000 ? cotacaoVest.price : null;
  const assetSalvo = state.assets[assetKey];
  // A cotação atual entra somente nas projeções; o plano e as metas continuam salvos sem depender dela.
  const asset = useMemo(() => mesaAtiva === "vest" && precoAuto !== null
    ? {...assetSalvo,params:{...assetSalvo.params,vestPrecoIndice:precoAuto}}
    : assetSalvo, [assetSalvo,mesaAtiva,precoAuto]);
  const stateCotado = useMemo(() => {
    if (mesaAtiva !== "vest" || precoAuto === null) return state;
    const assets = {...state.assets,[assetKey]:asset};
    if (assetKey === "saque2") {
      const origem = state.assets.saque2.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro";
      assets[origem] = {...state.assets[origem],params:{...state.assets[origem].params,vestPrecoIndice:precoAuto}};
    }
    return {...state,assets};
  }, [state,asset,assetKey,mesaAtiva,precoAuto]);
  const split = percentualSplit(asset);
  const avaliacaoDias = diasAvaliacaoAtivo(asset, assetKey);
  const setP = (k: keyof Asset["params"]) => (v: number) => mutate((s) => { (s.assets[(k === "comissaoPorContrato" || (k === "marginPerLot" && !!s.assets.saque2.params.alavancagem)) && assetKey === "saque2" ? (s.assets.saque2.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro") : assetKey].params as unknown as Record<string, number>)[k] = v; });
  const bonus = asset.bonus;
  // Cada aba controla seu próprio teto e acumulado de bônus.
  const bonusControleKey: AssetKey = assetKey;
  const bonusControle = state.assets[bonusControleKey].bonus;
  // O Forex é compartilhado entre as bancas e ativos: considerar todos os depósitos e bônus disponíveis.
  const forexProprio = Object.values(state.assets).reduce((sum, a) => sum + Math.max(0, a.bonus.deposito || 0), 0);
  const forexBonus = Object.values(state.assets).reduce((sum, a) => sum + Math.max(0, a.bonus.bonusAtual || 0), 0);
  const saldo = (state.forexSaldoReal ?? forexProprio) + forexBonus;
  const bonusPct = String(percentualBonus(asset.bonus));
  const setBonusPct = (value: string) => { const pct = parseValorFinanceiro(value); if (pct !== null && pct >= 0) mutate(s => { s.assets[assetKey].bonus.percentual = pct; }); };
  const continuidade = useMemo(() => assetKey === "saque2" ? simularSaque2(stateCotado, parseNum(bonusPct)) : null, [stateCotado, assetKey, bonusPct]);
  const custosReaisPorDia = custosReaisCiclo(state.log, assetKey);
  const calcs = continuidade?.calcs ?? computeAssetCalcs(asset, assetKey, undefined, custosReaisPorDia);
  const caixaCiclo = continuidade?.segundo ?? calcCaixaCiclo(asset, assetKey, parseNum(bonusPct));
  // Atalhos: Shift+N = Profit no dia N; Ctrl+N (ou Alt+N) = Stop no dia N. Só vale para o dia atual; usa o valor teórico.
  const curIdx = assetKey === "ouro" || assetKey === "nasdaq" ? Math.min(asset.days.length - 1, indiceCompartilhadoMesa(state)) : asset.attempt.currentDayIndex;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const m = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
      if (!m) return;
      const n = Number(m[1]) === 0 ? 10 : Number(m[1]);
      const isProfit = e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
      const isStop = (e.ctrlKey || e.altKey || e.metaKey) && !e.shiftKey;
      if (!isProfit && !isStop) return;
      e.preventDefault();
      if (n - 1 !== curIdx) return;
      if (asset.mesaConfig && (!asset.days[curIdx]?.mnq || !asset.days[curIdx]?.lotes)) return;
      mutate((s) => (isProfit ? handleProfit(s, assetKey) : handleStop(s, assetKey)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [curIdx, assetKey, mutate, asset]);

  // Partilha um único saldo Forex e um único teto de bônus ao projetar os dias restantes.
  let cum = saldo, totalMeta = 0, reservaMinima = 0;
  // O dia atual parte do saldo real. Dias futuros simulam passar cada dia
  // anterior, com suas perdas CFD e os aportes estimados necessários.
  // A projeção não registra depósitos nem altera o saldo salvo.
  const projecaoForex = projetarAportesFuturos({
    necessidades: caixaCiclo.dias.map((dia) => dia.necessario),
    perdas: caixaCiclo.dias.map((dia) => dia.perda),
    indiceAtual: curIdx,
    saldoReal: state.forexSaldoReal ?? forexProprio,
    bonusAtual: forexBonus,
    bonusPct: parseNum(bonusPct),
    bonusCapRestante: Math.max(0, (bonusControle.bonusCap || 0) - (bonusControle.bonusGanhoTotal || 0)),
    preservarBonusNaAvaliacao: asset.bonusSomenteFinanciada === true,
    diasAvaliacao: diasAvaliacaoAtivo(asset, assetKey),
  });
  const rows = asset.days.map((d, i) => {
    const c = calcs[i]!;
    totalMeta += d.meta;
    const isPast = i < curIdx;
    const saldoAoEntrar = cum;
    if (!isPast) cum += c.passa;
    const margem = (asset.params.marginPerLot || 0) * d.lotes;
    const stopout = asset.params.stopoutPct ?? 30;
    const margemTotal = margem + margem * (stopout / 100);
    // Para saque, reservar somente o necessário para operar o dia atual:
    // margem + stop-out + perda CFD se a mesa passar hoje. Não somar dias futuros.
    if (i === curIdx) {
      reservaMinima = margem > 0 ? margemTotal + Math.max(0, c.custoSePassar) : 0;
    }
    const caixaProjetado = caixaCiclo.dias[i];
    // Saldo antes do aporte deste dia; nos futuros, após passar os anteriores.
    const detalhe = projecaoForex[i];
    const caixaDia = continuidade ? caixaProjetado : caixaProjetado && detalhe ? { ...caixaProjetado, ...detalhe } : caixaProjetado;
    let status: "ok" | "alerta" | "risco" = "ok";
    let statusText = "— sem posição CFD hoje (0 lotes)";
    if (margem > 0 && caixaDia) {
      if (i < curIdx) {
        status = "ok";
        statusText = "✅ dia já concluído";
      } else if (caixaDia.deposito <= 0) {
        status = "ok";
        statusText = i > curIdx ? "✅ saldo projetado cobre o necessário após passar os dias anteriores" : continuidade ? "✅ saldo projetado após o ciclo 1 cobre o necessário" : "✅ saldo compartilhado do Forex cobre o necessário";
      } else if (caixaDia.saldoAntes >= margemTotal) {
        status = "alerta";
        statusText = `⚠️ margem coberta; falta aporte de ${fmt(caixaDia.deposito)} para a cobertura completa`;
      } else {
        status = "risco";
        statusText = `🔴 saldo compartilhado insuficiente; falta aporte de ${fmt(caixaDia.deposito)}`;
      }
      const depositarHoje = i < curIdx ? 0 : caixaDia.deposito;
      statusText += ` · ${i > curIdx ? "aporte estimado neste dia" : "depositar hoje"}: ${fmt(depositarHoje)} · saldo antes: ${fmt(caixaDia.saldoAntes)} (próprio: ${fmt(caixaDia.proprioAntes)} + bônus: ${fmt(caixaDia.bonusAntes)}) · bônus do depósito: ${fmt(caixaDia.bonusGanho)} · necessário no CFD: ${fmt(caixaDia.necessario)}`;
    }
    const ativoTicks = assetKey === "saque2" ? (asset.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro") : assetKey;
    const ticks = c.pontos * (ativoTicks === "ouro" ? 10 : 4);
    return { d, c, i, isCurrent: i === curIdx, sharedIndex: curIdx, status, statusText, ticks, mult: d.mnq > 0 ? (d.lotes / d.mnq) * 100 : 0, caixaDia };
  });
  const visibleRows = isAdmin ? rows : rows.filter((r) => r.isCurrent);
  const displayedTotalMeta = isAdmin ? totalMeta : visibleRows.reduce((total, r) => total + r.d.meta, 0);
  // Soma das metas configuradas nos parâmetros para D1 a D5 Funded (índices 3–7), independentemente de operações realizadas.
  const payoutProjetado = continuidade ? {lucro: continuidade.baseSaque2, bruto: continuidade.saque2Bruto, liquido: continuidade.saque2Liquido} : projetarPrimeiroPayout(asset, assetKey);
  const lucroFunded = payoutProjetado.lucro;
  const displayedCum = isAdmin ? cum : visibleRows.reduce((total, r) => total + r.c.passa, saldo);
  const folga = asset.params.folgaExtraPct ?? 20;
  const reservaComFolga = reservaMinima > 0 ? reservaMinima * (1 + folga / 100) : 0;
  const proprioAtual = Math.max(0, asset.bonus.deposito || 0);
  const bonusAtual = Math.max(0, asset.bonus.bonusAtual || 0);
  // AplicarSaque reduz o bônus na mesma proporção do depósito próprio sacado.
  const excedenteAtualSacavel = proprioAtual > 0
    ? Math.min(proprioAtual, Math.max(0, proprioAtual + bonusAtual - reservaComFolga) / (1 + bonusAtual / proprioAtual))
    : 0;
  return (
    <div>
      {continuidade && <div className="mb-4 rounded-xl border border-violet-400/30 bg-violet-950/20 p-3 text-sm text-slate-200">
        <strong>Saque 2 · Ciclo {continuidade.numeroCiclo} · {continuidade.origemKey === "ouro" ? "Gold" : "Nasdaq"}</strong>
        <p className="mt-1 text-xs text-slate-300">Saldo mantido na mesa: ${fmt(continuidade.saldoMesaInicial)} + lucro deste ciclo: ${fmt(continuidade.lucroSegundoCiclo)} = base do saque: ${fmt(continuidade.baseSaque2)}.</p>
        <p className="mt-1 text-xs text-violet-200">Saque bruto: ${fmt(continuidade.saque2Bruto)} · recebe {fmt(split)}%: ${fmt(continuidade.saque2Liquido)} · fica na mesa: ${fmt(continuidade.baseSaque2 - continuidade.saque2Bruto)}. Ao registrar o último Profit, a mesma aba avança para o próximo ciclo.</p>
        <p className="mt-1 text-xs text-slate-300">Forex próprio projetado na abertura: ${fmt(continuidade.forexProprioInicial)} · bônus: ${fmt(continuidade.forexBonusInicial)} · dívida anterior não recuperada: ${fmt(continuidade.dividaAnterior)} · folga inicial na mesa: ${fmt(continuidade.limites[0] ?? 0)}. Limites manuais dos cards continuam valendo. Saques são projeções, sujeitos às regras da mesa.</p>
        {(continuidade.limites[0] ?? 0) <= 0 && <p className="mt-2 text-xs text-amber-300">O saque projetado deixa a conta no piso ou abaixo dele. Reduza o débito do saque ou reveja os resultados do ciclo 1 antes de simular a continuidade.</p>}
      </div>}
      {mesaAtiva === "vest" && (section === "parametros" || section === "operacoes") && <section className="mb-3 rounded-xl border border-[#18324e] bg-[#091827] p-3" aria-label="Margem da Vest">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-slate-300">Alavancagem da Vest
            <select className="mt-1 block w-full rounded-lg border border-[#18324e] bg-[#0b0f19] p-2 text-slate-100" value={alavancagemVest(asset, assetKey)} onChange={e => mutate(s => definirParametroVest(s, assetKey, "vestAlavancagem", Number(e.target.value)))}>
              {Array.from({length: maxAlavancagemVest(asset, assetKey)}, (_, i) => <option key={i+1} value={i+1}>{i+1}x</option>)}
            </select>
          </label>
          <div className="text-sm text-slate-300" role="status"><p className="mb-1.5 text-xs font-medium">Cotação automática do ouro (referência)</p><p className="rounded-lg border border-[#18324e] bg-[#0b0f19] px-3 py-2 font-mono font-semibold text-cyan-200">{precoAuto !== null ? `${fmt(precoAuto)} · ${cotacaoVest?.source ?? "referência"}` : cotacaoErro ? "Fonte indisponível" : "Consultando..."}</p><p className="mt-1 text-xs text-slate-400">{precoAuto !== null ? "Estimativa de preço, não é cotação executável do GC-PERP nem do GOLD no MT5." : "A projeção CFD aguarda preço confirmado da fonte. Metas e margens Vest continuam disponíveis."}</p><details className="mt-2"><summary className="cursor-pointer text-xs text-cyan-300">Cotação manual de reserva (opcional)</summary><NumField label="Cotação de referência manual" value={assetSalvo.params.vestPrecoIndice ?? 0} commitOnBlur onChange={v => mutate(st => definirParametroVest(st, assetKey, "vestPrecoIndice", v))} helper="Usada somente quando a fonte automática estiver indisponível. Não altera execuções." /></details></div>
        </div>
        <p className="mt-2 text-xs text-slate-400">Margem Vest estimada = exposição USD ÷ alavancagem. A cotação é opcional para planejar a Vest, mas necessária para projetar o hedge no CFD. O Saque 2 acompanha. Confira a margem real na ordem.</p>
      </section>}
      {section === "parametros" && (
        <div className="space-y-4 lg:space-y-3">
          <StrategyPresets state={state} assetKey={assetKey} mesaAtiva={mesaAtiva} mutate={mutate} />
          <section className="relative overflow-hidden rounded-2xl border border-cyan-700/50 bg-[radial-gradient(ellipse_at_top_right,rgba(0,190,255,0.13),transparent_45%),linear-gradient(135deg,#0a192b,#050c17_72%)] p-4 shadow-[0_18px_48px_rgba(0,0,0,0.22)] sm:p-6">
            <div className="pointer-events-none absolute -right-10 -top-12 size-44 rounded-full border border-cyan-400/10" />
            <div className="relative flex items-start gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-cyan-400/25 bg-cyan-400/10 text-cyan-300">
                <Calculator className="size-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cyan-300">Configuração operacional</p>
                <h2 className="mt-1 text-xl font-extrabold tracking-tight text-white sm:text-2xl">Parâmetros da estratégia</h2>
                <p className="mt-1 max-w-2xl text-sm leading-relaxed text-blue-100/65">Ajuste os valores usados nos cálculos de contratos, CFD, margem e aprovação. As alterações são salvas automaticamente.</p>
              </div>
            </div>
            <div className="relative mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-cyan-950 bg-[#061322]/80 p-3">
                <p className="text-[10px] uppercase tracking-wider text-blue-100/55">Ativo</p>
                <p className="mt-1 font-semibold text-slate-100">${ASSET_NAME[assetKey]}</p>
              </div>
              <div className="rounded-xl border border-cyan-950 bg-[#061322]/80 p-3">
                <p className="text-[10px] uppercase tracking-wider text-blue-100/55">Saldo CFD atual</p>
                <p className="mt-1 font-mono font-bold text-cyan-300">${fmt(saldo)}</p>
              </div>
              <div className="col-span-2 rounded-xl border border-cyan-950 bg-[#061322]/80 p-3 sm:col-span-1">
                <p className="text-[10px] uppercase tracking-wider text-blue-100/55">Limite geral EOD</p>
                <p className="mt-1 font-mono font-bold text-amber-300">${fmt(asset.params.mll)}</p>
              </div>
            </div>
          </section>

          {assetKey === "saque2" && (
            <section className="rounded-2xl border border-cyan-950/80 bg-[#071321] p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-violet-400/10 text-violet-300"><Crosshair className="size-4" /></span>
                <div>
                  <h3 className="text-sm font-bold text-slate-100">Ativo real</h3>
                  <p className="text-xs text-blue-100/55">Define a referência de cálculo do Saque 2.</p>
                </div>
              </div>
              <label className="block max-w-sm">
                <span className="mb-1.5 block text-xs font-medium text-blue-100/75">Ativo real operado</span>
                <select value={asset.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro"} className="w-full rounded-xl border border-cyan-950 bg-[#030b15] px-3 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-400/70"
                  onChange={(e) => mutate((s) => {
                    const p = s.assets.saque2.params; const v = e.target.value === "nasdaq" ? "nasdaq" : "ouro";
                    p.ativoReal = v; p.mnq = mesaAtiva === "vest" ? 1 : v === "nasdaq" ? 2 : 10; p.hfm = v === "nasdaq" ? 1 : 100;
                  })}>
                  <option value="ouro">{mesaAtiva === "vest" ? "Gold (GC-PERP)" : "Gold (MGC)"}</option>
                  <option value="nasdaq">Nasdaq</option>
                </select>
              </label>
            </section>
          )}

          <section className="rounded-2xl border border-cyan-950/80 bg-[#071321] p-4 sm:p-5">
            <div className="mb-4 flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-blue-400/15 bg-blue-400/10 text-blue-300"><Layers className="size-4" /></span>
              <div>
                <h3 className="font-bold text-slate-100">Mercado e execução</h3>
                <p className="mt-0.5 text-xs leading-relaxed text-blue-100/55">Valores de referência para converter pontos e dimensionar os contratos.</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-xl border border-[#18324e] bg-[#091827] p-3">
                 {<NumField label={mesaAtiva === "vest" ? "USDC/ponto por unidade Vest" : "$/ponto do contrato futuro"} value={asset.params.mnq} readOnly={mesaAtiva === "vest"} onChange={setP("mnq")} />}
               </div>
              <div className="rounded-xl border border-[#183b43] bg-[#091a20] p-3"><NumField subtle label="Broker CFD $/ponto/lote" value={asset.params.hfm} onChange={setP("hfm")} /></div>
              <div className="rounded-xl border border-cyan-950 bg-[#091522] p-3"><NumField label="Saldo broker CFD ($)" value={saldo} readOnly helper={`Saldo financeiro conciliado, incluindo resultados reais e bônus disponível`} /></div>
            </div>
          </section>

          <section className="rounded-2xl border border-cyan-950/80 bg-[#071321] p-4 sm:p-5">
            <div className="mb-4 flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/15 bg-emerald-400/10 text-emerald-300"><Wallet className="size-4" /></span>
              <div>
                <h3 className="font-bold text-slate-100">Financeiro e margem</h3>
                <p className="mt-0.5 text-xs leading-relaxed text-blue-100/55">Custos, alvo líquido e requisitos da corretora.</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              
              <div className="rounded-xl border border-[#18324e] bg-[#091827] p-3"><NumField label="Lucro líquido desejado ($, sem a taxa)" value={asset.params.lucroDesejado} onChange={setP("lucroDesejado")} /></div>
              <div className="rounded-xl border border-[#183b43] bg-[#091a20] p-3"><NumField label="Margem exigida por 1 lote ($)" value={asset.params.marginPerLot} onChange={setP("marginPerLot")} helper="Referência para estimar o aporte. Atualize com a margem de 1 lote exibida no MT5; pode variar com cotação e condições da corretora." /></div>
              
              {assetKey === "saque2" && <div className="rounded-xl border border-[#183b43] bg-[#091a20] p-3"><NumField label="Saque 2 líquido projetado ($)" value={continuidade?.segundo.saque ?? 0} readOnly helper={mesaAtiva === "vest" ? `Lucro disponível do ciclo × ${fmt(split)}%. Piso estático preservado após o saque.` : `Valor automático da projeção do ciclo atual: considera o saldo retido na mesa, as novas metas, 50%, split de ${fmt(split)}% e o teto da Lucid, quando aplicável.`} /></div>}
              {assetKey !== "saque2" && <div className="rounded-xl border border-[#183b43] bg-[#091a20] p-3"><NumField label="1º payout líquido projetado ($)" value={payoutProjetado.liquido} readOnly helper={mesaAtiva === "vest" ? `Lucro disponível ${fmt(payoutProjetado.lucro)} × ${fmt(split)}%. Débito na mesa: ${fmt(payoutProjetado.bruto)}.` : mesaAtiva === "lucid" ? `Meta geral ${fmt(payoutProjetado.lucro)} × 50% (teto de US$ 2.000 brutos) × ${fmt(split)}%. Débito projetado na mesa: ${fmt(payoutProjetado.bruto)}.` : `Meta geral ${fmt(payoutProjetado.lucro)} × 50% × ${fmt(split)}%. Débito projetado na mesa: ${fmt(payoutProjetado.bruto)}.`} /></div>}
              <div className="rounded-xl border border-[#18324e] bg-[#091827] p-3"><NumField label="Folga extra de segurança p/ saque (%)" value={asset.params.folgaExtraPct} onChange={setP("folgaExtraPct")} /></div>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-amber-500/25 bg-[#0b1520]">
            <div className="border-b border-amber-500/15 bg-gradient-to-r from-amber-500/10 to-transparent p-4 sm:p-5">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/20 bg-amber-400/10 text-amber-300"><ShieldCheck className="size-4" /></span>
                <div>
                  <h3 className="font-bold text-slate-100">{"Limite de perda da mesa · EOD"}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-blue-100/60">{"Este valor serve de base para as projeções. Ajuste o limite de um dia diretamente no card de operações."}</p>
                </div>
              </div>
              <div className="mt-4 max-w-sm rounded-xl border border-amber-400/20 bg-[#080f18] p-3">
                {<NumField label="Limite geral EOD da mesa (reprovação $)" value={asset.params.mll} onChange={setP("mll")} helper="Limite móvel calculado no fechamento do dia — não é limite diário." />}
              </div>
            </div>
          </section>

{mesaAtiva === "vest" ? <p className="rounded-xl border border-[#18324e] bg-[#091827] p-3 text-xs text-cyan-100">Taxa taker GC-PERP estimada automaticamente: 0,0025% da exposição em US$ por execução (entrada e saída); maker 0%. Funding e slippage não incluídos. Resultados líquidos informados não são descontados novamente.</p> : <div className="rounded-xl border border-[#18324e] bg-[#091827] p-3"><NumField label="Taxa por contrato · entrada + saída ($)" value={asset.params.comissaoPorContrato ?? 0} onChange={v => setP("comissaoPorContrato")(Math.max(0, v))} /></div>}
          <div className="flex items-start gap-2 rounded-xl border border-cyan-950/70 bg-[#06101b] p-3 text-xs leading-relaxed text-blue-100/60">
            <Check className="mt-0.5 size-4 shrink-0 text-emerald-400" />
            <p>Após a aprovação, o histórico e o Profit registram automaticamente o saque líquido projetado na Meta Geral, com o split e o teto da mesa quando aplicável. O valor é guardado no histórico da operação para não mudar ao editar metas futuras.</p>
          </div>
        </div>
      )}

      
      {section === "meta" && (
        <section aria-label="Meta geral — projeção de lucro da financiada">
          <div className="mb-3 rounded-xl border border-[#18324e] bg-[#091827] p-3"><NumField label="Split do trader (%)" value={split} commitOnBlur onChange={v => mutate(s => definirSplit(s, v))} helper="Percentual que você recebe do lucro solicitado. Ex.: 70, 80, 90 ou 95. Aceita de 0 a 100. Vale para esta conta e acompanha o Saque 2; os saques já registrados permanecem iguais. Use o percentual contratado na mesa." /></div>
{mesaAtiva === "vest" ? <p className="rounded-xl border border-[#18324e] bg-[#091827] p-3 text-xs text-cyan-100">Taxa taker GC-PERP estimada automaticamente: 0,0025% da exposição em US$ por execução (entrada e saída); maker 0%. Funding e slippage não incluídos. Resultados líquidos informados não são descontados novamente.</p> : <div className="rounded-xl border border-[#18324e] bg-[#091827] p-3"><NumField label="Taxa por contrato · entrada + saída ($)" value={asset.params.comissaoPorContrato ?? 0} onChange={v => setP("comissaoPorContrato")(Math.max(0, v))} /></div>}
          <div className="mb-3 rounded-2xl border border-cyan-900/70 bg-gradient-to-r from-[#0a1929] to-[#07121e] px-3 py-3 shadow-lg sm:px-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="flex items-center gap-2 text-xs font-semibold text-blue-100/75"><Target className="size-4 text-cyan-400" />{continuidade ? `Meta geral · Ciclo ${continuidade.numeroCiclo}` : mesaAtiva === "vest" ? "Meta da financiada · Vest" : "Meta Funded · D1–D5"}</p>
              <span className="rounded-full border border-cyan-800/60 bg-cyan-950/40 px-2 py-0.5 text-[10px] text-cyan-200/80">Projeção pelas metas/resultados</span>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.1fr_1.1fr] sm:items-stretch">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-900/40 bg-[#071423]/70 px-3 py-2 sm:block">
                <p className="text-[10px] text-blue-100/60">{continuidade ? "Saldo anterior + lucro do ciclo" : "Lucro líquido total previsto"}</p>
                <p className="font-mono text-xl font-bold tracking-tight text-slate-100 sm:mt-1 sm:text-2xl">$ {fmt(lucroFunded)}</p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                <div className="min-w-0 rounded-lg border border-slate-700/40 bg-slate-800/35 px-2.5 py-2">
                  <p className="text-[10px] leading-tight text-blue-100/65">{mesaAtiva === "vest" ? "Lucro disponível · 100%" : "1º saque · 50%"}{mesaAtiva === "lucid" ? " (máx. US$ 2.000)" : ""}</p>
                  <p className="mt-1 font-mono text-lg font-bold text-slate-100">$ {fmt(payoutProjetado.bruto)}</p>
                </div>
                <div className="min-w-0 rounded-lg border border-emerald-700/40 bg-emerald-950/30 px-2.5 py-2">
                  <p className="text-[10px] leading-tight text-emerald-200/80">Recebe · split {fmt(split)}%</p>
                  <p className="mt-1 font-mono text-lg font-bold text-emerald-400">$ {fmt(payoutProjetado.liquido)}</p>
                </div>
              </div>
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-snug text-blue-100/55"><span className="shrink-0 text-cyan-400">↳</span> {mesaAtiva === "vest" ? `Vest: projeção de retirada do lucro disponível com split de ${fmt(split)}%. Claim Profit credita na conta Primary; retirada para carteira externa é uma etapa separada. O piso permanece estático.` : mesaAtiva === "lucid" ? `Lucid: 50% do lucro, teto de US$ 2.000 brutos por pedido, split de ${fmt(split)}%. O lucro não sacado continua na projeção do Saque 2. Elegibilidade deve ser conferida na mesa.` : `Projeção de 50% com split de ${fmt(split)}%, vinculada ao Saque 2. Tetos de saque e elegibilidade da conta devem ser conferidos na mesa.`}</p>
          </div>
        </section>
      )}

      {section === "aporte" && <AportePanel asset={asset} assetKey={assetKey} calcs={calcs} pct={bonusPct} setPct={setBonusPct} />}
      {section === "caixa" && <CaixaPanel asset={asset} state={state} bancasGlobais={bancasGlobais} bancaAtivaId={bancaAtivaId} assetKey={assetKey} bonusPct={bonusPct} setBonusPct={setBonusPct} /> }
      {section === "bonus" && <BonusPanel state={state} assetKey={assetKey} bonusControle={bonusControle} reserva={reservaComFolga} folga={folga} mutate={mutate} />}

      {section === "operacoes" && (
        <div>
          {rows[curIdx] && <CockpitOverview
            asset={asset} assetKey={assetKey} mesa={mesaAtiva} avaliacaoDias={avaliacaoDias}
            currentIndex={curIdx} current={rows[curIdx]!} days={rows}
            selectedIndex={Math.min(rows.length - 1, Math.max(0, state.matrizDiaSelecionado?.[assetKey] ?? curIdx))}
            onSelectDay={(indice) => mutate(s => {
              s.matrizDiaSelecionado ??= {};
              s.matrizDiaSelecionado[assetKey] = indice;
            })}
            canEdit={isAdmin}
            onBrokerChange={corretora => mutate(s => { s.assets[assetKey].params.corretoraCfd = corretora; })}
            bonusSomenteFinanciada={asset.bonusSomenteFinanciada === true}
            onBonusSomenteFinanciadaChange={enabled => mutate(s => { s.assets[assetKey].bonusSomenteFinanciada = enabled; })}
            onSpreadChange={pontos => mutate(s => { s.assets[assetKey].params.spreadPontosCfd = pontos; })}
            onAdjustAll={alvo => {
              const calculado = ajustarLotesParaLucro(asset, assetKey, alvo, custosReaisPorDia);
              if (calculado.erro) return calculado.erro;
              mutate(s => { s.assets[assetKey].params.lucroDesejado = alvo; s.assets[assetKey].days = calculado.dias; });
              return null;
            }}
            onApply={(indice, plano, repetirFinanciada) => mutate(s => {
              const a = s.assets[assetKey];
              aplicarParametrosDia(a, indice, plano, repetirFinanciada, diasAvaliacaoAtivo(a, assetKey));
            })}
            onSettle={(mode) => {
              const button = document.querySelector<HTMLButtonElement>(`[data-wow-card="active"] [data-wow-settle-${mode}]`);
              button?.scrollIntoView({ behavior: "smooth", block: "center" });
              button?.click();
            }}
          />}
          {mesaAtiva === "vest" && <div className="mb-3 rounded-xl border border-cyan-900 bg-[#091827] p-3 text-xs leading-relaxed text-slate-300">
            <p className="font-semibold text-cyan-300">Vest 10K · alvo líquido 2.000 · piso fixo 9.400 · sem DLL · split {fmt(split)}%</p>
            <p className="mt-1">GC-PERP utiliza exposição em US$, não unidades ou contratos fixos. PnL = exposição × variação percentual do preço. A alavancagem altera a margem, não o PnL.</p>
            <p className="mt-1">A cotação GC-PERP é consultada automaticamente para projetar pontos e hedge. Taxa taker estimada: 0,0025% do nocional por execução; maker 0%. Funding e slippage não incluídos. Preencha a exposição USD dos planos antigos manualmente.</p>
            <p className="mt-1">A projeção do Forex supõe o mesmo movimento de preço nos dois mercados e USDC equivalente a USD; spread, câmbio, slippage e diferenças entre cotações podem alterar o resultado. Confira também a margem disponível na Vest.</p>
            <details className="mt-2"><summary className="cursor-pointer text-cyan-300">Regras e fontes da Vest</summary><p className="mt-1">O piso de perda não acompanha os lucros, inclusive na financiada. O pedido de lucro é sob demanda e o crédito na Primary leva até 24 horas. A projeção considera sacar todo o lucro disponível com split de {fmt(split)}%, sem a regra de 50% das outras mesas.</p><p className="mt-1">GC: alavancagem publicada de até 25x; confira a margem vigente no pedido. Taxas de execução e funding variam. Nenhuma ordem é enviada por esta simulação.</p><div className="mt-2 flex flex-wrap gap-3"><a className="underline" href="https://docs.vestmarkets.com/vest-capital/loss-limits" target="_blank" rel="noreferrer">Limites</a><a className="underline" href="https://docs.vestmarkets.com/vest-capital/claiming-profit" target="_blank" rel="noreferrer">Saques</a><a className="underline" href="https://docs.vestmarkets.com/trading/markets" target="_blank" rel="noreferrer">Taxas</a><a className="underline" href="https://docs.vestmarkets.com/trading/cross-margin-and-leverage" target="_blank" rel="noreferrer">Margem e unidades</a></div></details>
          </div>}
          <div className={cn("grid gap-4", mesaAtiva === "vest" ? "grid-cols-2" : "grid-cols-1")}>
            <h3 className="pt-2 text-sm font-semibold uppercase tracking-[.15em] text-cyan-300 col-span-full">Detalhes e edição dos dias</h3>
            {(["avaliacao", "financiada"] as const).map((fase) => {
              const faseRows = visibleRows.filter((r) => fase === "avaliacao" ? r.i < avaliacaoDias : r.i >= avaliacaoDias);
              if (!faseRows.length) return null;
              return <section key={fase} className="space-y-2.5">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#17314a] bg-[#071422] px-3 py-2">
                  <span className="text-xs font-bold uppercase tracking-[.16em] text-cyan-200">{fase === "avaliacao" ? "Avaliação" : "Conta financiada"}</span>
                  <span className="text-[11px] text-slate-400">{faseRows.length} {faseRows.length === 1 ? "dia" : "dias"}</span>
                </div>
                <div className={cn("grid items-start gap-3", mesaAtiva === "vest" ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
                  {faseRows.map((r) => <DayCard key={r.i} row={r} asset={asset} assetKey={assetKey} bancaId={bancaAtivaId} contaMesa={contaMesa} mesa={mesaAtiva} {...(mesasDisponiveis[mesaAtiva] ? { nomeMesa: mesasDisponiveis[mesaAtiva].nome, consistenciaAvaliacaoMesa: mesasDisponiveis[mesaAtiva].consistencia, consistenciaFinanciadaMesa: mesasDisponiveis[mesaAtiva].consistenciaFinanciada } : {})} avaliacaoDias={avaliacaoDias} mutate={mutate} excedenteAtualSacavel={excedenteAtualSacavel} />)}
                </div>
              </section>;
            })}
          </div>
          {isAdmin && <div className="mt-3 flex flex-wrap gap-2"><Button type="button" variant="outline" className="flex-1 border-dashed" onClick={() => mutate((s) => adicionarDiaGold(s.assets[assetKey], "financiada"))}>+ adicionar dia financiado</Button>{assetKey !== "saque2" && <Button type="button" variant="outline" className="flex-1 border-dashed border-amber-800 text-amber-200" onClick={() => mutate((s) => adicionarDiaGold(s.assets[assetKey], "avaliacao"))}>+ adicionar dia de avaliação</Button>}</div>}
        </div>
      )}
    </div>
  );
}

type Row = { d: Asset["days"][number]; c: ReturnType<typeof computeAssetCalcs>[number]; i: number; isCurrent: boolean; sharedIndex: number; status: "ok" | "alerta" | "risco"; statusText: string; ticks: number; mult: number; caixaDia?: ReturnType<typeof calcCaixaCiclo>["dias"][number] | undefined };

function DayCard({ row, asset, assetKey, bancaId, contaMesa, mesa, nomeMesa, consistenciaAvaliacaoMesa, consistenciaFinanciadaMesa, avaliacaoDias, mutate, excedenteAtualSacavel }: { row: Row; asset: Asset; assetKey: AssetKey; bancaId?: string | undefined; contaMesa?: string | undefined; mesa: MesaFuturos; nomeMesa?: string; consistenciaAvaliacaoMesa?: number; consistenciaFinanciadaMesa?: number; avaliacaoDias: number; mutate: (fn: (s: State) => void) => void; excedenteAtualSacavel: number }) {
  const { d, c, i, isCurrent, sharedIndex } = row;
  const ref = useRef<HTMLDivElement>(null);
  const wasCurrent = useRef(isCurrent);
  useEffect(() => {
    if (isCurrent && !wasCurrent.current) {
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      ref.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
    }
    wasCurrent.current = isCurrent;
  }, [isCurrent]);
  const setD = (k: "mnq" | "lotes" | "meta") => (v: number) => mutate((s) => { s.assets[assetKey].days[i]![k] = v; });
  const projecao = assetKey === "saque2" ? null : mesa === "tradefive" ? limitesTradeify(asset, assetKey, i)
    : mesa === "topstep" ? limitesTopstep(asset, assetKey, i) : mesa === "vest" ? limitesVest(asset, assetKey, i) : null;
  const exposicaoVest = mesa === "vest" ? exposicaoVestUsd(asset, d) : 0;
  const precoOuroVest = asset.params.vestPrecoIndice ?? 0;
  const mgcEquivalente = mesa === "vest" ? contratosMgcEquivalentesVest(exposicaoVest, precoOuroVest) : undefined;
  const cfdSemReferencia = mesa === "vest" && (!(asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0) || !(exposicaoVest > 0));
  const campoStop = mesa === "topstep" ? "stopPlanejadoTopstep" : "mll";
  const ajustarStop = (valor: number) => mutate(st => {
    const dia = st.assets[assetKey].days[i];
    if (!dia) return;
    if (Number.isFinite(valor) && valor > 0) dia[campoStop] = valor;
    else delete dia[campoStop];
  });
  const campoEod = (chave: string, label: string) => <label className="block text-xs text-slate-300">{label}
    <input key={String(asset.attempt.resultadosMesaEod?.[chave] ?? "")} type="text" inputMode="decimal" enterKeyHint="done" onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} onChange={e => e.currentTarget.setCustomValidity("")} defaultValue={asset.attempt.resultadosMesaEod?.[chave] ?? ""}
      placeholder={chave === "posSaque" ? "Informe o saldo" : "Usar meta menos taxas"}
      className="mt-1 block w-full rounded border border-slate-600 bg-[#081321] p-2 text-white"
      onBlur={e => {
        const raw = e.currentTarget.value.trim();
        const valor = raw ? parseResultadoCfd(raw) : null;
        if (raw && valor === null) {
          e.currentTarget.setCustomValidity("Informe um resultado válido, por exemplo 1.092,96 ou -50,00.");
          e.currentTarget.reportValidity();
          return;
        }
        if ((valor ?? undefined) === asset.attempt.resultadosMesaEod?.[chave]) return;
        mutate(st => {
          const tentativa = st.assets[assetKey].attempt;
          const valores = {...tentativa.resultadosMesaEod};
          if (valor !== null) valores[chave] = valor; else delete valores[chave];
          tentativa.resultadosMesaEod = valores;
        });
      }} /></label>;
  return (
    <div ref={ref}
      data-wow-card={isCurrent && assetKey !== "saque2" ? "active" : undefined}
      data-wow-schema={isCurrent && assetKey !== "saque2" ? "1" : undefined}
      data-wow-banca-id={isCurrent ? bancaId : undefined}
      data-wow-mesa={isCurrent ? mesa : undefined}
      data-wow-conta-mesa={isCurrent ? contaMesa : undefined}
      data-wow-ativo={isCurrent && assetKey !== "saque2" ? assetKey : undefined}
      data-wow-fase={isCurrent ? (i < avaliacaoDias ? "avaliacao" : "financiada") : undefined}
      data-wow-dia={isCurrent ? `D${i < avaliacaoDias ? i + 1 : i - avaliacaoDias + 1}` : undefined}
      data-wow-contratos-planejados={isCurrent ? d.mnq : undefined}
      data-wow-lote-cfd={isCurrent ? d.lotes : undefined}
      data-wow-ready={mesa !== "vest" && isCurrent && !!bancaId && !!contaMesa && assetKey !== "saque2" && Number.isFinite(d.mnq) && d.mnq > 0 && Number.isFinite(d.lotes) && d.lotes > 0 ? "true" : "false"}
      className={cn("platform-day-card min-w-0 overflow-hidden rounded-2xl border border-[#142b43] bg-[#0b0f19] p-3 text-slate-100 shadow-[0_12px_40px_rgba(0,0,0,0.22)]", isCurrent && "border-[#087cff]/70 ring-1 ring-[#087cff]/25")}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#142b43] pb-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="rounded-lg border border-blue-500 bg-blue-600 px-2.5 py-1 font-mono text-sm font-bold text-white shadow-[0_0_18px_rgba(0,119,255,0.18)]">D{i < avaliacaoDias ? i + 1 : i - avaliacaoDias + 1} <span className="text-[10px] font-semibold uppercase tracking-wide">{i < avaliacaoDias ? "Avaliação" : "Financiada"}</span></span>
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-blue-200/85 sm:text-[11px]"><Crosshair className="h-3.5 w-3.5 shrink-0 text-blue-400" />Matriz operacional</p>
          {isCurrent && <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-400 sm:text-xs"><span className="h-2 w-2 rounded-full bg-market-up" />dia atual</span>}
        </div>
        <button type="button" className="shrink-0 rounded-lg border border-[#19334f] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-blue-500/60 hover:text-white" onClick={() => mutate((s) => removerDiaGold(s.assets[assetKey], i))}>remover</button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0 rounded-xl border border-[#18324e] bg-gradient-to-br from-[#0d1b2b] to-[#080f1a] p-3 lg:p-2.5">
          {mesa === "vest" ? <div className="col-span-2 grid grid-cols-2 gap-2">
            <NumField cockpit label="Quantidade de MGC (equivalente)" value={d.vestMgcContratos ?? mgcEquivalente ?? 0} onChange={v => mutate(st => {
              const dia = st.assets[assetKey].days[i]!;
              dia.vestMgcContratos = Math.max(0, v);
              delete dia.vestVariacaoFavoravelPontos;
              delete dia.vestVariacaoContrariaPontos;
            })} />
            <div className="col-span-2 rounded-lg border border-cyan-900/60 bg-[#061322] px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-slate-400">Tamanho equivalente na Vest</p>
              <p className="mt-1 font-mono text-lg font-bold text-cyan-200">US$ {fmt(exposicaoVest)}</p>
              <p className="mt-1 text-xs text-cyan-300">Margem aproximada ({alavancagemVest(asset, assetKey)}x): US$ {fmt(margemVest(asset, assetKey, exposicaoVest) ?? 0)}</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div className="rounded-md border border-cyan-900/50 bg-[#0a1b2b] px-2.5 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-slate-400">Variação favorável</p>
                  <p className="mt-1 font-mono text-sm font-bold text-emerald-300">{fmt(c.pontos)} pontos</p>
                </div>
                <div className="rounded-md border border-cyan-900/50 bg-[#0a1b2b] px-2.5 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-slate-400">Variação contrária</p>
                  <p className="mt-1 font-mono text-sm font-bold text-rose-300">{fmt(c.pontosReprova)} pontos</p>
                </div>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-slate-400">Referência: 1 MGC = 10 oz × US$ {fmt(precoOuroVest)}. A ordem na Vest continua sendo informada em dólares.</p>
            </div>
          </div> : <NumField cockpit label={<><FileText className="h-3.5 w-3.5 text-blue-400" />Minis contratos {assetKey === "ouro" || (assetKey === "saque2" && asset.params.ativoReal === "ouro") ? "MGC" : "MNQ"}</>} value={d.mnq} onChange={setD("mnq")} />}
           
          <span className="mt-2 inline-block rounded-full border border-market-down/40 bg-rose-950/40 px-2 py-0.5 font-mono text-[11px] text-market-down">{mesa === "vest" && !(asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0) ? "CFD: cotação necessária para estimar perda" : `-${fmt(Math.abs(c.passa))} se passar`}</span>{mesa === "vest" && !(asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0) ? null : <p className="mt-1 text-[10px] font-semibold text-cyan-200">{fmt((c.pontos + Math.max(0, asset.params.spreadPontosCfd ?? 0)) * 100)} pontos no CFD</p>}
        </div>
        <div className="min-w-0 rounded-xl border border-[#183b43] bg-gradient-to-br from-[#092126] to-[#080f1a] p-3 lg:p-2.5">
          <NumField cockpit label={<><Layers className="h-3.5 w-3.5 text-cyan-400" />Lotes CFD</>} value={d.lotes} onChange={setD("lotes")} />
          
          <span className="mt-2 inline-block rounded-full border border-market-up/40 bg-emerald-950/40 px-2 py-0.5 font-mono text-[11px] text-market-up">{mesa === "vest" && !(asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0) ? "CFD: cotação necessária para estimar ganho" : `+${fmt(c.reprova)} se reprova`}</span>{mesa === "vest" && !(asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0) ? null : <p className="mt-1 text-[10px] font-semibold text-cyan-200">{fmt(Math.max(0, c.pontosReprova - Math.max(0, asset.params.spreadPontosCfd ?? 0)) * 100)} pontos no CFD</p>}
        </div>
        <div className="min-w-0 rounded-xl border border-[#18324e] bg-gradient-to-br from-[#0d1b2b] to-[#080f1a] p-2.5">
          <NumField cockpit label={<><Target className="h-3.5 w-3.5 text-blue-400" />Meta bruta $</>} value={d.meta} onChange={setD("meta")} />
          {mesa === "vest" ? <p className="mt-2 text-xs text-cyan-300">Alvo automático: <strong>{exposicaoVest > 0 && (asset.params.vestPrecoIndice ?? 0) > 0 ? `${fmt(c.pontos / asset.params.vestPrecoIndice! * 100)}%` : "informe a variação favorável"}</strong> · {fmt(c.pontos)} pontos estimados</p> : <div className="mt-2"><NumField subtle label="Alvo em ticks" value={row.ticks} onChange={ticks => { if (Number.isFinite(ticks) && ticks >= 0 && c.valorTickMesa && c.valorTickMesa > 0) setD("meta")(Number((Math.ceil(ticks) * c.valorTickMesa).toFixed(8))); }} helper={d.mnq > 0 ? undefined : "Informe os contratos para calcular o valor."} />{(assetKey === "nasdaq" || (assetKey === "saque2" && asset.params.ativoReal === "nasdaq")) && <p className="mt-1 text-[11px] text-cyan-200"><strong>{fmt((c.pontos + Math.max(0, asset.params.spreadPontosCfd ?? 0)) * 100)} pontos no CFD</strong></p>}</div>}
          {<p className="mt-1 text-[11px] text-slate-300">Taxas: ${fmt(taxasMesaDia(asset, d))} · Líquido previsto: ${fmt(metaLiquidaDia(asset, d))}</p>}
          {<div className="mt-1.5 space-y-1">
            {campoEod(String(i), "Resultado líquido do dia ($)")}
          </div>}
        </div>
        <div className="min-w-0 rounded-xl border border-[#18324e] bg-gradient-to-br from-[#0d1b2b] to-[#080f1a] p-2.5">
          {projecao && <p className="mb-1 text-[11px] leading-snug text-slate-300" title={mesa === "vest" ? "Piso estático. A documentação informa reprovação abaixo do piso; igualdade não basta. Custos e execução podem antecipar o limite." : "Na abertura deste dia. Usa o resultado líquido informado nos dias anteriores ou a meta menos taxas quando o campo está vazio. Tocar o piso reprova a conta."}>
            Piso projetado: <strong>${fmt(projecao.piso)}</strong> · Folga: <strong>${fmt(projecao.distancia)}</strong>
          </p>}
          {<NumField cockpit label="Loss limit do cenário ($)" value={c.limiteDoCard ?? asset.params.mll} onChange={ajustarStop} />}
          {mesa === "vest" ? <p className="mt-2 text-xs text-slate-300">Até o piso: {fmt(c.pontosReprova)} pontos contrários estimados. Informado: {fmt(d.vestVariacaoContrariaPontos ?? 0)} pontos. {d.vestVariacaoContrariaPontos && Math.abs(c.pontosReprova - d.vestVariacaoContrariaPontos) > Math.max(0.05, d.vestVariacaoContrariaPontos * 0.02) ? "Atenção: a variação contrária informada não corresponde exatamente ao loss limit com esta exposição." : "A proporção entre alvo e loss limit está coerente."} Reprovação abaixo do piso.</p> : c.ticksReprova !== undefined && c.valorTickMesa
             ? (<><NumField subtle label="Stop em ticks" value={c.ticksReprova} onChange={ticks => ajustarStop(Math.ceil(ticks) * c.valorTickMesa!)} />{(assetKey === "nasdaq" || (assetKey === "saque2" && asset.params.ativoReal === "nasdaq")) && <p className="mt-1 text-[11px] text-cyan-200"><strong>{fmt(Math.max(0, c.pontosReprova - Math.max(0, asset.params.spreadPontosCfd ?? 0)) * 100)} pontos no CFD</strong></p>}</>)
             : <p>Informe os contratos para calcular os ticks.</p>}
          {d[campoStop] !== undefined && <button type="button" className="mt-1 text-xs text-cyan-300 underline" onClick={() => ajustarStop(0)}>Usar limite automático</button>}
        </div>
      </div>

       <div className={cn("mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5", c.liquidoSeReprovar >= 0 ? "border-emerald-500/80 bg-gradient-to-r from-emerald-950/80 via-[#052b2a] to-[#071b20] shadow-[0_0_22px_rgba(0,220,160,0.10)]" : "border-rose-800/80 bg-gradient-to-r from-rose-950/60 to-[#10131f]")}>
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-100 sm:text-sm">Líquido se reprovar hoje</p>
          <p className="mt-1 font-mono text-[10px] text-slate-400 sm:text-xs">{cfdSemReferencia ? "Projeção CFD indisponível: aguardando cotação do ouro e exposição em US$." : `Dívida a recuperar: ${fmt(c.reprova - c.liquidoSeReprovar)} · Bruto projetado no Forex: ${fmt(c.reprova)}`}</p>
        </div>
        <p className={cn("shrink-0 font-mono text-xl font-extrabold tracking-tight sm:text-2xl", cfdSemReferencia ? "text-amber-300" : c.liquidoSeReprovar >= 0 ? "text-emerald-300 drop-shadow-[0_0_18px_rgba(16,185,129,0.8)]" : "text-rose-400")}>{cfdSemReferencia ? "—" : `${c.liquidoSeReprovar >= 0 ? "+" : "-"}${fmt(Math.abs(c.liquidoSeReprovar))}`}</p>
      </div>

      <details className="mt-2 rounded-lg border border-[#19334f] bg-[#081321]/60 px-3 py-2">
        <summary className="cursor-pointer text-[11px] font-semibold text-cyan-200">Ver gestão de caixa, margem e projeções</summary>
      {row.caixaDia && d.lotes > 0 ? (() => {
        const cx = row.caixaDia;
        const total = Math.max(cx.necessario, cx.proprioAntes + cx.bonusAntes, 1);
        const pct = (v: number) => `${Math.max(0, (v / total) * 100)}%`;
        const concluido = i < sharedIndex;
        const futuro = i > sharedIndex;
        const cobertura = row.status === "ok" ? "Coberto" : row.status === "alerta" ? "Pendente" : "Risco";
        const badge = concluido ? "Concluído" : futuro ? `Projeção · ${cx.deposito > 0 ? "Precisa de aporte" : "Coberto"}` : cobertura;
        return (
          <div className="mt-3 rounded-xl border border-[#142b43] bg-gradient-to-b from-[#0a1421] to-[#080f19] p-3.5 lg:p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-blue-100/90 sm:text-xs flex items-center gap-1.5"><ShieldCheck className="h-[18px] w-[18px] text-emerald-300 drop-shadow-[0_0_5px_rgba(52,211,153,0.5)]" />Gestão de caixa & margem</p>
              <span className={cn("inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold", row.status === "ok" && "border-emerald-400/70 bg-emerald-950/70 text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.28)]", row.status === "alerta" && "border-brand-gold/50 text-brand-gold", row.status === "risco" && "border-market-down/50 text-market-down")}>{row.status === "ok" && <Check className="h-3.5 w-3.5 stroke-[3]" />}{badge}</span>
            </div>
            <div className="flex h-3 overflow-hidden rounded-full bg-slate-800">
              <div className="bg-slate-500" style={{ width: pct(cx.proprioAntes) }} />
              <div className="bg-gradient-to-r from-sky-500 to-cyan-400" style={{ width: pct(cx.bonusAntes) }} />
            </div>
            <p className="mt-1 text-[10px] text-slate-400">{futuro ? "Saldo projetado após passar os dias anteriores, considerando as perdas no Forex e os aportes estimados anteriores. Antes do aporte deste dia." : concluido ? "Dia concluído" : "Saldo real + bônus disponível agora"}</p>
            <div className={cn("mt-2 grid gap-2", concluido ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
              {!concluido && <div className="min-w-0 rounded-xl border border-blue-600/80 bg-gradient-to-r from-blue-950/70 to-[#071a31] px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold leading-snug text-cyan-300 sm:text-sm"><Wallet className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0">{futuro ? "Aporte estimado para este dia" : "Aporte Recomendado Hoje"}</span></span>
                  <span className="shrink-0 whitespace-nowrap font-mono text-sm font-bold text-sky-400 sm:text-xl">${fmt(cx.deposito)}</span>
                </div>
              </div>}
              <div className="min-w-0 rounded-xl border border-blue-600/80 bg-gradient-to-r from-blue-950/70 to-[#071a31] px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold leading-snug text-cyan-300 sm:text-sm"><Calculator className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0">Necessário no CFD</span></span>
                  <span className="shrink-0 whitespace-nowrap font-mono text-sm font-bold text-sky-400 sm:text-xl">${fmt(cx.necessario)}</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-200">{concluido ? "Saldo da simulação" : futuro || assetKey === "saque2" ? "Saldo projetado" : "Disponível no CFD"}: <strong className="font-mono">${fmt(cx.proprioAntes + cx.bonusAntes)}</strong></p>
                <p className="mt-1 text-[11px] font-semibold leading-snug text-slate-200">Próprio <strong className="font-mono">${fmt(cx.proprioAntes)}</strong> + bônus <strong className="font-mono">${fmt(cx.bonusAntes)}</strong> · antes do aporte</p>
              </div>
            </div>

              {(() => {
                const target = asset.mesaConfig?.target ?? asset.days.slice(0, avaliacaoDias).reduce((total, dia) => total + Math.max(0, dia.meta || 0), 0);
                // Considera resultados manuais e, para dias já concluídos, o líquido calculado pelo card.
                // Assim o progresso acompanha os botões Profit sem contar dias futuros automaticamente.
                const resultadosPorDia = asset.days.flatMap((dia, indice) => {
                  const informado = asset.attempt.resultadosMesaEod?.[String(indice)];
                  if (typeof informado === "number" && Number.isFinite(informado)) return [{ indice, valor: informado }];
                  return indice < sharedIndex ? [{ indice, valor: metaLiquidaDia(asset, dia) }] : [];
                });
                const realizado = resultadosPorDia.reduce((total, resultado) =>
                  resultado.indice < avaliacaoDias ? total + resultado.valor : total, 0);
                const percentual = target > 0 ? (realizado / target) * 100 : 0;
                const largura = Math.max(0, Math.min(100, percentual));
                const ehAvaliacaoCard = i < avaliacaoDias;
                const ehFundedNext = /funded\s*next/i.test(nomeMesa ?? asset.mesaConfig?.nome ?? String(mesa));
                const limiteAvaliacaoConfigurado = [
                  consistenciaAvaliacaoMesa,
                  asset.mesaConfig?.consistencia,
                  MESAS_FUTUROS[mesa]?.consistencia,
                ].find((valor): valor is number => typeof valor === "number" && Number.isFinite(valor) && valor > 0);
                const limiteFinanciadoConfigurado = [
                  consistenciaFinanciadaMesa,
                  asset.mesaConfig?.consistenciaFinanciada,
                  MESAS_FUTUROS[mesa]?.consistenciaFinanciada,
                ].find((valor): valor is number => typeof valor === "number" && Number.isFinite(valor) && valor > 0);
                // FundedNext Futures Legacy/Flex: na Challenge, o teto é 40% do target total por dia.
                // Não é a participação do maior dia no lucro acumulado até o momento.
                const regraFundedNextAvaliacao = ehFundedNext && ehAvaliacaoCard;
                const limiteConsistencia = regraFundedNextAvaliacao
                  ? 40
                  : ehAvaliacaoCard
                    ? Math.max(0, limiteAvaliacaoConfigurado ?? 0)
                    : Math.max(0, limiteFinanciadoConfigurado ?? (ehFundedNext ? 40 : 0));
                const resultadosConsistencia = resultadosPorDia
                  .filter(({ indice }) => ehAvaliacaoCard
                    ? indice >= 0 && indice < avaliacaoDias
                    : indice >= avaliacaoDias && indice < asset.days.length)
                  .map(({ valor }) => valor);
                const lucroConsistencia = resultadosConsistencia.reduce((total, valor) => total + valor, 0);
                const melhorDiaConsistencia = Math.max(0, ...resultadosConsistencia);
                const consistenciaAtual = regraFundedNextAvaliacao
                  ? (target > 0 ? melhorDiaConsistencia / target * 100 : 0)
                  : (lucroConsistencia > 0 ? melhorDiaConsistencia / lucroConsistencia * 100 : 0);
                const usoConsistencia = regraFundedNextAvaliacao
                  ? (target > 0 ? melhorDiaConsistencia / (target * 0.4) * 100 : 0)
                  : (limiteConsistencia > 0 ? consistenciaAtual / limiteConsistencia * 100 : 0);
                const larguraConsistencia = Math.max(0, Math.min(100, usoConsistencia));
                const restante = Math.max(0, target - realizado);
                const money = (valor: number) => `${valor < 0 ? "−" : ""}${fmt(Math.abs(valor))}`;
                if (target <= 0 && limiteConsistencia <= 0) return null;
                const corConsistencia = consistenciaAtual > limiteConsistencia
                  ? { texto: "text-rose-300", barra: "bg-gradient-to-r from-rose-600 to-red-400", status: regraFundedNextAvaliacao ? "Target recalculado pela regra" : "Limite ultrapassado" }
                  : usoConsistencia >= 80
                    ? { texto: "text-amber-300", barra: "bg-gradient-to-r from-amber-500 to-orange-400", status: "Perto do limite" }
                    : { texto: "text-emerald-300", barra: "bg-gradient-to-r from-emerald-600 to-cyan-400", status: "Dentro do limite" };
                return (
                  <div className={cn("mt-3 grid gap-2 rounded-xl border border-cyan-800/60 bg-[#071725] p-2.5", limiteConsistencia > 0 && target > 0 ? "grid-cols-2" : "grid-cols-1")}>
                    {target > 0 && <div className="min-w-0">
                      <div className="flex min-h-8 flex-wrap items-center justify-between gap-1">
                        <p className="text-[11px] font-bold leading-tight text-cyan-100 sm:text-xs">Progresso da meta</p>
                        <span className="font-mono text-xs font-bold text-cyan-300">{fmt(Math.max(0, percentual))}%</span>
                      </div>
                      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label="Progresso da meta da avaliação" aria-valuemin={0} aria-valuemax={100} aria-valuenow={largura}>
                        <div className="h-full rounded-full bg-gradient-to-r from-cyan-600 to-emerald-400 transition-[width] duration-300" style={{ width: `${largura}%` }} />
                      </div>
                      <div className="mt-2 text-[10px] leading-relaxed text-slate-300">
                        <span>Realizado: <strong className="font-mono text-emerald-300">{money(realizado)}</strong> / {money(target)}</span>
                        <p className="text-slate-400">{restante > 0 ? `Faltam ${money(restante)}` : "Meta atingida"}</p>
                      </div>
                    </div>}
                    {limiteConsistencia > 0 && <div className="min-w-0 border-l border-cyan-900/70 pl-2">
                      <div className="flex min-h-8 flex-wrap items-center justify-between gap-1">
                        <p className="text-[11px] font-bold leading-tight text-cyan-100 sm:text-xs">Consistência</p>
                        <span className={cn("font-mono text-xs font-bold", corConsistencia.texto)}>{fmt(consistenciaAtual)}% <span className="text-slate-500">/ {fmt(limiteConsistencia)}%</span></span>
                      </div>
                      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={ehAvaliacaoCard ? "Consistência dos dias de avaliação em relação ao limite" : "Consistência dos dias financiados em relação ao limite"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={larguraConsistencia} aria-valuetext={`${fmt(consistenciaAtual)}% de consistência; limite de ${fmt(limiteConsistencia)}%`}>
                        <div className={cn("h-full rounded-full transition-[width] duration-300", corConsistencia.barra)} style={{ width: `${larguraConsistencia}%` }} />
                      </div>
                      <div className="mt-2 text-[10px] leading-relaxed">
                        <p className={cn("font-semibold", corConsistencia.texto)}>{resultadosConsistencia.length ? corConsistencia.status : ehAvaliacaoCard ? "Aguardando resultados da avaliação" : "Aguardando dias financiados"}</p>
                        <p className="text-slate-400">{regraFundedNextAvaliacao ? <>Maior dia: {money(melhorDiaConsistencia)} · Teto diário: {money(target * 0.4)}</> : <>Maior dia: {money(melhorDiaConsistencia)} · Lucro líquido: {money(lucroConsistencia)}</>}</p>
                      </div>
                    </div>}
                    <p className="col-span-full mt-0.5 text-[10px] text-slate-500">{regraFundedNextAvaliacao ? "FundedNext Futures Challenge: o maior lucro diário pode ser até 40% do target. Se ultrapassar, o target necessário é recalculado; isso não reprova automaticamente a conta." : "Consistência: maior dia positivo ÷ lucro líquido acumulado, calculada separadamente na fase correspondente ao card."}</p>
                  </div>
                );
              })()}

          </div>
        );
      })() : <p className="mt-2 font-mono text-[11px] text-muted-foreground">{row.statusText}</p>}
      </details>
       
       {isCurrent && asset.mesaConfig && (d.mnq <= 0 || d.lotes <= 0) && <p className="mt-3 text-sm text-amber-200">Preencha os contratos e os lotes CFD para calcular e registrar a operação.</p>}
       {isCurrent && mesa === "vest" && (!(exposicaoVest > 0) || !(asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0)) && <p className="mt-3 text-sm text-amber-200">A meta, o loss limit e a margem da Vest já são projetados sem cotação. Para estimar o hedge e registrar com sugestão de resultado CFD, informe uma cotação de referência na aba Parâmetros.</p>}
        {isCurrent && (mesa !== "vest" || (exposicaoVest > 0 && (asset.params.vestPrecoIndice ?? 0) > 0)) && (!asset.mesaConfig || (d.mnq > 0 && d.lotes > 0)) && <Settle risco={row.status === "risco"} custo={c.custoSePassar} reprova={c.reprova}
        onProfit={(real) => mutate((s) => { if (mesa === "vest" && asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0) s.assets[assetKey].params.vestPrecoIndice = asset.params.vestPrecoIndice; handleProfit(s, assetKey, real); })} onStop={(real) => mutate((s) => { if (mesa === "vest" && asset.params.vestPrecoIndice && asset.params.vestPrecoIndice > 0) s.assets[assetKey].params.vestPrecoIndice = asset.params.vestPrecoIndice; handleStop(s, assetKey, real); })} />}
    </div>
  );
}

function BonusPanel({ state, assetKey, bonusControle, reserva, folga, mutate }: { state: State; assetKey: AssetKey; bonusControle: Asset["bonus"]; reserva: number; folga: number; mutate: (fn: (s: State) => void) => void }) {
  const b = state.assets[assetKey].bonus;
  const [dep, setDep] = useState("");
  const [saq, setSaq] = useState("");
  const [saquePendente, setSaquePendente] = useState<{ valor: number; saldoAnterior: number; creditoAnterior: number; ativo: AssetKey } | null>(null);
  const [saldoMt5, setSaldoMt5] = useState("");
  const [creditoMt5, setCreditoMt5] = useState("");
  const valorSaldoMt5 = parseValorFinanceiro(saldoMt5);
  const valorCreditoMt5 = parseValorFinanceiro(creditoMt5);
  const valorDeposito = parseValorFinanceiro(dep);
  const valorSaque = parseValorFinanceiro(saq);
  const saldoReal = state.forexSaldoReal ?? 0;
  const bonusForex = Object.values(state.assets).reduce((t, a) => t + Math.max(0, a.bonus.bonusAtual), 0);
  const total = saldoReal + bonusForex;
  const saqueValido = saquePendente !== null && saquePendente.ativo === assetKey && saquePendente.saldoAnterior === saldoReal && saquePendente.creditoAnterior === bonusForex && saquePendente.valor > 0 && saquePendente.valor <= saldoReal;
  const percentualSaque = saqueValido && saquePendente ? saquePendente.valor / saldoReal : 0;
  const reducaoBonus = bonusForex * percentualSaque;
  const last = b.log[b.log.length - 1];
  const dateStr = (ts: number) => { const d = new Date(ts); return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };
  let ultima = "nenhum depósito ou saque registrado ainda.";
  if (last?.tipo === "deposito") ultima = `última ação: depósito de $${fmt(last.valor)} (+$${fmt(last.bonusGanho || 0)} de bônus) em ${dateStr(last.ts)}`;
  else if (last?.tipo === "saque") ultima = `última ação: saque de $${fmt(last.valor)} (proporção ${fmt((last.proporcao || 0) * 100)}% · bônus reduzido em $${fmt(last.bonusReduzido || 0)}) em ${dateStr(last.ts)}`;
  else if (last?.tipo === "reinicio_ciclo") ultima = `última ação: ciclo de bônus reiniciado em ${dateStr(last.ts)} (acumulado anterior $${fmt(last.valor)})`;
  else if (last?.tipo === "ajuste_credito") ultima = `última ação: crédito conciliado em ${dateStr(last.ts)} (variação ${fmt(last.valor)})`;
  else if (last) ultima = `última ação: bônus e depósito próprio zerados (bônus $${fmt(last.valor)}${last.depositoZerado ? ` + depósito $${fmt(last.depositoZerado)}` : ""}) em ${dateStr(last.ts)}`;

  const linhas: ReactNode[] = [];
  if (total <= 0 && reserva <= 0) linhas.push("estratégia de saque: registre um depósito e pelo menos 1 dia do ciclo atual pra calcular.");
  else {
    linhas.push(<>composição atual: <strong>{fmt(total > 0 ? (saldoReal / total) * 100 : 0)}% saldo real</strong> (${fmt(saldoReal)}) + <strong>{fmt(total > 0 ? (bonusForex / total) * 100 : 0)}% bônus</strong> (${fmt(bonusForex)})</>);
    if (saldoReal <= 0 && bonusForex > 0) linhas.push("🔴 o saldo real global chegou a zero: as próximas perdas podem consumir o bônus disponível.");
    else if (saldoReal > 0 && bonusForex > 0) linhas.push(<>saldo real global disponível antes de consumir o bônus: <strong>${fmt(saldoReal)}</strong> (inclui resultados operacionais, não apenas depósitos).</>);
    if (reserva > 0) {
      linhas.push(<>reserva mínima pros dias que faltam (margem + buffer + {fmt(folga)}% de folga): <strong>${fmt(reserva)}</strong></>);
      const saqueSeguro = saldoReal > 0
        ? Math.min(saldoReal, Math.max(0, total - reserva) / (1 + bonusForex / saldoReal))
        : 0;
      linhas.push(saqueSeguro > 0 ? <>estimativa condicional de saque: <strong>${fmt(saqueSeguro)}</strong> apenas se não houver outras posições ou exigências de margem compartilhando o Forex. Confira a margem livre e o crédito no MT5 antes de registrar.</> : "🔴 não sobra espaço pra saque agora — sacar arrisca stop-out.");
    } else linhas.push("sem reserva estimada para este ativo. Isso não significa que o saldo está livre para saque: verifique as demais posições e a margem no MT5.");
    const proj = projetarZeragemBonus(state, assetKey, b.bonusAtual || 0);
    if ((b.bonusAtual || 0) <= 0) linhas.push("bônus já está zerado.");
    else if (proj) linhas.push(<>no ritmo atual (média de ${fmt(proj.media)}/dia saindo do bônus, últimos {proj.amostras} registros), o bônus deve zerar em ~<strong>{fmt(proj.dias)} dias</strong>.</>);
    else linhas.push("ainda sem histórico de custo suficiente pra projetar quando o bônus zera.");
  }

  const inputClass = "mt-1.5 w-full rounded-xl border border-[#19334f] bg-[#071321] px-3 py-3 font-mono text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-400/10";
  const labelClass = "block text-xs font-medium text-blue-100/75";
  // No Saque 2, a barra acompanha o bônus conquistado no ativo de origem.
  const espacoBonus = Math.max(0, bonusControle.bonusCap - bonusControle.bonusGanhoTotal);
  const pctBonus = bonusControle.bonusCap > 0 ? Math.min(100, (bonusControle.bonusGanhoTotal / bonusControle.bonusCap) * 100) : 0;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-[#142b43] bg-[radial-gradient(ellipse_at_top_right,rgba(0,190,255,0.09),transparent_45%),linear-gradient(135deg,#0b1422,#060d17_72%)] p-4 text-slate-100 shadow-[0_16px_45px_rgba(0,0,0,0.22)] sm:p-6">
      <div className="pointer-events-none absolute -right-10 -top-12 size-44 rounded-full border border-cyan-400/10" />
      <div className="relative">
        <div className="mb-5 flex items-start gap-3 border-b border-[#142b43] pb-4">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-cyan-400/20 bg-gradient-to-br from-blue-700/70 to-cyan-950">
            <Wallet className="size-6 text-cyan-300" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300/80">Gestão financeira · CFD</p>
            <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-50 sm:text-2xl">Bônus e saques</h2>
            <p className="mt-1 text-sm leading-relaxed text-blue-100/65">Acompanhe o dinheiro próprio, o crédito promocional e o valor que pode retirar sem comprometer a margem.</p>
          </div>
        </div>

        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Metric label="Saldo real Forex (com lucros e perdas)" value={`${fmt(saldoReal)}`} />
          <Metric label="Bônus Forex disponível" value={`${fmt(bonusForex)}`} tone="pos" />
        </div>

        <div className="mb-5 rounded-xl border border-[#18324e] bg-[#071321]/90 p-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-xs font-semibold text-blue-100/80"><ShieldCheck className="size-4 text-cyan-400" />Limite de bônus do plano</span>
            <span className="font-mono text-xs font-bold text-cyan-300">{fmt(pctBonus)}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-cyan-300 transition-all" style={{ width: `${pctBonus}%` }} />
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-1 font-mono text-[11px] text-slate-400">
            <span>Conquistado: ${fmt(bonusControle.bonusGanhoTotal)}</span>
            <span>Disponível para ganhar: ${fmt(espacoBonus)} de ${fmt(bonusControle.bonusCap)}</span>
          </div>
          <Button type="button" variant="outline" className="mt-3 rounded-xl border-cyan-800 text-cyan-100" disabled={!(b.bonusGanhoTotal > 0)} onClick={() => {
            if (window.confirm("Reiniciar o ciclo de bônus deste plano para usar outra conta? O contador Conquistado voltará a zero. O saldo Forex, o bônus disponível e o histórico serão mantidos; ajuste os saldos da nova conta separadamente.")) mutate((s) => reiniciarCicloBonus(s, assetKey));
          }}>Reiniciar ciclo de bônus</Button>
          <p className="mt-2 text-xs text-slate-400">Zera somente a barrinha de bônus conquistado e libera novamente o teto deste plano. Ajuste o saldo e o crédito da nova conta nos campos abaixo.</p>
        </div>

        <div className="mb-4 rounded-xl border border-[#18324e] bg-[#081321]/80 p-3.5"><p className="mb-2 text-xs text-slate-300">Conferir saldo real com o MetaTrader (para conciliar registros antigos; não apaga histórico)</p><div className="flex gap-2"><input aria-label="Saldo real MetaTrader" inputMode="decimal" className="min-w-0 flex-1 rounded-lg border border-[#19334f] bg-[#071321] px-3 py-2 font-mono text-sm" placeholder="Saldo real atual ($)" value={saldoMt5} onChange={(e) => setSaldoMt5(e.target.value)} /><Button type="button" variant="outline" disabled={valorSaldoMt5 === null} onClick={() => { if (valorSaldoMt5 === null) return; mutate((s) => { s.forexSaldoReal = valorSaldoMt5; }); setSaldoMt5(""); }}>Conferir</Button></div><div className="mt-2 flex gap-2"><input aria-label="Crédito atual MetaTrader" inputMode="decimal" className="min-w-0 flex-1 rounded-lg border border-[#19334f] bg-[#071321] px-3 py-2 font-mono text-sm" placeholder="Crédito atual MT5 ($)" value={creditoMt5} onChange={(e) => setCreditoMt5(e.target.value)} /><Button type="button" variant="outline" disabled={valorCreditoMt5 === null} onClick={() => { if (valorCreditoMt5 === null) return; mutate((s) => conciliarCreditoForex(s, assetKey, valorCreditoMt5)); setCreditoMt5(""); }}>Conferir crédito</Button></div></div>
        <div className="mb-5 rounded-xl border border-[#18324e] bg-[#081321]/80 p-4 sm:p-5">
          <div className="mb-4 flex items-center gap-2">
            <Calculator className="size-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-slate-100">Configuração e movimentações</h3>
          </div>
          <div className="mb-4 space-y-3">
            <NumField label="Alavancagem efetiva deste ativo (1:X)" value={state.assets[assetKey].params.alavancagem ?? 0} commitOnBlur onChange={v => mutate(s => definirAlavancagem(s, assetKey, v))} helper="Digite 500 para 1:500 ou 1000 para 1:1000 e pressione Enter. Zero indica não configurada. Na primeira vez, informe a alavancagem correspondente à margem atual. Depois, trocar a alavancagem recalcula a margem estimada proporcionalmente. Não altera lotes nem lucro por ponto." />
            <NumField label="Margem estimada por 1 lote ($)" value={state.assets[assetKey].params.marginPerLot} onChange={v => { if (Number.isFinite(v) && v >= 0) mutate(s => { const key = assetKey === "saque2" && s.assets.saque2.params.alavancagem ? (s.assets.saque2.params.ativoReal === "nasdaq" ? "nasdaq" : "ouro") : assetKey; s.assets[key].params.marginPerLot = v; }); }} helper="Use a margem atual do MT5 como referência. Esta estimativa não consulta cotações ao vivo e pode mudar durante notícias ou conforme o volume. O Saque 2 acompanha o ativo de origem após configurar a alavancagem." />
            <NumField label="Stop-out da corretora (%)" value={state.assets[assetKey].params.stopoutPct} onChange={(v) => mutate(s => { s.assets[assetKey].params.stopoutPct = v; })} />
            <NumField label="Bônus da corretora (%)" value={percentualBonus(b)} onChange={(v) => { if (Number.isFinite(v) && v >= 0) mutate(s => { s.assets[assetKey].bonus.percentual = v; }); }} helper="Ex.: 0, 25, 100 ou 150. Compartilhado entre mesas e Saque 2. Vale para novos depósitos e projeções; não altera o bônus já registrado. Ajuste ao mudar de promoção." />
            <NumField label="Teto de bônus do plano ($)" value={bonusControle.bonusCap} onChange={(v) => mutate((s) => { if (Number.isFinite(v) && v >= 0) s.assets[assetKey].bonus.bonusCap = v; })} />
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-[#183b43] bg-gradient-to-br from-[#092126]/80 to-[#080f1a] p-3.5 sm:p-4">
              <p className="mb-1 flex items-center gap-2 text-sm font-bold text-emerald-300"><TrendingUp className="size-4" />Adicionar depósito</p>
              <p className="mb-3 text-xs leading-relaxed text-slate-400">Informe apenas o valor que saiu do seu bolso. O bônus será calculado separadamente.</p>
              <label className={labelClass}>Valor do depósito ($)
                <input inputMode="decimal" value={dep} placeholder="Ex.: 1000" onChange={(e) => setDep(e.target.value)} className={inputClass} />
              </label>
              <p className="mt-2 text-xs text-cyan-200">Bônus estimado ({fmt(percentualBonus(b))}%): ${fmt(Math.min((valorDeposito ?? 0) * percentualBonus(b) / 100, espacoBonus))} · limitado ao teto disponível.</p>
              <Button type="button" className="mt-3 w-full rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 font-bold text-slate-950 hover:from-emerald-400 hover:to-cyan-300" disabled={valorDeposito === null || valorDeposito <= 0} onClick={() => { if (valorDeposito === null || valorDeposito <= 0) return; mutate((s) => aplicarDeposito(s, assetKey, valorDeposito)); setDep(""); }}>Aplicar depósito</Button>
              <ConfirmButton className="mt-2 w-full rounded-xl" disabled={!podeReverterDeposito(state, assetKey)} confirmText="Confirmar reversão do depósito" onConfirm={() => { mutate(s => { reverterDeposito(s, assetKey); }); setSaquePendente(null); }}>↶ Reverter último depósito</ConfirmButton>
              <p className="mt-2 text-[11px] text-slate-400">Desfaz o depósito e o bônus gerado, inclusive no teto conquistado. Disponível para novos depósitos enquanto não houver outra movimentação financeira posterior. Não movimenta dinheiro na corretora.</p>
            </div>
            <div className="rounded-xl border border-[#482d39] bg-gradient-to-br from-[#27131e]/70 to-[#0b101b] p-3.5 sm:p-4">
              <p className="mb-1 flex items-center gap-2 text-sm font-bold text-rose-300"><Wallet className="size-4" />Registrar saque</p>
              <p className="mb-3 text-xs leading-relaxed text-slate-400">A retirada reduz proporcionalmente o bônus sobre o saldo real anterior ao saque (com os resultados operacionais).</p>
              <label className={labelClass}>Valor do saque ($)
                <input inputMode="decimal" value={saq} placeholder="Ex.: 200" onChange={(e) => { setSaq(e.target.value); setSaquePendente(null); }} className={inputClass} />
              </label>
              <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                <Button type="button" variant="destructive" className="rounded-xl font-bold" disabled={valorSaque === null || valorSaque <= 0 || valorSaque > saldoReal} onClick={() => { if (valorSaque === null || valorSaque <= 0 || valorSaque > saldoReal) return; setSaquePendente({ valor: valorSaque, saldoAnterior: saldoReal, creditoAnterior: bonusForex, ativo: assetKey }); }}>Aplicar saque</Button>
                <Button type="button" variant="outline" title="Zerar bônus atual e depósito próprio" aria-label="Zerar bônus atual e depósito próprio" className="rounded-xl border-[#35465b] bg-[#111c2b] text-slate-200 hover:border-rose-400/60 hover:bg-rose-950/40" onClick={() => { if (window.confirm("Zerar bônus, histórico de bônus acumulado e capital registrado deste ativo? Esta ação não pode ser desfeita pelo histórico de operações.")) mutate((s) => resetBonus(s, assetKey)); }}>↺</Button>
              </div>
              <p className="mt-2 text-[11px] text-slate-400">Limite contábil de saque: <strong className="text-slate-100">${fmt(saldoReal)}</strong> (não significa margem livre para retirada). O botão ↺ exige confirmação antes de zerar os registros deste ativo.</p>
              {saquePendente && !saqueValido && (
                <p role="status" className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs font-semibold text-amber-200">O saldo ou crédito mudou. Clique em Aplicar saque para recalcular. Nenhum saque foi registrado.</p>
              )}
              {saqueValido && saquePendente && (
                <div role="status" className="mt-4 space-y-3 rounded-xl border border-rose-400/60 bg-gradient-to-br from-[#33141f] to-[#130e1b] p-3.5 shadow-[0_0_22px_rgba(244,63,94,0.12)]">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-rose-200">Prévia do saque — ainda não registrado</p>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg border border-rose-500/20 bg-black/20 p-2"><span className="block text-slate-400">Saque do saldo real</span><strong className="font-mono text-base text-white">-${fmt(saquePendente.valor)}</strong></div>
                    <div className="rounded-lg border border-rose-500/20 bg-black/20 p-2"><span className="block text-slate-400">Percentual retirado</span><strong className="font-mono text-base text-rose-200">{fmt(percentualSaque * 100)}%</strong></div>
                    <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2"><span className="block text-amber-200">Redução do bônus</span><strong className="font-mono text-lg text-amber-300">-${fmt(reducaoBonus)}</strong></div>
                    <div className="rounded-lg border border-cyan-500/20 bg-cyan-950/20 p-2"><span className="block text-slate-400">Bônus após saque</span><strong className="font-mono text-lg text-cyan-200">${fmt(bonusForex - reducaoBonus)}</strong></div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-300">A redução é proporcional ao saldo real anterior ao saque, incluindo lucros e perdas. Confirmar registra apenas na Win or Win; não solicita saque à corretora.</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Button type="button" className="bg-rose-600 font-bold text-white hover:bg-rose-500" onClick={() => {
                      const p = saquePendente;
                      if (!p || !saqueValido) return;
                      mutate((s) => {
                        const saldoAtual = s.forexSaldoReal ?? 0;
                        const creditoAtual = Object.values(s.assets).reduce((t, a) => t + Math.max(0, a.bonus.bonusAtual), 0);
                        if (saldoAtual !== p.saldoAnterior || creditoAtual !== p.creditoAnterior) return;
                        aplicarSaque(s, p.ativo, p.valor);
                      });
                      setSaquePendente(null);
                      setSaq("");
                    }}>Confirmar registro</Button>
                    <Button type="button" variant="outline" className="border-slate-500/60 text-slate-200 hover:bg-slate-800" onClick={() => setSaquePendente(null)}>Rejeitar</Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mb-4 rounded-xl border border-cyan-600/35 bg-gradient-to-r from-[#091b2b] to-[#0a1525] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
          <p className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-100/80"><Check className="size-4 text-emerald-400" />Última movimentação</p>
          <p className="text-sm leading-relaxed font-medium text-slate-200">{ultima}</p>
        </div>

        <div className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100"><ShieldCheck className="size-4 text-cyan-400" />Análise de saque e proteção de margem</h3>
          {linhas.map((l, i) => (
            <div key={i} className="rounded-xl border border-cyan-900/70 bg-gradient-to-r from-[#0b2131] to-[#081726] px-4 py-3 text-sm leading-relaxed text-blue-100/90 shadow-sm">{l}</div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- histórico ---------- */

function Historico({ state, mutate, bancas, bancasGlobais, mesaAtiva, bancaAtivaId, podeDesfazerForex = true }: { state: State; mutate: (fn: (s: State) => void) => void; bancas?: Banca[] | undefined; bancasGlobais?: Banca[] | undefined; mesaAtiva: MesaFuturos; bancaAtivaId?: string | undefined; podeDesfazerForex?: boolean }) {
  const [escopo, setEscopo] = useState<"mesa" | "todasMesas">("mesa");
  const [filtroBanca, setFiltroBanca] = useState(bancaAtivaId ?? "todas");
  const todasMesas = escopo === "todasMesas";
  const origem = todasMesas ? (bancasGlobais ?? bancas) : bancas;
  const filtradas = origem?.filter((b) => todasMesas || filtroBanca === "todas" || b.id === filtroBanca);
  const podeEditarHistorico = !todasMesas && filtroBanca === (bancaAtivaId ?? "todas");
  const resumo = origem ? (filtradas ?? []).reduce((acc, b) => {
    const atual = b.id === bancaAtivaId ? state : b.state;
    const t = historicoTotals(atual);
    acc.profit += t.profit; acc.resultadoReal += t.resultadoReal; acc.custoProprio += t.custoProprio;
    acc.aprovadas += atual.counts.aprovadas; acc.reprovadas += atual.counts.reprovadas;
    return acc;
  }, { profit: 0, resultadoReal: 0, custoProprio: 0, aprovadas: 0, reprovadas: 0 }) : { ...historicoTotals(state), ...state.counts };
  const { profit, resultadoReal, custoProprio } = resumo;
  const total = resumo.aprovadas + resumo.reprovadas;
  const logFiltrado = origem ? (filtradas ?? []).flatMap((b) => (b.id === bancaAtivaId ? state.log : b.state.log).map((e) => ({ ...e, bancaNome: todasMesas ? `${nomeMesa(b.mesa ?? "tradefive", b.state.assets.ouro.mesaConfig)} · ${b.nome}` : b.nome }))).sort((a, b) => a.ts - b.ts).map((e, index) => ({ ...e, id: index + 1 })) : state.log;
  const estadoHistorico = { ...state, log: logFiltrado, counts: { aprovadas: resumo.aprovadas, reprovadas: resumo.reprovadas } };
  const roi = custoProprio > 0 ? (resultadoReal / custoProprio) * 100 : null;
  const base = custoProprio + resultadoReal;
  const margem = base > 0 ? (resultadoReal / base) * 100 : null;
  return (
    <div>
      <div className="mb-2 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Metric label="Contas aprovadas" value={resumo.aprovadas} tone="pos" />
        <Metric label="Contas reprovadas" value={resumo.reprovadas} tone="neg" />
        <Metric label="Profit" value={(profit >= 0 ? "+$" : "-$") + fmt(Math.abs(profit))} tone={profit >= 0 ? "pos" : "neg"} />
        <Metric label="Resultado real" value={fmtSigned(resultadoReal)} tone={resultadoReal >= 0 ? "pos" : "neg"} />
        <Metric label="Custo próprio (sem bônus)" value={`-${fmt(custoProprio)}`} tone="neg" />
      </div>
      <p className="mb-4 font-mono text-xs text-muted-foreground">
        {total > 0 ? `taxa de aprovação: ${fmt((resumo.aprovadas / total) * 100)}% (${total} ciclo${total === 1 ? "" : "s"} concluído${total === 1 ? "" : "s"})` : "nenhum ciclo concluído ainda — use os botões Profit / Stop nos cards de dia."}
      </p>
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
        <Metric label="Contas compradas" value={total} />
        <Metric label="ROI (resultado real)" value={roi == null ? "-" : `${roi >= 0 ? "+" : ""}${fmt(roi)}%`} tone={roi == null ? undefined : roi >= 0 ? "pos" : "neg"} />
        <Metric label="Margem do resultado real" value={margem == null ? "-" : `${margem >= 0 ? "+" : ""}${fmt(margem)}%`} tone={margem == null ? undefined : margem >= 0 ? "pos" : "neg"} />
      </div>
      <label className="mb-4 block text-sm">Abrangência do histórico
        <select aria-label="Abrangência do histórico" value={escopo} onChange={(e) => setEscopo(e.target.value === "todasMesas" ? "todasMesas" : "mesa")} className="mt-1 block w-full max-w-xs rounded-md border bg-background p-2">
          <option value="mesa">Mesa selecionada · {nomeMesa(mesaAtiva, state.assets.ouro.mesaConfig)}</option>
          <option value="todasMesas">Todas as mesas</option>
        </select>
      </label>
      {todasMesas ? <p className="mb-4 text-sm text-muted-foreground">Resultados, contas aprovadas e reprovadas e gráfico de todas as mesas, reunindo o histórico de todas as suas bancas.</p> : <label className="mb-4 block text-sm">Operações por banca
        <select value={filtroBanca} onChange={(e) => setFiltroBanca(e.target.value)} className="mt-1 block w-full max-w-xs rounded-md border bg-background p-2">
          <option value="todas">Todas as bancas</option>
          {bancas?.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
        </select>
      </label>}
      <HistoricoSaques {...(filtradas ? { bancas: filtradas } : {})} state={state} {...(bancaAtivaId ? { bancaAtivaId } : {})} mutate={mutate} />
      <HistoricoCiclos bancas={filtradas} state={state} bancaAtivaId={bancaAtivaId} />
      <Chart state={estadoHistorico} />
      <Simulador state={estadoHistorico} />
      <div className="mb-3 flex justify-between">
        {podeEditarHistorico && state.log.length > 0 ? <ConfirmButton variant="ghost" disabled={!podeDesfazerForex} confirmText="clique de novo p/ confirmar" onConfirm={() => mutate(undoLast)}>desfazer última ação</ConfirmButton> : <span />}
        <ConfirmButton variant="ghost" disabled={!podeEditarHistorico} className="text-destructive" confirmText="clique de novo (apaga o histórico)" onConfirm={() => mutate((s) => {
          s.log = []; s.totalGasto = 0; s.counts = { aprovadas: 0, reprovadas: 0 };
          for (const k of ["nasdaq", "ouro", "saque2"] as AssetKey[]) { s.assets[k].attempt.currentDayIndex = 0; s.assets[k].attempt.cycleCost = 0; }
        })}>limpar histórico</ConfirmButton>
      </div>
      {!podeDesfazerForex && state.log.length > 0 && podeEditarHistorico && <p className="mb-2 text-xs text-amber-300">Desfazer indisponível: o saldo compartilhado mudou após a operação ou o registro antigo não possui verificação segura. Os dados foram preservados.</p>}
      <LogList state={estadoHistorico} />
    </div>
  );
}

/** Apenas eventos encerrados com resultado registrado; não mistura previsão nem duplica dias intermediários. */
function HistoricoCiclos({ bancas, state, bancaAtivaId }: { bancas?: Banca[] | undefined; state: State; bancaAtivaId?: string | undefined }) {
  const ciclos = (bancas ?? []).flatMap((b) => {
    const registros = (b.id === bancaAtivaId ? state : b.state).log;
    return registros.filter((e) => e.tipo === "aprovada" || e.tipo === "reprovada").map((e) => ({
      chave: `${b.id}-${e.id}-${e.ts}`,
      banca: b.nome,
      mesa: nomeMesa(b.mesa ?? "tradefive", b.state.assets.ouro.mesaConfig),
      evento: e,
    }));
  }).sort((a, b) => b.evento.ts - a.evento.ts);
  const completos = ciclos.filter((c) => typeof c.evento.resultadoReal === "number" && Number.isFinite(c.evento.resultadoReal));
  const totalReal = completos.reduce((sum, c) => sum + c.evento.resultadoReal, 0);
  const positivos = completos.filter((c) => c.evento.resultadoReal > 0).length;
  const [expandido, setExpandido] = useState(true);
  return (
    <section className="mb-4 overflow-hidden rounded-xl border border-cyan-700/45 bg-[#071525]">
      <button type="button" aria-expanded={expandido} onClick={() => setExpandido((v) => !v)} className="flex w-full items-center justify-between gap-3 border-b border-cyan-900/60 px-4 py-3 text-left hover:bg-cyan-950/30">
        <span className="font-semibold text-cyan-100">Resultado financeiro por ciclo <span className="ml-2 text-xs font-normal text-slate-400">{completos.length} encerrado(s) com valor registrado</span></span>
        <span className="text-sm font-semibold text-slate-200">{expandido ? "Recolher −" : "Expandir +"}</span>
      </button>
      {expandido && <div className="p-3 sm:p-4">
        <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Metric label="Resultado registrado dos ciclos" value={fmtSigned(totalReal)} tone={totalReal >= 0 ? "pos" : "neg"} />
          <Metric label="Ciclos positivos" value={`${positivos} de ${completos.length}`} />
          <Metric label="Taxa de ciclos positivos" value={completos.length ? `${fmt(100 * positivos / completos.length)}%` : "—"} />
        </div>
        <p className="mb-3 text-xs text-amber-200/85">Valores históricos registrados no encerramento de cada ciclo. Não são previsões nem comprovantes de saque. Dias intermediários não entram novamente na soma.</p>
        {ciclos.length === 0 ? <p className="py-4 text-sm text-slate-400">Nenhum ciclo encerrado nas bancas selecionadas.</p> : <div className="overflow-x-auto rounded-lg border border-cyan-950">
          <table className="w-full min-w-[720px] text-left text-xs sm:text-sm">
            <thead className="bg-cyan-950/45 text-slate-300"><tr><th className="px-3 py-2">Encerramento</th><th className="px-3 py-2">Mesa / banca</th><th className="px-3 py-2">Ativo</th><th className="px-3 py-2">Situação</th><th className="px-3 py-2 text-right">Custo próprio</th><th className="px-3 py-2 text-right">Resultado registrado</th></tr></thead>
            <tbody className="divide-y divide-cyan-950/80">{ciclos.map(({ chave, banca, mesa, evento: e }) => {
              const valor = typeof e.resultadoReal === "number" && Number.isFinite(e.resultadoReal) ? e.resultadoReal : null;
              const custo = typeof e.custoProprioCiclo === "number" && Number.isFinite(e.custoProprioCiclo) ? e.custoProprioCiclo : null;
              return <tr key={chave} className="hover:bg-cyan-950/25"><td className="whitespace-nowrap px-3 py-2 text-slate-400">{new Date(e.ts).toLocaleDateString("pt-BR")}</td><td className="px-3 py-2"><span className="block text-slate-200">{banca}</span><span className="text-[11px] text-slate-500">{mesa}</span></td><td className="px-3 py-2 font-semibold text-amber-300">{ASSET_NAME[e.asset]}</td><td className="px-3 py-2">{e.tipo === "aprovada" ? "Aprovada" : "Reprovada"}</td><td className="px-3 py-2 text-right text-rose-300">{custo === null ? "Não registrado" : `-$${fmt(custo)}`}</td><td className={cn("px-3 py-2 text-right font-bold", valor === null ? "text-slate-500" : valor >= 0 ? "text-emerald-400" : "text-rose-400")}>{valor === null ? "Não registrado" : fmtSigned(valor)}</td></tr>;
            })}</tbody>
          </table>
        </div>}
      </div>}
    </section>
  );
}

function Chart({ state }: { state: State }) {
  const [modo, setModo] = useState<"evolucao" | "operacoes" | "ciclos">("evolucao");
  const [selecionado, setSelecionado] = useState<number | null>(null);
  const registros = state.log.slice().sort((a, b) => a.ts - b.ts);
  const encerramentos = registros.filter((e) => (e.tipo === "aprovada" || e.tipo === "reprovada") && typeof e.resultadoReal === "number" && Number.isFinite(e.resultadoReal));
  const entradas = modo === "ciclos" ? encerramentos : registros;
  const valores = entradas.map((e) => modo === "ciclos" ? Number(e.resultadoReal) : e.delta);
  const pontos = modo === "evolucao" ? valores.reduce<number[]>((acc, v) => { acc.push(acc[acc.length - 1]! + v); return acc; }, [0]) : valores;
  const soma = valores.reduce((a, b) => a + b, 0);
  const maxGanho = valores.length ? Math.max(0, ...valores) : 0;
  const maxPerda = valores.length ? Math.min(0, ...valores) : 0;
  const ciclosPositivos = encerramentos.filter((e) => Number(e.resultadoReal) > 0).length;
  const W = 860, H = 290, padL = 82, padR = 24, padT = 24, padB = 42;
  const minRaw = Math.min(0, ...pontos), maxRaw = Math.max(0, ...pontos);
  const folga = Math.max(20, (maxRaw - minRaw) * 0.12);
  const minimo = minRaw - folga, maximo = maxRaw + folga;
  const x = (i: number) => padL + (i / Math.max(1, pontos.length - 1)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v - minimo) / (maximo - minimo)) * (H - padT - padB);
  const zero = y(0);
  const caminho = pontos.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  const area = pontos.length ? `${caminho} L${x(pontos.length - 1)},${zero} L${x(0)},${zero} Z` : "";
  const registroSelecionado = selecionado === null ? null : entradas[modo === "evolucao" ? selecionado - 1 : selecionado];
  const valorSelecionado = selecionado === null ? null : pontos[selecionado];
  const formatoData = (ts: number) => new Date(ts).toLocaleDateString("pt-BR");
  const rotulo = modo === "evolucao" ? "Resultado acumulado" : modo === "operacoes" ? "Movimentações individuais" : "Resultado dos ciclos encerrados";
  if (state.log.length === 0) return <div className="mb-4 rounded-xl border border-cyan-900 bg-[#071525] p-8 text-center text-sm text-slate-400">O gráfico será exibido após o primeiro evento registrado.</div>;
  return (
    <section className="mb-4 overflow-hidden rounded-2xl border border-cyan-600/50 bg-[linear-gradient(145deg,#061526,#030b17)] p-3 shadow-[0_16px_40px_rgba(0,0,0,0.2)] sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="flex items-center gap-2 text-lg font-bold text-slate-100"><TrendingUp className="size-5 text-cyan-400" />Evolução financeira</h3><p className="text-xs text-slate-400">Histórico de resultados registrados · valores em US$</p></div>
        <div className="flex rounded-xl border border-cyan-700/60 bg-[#030c1a] p-1" role="group" aria-label="Visualização do gráfico">
          {([ ["evolucao", "Evolução"], ["operacoes", "Operações"], ["ciclos", "Ciclos"] ] as const).map(([key, label]) => <button type="button" key={key} aria-pressed={modo === key} onClick={() => { setModo(key); setSelecionado(null); }} className={cn("rounded-lg px-3 py-2 text-xs font-semibold transition-colors sm:px-4", modo === key ? "bg-cyan-600/60 text-white shadow-[0_0_12px_rgba(6,182,212,0.25)]" : "text-slate-300 hover:bg-cyan-950")}>{label}</button>)}
        </div>
      </div>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2 border-t border-cyan-900/40 pt-3">
        <div><p className="text-xs text-slate-400">{rotulo}</p><p className={cn("text-2xl font-bold tabular-nums", soma >= 0 ? "text-emerald-400" : "text-rose-400")}>{fmtSigned(soma)}</p></div>
        {registroSelecionado && valorSelecionado !== undefined && valorSelecionado !== null && <div role="status" className="rounded-lg border border-cyan-500/50 bg-[#081c2b] px-3 py-2 text-xs text-slate-200"><span className="font-semibold text-cyan-300">{formatoData(registroSelecionado.ts)} · {ASSET_NAME[registroSelecionado.asset]}</span><span className="ml-2">{tipoLabel(registroSelecionado.tipo, registroSelecionado.asset)}</span><span className={cn("ml-2 font-bold", valorSelecionado >= 0 ? "text-emerald-400" : "text-rose-400")}>{fmtSigned(valorSelecionado)}</span></div>}
      </div>
      {pontos.length ? <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-0" role="img" aria-label={`${rotulo}: ${fmtSigned(soma)}. Selecione um ponto para ver os detalhes.`}>
        <defs>
          <linearGradient id="wow-chart-pos" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10f5a1" stopOpacity="0.42"/><stop offset="100%" stopColor="#10f5a1" stopOpacity="0.02"/></linearGradient>
          <linearGradient id="wow-chart-neg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#fb5d76" stopOpacity="0.02"/><stop offset="100%" stopColor="#fb5d76" stopOpacity="0.34"/></linearGradient>
          <clipPath id="wow-chart-above"><rect x={padL} y={padT} width={W - padL - padR} height={Math.max(0, zero - padT)} /></clipPath>
          <clipPath id="wow-chart-below"><rect x={padL} y={zero} width={W - padL - padR} height={Math.max(0, H - padB - zero)} /></clipPath>
        </defs>
        {Array.from({length:5}, (_,i) => { const v=minimo + (maximo-minimo)*i/4; return <g key={i}><line x1={padL} x2={W-padR} y1={y(v)} y2={y(v)} stroke="#31506c" strokeOpacity="0.65" strokeDasharray="4 6"/><text x={padL-9} y={y(v)+4} textAnchor="end" fill="#a2bad1" fontSize="12">{fmtSigned(v)}</text></g>; })}
        <line x1={padL} x2={W-padR} y1={zero} y2={zero} stroke="#b4e2ed" strokeDasharray="7 5" strokeWidth="1.4" />
        {modo === "evolucao" ? <>
          <path d={area} fill="url(#wow-chart-pos)" clipPath="url(#wow-chart-above)"/><path d={area} fill="url(#wow-chart-neg)" clipPath="url(#wow-chart-below)"/>
          <path d={caminho} fill="none" stroke="#20efad" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" clipPath="url(#wow-chart-above)"/>
          <path d={caminho} fill="none" stroke="#fb617a" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" clipPath="url(#wow-chart-below)"/>
        </> : valores.map((v,i) => <rect key={i} x={x(i)-Math.min(16,(W-padL-padR)/Math.max(1,valores.length)*0.36)} y={Math.min(zero,y(v))} width={Math.min(32,(W-padL-padR)/Math.max(1,valores.length)*0.72)} height={Math.max(1,Math.abs(zero-y(v)))} rx="3" fill={v>=0?"#10d996":"#fb617a"} opacity={selecionado===null||selecionado===i?1:0.6}/>)}
        {pontos.map((v,i) => <circle key={i} cx={x(i)} cy={y(v)} r={selecionado===i?7:5} fill={v>=0?"#25efb5":"#ff6c7d"} fillOpacity={selecionado===i?1:0.01} stroke={selecionado===i?"#fff":"transparent"} strokeWidth="2" tabIndex={0} role="button" aria-label={`${modo === "evolucao" ? "Acumulado" : "Resultado"}: ${fmtSigned(v)}`} onFocus={() => setSelecionado(i)} onMouseEnter={() => setSelecionado(i)} onClick={() => setSelecionado(i)} />)}
        {Array.from(new Set([0, Math.floor((pontos.length-1)/4), Math.floor((pontos.length-1)/2), Math.floor((pontos.length-1)*3/4), pontos.length-1])).map(i => <text key={i} x={x(i)} y={H-12} textAnchor={i===0?"start":i===pontos.length-1?"end":"middle"} fill="#8fa9c0" fontSize="11">{entradas[modo === "evolucao"?Math.max(0,i-1):i] ? formatoData(entradas[modo === "evolucao"?Math.max(0,i-1):i]!.ts) : "Início"}</text>)}
      </svg> : <p className="py-10 text-center text-sm text-slate-400">Não há ciclos encerrados com resultado registrado nesta seleção.</p>}
      <div className="mt-2 grid grid-cols-1 gap-2 border-t border-cyan-900/50 pt-3 sm:grid-cols-3">
        <Metric label="Maior ganho na seleção" value={fmtSigned(maxGanho)} tone="pos" />
        <Metric label="Maior perda na seleção" value={fmtSigned(maxPerda)} tone="neg" />
        <Metric label="Ciclos positivos registrados" value={encerramentos.length ? `${fmt(ciclosPositivos / encerramentos.length * 100)}% (${ciclosPositivos}/${encerramentos.length})` : "—"} />
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Dados extraídos do histórico da plataforma. Os valores de ciclos não constituem confirmação externa de saque.</p>
    </section>
  );
}

function Simulador({ state }: { state: State }) {
  const [taxa, setTaxa] = useState("50");
  const [ciclos, setCiclos] = useState("100");
  const rep = state.log.filter((e) => e.tipo === "reprovada").map((e) => e.delta);
  const apr = state.log.filter((e) => e.tipo === "aprovada").map((e) => e.delta);
  if (!rep.length || !apr.length) return <Panel title="Simulador de cenários"><p className="font-mono text-xs text-muted-foreground">Registre pelo menos 1 conta aprovada e 1 reprovada pra habilitar o simulador.</p></Panel>;
  const mRep = rep.reduce((a, b) => a + b, 0) / rep.length;
  const mApr = apr.reduce((a, b) => a + b, 0) / apr.length;
  const denom = mRep - mApr;
  const be = denom > 0 ? (-mApr / denom) * 100 : null;
  const n = parseNum(ciclos), nRep = Math.round(n * (parseNum(taxa) / 100)), nApr = n - nRep;
  const ganho = nRep * mRep, custo = nApr * mApr, res = ganho + custo;
  const totalC = rep.length + apr.length;
  return (
    <Panel title="Simulador de cenários (médias do seu histórico)">
      <p className="mb-3 font-mono text-xs text-muted-foreground">Média por reprova: <span className="text-market-up">+${fmt(mRep)} (n={rep.length})</span> · Média por aprovada: <span className="text-market-down">-${fmt(Math.abs(mApr))} (n={apr.length})</span></p>
      <div className="mb-3"><Metric label="Taxa de reprovação mínima pra estratégia dar lucro" value={be == null ? "sempre lucrativo" : `${fmt(be)}%`} tone={be == null || be <= 50 ? "pos" : "neg"} /></div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="mb-1 block text-xs text-muted-foreground">Taxa de reprovação hipotética (%)</span><input inputMode="decimal" value={taxa} onChange={(e) => setTaxa(e.target.value)} className="w-full rounded-md border bg-input/40 px-3 py-2 font-mono text-sm" /></label>
        <label className="block"><span className="mb-1 block text-xs text-muted-foreground">Número de ciclos</span><input inputMode="decimal" value={ciclos} onChange={(e) => setCiclos(e.target.value)} className="w-full rounded-md border bg-input/40 px-3 py-2 font-mono text-sm" /></label>
      </div>
      <div className="mt-3"><Metric label="Resultado projetado" value={(res >= 0 ? "+$" : "-$") + fmt(Math.abs(res))} tone={res >= 0 ? "pos" : "neg"} /></div>
      <Note>{nRep} reprovada{nRep === 1 ? "" : "s"} · <span className="text-market-up">+${fmt(ganho)}</span> | {nApr} aprovada{nApr === 1 ? "" : "s"} · <span className="text-market-down">-${fmt(Math.abs(custo))}</span></Note>
      {totalC < 10 && <Note>⚠️ apenas {totalC} ciclo(s) no histórico — essas médias ainda são pouco confiáveis.</Note>}
    </Panel>
  );
}

function LogList({ state }: { state: State }) {
  if (!state.log.length) return <p className="py-6 text-center font-mono text-xs text-muted-foreground">nenhum evento registrado ainda</p>;
  return (
    <section className="mb-4 overflow-hidden rounded-xl border border-cyan-900/60 bg-[#071525]">
      <div className="border-b border-cyan-900/60 px-4 py-3"><h3 className="font-semibold text-slate-100">Movimentações registradas</h3><p className="text-xs text-slate-400">Abra uma linha para ver custos, taxas, slippage e outros detalhes do evento.</p></div>
      <div className="divide-y divide-cyan-950/70">
      {state.log.slice().reverse().map((e) => {
        const dt = new Date(e.ts);
        const date = dt.toLocaleDateString("pt-BR") + " " + dt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        // O saldo contábil (delta) inclui bônus consumido; a linha de destaque
        // mostra o impacto real no bolso sem alterar o registro histórico.
        const impactoProprio = e.tipo === "profit" && typeof e.custoProprioDia === "number"
          ? -e.custoProprioDia
          : e.tipo === "aprovada" && typeof e.resultadoReal === "number"
            ? e.resultadoReal
            : e.delta;
        const destaqueProprio = impactoProprio !== e.delta;
        let extra = "";
        if (e.tipo === "reprovada" && typeof e.bruto === "number") extra = ` · bruto +$${fmt(e.bruto)}${e.taxaCobrada ? ` − taxa mesa -$${fmt(e.taxaCobrada)}` : ""}`;
        else if (typeof e.custoDia === "number") {
          extra = ` · custo do dia -$${fmt(e.custoDia)}${e.taxaCobrada ? ` + taxa mesa -$${fmt(e.taxaCobrada)}` : ""}${e.tipo === "aprovada" && e.saque ? ` + saque +$${fmt(e.saque)}` : ""}`;
          if (e.tipo === "profit" && typeof e.custoProprioDia === "number") extra += ` (própria -$${fmt(e.custoProprioDia)}${e.custoBonusDia > 0 ? ` + bônus -$${fmt(e.custoBonusDia)}` : ""})`;
        }
        if (e.tipo === "aprovada" && typeof e.resultadoReal === "number") {
          const cb = Math.max(0, (e.custoCiclo || 0) - (e.custoProprioCiclo || 0));
          extra += ` · resultado real ${e.resultadoReal >= 0 ? "+$" : "-$"}${fmt(Math.abs(e.resultadoReal))} (custo do ciclo: -$${fmt(e.custoProprioCiclo || 0)} próprio${cb > 0 ? ` + -$${fmt(cb)} bônus` : ""})`;
        } else if (e.tipo === "reprovada" && typeof e.resultadoReal === "number") {
          const tx = state.assets[e.asset]?.params.taxa ?? e.taxaCobrada ?? 0;
          const p = e.resultadoReal + tx;
          extra += ` · profit = líquido ${e.resultadoReal >= 0 ? "+$" : "-$"}${fmt(Math.abs(e.resultadoReal))} + taxa mesa +$${fmt(tx)} = ${p >= 0 ? "+$" : "-$"}${fmt(Math.abs(p))}`;
        }
        if (e.continuacaoSaque) {
          const p = e.continuacaoSaque;
          extra += ` · ciclo ${p.numero}: base mesa $${fmt(p.saldoAntes)}, saque bruto $${fmt(p.bruto)}, recebido $${fmt(p.liquido)}, saldo para ciclo ${p.numero + 1} $${fmt(p.saldoDepois)}`;
        }
        return (
          <details key={e.id} className="group px-3 py-2 font-mono text-xs open:bg-cyan-950/20">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-md py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400 [&::-webkit-details-marker]:hidden">
              <span className={cn("rounded px-1.5 py-0.5 text-[10px]", e.asset === "ouro" ? "bg-brand-gold/20 text-brand-gold" : e.asset === "saque2" ? "bg-brand-violet/20 text-brand-violet" : "bg-primary/20 text-primary")}>{ASSET_NAME[e.asset]}</span>
              <span className="min-w-[120px] font-semibold text-slate-200">{rotuloDia(state.assets[e.asset], e.asset, Math.max(0, e.day - 1))}</span>
              <span className="text-slate-400">{date}</span>
              <span className="min-w-0 flex-1 text-slate-300">{tipoLabel(e.tipo, e.asset)}</span>
              <span className={cn("font-bold", impactoProprio >= 0 ? "text-market-up" : "text-market-down")} title={destaqueProprio ? "Resultado próprio, sem bônus" : "Resultado líquido registrado"}>{fmtSigned(impactoProprio)}</span>
              <span className="text-cyan-400 group-open:rotate-90" aria-hidden="true">›</span>
            </summary>
            <div className="mt-2 rounded-lg border border-cyan-900/40 bg-[#030d1a] p-3 leading-relaxed text-slate-300">
              <p>{tipoLabel(e.tipo, e.asset)} · {date}{extra}{typeof e.spread === "number" && Math.abs(e.spread) >= 0.005 && <> · slippage <span className={e.spread >= 0 ? "text-market-up" : "text-market-down"}>{fmtSigned(e.spread)}</span></>}</p>
              <p className="mt-1">{destaqueProprio ? "Resultado próprio (sem bônus)" : "Resultado líquido registrado"}: <span className={impactoProprio >= 0 ? "text-market-up" : "text-market-down"}>{fmtSigned(impactoProprio)}</span></p>
              {destaqueProprio && <p className="mt-1 text-[11px] text-slate-400">Movimentação contábil, incluindo bônus: {fmtSigned(e.delta)}</p>}
              <p className="mt-1 text-[11px] text-slate-500">Registro histórico da plataforma, não confirmação externa da corretora.</p>
            </div>
          </details>
        );
      })}
      </div>
    </section>
  );
}

/* ---------- backup e notas ---------- */

function BackupMenu({ state, mutate, save, onApplied, isAdmin, officialAcceptedAt, mesaAtiva }: { state: State; mutate: (fn: (s: State) => void) => void; save: (v: string, acceptedAt?: string) => Promise<boolean>; onApplied: (s: State) => void; isAdmin: boolean; officialAcceptedAt: string | null; mesaAtiva: MesaFuturos }) {
  const [published, setPublished] = useState<{ payload: ReturnType<typeof buildOfficialParams>; updatedAt: string } | null>(null);
  const [officialBusy, setOfficialBusy] = useState(false);
  const [officialMessage, setOfficialMessage] = useState("");
  const [acceptedAt, setAcceptedAt] = useState<string | null>(officialAcceptedAt);
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const refreshPublished = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session?.access_token) return;
        const response = await fetch(`/api/plataforma/parametros-oficiais?mesa=${mesaAtiva}`, { headers: { authorization: "Bearer " + data.session.access_token }, cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json() as { published?: { payload: unknown; updatedAt: string } | null };
        if (active) setPublished(result.published && isOfficialParams(result.published.payload) && (result.published.payload.mesaFuturos ?? "tradefive") === mesaAtiva
          ? { payload: result.published.payload, updatedAt: result.published.updatedAt } : null);
      } catch { /* keep personal parameters unchanged */ }
    };
    setPublished(null);
    void refreshPublished();
    window.addEventListener("wow-official-parameters-published", refreshPublished);
    return () => { active = false; window.removeEventListener("wow-official-parameters-published", refreshPublished); };
  }, [mesaAtiva]);
  async function publishOfficial(): Promise<boolean> {
    if (!window.confirm("Publicar os parâmetros desta banca como nova versão oficial?")) return false;
    setOfficialBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw Error("Sessão expirada");
      const response = await fetch("/api/plataforma/parametros-oficiais", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + data.session.access_token },
        body: JSON.stringify({ payload: buildOfficialParams(state, new Date().toISOString(), mesaAtiva) }),
      });
      if (!response.ok) throw Error("Não foi possível publicar");
      setOfficialMessage("Parâmetros publicados na nuvem.");
      window.dispatchEvent(new Event("wow-official-parameters-published"));
      return true;
    } catch { setOfficialMessage("Falha ao publicar. Tente novamente."); return false; }
    finally { setOfficialBusy(false); }
  }
  useEffect(() => {
    if (!isAdmin) return;
    const target = window as Window & { __wowOfficialParams?: () => Promise<boolean> };
    target.__wowOfficialParams = publishOfficial;
    return () => { delete target.__wowOfficialParams; };
  });
  async function acceptOfficial() {
    if (!published || officialBusy || !window.confirm("Aplicar os parâmetros oficiais? Seus saldos, depósitos e histórico serão preservados.")) return;
    setOfficialBusy(true);
    try {
      const next = structuredClone(state);
      if ((published.payload.mesaFuturos ?? "tradefive") !== mesaAtiva) throw Error("wrong_desk");
      applyOfficialParams(next, published.payload);
      const ok = await save(JSON.stringify(next), published.updatedAt);
      if (!ok) throw Error("save_failed");
      onApplied(next);
      setAcceptedAt(published.updatedAt);
      setOfficialMessage("Parâmetros aplicados e salvos na nuvem.");
    } catch {
      setOfficialMessage("Não foi possível salvar os parâmetros. Seus números foram mantidos.");
    } finally { setOfficialBusy(false); }
  }
  const officialFileRef = useRef<HTMLInputElement>(null);
  function exportarParametrosOficiais() {
    const payload = buildOfficialParams(state, new Date().toISOString(), mesaAtiva);
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `WinOrWin_Parametros_${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
  }
  function importarParametrosOficiais(file: File, input: HTMLInputElement) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const payload: unknown = JSON.parse(String(reader.result));
        if (!isOfficialParams(payload)) {
          alert("Arquivo inválido. Selecione um JSON oficial de parâmetros WinOrWin.");
          return;
        }
        if (!window.confirm("Importar os parâmetros oficiais? Isso substituirá os parâmetros e os dias operacionais desta banca, mas preservará histórico, saldos e dados pessoais.")) return;
        if ((payload.mesaFuturos ?? "tradefive") !== mesaAtiva) { window.alert("Este arquivo pertence a outra mesa de futuros."); return; }
        mutate((current) => applyOfficialParams(current, payload));
        alert("Parâmetros oficiais importados. Seu histórico e seus saldos foram preservados.");
      } catch { alert("Não foi possível ler esse arquivo de parâmetros."); }
      finally { input.value = ""; }
    };
    reader.readAsText(file);
  }
  return (
    <>
    {published && acceptedAt !== published.updatedAt && dismissedAt !== published.updatedAt && <aside role="status" className="fixed right-4 top-20 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-cyan-400 bg-[#06192b] p-4 text-white shadow-2xl">
      <p className="font-semibold text-cyan-200">Novos parâmetros oficiais disponíveis</p>
      <p className="my-2 text-xs">Você decide se quer atualizar sua banca.</p>
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" disabled={officialBusy} onClick={() => void acceptOfficial()}>Atualizar parâmetros</Button><Button type="button" size="sm" variant="outline" onClick={() => setDismissedAt(published.updatedAt)}>Manter meus números</Button></div>
    </aside>}
    <details className="mt-6 rounded-lg border bg-card p-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground">{published && acceptedAt !== published.updatedAt && dismissedAt !== published.updatedAt ? "🔔 Novos parâmetros oficiais disponíveis — toque para decidir" : "Backup e dados"}</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        {published && acceptedAt !== published.updatedAt && dismissedAt !== published.updatedAt && <div className="w-full rounded-lg border border-cyan-500/50 bg-cyan-950/30 p-3">
          <p className="mb-2 font-semibold text-cyan-200">Novos parâmetros oficiais disponíveis</p>
          <p className="mb-2 text-xs text-slate-300">Você decide se quer receber os novos números. Suas alterações não serão substituídas automaticamente.</p>
          <Button type="button" size="sm" disabled={officialBusy} onClick={() => void acceptOfficial()}>Atualizar parâmetros</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setDismissedAt(published.updatedAt)}>Manter meus números</Button>
        </div>}
        {officialMessage && <p role="status" className="w-full text-xs text-cyan-200">{officialMessage}</p>}
        {isAdmin && <Button type="button" variant="outline" size="sm" onClick={exportarParametrosOficiais}>exportar parâmetros oficiais (.json)</Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => officialFileRef.current?.click()}>importar parâmetros oficiais</Button>
        <ConfirmButton variant="ghost" className="text-destructive" confirmText="clique de novo (apaga tudo)" onConfirm={() => mutate((s) => Object.assign(s, defaultState()))}>limpar todos os dados salvos</ConfirmButton>
        <input ref={officialFileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => {
          const file = e.target.files?.[0]; if (file) importarParametrosOficiais(file, e.currentTarget);
        }} />
      </div>
    </details>
    </>
  );
}

function StrategyNotes() {
  return (
    <details className="mt-3 rounded-lg border bg-card p-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground">Como funciona a estratégia</summary>
      <div className="mt-3 space-y-2 text-xs leading-relaxed text-muted-foreground">
        <p>Hedge entre a mesa proprietária de futuros e a corretora CFD: o objetivo é <strong>reprovar a mesa</strong>. Cada reprovação gera cerca de $200 brutos no CFD — $100 cobrem a taxa da mesa e ~$100 ficam de lucro líquido.</p>
        <p>A mesa precisa ter <strong>somente limite geral EOD</strong> (só se move no fim do dia). Mesa com limite diário não serve.</p>
        <p><strong>Profit</strong>: bateu a meta do dia e avança para o próximo dia. No último dia, a conta é aprovada (ou o saque é gerado, no Saque 2). <strong>Stop</strong>: reprovou — o bruto entra no saldo e o ciclo reinicia no D1.</p>
        <p>Se a conta passar em todos os dias, perde-se o que foi depositado no CFD, mas o saque da mesa devolve esse valor e ainda sobra uma conta financiada. A aba <strong>Saque 2</strong> calcula o próximo saque, que custa bem menos no CFD que o primeiro ciclo.</p>
        <p>O histórico é único, somando Nasdaq, Gold e Saque 2. Tudo é salvo automaticamente na sua conta.</p>
      </div>
    </details>
  );
}

function AportePanel({ asset, assetKey, calcs, pct, setPct }: { asset: Asset; assetKey: AssetKey; calcs: ReturnType<typeof computeAssetCalcs>; pct: string; setPct: (value: string) => void }) {
  const [dia, setDia] = useState(Math.max(0, Math.min(asset.attempt.currentDayIndex, asset.days.length - 1)));
  const [banca, setBanca] = useState("1200");
  const d = asset.days[dia];
  if (!d) return <p className="text-muted-foreground">Cadastre os dias do ciclo em Parâmetros para usar a calculadora.</p>;
  const margem = (asset.params.marginPerLot || 0) * d.lotes;
  const stopout = asset.params.stopoutPct ?? 30;
  const custoDia = calcs[dia]?.custoSePassar ?? 0;
  const r = calcAporteFracionado({ margem, stopoutPct: stopout, custoDia, bonusPct: parseNum(pct), bonusCap: asset.bonus.bonusCap, bancaIntegral: parseNum(banca) });
  const money = (v: number) => `$${fmt(v)}`;
  const ownPct = r.total > 0 ? Math.min(100, Math.max(0, r.proprio / r.total * 100)) : 0;
  const bonusPctBar = r.total > 0 ? Math.min(100 - ownPct, Math.max(0, r.bonus / r.total * 100)) : 0;
  const fields = [
    { label: "Dia do ciclo", content: <select value={dia} onChange={(e) => setDia(Number(e.target.value))} className="mt-1.5 w-full rounded-xl border border-cyan-950 bg-[#030b15] px-3 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-400/70">{asset.days.map((x, i) => <option key={i} value={i}>{rotuloDia(asset, assetKey, i)} · {x.lotes} lotes{i === asset.attempt.currentDayIndex ? " (atual)" : ""}</option>)}</select> },
    { label: "Bônus da corretora (%)", content: <NumField label="Percentual do bônus" value={parseNum(pct)} onChange={v => setPct(String(v))} /> },
    { label: "Banca integral para comparar ($)", content: <input inputMode="decimal" value={banca} onChange={(e) => setBanca(e.target.value)} className="mt-1.5 w-full rounded-xl border border-cyan-950 bg-[#030b15] px-3 py-3 font-mono text-sm text-slate-100 outline-none transition focus:border-cyan-400/70" /> },
  ];
  return (
    <section className="relative isolate space-y-4 overflow-hidden rounded-2xl border border-cyan-800/60 bg-[radial-gradient(ellipse_at_95%_0%,rgba(0,190,255,0.13),transparent_38%),linear-gradient(145deg,#081626_0%,#050c17_58%,#071321_100%)] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.22)] sm:space-y-5 sm:p-6">
      <div className="pointer-events-none absolute -right-16 -top-16 -z-10 size-56 rounded-full border border-cyan-400/10" />
      <header className="flex flex-wrap items-start gap-3">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-cyan-400/25 bg-gradient-to-br from-blue-700/70 to-cyan-950 text-cyan-300 shadow-[0_0_25px_rgba(0,150,255,0.15)]">
          <Calculator aria-hidden="true" className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cyan-300/85">Planejamento de capital</p>
          <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-50 sm:text-2xl">Aporte financeiro</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-blue-100/65">Calcule o capital necessário para suportar a margem, o stop-out e a perda projetada do dia — separando seu dinheiro do bônus promocional.</p>
        </div>
        <div className="rounded-xl border border-cyan-900/80 bg-[#06101f]/90 px-3 py-2">
          <p className="text-[10px] uppercase tracking-wider text-blue-100/50">Dia selecionado</p>
          <p className="mt-0.5 font-mono text-lg font-bold text-cyan-300">{rotuloDia(asset, assetKey, dia)}</p>
        </div>
      </header>

      <section className="rounded-xl border border-cyan-950/90 bg-[#06101f]/85 p-4 sm:p-5">
        <div className="mb-3 flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-lg border border-blue-400/15 bg-blue-400/10 text-blue-300"><Layers aria-hidden="true" className="size-4" /></div>
          <div>
            <h3 className="text-sm font-bold text-slate-100">Configurar simulação</h3>
            <p className="text-xs text-blue-100/50">Altere os valores para recalcular os resultados.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((field) => <label key={field.label} className="block min-w-0 text-xs font-medium text-blue-100/75">{field.label}{field.content}</label>)}
        </div>
      </section>

      <section className="rounded-xl border border-cyan-700/40 bg-[linear-gradient(120deg,rgba(0,190,255,0.08),transparent_60%),#071321] p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-300/80">Aporte próprio estimado</p>
            <h3 className="mt-2 font-mono text-3xl font-extrabold tracking-tight text-cyan-200 sm:text-4xl">{money(r.proprio)}</h3>
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-blue-100/60">Este é o valor estimado que sai do seu bolso. O bônus é mostrado separadamente e não é somado ao aporte próprio.</p>
          </div>
          <div className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300 sm:flex"><Wallet aria-hidden="true" className="size-5" /></div>
        </div>
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="text-blue-100/65">Composição do valor necessário</span>
            <span className="font-mono font-semibold text-slate-100">{money(r.total)}</span>
          </div>
          <div className="flex h-3.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-cyan-400 transition-all" style={{ width: `${ownPct}%` }} />
            <div className="h-full bg-amber-400 transition-all" style={{ width: `${bonusPctBar}%` }} />
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs">
            <span className="flex items-center gap-2 text-blue-100/75"><span className="size-2.5 rounded-sm bg-cyan-400" />Seu dinheiro <strong className="font-mono text-cyan-200">{money(r.proprio)}</strong></span>
            <span className="flex items-center gap-2 text-blue-100/75"><span className="size-2.5 rounded-sm bg-amber-400" />Bônus estimado <strong className="font-mono text-amber-200">{money(r.bonus)}</strong></span>
          </div>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-cyan-950 bg-[radial-gradient(ellipse_at_top_right,rgba(0,190,255,0.08),transparent_65%),#0a1422] p-4">
          <div className="flex items-center gap-2 text-sm text-blue-100/70"><Target aria-hidden="true" className="size-4 text-cyan-300" />Total necessário no CFD</div>
          <p className="mt-3 break-words font-mono text-2xl font-extrabold text-slate-50 sm:text-3xl">{money(r.total)}</p>
          <p className="mt-2 text-xs leading-relaxed text-blue-100/45">Margem com stop-out, mais a perda estimada se a mesa passar neste dia.</p>
        </article>
        <article className="rounded-xl border border-amber-500/20 bg-[radial-gradient(ellipse_at_top_right,rgba(251,191,36,0.09),transparent_65%),#0a1422] p-4">
          <div className="flex items-center gap-2 text-sm text-blue-100/70"><Wallet aria-hidden="true" className="size-4 text-amber-300" />Bônus da corretora</div>
          <p className="mt-3 break-words font-mono text-2xl font-extrabold text-amber-200 sm:text-3xl">{money(r.bonus)}</p>
          <p className="mt-2 text-xs leading-relaxed text-blue-100/45">Crédito promocional estimado, limitado ao teto de {money(asset.bonus.bonusCap)}.</p>
        </article>
        <article className="rounded-xl border border-emerald-500/20 bg-[radial-gradient(ellipse_at_top_right,rgba(16,185,129,0.09),transparent_65%),#0a1422] p-4">
          <div className="flex items-center gap-2 text-sm text-blue-100/70"><TrendingUp aria-hidden="true" className="size-4 text-emerald-300" />Economia frente à banca integral</div>
          <p className="mt-3 break-words font-mono text-2xl font-extrabold text-emerald-300 sm:text-3xl">{money(r.economia)}</p>
          <p className="mt-2 text-xs leading-relaxed text-blue-100/45">Diferença entre a banca integral informada e o aporte próprio estimado.</p>
        </article>
        <article className="rounded-xl border border-cyan-950 bg-[#0a1422] p-4">
          <div className="flex items-center gap-2 text-sm text-blue-100/70"><ShieldCheck aria-hidden="true" className="size-4 text-cyan-300" />Premissas do dia</div>
          <div className="mt-3 space-y-2 text-xs text-blue-100/65">
            <div className="flex items-center justify-between gap-3"><span>Margem ({d.lotes} lotes)</span><strong className="font-mono text-slate-100">{money(margem)}</strong></div>
            <div className="flex items-center justify-between gap-3"><span>Stop-out ({fmt(stopout)}%)</span><strong className="font-mono text-slate-100">{money(margem * stopout / 100)}</strong></div>
            <div className="flex items-center justify-between gap-3"><span>Perda se passar</span><strong className="font-mono text-rose-300">{money(custoDia)}</strong></div>
            <div className="flex items-center justify-between gap-3 border-t border-cyan-950 pt-2"><span>Teto de bônus</span><strong className="font-mono text-amber-200">{money(asset.bonus.bonusCap)}</strong></div>
          </div>
        </article>
      </div>
      <p className="flex items-start gap-2 rounded-xl border border-cyan-950/80 bg-[#050d19]/80 p-3 text-xs leading-relaxed text-blue-100/55"><ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-300" />Estimativa de planejamento: o depósito próprio e o bônus são parcelas distintas. Os valores são recalculados conforme o dia, os lotes, a margem, o stop-out, a perda projetada e o teto de bônus.</p>
    </section>
  );
}

/** O usuário escolhe explicitamente quais bancas planeja operar ao mesmo tempo. */
function SimuladorConsolidado({ bancas, estadoAtivo, bancaAtivaId, ativoAtual, bonusPct }: {
  bancas: Banca[]; estadoAtivo: State; bancaAtivaId?: string | undefined; ativoAtual: AssetKey; bonusPct: number;
}) {
  const [escolhas, setEscolhas] = useState<Record<string, AssetKey | "nenhum">>(
    () => bancaAtivaId ? { [bancaAtivaId]: ativoAtual } : {},
  );
  const [margemObservada, setMargemObservada] = useState("");
  const [folgaEstresse, setFolgaEstresse] = useState("20");
  const [recolhido, setRecolhido] = useState(false);
  const ativosPorBanca: Record<string, AssetKey | undefined> = {};
  for (const banca of bancas) {
    const ativo = escolhas[banca.id];
    if (ativo && ativo !== "nenhum") ativosPorBanca[banca.id] = ativo;
  }
  const bonusDoAtivo = estadoAtivo.assets[ativoAtual].bonus;
  const espacoBonus = Math.max(0, bonusDoAtivo.bonusCap - bonusDoAtivo.bonusGanhoTotal);
  const cenario = calcularCoberturaSimultanea({
    bancas, ativosPorBanca, estadoAtivo, bancaAtivaId, bonusPct, bonusCapRestante: espacoBonus,
    margemObservadaGoldPorLote: margemObservada.trim() ? parseNum(margemObservada) : undefined,
    folgaMargemPct: parseNum(folgaEstresse),
  });
  return (
    <section className="rounded-xl border border-amber-700/40 bg-[#101a29] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-amber-100">Simulador de bancas simultâneas</h3>
        <button type="button" aria-expanded={!recolhido} onClick={() => setRecolhido((v) => !v)} className="inline-flex items-center gap-2 rounded-lg border border-cyan-800 bg-[#081321] px-3 py-2 text-xs font-semibold text-cyan-200 transition-colors hover:border-cyan-500 hover:bg-cyan-950/50">
          {recolhido ? "Expandir informações" : "Recolher informações"}
          {recolhido ? <ChevronRight aria-hidden="true" className="size-4" /> : <ChevronRight aria-hidden="true" className="size-4 rotate-90" />}
        </button>
      </div>
      {!recolhido && <>
      <p className="mt-1 text-xs leading-relaxed text-slate-400">Selecione manualmente os dias que pretende operar ao mesmo tempo, inclusive em outras mesas. A plataforma não detecta posições abertas no MT5. O saldo Forex é descontado uma única vez.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {bancas.map((b) => (
          <label key={b.id} className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-cyan-950 bg-[#081321] p-2 text-xs">
            <span className="min-w-0 truncate font-semibold text-blue-100">{b.nome}</span>
            <select aria-label={"Operação simulada da banca " + b.nome} className="max-w-[160px] rounded border border-cyan-900 bg-[#071426] p-1 text-xs text-white" value={escolhas[b.id] ?? "nenhum"} onChange={(e) => setEscolhas((prev) => ({ ...prev, [b.id]: e.target.value as AssetKey | "nenhum" }))}>
              <option value="nenhum">Não incluir</option>
              <option value="ouro">Gold</option>
              <option value="nasdaq">Nasdaq</option>
              <option value="saque2">Saque 2</option>
            </select>
          </label>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-blue-100/80">Margem observada no MT5 por 1 lote de Gold (US$)
          <input inputMode="decimal" value={margemObservada} placeholder="Ex.: 822,80" onChange={(e) => setMargemObservada(e.target.value)} className="mt-1 w-full rounded-lg border border-cyan-900 bg-[#071426] p-2 font-mono text-white" />
        </label>
        <label className="text-xs text-blue-100/80">Folga adicional para simulação de estresse (%)
          <input inputMode="decimal" value={folgaEstresse} onChange={(e) => setFolgaEstresse(e.target.value)} className="mt-1 w-full rounded-lg border border-cyan-900 bg-[#071426] p-2 font-mono text-white" />
        </label>
      </div>
      <p className="mt-2 text-xs text-slate-400">A margem observada é usada apenas se for maior que a cadastrada; o valor salvo nos parâmetros não muda. A folga adicional se aplica à parcela de margem, não à perda projetada.</p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div><p className="text-[11px] text-slate-400">Cobertura das posições</p><p className="font-mono text-lg font-bold text-white">${fmt(cenario.necessario)}</p></div>
        <div><p className="text-[11px] text-slate-400">Saldo + bônus atual</p><p className="font-mono text-lg font-bold text-cyan-300">${fmt(cenario.disponivel)}</p></div>
        <div><p className="text-[11px] text-slate-400">Falta sem bônus novo</p><p className="font-mono text-lg font-bold text-amber-200">${fmt(cenario.aporteSemBonusNovo)}</p></div>
        <div><p className="text-[11px] text-slate-400">Aporte com bônus futuro*</p><p className="font-mono text-lg font-bold text-emerald-300">${fmt(cenario.aporteComBonusNovo)}</p></div>
      </div>
      <div className="mt-3 rounded-lg border border-amber-700/40 bg-[#0c1625] p-3">
        <p className="text-xs font-semibold text-amber-200">Cenário com margem MT5 e folga adicional (estresse)</p>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div><p className="text-[11px] text-slate-400">Cobertura exigida</p><p className="font-mono text-lg font-bold text-white">${fmt(cenario.necessarioEstresse)}</p></div>
          <div><p className="text-[11px] text-slate-400">Aporte sem bônus futuro</p><p className="font-mono text-lg font-bold text-amber-200">${fmt(cenario.aporteEstresseSemBonusNovo)}</p></div>
          <div><p className="text-[11px] text-slate-400">Aporte considerando bônus futuro*</p><p className="font-mono text-lg font-bold text-emerald-300">${fmt(cenario.aporteEstresseComBonusNovo)}</p></div>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">Este cenário não é uma exigência oficial da corretora e não substitui a conferência da margem livre no MT5.</p>
      </div>
      <p className="mt-3 text-xs text-slate-400">Posições simuladas: {cenario.linhas.length}. Os valores pressupõem que todas as posições selecionadas estejam simultaneamente expostas à perda planejada. *Bônus futuro é hipotético e depende das condições reais da corretora; não é garantia de margem disponível. Não abrir operações somente com base nesta simulação.</p>
      </>}
    </section>
  );
}

function CaixaPanel({ asset, state, bancasGlobais, bancaAtivaId, assetKey, bonusPct, setBonusPct }: { asset: Asset; state: State; bancasGlobais?: Banca[] | undefined; bancaAtivaId?: string | undefined; assetKey: AssetKey; bonusPct: string; setBonusPct: (value: string) => void }) {
  if (!asset.days.length) return <p className="text-muted-foreground">Cadastre os dias do ciclo em Parâmetros para ver o caixa.</p>;
  const continuidade = assetKey === "saque2" ? simularSaque2(state, parseNum(bonusPct)) : null;
  const r = continuidade?.segundo ?? calcCaixaCiclo(asset, assetKey, parseNum(bonusPct));
  const assetParaAporteUnico = assetKey === "saque2"
    ? { ...asset, bonus: { ...asset.bonus, bonusCap: r.bonusCap } }
    : asset;
  const aporteUnico = calcAporteUnicoCiclo(
    assetParaAporteUnico, assetKey, parseNum(bonusPct),
    continuidade ? { proprio: continuidade.forexProprioInicial, bonus: continuidade.forexBonusInicial, bonusUtilizado: continuidade.bonusUtilizado } : undefined,
    { necessidades: r.dias.map(d => d.necessario), perdas: r.dias.map(d => d.perda) },
    continuidade ? asset.attempt.currentDayIndex : 0,
  );
  const items: [string, number, string, string][] = [
    ["Caixa próprio máximo disponível", r.caixaMaximo, "text-cyan-300", "Taxa da mesa + todos os depósitos próprios do cenário"],
    ["Total depositado no CFD", r.totalDepositado, "text-slate-100", "Garantia operacional; não significa perda total"],
    ["Perda total no CFD", r.totalPerda, "text-rose-300", "Cenário em que a mesa passa por todos os dias"],
    ["Perda do depósito próprio", r.perdaPropriaTotal, "text-rose-300", "Parte das perdas coberta pelo seu dinheiro"],
    ["Perda do bônus", r.perdaBonusTotal, "text-amber-300", "Parte das perdas coberta pelo crédito promocional"],
    ["Saldo próprio recuperável", r.proprioRecuperavel, "text-emerald-300", "Dinheiro que sobra no CFD e pode ser sacado"],
    ["Bônus recebido no ciclo", r.bonusTotal, "text-amber-300", `Limitado ao teto de ${fmt(r.bonusCap)}`],
    ["Recuperação total no fim", r.recuperado, "text-emerald-300", `Saque da mesa ${fmt(r.saque)} + saldo próprio recuperável`],
    ["Resultado do ciclo", r.resultadoFinal, r.resultadoFinal >= 0 ? "text-emerald-300" : "text-rose-300", continuidade ? "Payout menos as perdas próprias e a taxa deste ciclo; saldo herdado não é lucro novo" : "Valor recuperado menos o caixa próprio utilizado"],
  ];
  const money = (value: number) => `${value < 0 ? "−" : ""}$${fmt(Math.abs(value))}`;
  return (
    <section className="relative isolate space-y-5 overflow-hidden rounded-2xl border border-cyan-800/60 bg-[radial-gradient(ellipse_at_95%_0%,rgba(0,190,255,0.13),transparent_38%),linear-gradient(145deg,#081626_0%,#050c17_58%,#071321_100%)] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.22)] sm:p-6">
      <div className="pointer-events-none absolute -right-16 -top-16 -z-10 size-56 rounded-full border border-cyan-400/10" />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-cyan-400/25 bg-gradient-to-br from-blue-700/70 to-cyan-950 text-cyan-300 shadow-[0_0_25px_rgba(0,150,255,0.15)]">
            <Wallet aria-hidden="true" className="size-6" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300/80">Planejamento financeiro</p>
            <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-50 sm:text-2xl">Caixa do ciclo</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-blue-100/65">Veja quanto capital próprio pode ser necessário, quanto pode ser perdido e o que permanece recuperável no cenário completo.</p>
          </div>
        </div>
        <div className="min-w-[150px] rounded-xl border border-cyan-900/80 bg-[#06101f]/90 p-3">
          <NumField label="Bônus da corretora (%)" value={parseNum(bonusPct)} onChange={v => setBonusPct(String(v))} />
        </div>
      </header>

      {continuidade && <div className="rounded-xl border border-violet-400/30 p-4 text-sm">
        <p>Resultado acumulado anterior: <strong>{money(continuidade.resultadoAnterior)}</strong></p>
        <p>Resultado acumulado até este ciclo: <strong>{money(continuidade.resultadoAcumulado)}</strong></p>
        <p className="mt-1 text-xs text-slate-400">O saldo próprio e o bônus remanescentes continuam no Forex. Os saques da mesa ficam fora da corretora. Não há novo bônus sobre o saldo herdado; o teto já utilizado é descontado.</p>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map(([label, value, tone, helper], index) => (
          <article key={label} className={cn("relative min-w-0 overflow-hidden rounded-xl border p-4 shadow-[0_8px_24px_rgba(0,0,0,0.16)] transition-colors", index === 2 ? "border-rose-500/35 bg-[radial-gradient(ellipse_at_top_right,rgba(244,63,94,0.12),transparent_65%),#0a1422]" : index === 5 || index === 7 ? "border-emerald-500/25 bg-[radial-gradient(ellipse_at_top_right,rgba(16,185,129,0.10),transparent_65%),#0a1422]" : "border-cyan-950 bg-[radial-gradient(ellipse_at_top_right,rgba(0,190,255,0.07),transparent_65%),#0a1422]")}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm leading-snug text-blue-100/70">{label}</p>
              {index === 2 ? <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-rose-300/80" /> : <Wallet aria-hidden="true" className="size-4 shrink-0 text-cyan-400/70" />}
            </div>
            <p className={cn("mt-3 break-words font-mono text-2xl font-extrabold tracking-tight sm:text-3xl", tone)}>{money(value)}</p>
            <p className="mt-2 text-xs leading-relaxed text-blue-100/45">{helper}</p>
          </article>
        ))}
      </div>

      <section className="rounded-xl border border-emerald-700/35 bg-[#091a22] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-emerald-200">Comparação: aporte recorrente × aporte único</h3>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">O aporte único é calculado como o menor depósito próprio feito antes do primeiro dia, suficiente para cobrir todos os dias restantes sem novos depósitos. O bônus é creditado uma vez, respeitando o teto e a regra de preservação durante a avaliação.</p>
          </div>
          <span className="rounded-full border border-emerald-700/50 bg-emerald-950/40 px-3 py-1 text-[11px] text-emerald-200">Simulação comparativa</span>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <article className="rounded-lg border border-cyan-900/70 bg-[#071321] p-3">
            <p className="text-xs text-slate-400">Aporte recorrente (modelo atual)</p>
            <p className="mt-1 font-mono text-2xl font-bold text-cyan-200">{money(r.totalDepositado)}</p>
            <p className="mt-1 text-[11px] text-slate-500">Soma dos depósitos próprios feitos ao longo dos dias.</p>
          </article>
          <article className="rounded-lg border border-emerald-700/50 bg-[#071a1b] p-3">
            <p className="text-xs text-slate-400">Aporte único inicial</p>
            <p className="mt-1 font-mono text-2xl font-bold text-emerald-200">{money(aporteUnico.depositoInicial)}</p>
            <p className="mt-1 text-[11px] text-slate-500">Um depósito antes do ciclo, sem reforços posteriores.</p>
          </article>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><p className="text-[11px] text-slate-400">Diferença no dinheiro próprio</p><p className={cn("font-mono text-lg font-bold", r.totalDepositado > aporteUnico.depositoInicial ? "text-emerald-300" : "text-slate-100")}>{money(r.totalDepositado - aporteUnico.depositoInicial)}</p></div>
          <div><p className="text-[11px] text-slate-400">Bônus do aporte único</p><p className="font-mono text-lg font-bold text-amber-200">{money(aporteUnico.bonusGanho)}</p></div>
          <div><p className="text-[11px] text-slate-400">Perda própria no cenário único</p><p className="font-mono text-lg font-bold text-rose-200">{aporteUnico.perdaPropriaTotal === undefined ? "—" : money(aporteUnico.perdaPropriaTotal)}</p></div>
          <div><p className="text-[11px] text-slate-400">Saldo próprio recuperável</p><p className="font-mono text-lg font-bold text-emerald-200">{aporteUnico.proprioRecuperavel === undefined ? "—" : money(aporteUnico.proprioRecuperavel)}</p></div>
        </div>
        <div className="mt-4 overflow-x-auto rounded-lg border border-cyan-950/80">
          <table className="w-full min-w-[650px] text-xs">
            <thead className="bg-[#081727] text-left text-[11px] uppercase text-blue-100/55">
              <tr>{["Dia", "Saldo próprio antes", "Bônus antes", "Necessário CFD", "Perda do dia", "Saldo próprio depois", "Bônus depois"].map(h => <th key={h} className="whitespace-nowrap px-3 py-2.5">{h}</th>)}</tr>
            </thead>
            <tbody>
              {aporteUnico.dias.map(d => <tr key={d.dia} className="border-t border-cyan-950/70 text-slate-200/85">
                <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-cyan-300">{rotuloDia(asset, assetKey, d.dia - 1)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono">{money(d.proprioAntes)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-amber-200">{money(d.bonusAntes)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono">{money(d.necessario)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-rose-300">{money(d.perda)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono">{money(d.proprioDepois)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-amber-200">{money(d.bonusDepois)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-slate-500">A diferença compara somente o dinheiro próprio depositado; a taxa da mesa é igual nos dois cenários. O aporte único exige deixar o valor todo disponível desde o início. A simulação não altera saldo, bônus ou histórico reais.</p>
      </section>

      {bancasGlobais && bancasGlobais.length > 0 && <SimuladorConsolidado key={assetKey} bancas={bancasGlobais} estadoAtivo={state} bancaAtivaId={bancaAtivaId} ativoAtual={assetKey} bonusPct={parseNum(bonusPct)} />}

      <div className="overflow-hidden rounded-xl border border-cyan-950/90 bg-[#050d19]/85">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-950/90 px-4 py-3">
          <div>
            <h3 className="font-semibold text-slate-100">Projeção dia a dia</h3>
            <p className="mt-0.5 text-xs text-blue-100/50">Depósitos, bônus e perdas estimadas em cada etapa.</p>
          </div>
          <span className="rounded-full border border-cyan-900/80 bg-cyan-950/40 px-2.5 py-1 text-[11px] font-medium text-cyan-200">{r.dias.length ? `${rotuloDia(asset, assetKey, 0)} até ${rotuloDia(asset, assetKey, r.dias.length - 1)}` : "Sem dias"}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-[#081727] text-left text-[11px] uppercase tracking-wide text-blue-100/55">
              <tr>{["Dia", "Necessário CFD", "Saldo antes", "Depositar", "Bônus", "Perda total", "Perda própria", "Perda bônus", "Caixa acumulado"].map((heading) => <th key={heading} className="whitespace-nowrap px-3 py-3 font-semibold">{heading}</th>)}</tr>
            </thead>
            <tbody>
              {r.dias.map((d) => (
                <tr key={d.dia} className="border-t border-cyan-950/70 text-slate-200/85 transition-colors hover:bg-cyan-950/20">
                  <td className="px-3 py-3 font-bold text-cyan-300">{rotuloDia(asset, assetKey, d.dia - 1)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono">{money(d.necessario)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono">{money(d.saldoAntes)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono font-bold text-cyan-300">{money(d.deposito)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-amber-300">{money(d.bonusGanho)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-rose-300">{money(d.perda)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-rose-200/80">{money(d.perdaPropria)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-amber-200/80">{money(d.perdaBonus)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono">{money(d.caixaAcumulado)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-cyan-900 bg-[#081727] font-semibold">
              <tr>
                <td className="px-3 py-3 text-blue-100/80" colSpan={5}>Perdas acumuladas no ciclo</td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-rose-300">{money(r.totalPerda)}</td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-rose-200">{money(r.perdaPropriaTotal)}</td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-amber-300">{money(r.perdaBonusTotal)}</td>
                <td className="px-3 py-3 text-blue-100/40">—</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <details className="group rounded-xl border border-cyan-950/90 bg-[#050d19]/75 p-4">
        <summary className="cursor-pointer list-none font-semibold text-blue-100/80 marker:hidden">
          <span className="flex items-center justify-between gap-3">Premissas do cálculo <ChevronRight aria-hidden="true" className="size-4 text-cyan-400 transition-transform group-open:rotate-90" /></span>
        </summary>
        <ul className="mt-3 space-y-2 border-t border-cyan-950/80 pt-3 text-xs leading-relaxed text-blue-100/55">
          <li>• Usa o setup salvo desta aba: dias, lotes, contratos, margem por lote (${fmt(asset.params.marginPerLot)}), stop out (${fmt(asset.params.stopoutPct)}%), taxa da mesa (${fmt(r.taxa)}) e saque esperado (${fmt(r.saque)}).</li>
          <li>• Pior cenário de caixa: a mesa passa em todos os dias até aprovar. Se reprovar antes, o caixa utilizado tende a ser menor.</li>
          <li>• O total depositado no CFD é margem de garantia, não perda total. As perdas são separadas entre depósito próprio e bônus; o saldo próprio que sobra permanece recuperável.</li>
          <li>• Cada dia precisa no CFD: margem × (1 + stop out) + a perda do CFD se a mesa passar. Só se deposita o que falta sobre o saldo que já está lá.</li>
          <li>• Bônus de ${fmt(parseNum(bonusPct))}% sobre cada depósito, até o teto de $${fmt(r.bonusCap)}. A perda consome primeiro o seu dinheiro e depois o bônus.</li>
          <li>• {continuidade ? "Este ciclo começa com o saldo próprio e o bônus finais do ciclo anterior. Seu resultado desconta o saldo próprio herdado, para não contá-lo como lucro novo." : "O ciclo começa com a corretora zerada; o saldo atual da conta não entra na conta."}</li>
          <li>• No fim, você recupera o saque da mesa e o depósito próprio que sobrou no CFD. O bônus não pode ser sacado.</li>
        </ul>
      </details>
    </section>
  );
}



