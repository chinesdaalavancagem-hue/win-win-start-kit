import { CarteiraPessoal } from "./CarteiraPessoal";
import { normalizarCarteira, type Carteira } from "@/lib/platform/carteira";
import { RevisarBanca } from "./RevisarBanca";
import type { Banca } from "@/lib/platform/bancas";
import type { State } from "@/lib/platform/engine";
import { CadastrarMesa } from "./CadastrarMesa";
import { idMesaPersonalizada } from "@/lib/platform/mesas-personalizadas";
import type { MesaPersonalizada } from "@/lib/platform/mesas-personalizadas";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Platform } from "./Platform";
import { fmt, fmtSigned, MESAS_FUTUROS, prepararMesaVest, prepararMesaPersonalizada, selecionarMesaGold, type MesaFuturos } from "@/lib/platform/engine";
import { type BancasDoc, aplicarForex, extrairForex, forexDoDocumento, novaBanca, parseBancas, referenciaDaMesa, excluirMesaPersonalizada, migrarE8Markets, podeDesfazerBanca, relatorioCsv, resumoBanca } from "@/lib/platform/bancas";
import { validarCatalogoTopstep, type CatalogoTopstep } from "@/lib/platform/topstep-vinculo";
import { Plus, Building2, CheckCircle2, Pencil, Trash2, Download, Upload, ArrowUpRight, WalletCards, Activity } from "lucide-react";
import { extrairDocumentoBackup, mesclarBackup } from "@/lib/platform/importar-backup";
import { mesclarPresets } from "@/lib/platform/presets";

