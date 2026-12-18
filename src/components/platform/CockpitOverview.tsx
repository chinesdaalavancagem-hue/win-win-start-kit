import { useEffect, useState } from "react";
import type { Asset, AssetKey } from "@/lib/platform/engine";

export function CockpitOverview({ asset, assetKey, canEdit, onSpreadChange, onAdjustAll, bonusSomenteFinanciada, onBonusSomenteFinanciadaChange }: {
  asset: Asset;
  assetKey: AssetKey;
  canEdit: boolean;
  onSpreadChange: (pontos: number) => void;
  onAdjustAll: (alvo: number) => string | null;
  bonusSomenteFinanciada: boolean;
  onBonusSomenteFinanciadaChange: (enabled: boolean) => void;
}) {
  const [message, setMessage] = useState("");
  const [alvoDraft, setAlvoDraft] = useState(String(asset.params.lucroDesejado));
  useEffect(() => { setAlvoDraft(String(asset.params.lucroDesejado)); }, [asset.params.lucroDesejado, assetKey]);

  return (
    <div className="mb-5 space-y-4" aria-label="Cockpit de operações">
      <section className="rounded-xl border border-cyan-600/45 bg-[#091a2c] p-3 sm:p-4" aria-label="Ajuste automático do hedge por spread">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h3 className="text-sm font-bold text-cyan-100">Ajustar todos os lotes CFD</h3><p className="mt-1 text-xs text-slate-400">Configure o spread efetivo; calcule os lotes para atingir o lucro por reprovação, incluindo a taxa da mesa e os custos anteriores.</p></div>
          <span className="rounded-lg border border-amber-700/40 px-2 py-1 text-[10px] text-amber-200">Simulação · não executa ordens</span>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-cyan-900/70 bg-[#061321]/70 px-3 py-2">\n          <span className="text-xs text-slate-300">Preservar bônus durante a avaliação</span>\n          <button type="button" aria-pressed={bonusSomenteFinanciada} disabled={!canEdit} onClick={() => onBonusSomenteFinanciadaChange(!bonusSomenteFinanciada)} className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${bonusSomenteFinanciada ? "border-emerald-500/60 bg-emerald-950/60 text-emerald-200" : "border-slate-600 bg-slate-900 text-slate-300"}`}>{bonusSomenteFinanciada ? "Ativado" : "Desativado"}</button>\n        </div>\n        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_auto] xl:items-end">
          <div className="text-xs text-slate-300">Corretora CFD
            <div aria-label="Corretora CFD" className="mt-1.5 block w-full rounded-lg border border-[#214766] bg-[#061321] px-3 py-2.5 text-sm text-slate-100">Corretora CFD</div>
          </div>
          <label className="text-xs text-slate-300">Spread efetivo (pontos do ativo)
            <input key={`${assetKey}-${asset.params.spreadPontosCfd ?? 0}`} aria-label="Spread efetivo em pontos do ativo" disabled={!canEdit} type="number" min="0" step="0.01" defaultValue={asset.params.spreadPontosCfd ?? 0} onBlur={e => { const valor = Number(e.currentTarget.value); if (Number.isFinite(valor) && valor >= 0) onSpreadChange(valor); else e.currentTarget.value = String(asset.params.spreadPontosCfd ?? 0); }} className="mt-1.5 block w-full rounded-lg border border-[#214766] bg-[#061321] px-3 py-2.5 font-mono text-sm text-slate-100 disabled:opacity-50"/>
          </label>
          <label className="text-xs text-slate-300">Lucro por reprovação (US$)
            <input aria-label="Lucro desejado por reprovação" disabled={!canEdit} type="text" inputMode="decimal" value={alvoDraft} onChange={e => setAlvoDraft(e.target.value)} className="mt-1.5 block w-full rounded-lg border border-[#214766] bg-[#061321] px-3 py-2.5 font-mono text-sm text-slate-100 disabled:opacity-50" />
          </label>
          <button type="button" disabled={!canEdit} onClick={() => { const valor = Number(alvoDraft.trim().replace(",", ".")); if (!alvoDraft.trim() || !Number.isFinite(valor) || valor < 0) { setMessage("Informe um lucro válido antes de ajustar."); return; } const erro = onAdjustAll(valor); setMessage(erro ?? "Lotes dos dias futuros recalculados; confira margem e projeções antes de operar."); }} className="rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-400 px-4 py-2.5 text-sm font-extrabold text-[#061625] hover:brightness-110 disabled:opacity-40">Ajustar todos os lotes</button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">Informe o spread total estimado de entrada e saída na mesma unidade dos pontos usados para o CFD. A identificação da corretora é genérica, sem cotação automática. O ajuste preserva os dias concluídos, arredonda o lote para cima em 0,01 e não garante execução ou PnL exatos. Confirme especificação do símbolo, volume mínimo, step e margem na corretora.</p>
        {message && <p role="status" className="mt-2 text-xs font-semibold text-cyan-300">{message}</p>}
      </section>





    </div>
  );
}

function Metric({ label, value, icon: Icon, color = "text-slate-100" }: { label: string; value: string; icon: typeof Target; color?: string }) {
  return <div className="min-w-0 rounded-xl border border-[#21415e] bg-[#0b1b2d] p-3"><p className="flex items-center gap-2 text-[11px] text-slate-300"><Icon className="size-4 shrink-0 text-sky-300" />{label}</p><p className={`mt-2 break-words font-mono text-lg font-bold ${color}`}>{value}</p></div>;
}

function MatrixInput({ label, value, disabled, onChange, icon: Icon }: { label: string; value: number; disabled: boolean; onChange: (raw: string) => void; icon: typeof Target }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  return <label className="min-w-0 rounded-xl border border-[#21415e] bg-[#0b1b2d] p-3"><span className="flex items-center gap-2 text-[11px] text-slate-300"><Icon className="size-4 shrink-0 text-sky-300" />{label}</span><input type="text" inputMode="decimal" aria-label={label} value={text} disabled={disabled} onChange={e => { const raw = e.target.value; setText(raw); if (raw.trim()) onChange(raw); }} onBlur={() => setText(String(value))} className="mt-1.5 w-full min-w-0 rounded-md border border-transparent bg-[#081827] px-1 py-1 font-mono text-lg font-bold text-cyan-300 outline-none focus:border-cyan-400 disabled:opacity-65" /></label>;
}