export function Bancas({ load, save, isAdmin, onPublishOfficial, onSignOut }: { onPublishOfficial?: () => void; onSignOut?: () => void; load: () => Promise<string | null>; save: (v: string) => Promise<boolean>; isAdmin: boolean }) {
  const [carteiraAberta, setCarteiraAberta] = useState(false);
  const [grupos, setGrupos] = useState<Record<string, number>>({});
  const [doc, setDoc] = useState<BancasDoc | null>(null);
  const [revisao, setRevisao] = useState<Banca | null>(null);
  const [revisionKey, setRevisionKey] = useState(0);
  const [err, setErr] = useState(false);
  const [painel, setPainel] = useState(false);
  const [excluindoMesa, setExcluindoMesa] = useState(false);
  const [erroExcluirMesa, setErroExcluirMesa] = useState("");
  const [cadastroMesa, setCadastroMesa] = useState(false);
  const [nome, setNome] = useState("");
  const [taxaAvaliacao, setTaxaAvaliacao] = useState("");
  const [catalogoTopstep, setCatalogoTopstep] = useState<CatalogoTopstep | null>(null);
  const [consultandoContas, setConsultandoContas] = useState(false);
  const [bancaPorConta, setBancaPorConta] = useState<Record<string, string>>({});
  const pedidoContasRef = useRef<string | null>(null);
  const timeoutContasRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const docRef = useRef<BancasDoc | null>(null);
  const backupFileRef = useRef<HTMLInputElement>(null);
  const pendingSave = useRef<Promise<boolean>>(Promise.resolve(true));
  const gravarEmOrdem = useCallback((d: BancasDoc) => {
    const snapshot = JSON.stringify(d);
    const task = pendingSave.current.catch(() => false).then(() => save(snapshot));
    pendingSave.current = task.catch(() => false);
    return task;
  }, [save]);

  useEffect(() => { load().then((r) => {
    const original = parseBancas(r);
    const d = migrarE8Markets(original);
    docRef.current = d;
    setDoc(d);
    let reparouAgora = false;
    try {
      const salvo = r ? JSON.parse(r) : null;
      const jaReparados = new Set<string>((salvo?.bancas ?? []).flatMap((b: any) =>
        (b.state?.log ?? []).filter((e: any) => e.reparadoCustoRegistrado === true)
          .map((e: any) => `${b.id}:${e.id}`)));
      reparouAgora = d.bancas.some((b) => b.state.log.some((e) =>
        e.reparadoCustoRegistrado === true && !jaReparados.has(`${b.id}:${e.id}`)));
    } catch { /* Se o formato antigo não puder ser lido, não força uma gravação. */ }
    if (d !== original || reparouAgora) void save(JSON.stringify(d));
  }).catch(() => setErr(true)); }, [load, save]);

  useEffect(() => {
    const receber = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin ||
          event.data?.tipo !== "WOW_TOPSTEP_CATALOG_RESPONSE_V1" ||
          event.data.requestId !== pedidoContasRef.current) return;
      pedidoContasRef.current = null;
      if (timeoutContasRef.current) clearTimeout(timeoutContasRef.current);
      setCatalogoTopstep(validarCatalogoTopstep(event.data));
      setConsultandoContas(false);
    };
    window.addEventListener("message", receber);
    return () => {
      window.removeEventListener("message", receber);
      pedidoContasRef.current = null;
      if (timeoutContasRef.current) clearTimeout(timeoutContasRef.current);
    };
  }, []);

  const persist = useCallback((d: BancasDoc) => { docRef.current = d; setDoc(d); return gravarEmOrdem(d); }, [gravarEmOrdem]);

  const buscarContasTopstep = () => {
    if (pedidoContasRef.current) return;
    const requestId = window.crypto.randomUUID();
    pedidoContasRef.current = requestId;
    setCatalogoTopstep(null);
    setConsultandoContas(true);
    timeoutContasRef.current = setTimeout(() => {
      if (pedidoContasRef.current !== requestId) return;
      pedidoContasRef.current = null;
      setConsultandoContas(false);
      setCatalogoTopstep({ situacao: "EXTENSAO_INDISPONIVEL", contas: [] });
    }, 3500);
    window.postMessage({ tipo: "WOW_TOPSTEP_CATALOG_REQUEST_V1", requestId }, window.location.origin);
  };

  const confirmarVinculoTopstep = async (contaId: string) => {
    const d = docRef.current;
    const catalogo = validarCatalogoTopstep(catalogoTopstep);
    const conta = catalogo.contas.find((c) => c.id === contaId);
    const bancaId = bancaPorConta[contaId];
    const destino = d?.bancas.find((b) => b.id === bancaId && b.mesa === "topstep");
    if (!d || !conta || !destino || catalogo.situacao !== "PRONTO") {
      window.alert("Identificação vencida ou banca inválida. Busque novamente as contas.");
      return;
    }
    const jaVinculada = destino.contaMesa ?? destino.challengeAccount?.account_external_id;
    if (jaVinculada) {
      window.alert("Esta banca já tem uma conta vinculada. Para preservar o histórico, crie outra banca para a nova conta.");
      return;
    }
    if (d.bancas.some((b) => b.id !== bancaId && (b.contaMesa === conta.id || b.challengeAccount?.account_external_id === conta.id))) {
      window.alert("Esta conta já está vinculada a outra banca. Nenhum dado foi alterado.");
      return;
    }
    if (!window.confirm(`Vincular a conta TopstepX ${conta.nome} (ID ${conta.id}) à banca "${destino.nome}"?\n\nO vínculo não ativa operações no MT5 e não modifica o histórico.`)) return;
    const next: BancasDoc = { ...d, bancas: d.bancas.map((b) => b.id === bancaId ? { ...b, contaMesa: conta.id, contaMesaNome: conta.nome } : b) };
    const ok = await persist(next);
    if (!ok) {
      if (docRef.current === next) { docRef.current = d; setDoc(d); }
      window.alert("Não foi possível salvar o vínculo. Verifique a conexão e tente novamente.");
    } else {
      setCatalogoTopstep(null);
    }
  };

  const configE8 = doc?.bancas.find(b => b.mesa === "e8")?.state.assets.ouro.mesaConfig;
  const mesasDisponiveis: typeof MESAS_FUTUROS = { ...MESAS_FUTUROS,
    ...(configE8 ? { e8: { nome: "E8 Markets", consistencia: configE8.consistencia, consistenciaFinanciada: configE8.consistenciaFinanciada, avaliacao: configE8.avaliacao, payout: configE8.payout } } : {}),
    ...Object.fromEntries((doc?.bancas ?? []).flatMap(b => b.state.assets.ouro.mesaConfig && b.mesa !== "e8" ? [[b.state.assets.ouro.mesaConfig.id, b.state.assets.ouro.mesaConfig]] : [])),
    ...Object.fromEntries((doc?.mesasPersonalizadas ?? []).map(m => [m.id, m])) };
  const mesa = doc?.mesaAtiva ?? "tradefive";
  const bancasDaMesa = (doc?.bancas.filter((b) => (b.mesa ?? "tradefive") === mesa) ?? [])
    .sort((a, b) => (a.criadaEm ?? 0) - (b.criadaEm ?? 0));
  const grupo = Math.min(grupos[mesa] ?? 0, Math.max(0, Math.ceil(bancasDaMesa.length / 10) - 1));
  const selecionada = bancasDaMesa.find((b) => b.id === doc?.activeIdsMesa?.[mesa]) ?? bancasDaMesa.find((b) => b.id === doc?.activeId) ?? bancasDaMesa[0];
  const activeId = selecionada?.id;
  const escolherBanca = (id: string) => { if (doc) persist({ ...doc, activeId: id, activeIdsMesa: { ...doc.activeIdsMesa, [mesa]: id } }); };
  const escolherMesa = (nova: MesaFuturos) => {
    if (!doc) return;
    const contas = doc.bancas.filter((b) => (b.mesa ?? "tradefive") === nova);
    const id = contas.find((b) => b.id === doc.activeIdsMesa?.[nova])?.id ?? contas[0]?.id ?? "";
    persist({ ...doc, mesaAtiva: nova, activeId: id, activeIdsMesa: { ...doc.activeIdsMesa, [nova]: id } });
    // Ao alternar entre mesas com bancas, mostrar diretamente os cards operacionais.
    // Abrir a gestão apenas para mesas ainda sem nenhuma banca cadastrada.
    setPainel(contas.length === 0);
  };
  const loadActive = useCallback(async () => {
    const d = docRef.current; const b = d?.bancas.find((x) => x.id === activeId);
    return b ? JSON.stringify((() => { const state = aplicarForex(b.state, forexDoDocumento(d!)); state.presets = mesclarPresets(state.presets, d!.presets); if (typeof b.taxaCompra === "number") { state.assets.nasdaq.params.taxa = b.taxaCompra; state.assets.ouro.params.taxa = b.taxaCompra; } selecionarMesaGold(state.assets.ouro, b.mesa ?? "tradefive"); state.assets.nasdaq.mesaFuturos = b.mesa ?? "tradefive"; state.assets.saque2.mesaFuturos = b.mesa ?? "tradefive"; return state; })()) : null;
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveActive = useCallback(async (v: string, acceptedAt?: string) => {
    const d = docRef.current; if (!d) return false;
    const id = activeId;
    const updated = JSON.parse(v);
    const banca = d.bancas.find((b) => b.id === id);
    if (banca && typeof banca.taxaCompra === "number") { updated.assets.nasdaq.params.taxa = banca.taxaCompra; updated.assets.ouro.params.taxa = banca.taxaCompra; }
    const next = { ...d, presets: mesclarPresets(d.presets, updated.presets), forex: extrairForex(updated), bancas: d.bancas.map((b) => (b.id === id ? { ...b, state: updated, ...(acceptedAt ? { officialAcceptedAt: acceptedAt } : {}) } : b)) };
    docRef.current = next;
    setDoc(next);
    const ok = await gravarEmOrdem(next);
    if (!ok && acceptedAt && docRef.current === next) { docRef.current = d; setDoc(d); }
    return ok;
  }, [activeId, gravarEmOrdem]);

  if (err) return <p className="m-auto text-destructive">Falha ao carregar as bancas.</p>;
  if (!doc) return <p className="m-auto text-muted-foreground">Carregando bancas...</p>;
  const ativa = selecionada;
  // Desfazer só é permitido se nenhuma outra banca movimentou o Forex compartilhado.
  const podeDesfazerForex = !!ativa && podeDesfazerBanca(doc, ativa);

  async function excluirMesa() {
    const current = docRef.current;
    if (!current || !idMesaPersonalizada(mesa) || excluindoMesa) return;
    const quantidade = current.bancas.filter(b => b.mesa === mesa).length;
    if (!window.confirm(`Excluir a mesa "${mesasDisponiveis[mesa]?.nome ?? "personalizada"}"?\n\nSerão excluídas ${quantidade} banca(s) desta mesa e seus históricos de operações. Esses resultados sairão dos totais e gráficos. O saldo Forex e o bônus compartilhados serão mantidos. Esta exclusão não pode ser desfeita. Confirma?`)) return;
    setExcluindoMesa(true); setErroExcluirMesa("");
    const next = excluirMesaPersonalizada(current, mesa);
    const ok = await persist(next).catch(() => false);
    if (!ok) {
      if (docRef.current === next) {docRef.current = current; setDoc(current);}
      setErroExcluirMesa("Não foi possível salvar a exclusão. Tente novamente.");
    } else {setCadastroMesa(false); setRevisao(null); setPainel(false);}
    setExcluindoMesa(false);
  }

  async function criarMesa(regra: MesaPersonalizada, taxa: number, mesaReferencia?: MesaFuturos): Promise<boolean> {
    const current = docRef.current;
    if (!current) return false;
    const banca = novaBanca(`${regra.nome} · Banca 1`);
    banca.mesa = regra.id; banca.taxaCompra = taxa;
    prepararMesaPersonalizada(banca.state, regra, mesaReferencia ? referenciaDaMesa(current, mesaReferencia) : undefined);
    banca.state = aplicarForex(banca.state, forexDoDocumento(current));
    banca.state.assets.nasdaq.params.taxa = taxa;
    banca.state.assets.ouro.params.taxa = taxa;
    const next: BancasDoc = {...current, mesasPersonalizadas:[...(current.mesasPersonalizadas ?? []), regra],
      mesaAtiva:regra.id, activeId:banca.id, activeIdsMesa:{...current.activeIdsMesa,[regra.id]:banca.id}, bancas:[...current.bancas,banca]};
    const ok = await persist(next).catch(() => false);
    if (!ok) { if (docRef.current === next) {docRef.current = current; setDoc(current);} return false; }
    setPainel(false); return true;
  }

  async function salvarRevisao(state: State): Promise<boolean> {
    await pendingSave.current.catch(() => false);
    const atual = docRef.current;
    if (!atual || !revisao) return false;
    const banca = atual.bancas.find(b => b.id === revisao.id);
    // Não sobrescrever operações ou edições recebidas enquanto o formulário estava aberto.
    if (!banca || JSON.stringify(banca.state) !== JSON.stringify(revisao.state)) return false;
    const next = {...atual, bancas:atual.bancas.map(b => b.id === banca.id ? {...b,state} : b)};
    const ok = await gravarEmOrdem(next).catch(() => false);
    if (!ok || docRef.current !== atual) return false;
    docRef.current = next; setDoc(next); setRevisionKey(k=>k+1);
    return true;
  }

  async function salvarCarteira(carteira: Carteira) {
    await pendingSave.current.catch(() => false);
    const current = docRef.current;
    if (!current) return false;
    const next = {...current, carteira};
    const ok = await persist(next).catch(() => false);
    if (!ok && docRef.current === next) {docRef.current = current; setDoc(current);}
    return ok;
  }

  function baixarBackup() {
    const current = docRef.current; if (!current) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], {type:'application/json'}));
    const a = document.createElement('a'); a.href = url; a.download = `win-or-win-backup-${new Date().toISOString().slice(0,10)}.json`; a.click(); URL.revokeObjectURL(url);
  }

  async function importarBackup(file: File, input: HTMLInputElement) {
    try {
      const texto = await file.text();
      const backup = extrairDocumentoBackup(texto);
      if (!backup) { window.alert("Arquivo inválido. Selecione o backup das bancas (CSV ou JSON)."); return; }
      await pendingSave.current.catch(() => false);
      const current = docRef.current;
      if (!current) return;
      const r = mesclarBackup(current, backup);

      if (!window.confirm(`Encontramos ${backup.bancas.length} banca(s) no backup.\n\n${r.adicionadas} serão adicionadas${r.ignoradas ? ` (${r.ignoradas} já existem e serão mantidas como estão)` : ""}.\n\nNovos lançamentos da carteira também serão mesclados, sem repetir IDs. Saldos atuais da mesma carteira serão mantidos. Nenhuma conta atual será apagada. Confirma?`)) return;
      const ok = await persist(r.doc).catch(() => false);
      if (!ok) { if (docRef.current === r.doc) { docRef.current = current; setDoc(current); } window.alert("Não foi possível salvar. Nada foi alterado. Tente novamente."); return; }
      window.alert(`${r.adicionadas} conta(s) restaurada(s). Carteira mesclada com sucesso.`);
    } catch { window.alert("Não foi possível ler esse arquivo."); }
    finally { input.value = ""; }
  }

  function exportar() {
    const current = docRef.current;
    if (!current) return;
    const url = URL.createObjectURL(new Blob([relatorioCsv(current.bancas)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `relatorio-bancas-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="win-platform-desktop-compact flex flex-1 flex-col bg-[radial-gradient(ellipse_at_top,rgba(0,111,255,0.10),transparent_58%)]">
      <header className="border-b border-cyan-950/80 bg-[#050d1b]/90 px-4 py-4 sm:px-6 lg:px-20">
        <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex size-20 shrink-0 items-center justify-center rounded-2xl border border-cyan-400/20 bg-cyan-400/10 shadow-[0_0_24px_rgba(0,190,255,0.08)]"><img src="/logo.png" alt="Win or Win" className="size-[72px] object-contain [filter:hue-rotate(150deg)_saturate(1.25)]" /></div>
            <div><p className="text-[11px] font-bold uppercase tracking-[0.22em] text-cyan-300/80">Workspace financeiro</p><h2 className="mt-1 text-xl font-bold tracking-tight text-slate-100 sm:text-2xl">Gerenciar contas</h2><p className="mt-1 text-sm text-slate-400">Organize suas contas, acompanhe resultados e alterne entre ciclos.</p></div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <label className="flex items-center gap-1 text-sm text-amber-200"><Building2 className="size-4" /><select aria-label="Mesa de futuros" value={mesa} onChange={(e) => escolherMesa(e.target.value as MesaFuturos)} className="rounded-lg border border-amber-800 bg-[#071426] px-2 py-2 text-sm font-semibold text-amber-100">{Object.entries(mesasDisponiveis).map(([k, m]) => <option key={k} value={k}>{m.nome}</option>)}</select></label>
            <label htmlFor="banca-sel" className="sr-only">Banca ativa</label>
            <div className="flex min-w-0 items-center gap-2 rounded-xl border border-cyan-950 bg-[#071426] px-3 py-2.5 sm:min-w-[230px]">
              <Activity className="size-4 shrink-0 text-cyan-300" />
              <select id="banca-sel" value={ativa?.id ?? ""} onChange={(e) => escolherBanca(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-blue-100 outline-none">
                {bancasDaMesa.map((b) => <option key={b.id} value={b.id} className="bg-[#071426]">{b.nome}</option>)}
              </select>
              <span className="shrink-0 rounded-md bg-emerald-400/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-300">Ativa</span>
            </div>
            <Button size="sm" variant="outline" className="h-10 rounded-xl border-cyan-900/80 bg-[#071426] text-blue-100 hover:border-cyan-400 hover:bg-blue-950/60" onClick={() => setPainel(!painel)} aria-expanded={painel}>
              <WalletCards className="size-4" />{painel ? "Fechar gestão" : `Minhas contas · ${bancasDaMesa.length}`}
            </Button>
          </div>
        </div>
      </header>
      <div className="mx-auto w-full max-w-[1600px] px-4 pt-3 sm:px-6 lg:px-20"><Button type="button" variant="outline" onClick={() => setCadastroMesa(v => !v)}><Plus className="size-4" />Cadastrar mesa</Button>{idMesaPersonalizada(mesa) && <Button type="button" variant="outline" disabled={excluindoMesa} className="ml-2 border-rose-800 text-rose-300" onClick={() => void excluirMesa()}><Trash2 className="size-4" />{excluindoMesa ? "Excluindo…" : "Excluir mesa"}</Button>}{erroExcluirMesa && <p role="alert" className="mt-2 text-sm text-rose-300">{erroExcluirMesa}</p>}</div>
      {cadastroMesa && <CadastrarMesa mesas={mesasDisponiveis} referencias={Object.fromEntries(Object.keys(mesasDisponiveis).map(id => [id, referenciaDaMesa(doc, id as MesaFuturos)]))} nomes={Object.values(mesasDisponiveis).map(m => m.nome)} onSave={criarMesa} onClose={() => setCadastroMesa(false)} />}
      {painel && (
        <section className="border-b border-cyan-950/70 bg-[#06101f]/80 px-4 py-5 sm:px-6 lg:px-20">
          <div className="mx-auto max-w-[1600px] space-y-5">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
              <div><p className="text-[11px] font-bold uppercase tracking-[0.2em] text-cyan-300/80">Central de contas</p><h3 className="mt-1 text-lg font-bold text-slate-100">Seu portfólio de bancas</h3><p className="mt-1 max-w-2xl text-sm text-slate-400">Cada banca mantém seu próprio ciclo e histórico. Escolha uma para continuar operando ou crie uma nova.</p></div>
              <div className="flex flex-col gap-2 sm:flex-row">
                
                <form className="flex min-w-0 flex-1 flex-wrap gap-2 sm:min-w-[330px]" onSubmit={(e) => {
                  e.preventDefault();
                  const nomeBanca = nome.trim() || ("");
                  const valorTaxa = taxaAvaliacao.trim() || (mesa === "vest" ? "108.30" : "");
                  if (!nomeBanca || !valorTaxa) return;
                  const valor = Number(valorTaxa.replace(",", "."));
                  if (!Number.isFinite(valor) || valor < 0) return;
                  const b = novaBanca(nomeBanca);
                  
                  b.taxaCompra = valor;
                  b.mesa = mesa;
                  const personalizada = doc.mesasPersonalizadas?.find(m => m.id === mesa) ?? selecionada?.state.assets.ouro.mesaConfig;
                  if (mesa === "vest") prepararMesaVest(b.state);
                  else if (personalizada && (personalizada.id === mesa || (mesa === "e8" && personalizada.nome.trim().toLocaleLowerCase() === "e8 markets"))) {
                    prepararMesaPersonalizada(b.state, personalizada);
                    if (mesa === "e8") for (const key of ["nasdaq", "ouro", "saque2"] as const) {
                      const asset = b.state.assets[key]; asset.mesaFuturos = "e8";
                      const avaliacaoPorMesa = asset.avaliacaoPorMesa ?? {}; const diasAvaliacao = avaliacaoPorMesa[personalizada.id]; if (diasAvaliacao !== undefined) { asset.avaliacaoPorMesa = { ...avaliacaoPorMesa, e8: diasAvaliacao }; delete asset.avaliacaoPorMesa[personalizada.id]; }
                    }
                  }
                  else if (mesa !== "tradefive") selecionarMesaGold(b.state.assets.ouro, mesa);
                  if (mesa !== "tradefive" && !personalizada && mesa !== "vest") selecionarMesaGold(b.state.assets.nasdaq, mesa);
                  else b.state.assets.nasdaq.mesaFuturos = mesa;
                  b.state = aplicarForex(b.state, forexDoDocumento(doc));
                  b.state.assets.nasdaq.params.taxa = valor;
                  b.state.assets.ouro.params.taxa = valor;
                  setNome(""); setTaxaAvaliacao("");
                  // Fechar a gestão para mostrar imediatamente os cards e os menus laterais.
                  setPainel(false);
                  persist({ ...doc, activeId: b.id, activeIdsMesa: { ...doc.activeIdsMesa, [mesa]: b.id }, bancas: [...doc.bancas, b] });
                }}>
                  <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder={"Nome da nova banca"} aria-label="Nome da nova banca" className="h-10 min-w-0 rounded-xl border-cyan-950 bg-[#071426] text-slate-100 placeholder:text-slate-500 focus-visible:ring-cyan-400" maxLength={60} />
                  <Input type="text" inputMode="decimal" value={taxaAvaliacao || (mesa === "vest" ? "108.30" : "")} onChange={(e) => setTaxaAvaliacao(e.target.value)} placeholder={"Taxa de avaliação ($)"} aria-label="Taxa de avaliação em dólares" required className="h-10 min-w-[145px] flex-1 rounded-xl border-cyan-950 bg-[#071426] text-slate-100 placeholder:text-slate-500 focus-visible:ring-cyan-400" />
                  <Button type="submit" className="h-10 shrink-0 rounded-xl bg-cyan-300 font-semibold text-slate-950 hover:bg-cyan-200"><Plus className="size-4" /><span className="hidden sm:inline">Criar banca</span><span className="sm:hidden">Criar</span></Button>
                </form>
                <Button type="button" variant="outline" className="h-10 rounded-xl border-cyan-900/80 bg-[#071426] text-blue-100 hover:border-cyan-400" onClick={exportar}><Download className="size-4" />Exportar CSV</Button>
                <Button type="button" variant="outline" className="h-10 rounded-xl border-cyan-900/80 bg-[#071426] text-blue-100 hover:border-cyan-400" onClick={() => backupFileRef.current?.click()}><Upload className="size-4" />Restaurar backup</Button>
                <input ref={backupFileRef} type="file" accept=".csv,.json,text/csv,application/json" className="hidden" aria-label="Arquivo de backup das bancas" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importarBackup(f, e.currentTarget); }} />
              </div>
            </div>
            {mesa === "topstep" && (
              <section className="rounded-xl border border-cyan-900/70 bg-[#081629] p-3 sm:p-4" aria-label="Vincular contas TopstepX">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-cyan-100">Contas TopstepX detectadas</h4>
                    <p className="mt-1 max-w-2xl text-xs text-slate-400">A extensão identifica automaticamente contas de avaliação e financiadas. A Practice não aparece. Você escolhe a banca e confirma o vínculo; nenhuma ordem é enviada.</p>
                  </div>
                  <Button type="button" size="sm" variant="outline" className="border-cyan-700 text-cyan-100" disabled={consultandoContas} onClick={buscarContasTopstep}>
                    {consultandoContas ? "Consultando extensão..." : "Buscar contas detectadas"}
                  </Button>
                </div>
                {catalogoTopstep && catalogoTopstep.situacao !== "PRONTO" && (
                  <p className="mt-3 rounded-lg border border-amber-900/60 bg-amber-950/20 px-3 py-2 text-xs text-amber-200" role="status">
                    {catalogoTopstep.situacao === "EXTENSAO_INDISPONIVEL" ? "Extensão não encontrada nesta aba. Instale/atualize o pacote DEV v1.15 e recarregue a plataforma." :
                     catalogoTopstep.situacao === "AMBIGUO" ? "Há mais de uma aba TopstepX ou identidades conflitantes. Deixe somente uma aba TopstepX aberta e tente novamente." :
                     catalogoTopstep.situacao === "DESATUALIZADO" ? "As identificações passaram de 2 minutos. Atualize a aba TopstepX e busque novamente." :
                     "Nenhuma conta operacional detectada. Abra a aba autenticada da TopstepX, recarregue-a e busque novamente."}
                  </p>
                )}
                {catalogoTopstep?.situacao === "PRONTO" && (
                  <div className="mt-3 space-y-2">
                    {catalogoTopstep.contas.map((conta) => {
                      const existente = doc.bancas.find((b) => b.contaMesa === conta.id || b.challengeAccount?.account_external_id === conta.id);
                      const livres = bancasDaMesa.filter((b) => !b.contaMesa && !b.challengeAccount?.account_external_id);
                      const escolha = bancaPorConta[conta.id] ?? "";
                      return <div key={conta.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-black/15 p-2 text-xs">
                        <div className="min-w-0 flex-1 text-slate-200"><p className="break-all font-semibold">{conta.nome}</p><p className="mt-0.5 font-mono text-cyan-300">accountId {conta.id}</p></div>
                        {existente ? <span className="rounded-md bg-emerald-500/10 px-2 py-1 text-emerald-300">Vinculada: {existente.nome}</span> : <>
                          <select aria-label={`Banca de destino para ${conta.nome}`} value={escolha} onChange={(e) => setBancaPorConta((atual) => ({ ...atual, [conta.id]: e.target.value }))} className="h-9 max-w-[220px] rounded-md border border-cyan-950 bg-[#071426] px-2 text-slate-100">
                            <option value="">Escolha uma banca livre</option>
                            {livres.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
                          </select>
                          <Button type="button" size="sm" className="bg-cyan-300 text-slate-950 hover:bg-cyan-200" disabled={!escolha} onClick={() => void confirmarVinculoTopstep(conta.id)}>Confirmar vínculo</Button>
                        </>}
                      </div>;
                    })}
                    <p className="text-[11px] text-slate-500">Quando a Topstep emitir outra conta, crie uma nova banca e confirme o novo ID. As bancas antigas e seus históricos permanecem intactos.</p>
                  </div>
                )}
              </section>
            )}
            <nav aria-label="Grupos de contas" className="flex flex-wrap gap-2">
              {Array.from({length: Math.ceil(bancasDaMesa.length / 10)}, (_, i) => <Button key={i} size="sm" variant={grupo === i ? "default" : "outline"} aria-pressed={grupo === i} onClick={() => setGrupos(g => ({...g, [mesa]:i}))}>Grupo {i+1} · {i*10+1}–{Math.min((i+1)*10,bancasDaMesa.length)}</Button>)}
            </nav>
            <p className="text-xs text-slate-400">Ordem de criação · até 10 contas por grupo. Expanda uma linha para editar.</p>
            <div className="space-y-2">
              {bancasDaMesa.slice(grupo * 10, grupo * 10 + 10).map((b, indice) => {
                const r = resumoBanca(b);
                const isActive = b.id === ativa?.id;
                return (
                  <article key={b.id} className={`group relative overflow-hidden rounded-xl border bg-gradient-to-br from-[#0b1b30] via-[#081426] to-[#050c17] p-2.5 sm:p-3 transition-colors ${isActive ? "border-cyan-400/70 shadow-[0_0_26px_rgba(0,190,255,0.09)]" : "border-cyan-950/90 hover:border-cyan-800"}`}>
                    {isActive && <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-cyan-300 via-teal-300 to-emerald-300" />}
                    <details>
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono text-xs text-slate-500">{grupo * 10 + indice + 1}.</span>
                        <strong className="min-w-0 flex-1 break-words text-slate-100">{b.nome}</strong>
                        {isActive && <span className="text-xs text-cyan-300">Selecionada</span>}
                        <span className={r.lucro >= 0 ? "text-emerald-300" : "text-rose-300"}>{fmtSigned(r.lucro)}</span>
                        <span className="text-xs text-slate-400">Detalhes ▾</span>
                      </summary>
                      <Button size="sm" variant="outline" className="mt-3" onClick={() => escolherBanca(b.id)}>Abrir conta</Button>
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                      <div className="rounded-lg border border-white/5 bg-black/15 px-2.5 py-1.5"><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Ciclos</p><p className="text-base font-bold tabular-nums text-slate-100">{r.ciclos}</p></div>
                      <div className="rounded-lg border border-white/5 bg-black/15 px-2.5 py-1.5"><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Resultado</p><p className={`truncate text-base font-bold tabular-nums ${r.lucro >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{fmtSigned(r.lucro)}</p></div>
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-white/5 pt-2 text-[11px]">
                      <div><dt className="text-slate-500">Aprovadas</dt><dd className=" font-semibold text-emerald-300">{r.aprovadas}</dd></div>
                      <div><dt className="text-slate-500">Reprovadas</dt><dd className=" font-semibold text-rose-300">{r.reprovadas}</dd></div>
                      <div><dt className="text-slate-500">Compra da banca</dt><dd className=" font-mono font-semibold text-amber-200">${fmt(b.taxaCompra ?? b.state.assets.ouro.params.taxa)}</dd></div>
                      <div><dt className="text-slate-500">Total gasto</dt><dd className=" font-mono text-slate-200">${fmt(r.totalGasto)}</dd></div>
                      <div><dt className="text-slate-500">Último evento</dt><dd className=" text-slate-300">{r.ultima ? new Date(r.ultima).toLocaleDateString("pt-BR") : "Sem eventos"}</dd></div>
                    </dl>
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/5 pt-2 text-[11px]"><span className="text-slate-400">ID da Conta na Mesa</span><span className="truncate font-mono text-cyan-200" title={b.contaMesa ?? b.challengeAccount?.account_external_id ?? "Não configurada"}>{b.contaMesa ?? b.challengeAccount?.account_external_id ?? "Não configurada"}</span></div>
                    {b.contaMesaNome && <p className="mt-1 truncate text-[10px] text-emerald-300" title={b.contaMesaNome}>{b.contaMesaNome}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-white/5 pt-2">
                      <Button size="sm" variant="ghost" className="h-7 rounded-lg px-1.5 text-[11px] text-cyan-200 hover:bg-cyan-950/60" onClick={() => {
                        const entrada = window.prompt("ID COMPLETO da conta na mesa (não use apenas os 4 últimos dígitos)", b.contaMesa ?? b.challengeAccount?.account_external_id ?? "");
                        if (entrada === null) return;
                        const contaMesa = entrada.trim();
                        if (contaMesa.length > 100 || /[\x00-\x1F\x7F]/.test(contaMesa)) { window.alert("ID inválido (máximo de 100 caracteres, sem controles)."); return; }
                        if (contaMesa && doc.bancas.some((x) => x.id !== b.id && (x.contaMesa === contaMesa || x.challengeAccount?.account_external_id === contaMesa))) { window.alert("Este ID já pertence a outra banca."); return; }
                        if (mesa === "topstep" && !window.confirm("Alterar o ID manualmente não comprova identidade TopstepX. Confirma esta alteração? O histórico permanecerá na banca.")) return;
                        persist({ ...doc, bancas: doc.bancas.map((x) => x.id === b.id ? { ...x, contaMesa: contaMesa || undefined, contaMesaNome: undefined, ...(x.challengeAccount && contaMesa ? { challengeAccount: { ...x.challengeAccount, account_external_id: contaMesa } } : {}) } : x) });
                      }}><Pencil className="size-3.5" />ID da conta</Button>
                      <Button size="sm" variant="ghost" className="h-7 rounded-lg px-1.5 text-[11px] text-slate-300 hover:bg-cyan-950/60 hover:text-cyan-200" onClick={() => {
                        const n = window.prompt("Novo nome da banca", b.nome)?.trim();
                        if (n) persist({ ...doc, bancas: doc.bancas.map((x) => (x.id === b.id ? { ...x, nome: n.slice(0, 60) } : x)) });
                      }}><Pencil className="size-3.5" />Renomear</Button>
                      <Button size="sm" variant="ghost" className="h-7 rounded-lg px-1.5 text-[11px] text-amber-200 hover:bg-amber-950/40 hover:text-amber-100" onClick={() => {
                        const anterior = b.taxaCompra ?? b.state.assets.ouro.params.taxa;
                        const entrada = window.prompt("Valor real pago nesta banca ($)", String(anterior));
                        if (entrada === null) return;
                        const valor = Number(entrada.trim().replace(",", "."));
                        if (!Number.isFinite(valor) || valor < 0) { window.alert("Informe um valor válido."); return; }
                        const bancas = doc.bancas.map((x) => {
                          if (x.id !== b.id) return x;
                          const state = structuredClone(x.state);
                          state.assets.nasdaq.params.taxa = valor;
                          state.assets.ouro.params.taxa = valor;
                          return { ...x, taxaCompra: valor, state };
                        });
                        persist({ ...doc, bancas });
                      }}><Pencil className="size-3.5" />Corrigir valor pago</Button>
                      <Button size="sm" variant="ghost" className="h-7 rounded-lg px-1.5 text-[11px] text-cyan-200" disabled={!b.state.log.length} onClick={() => setRevisao(structuredClone(b))}><Pencil className="size-3.5" />Revisar operações</Button>
                      {doc.bancas.length > 1 && (
                        <Button size="sm" variant="ghost" className="h-7 rounded-lg px-1.5 text-[11px] text-rose-300 hover:bg-rose-950/40 hover:text-rose-200" onClick={() => {
                          if (!window.confirm(`Excluir a banca "${b.nome}" e todo o histórico dela?`)) return;
                          const rest = doc.bancas.filter((x) => x.id !== b.id);
                          // Fechar a gestão para manter os controles laterais visíveis após excluir.
                          setPainel(false);
                          persist({ ...doc, bancas: rest, activeId: isActive ? rest.find((x) => (x.mesa ?? "tradefive") === mesa)?.id ?? "" : doc.activeId, activeIdsMesa: { ...doc.activeIdsMesa, [mesa]: isActive ? rest.find((x) => (x.mesa ?? "tradefive") === mesa)?.id ?? "" : doc.activeIdsMesa?.[mesa] } });
                        }}><Trash2 className="size-3.5" />Excluir</Button>
                      )}
                    </div>
                    </details>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {carteiraAberta && <CarteiraPessoal value={normalizarCarteira(doc.carteira)} bancas={doc.bancas} mesas={mesasDisponiveis} onSave={salvarCarteira} onClose={() => setCarteiraAberta(false)} onBackup={baixarBackup} saldoForex={forexDoDocumento(doc).forexSaldoReal ?? 0} />}
      {!ativa && <Button variant="outline" className="mx-auto mt-4" onClick={() => setCarteiraAberta(true)}>Carteira pessoal</Button>}
      {revisao && <RevisarBanca banca={revisao} onClose={() => setRevisao(null)} onSave={salvarRevisao} />}
      {ativa ? <Platform onOpenCarteira={() => setCarteiraAberta(true)} {...(onPublishOfficial ? { onPublishOfficial } : {})} {...(onSignOut ? { onSignOut } : {})} mesasDisponiveis={mesasDisponiveis} key={`${ativa.id}-${revisionKey}`} load={loadActive} save={saveActive} isAdmin={isAdmin} officialAcceptedAt={ativa.officialAcceptedAt ?? null} allBancas={bancasDaMesa} bancasGlobais={doc.bancas} bancaAtivaId={ativa.id} contaMesa={ativa.contaMesa ?? ativa.challengeAccount?.account_external_id} podeDesfazerForex={podeDesfazerForex} mesaAtiva={mesa} onMesaChange={escolherMesa} /> : <section className="mx-auto my-10 max-w-lg rounded-xl border border-amber-800/60 bg-[#081321] p-5 text-center text-slate-200"><h3 className="font-bold">Nenhuma banca cadastrada na {(mesasDisponiveis[mesa]?.nome ?? "Mesa personalizada")}</h3><p className="mt-2 text-sm text-slate-400">As bancas das outras mesas permanecem preservadas. Crie uma banca nesta mesa para começar.</p><Button type="button" className="mt-3" onClick={() => setPainel(true)}>Cadastrar banca</Button></section>}
    </div>
  );
}
