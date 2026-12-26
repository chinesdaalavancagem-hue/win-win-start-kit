import { useMemo, useState } from 'react';
import { parseValorFinanceiro } from '@/lib/platform/engine';
import { calcularCfd, type AtivoCfd, precosFuturos, TICKS_FUTUROS } from '@/lib/platform/simulacao-futuros';

const VALOR_TICK_POR_CONTRATO = { MGC: 1, MNQ: 0.5 } as const;
const campo = 'mt-1 w-full rounded-lg border border-cyan-900 bg-[#091a20] p-3 text-slate-100';
const formatar = (v: number) => v.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const numero = (v: string) => parseValorFinanceiro(v);

export function SimulacaoFuturos({ spreadGold, spreadNasdaq }: { spreadGold: number; spreadNasdaq: number }) {
  const [modalidade, setModalidade] = useState<'futuros' | 'forex'>('futuros');
  const [ativo, setAtivo] = useState<keyof typeof TICKS_FUTUROS>('MGC');
  const [lado, setLado] = useState('compra');
  const [entrada, setEntrada] = useState('');
  const [alvo, setAlvo] = useState('');
  const [stop, setStop] = useState('');
  const [quantidade, setQuantidade] = useState('1');
  const [modo, setModo] = useState<'ticks' | 'valor'>('ticks');
  const [alvoFinanceiro, setAlvoFinanceiro] = useState('');
  const [stopFinanceiro, setStopFinanceiro] = useState('');
  const [ativoCfd, setAtivoCfd] = useState<AtivoCfd>('XAUUSD');
  const [direcaoCfd, setDirecaoCfd] = useState<'compra' | 'venda'>('compra');
  const [entradaCfd, setEntradaCfd] = useState('4000');
  const [alvoCfd, setAlvoCfd] = useState('4010');
  const [stopCfd, setStopCfd] = useState('3990');
  const [lotesCfd, setLotesCfd] = useState('0.10');
  const [saldoProprio, setSaldoProprio] = useState('');
  const [bonus, setBonus] = useState('');
  const [alavancagem, setAlavancagem] = useState('500');
  const [stopoutPct, setStopoutPct] = useState('50');

  const e = numero(entrada), a = numero(alvo), s = numero(stop), qtd = numero(quantidade);
  const ganhoDesejado = numero(alvoFinanceiro), perdaDesejada = numero(stopFinanceiro);
  const valorTick = VALOR_TICK_POR_CONTRATO[ativo];
  const quantidadeValida = qtd !== null && Number.isInteger(qtd) && qtd > 0;
  const ticksAlvo = modo === 'ticks' ? a : ganhoDesejado !== null && quantidadeValida ? Math.round(ganhoDesejado / (valorTick * qtd)) : null;
  const ticksStop = modo === 'ticks' ? s : perdaDesejada !== null && quantidadeValida ? Math.round(perdaDesejada / (valorTick * qtd)) : null;
  const resultado = useMemo(() => {
    if (e === null || !quantidadeValida || (ticksAlvo === null && ticksStop === null)) return null;
    return precosFuturos(e, ticksAlvo ?? 0, ticksStop ?? 0, TICKS_FUTUROS[ativo], lado === 'compra');
  }, [e, quantidadeValida, ticksAlvo, ticksStop, ativo, lado]);
  const resultadoCfd = useMemo(() => {
    const values = [numero(entradaCfd), numero(alvoCfd), numero(stopCfd), numero(lotesCfd), (ativoCfd === 'XAUUSD' ? spreadGold : spreadNasdaq), numero(saldoProprio), numero(bonus), numero(alavancagem), numero(stopoutPct)];
    const [price, target, loss, lots, spread, own, credit, leverage, stopout] = values;
    if (price == null || target == null || loss == null || lots == null || spread == null
      || own == null || credit == null || leverage == null || stopout == null) return null;
    return calcularCfd({ativo:ativoCfd,direcao:direcaoCfd,entrada:price,lotes:lots,alvo:target,stop:loss,spread,saldoProprio:own,bonus:credit,alavancagem:leverage,stopoutPct:stopout});
  }, [ativoCfd,direcaoCfd,entradaCfd,alvoCfd,stopCfd,lotesCfd,spreadGold,spreadNasdaq,saldoProprio,bonus,alavancagem,stopoutPct]);

  const dinheiro = (ticks: number | null) => ticks === null ? null : ticks * valorTick * (qtd ?? 0);
  const botaoModo = (valor: 'ticks' | 'valor', texto: string) => <button type="button" aria-pressed={modo === valor} onClick={() => setModo(valor)} className={`rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${modo === valor ? 'border-cyan-400 bg-cyan-950 text-cyan-200' : 'border-slate-700 bg-[#091525] text-slate-300'}`}>{texto}</button>;
  const campoCfd = (label: string, value: string, onChange: (v: string) => void, placeholder = '0') => <label>{label}<input className={campo} inputMode="decimal" placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} /></label>;

  return <section className="rounded-2xl border border-cyan-900 bg-[#071426] p-4 sm:p-6" aria-label="Simulação de operações">
    <h2 className="text-xl font-bold text-cyan-300">Simulação</h2>
    <div className="mt-4 flex flex-wrap gap-2" aria-label="Modalidade">
      <button type="button" aria-pressed={modalidade === 'futuros'} onClick={() => setModalidade('futuros')} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${modalidade === 'futuros' ? 'border-cyan-400 bg-cyan-950 text-cyan-200' : 'border-slate-700 text-slate-300'}`}>Futuros</button>
      <button type="button" aria-pressed={modalidade === 'forex'} onClick={() => setModalidade('forex')} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${modalidade === 'forex' ? 'border-cyan-400 bg-cyan-950 text-cyan-200' : 'border-slate-700 text-slate-300'}`}>Forex / CFD</button>
    </div>
    {modalidade === 'futuros' ? <>
      <p className="mt-2 text-sm text-slate-300">Calcule preço de alvo e stop e veja o resultado financeiro conforme a quantidade de micros contratos. Não envia ordens nem altera seus cards.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label>Contrato<select className={campo} value={ativo} onChange={e => setAtivo(e.target.value as keyof typeof TICKS_FUTUROS)}><option value="MGC">MGC</option><option value="MNQ">MNQ</option></select></label>
        <label>Direção<select className={campo} value={lado} onChange={e => setLado(e.target.value)}><option value="compra">Compra</option><option value="venda">Venda</option></select></label>
        <label>Preço de entrada<input className={campo} inputMode="decimal" placeholder="Ex.: 3991,5" value={entrada} onChange={e => setEntrada(e.target.value)} /></label>
        <label>Quantidade de micros contratos<input className={campo} type="number" min="1" step="1" inputMode="numeric" value={quantidade} onChange={e => setQuantidade(e.target.value)} /></label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2" aria-label="Modo de cálculo">{botaoModo('ticks', 'Informar ticks')}{botaoModo('valor', 'Informar valor em US$')}</div>
      {modo === 'ticks' ? <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <label>Alvo em ticks<input className={campo} inputMode="numeric" placeholder="Ex.: 122" value={alvo} onChange={e => setAlvo(e.target.value)} /></label>
        <label>Stop em ticks<input className={campo} inputMode="numeric" placeholder="Ex.: 100" value={stop} onChange={e => setStop(e.target.value)} /></label>
      </div> : <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <label>Quanto deseja ganhar? (US$)<input className={campo} inputMode="decimal" placeholder="Ex.: 300" value={alvoFinanceiro} onChange={e => setAlvoFinanceiro(e.target.value)} /></label>
        <label>Quanto aceita perder? (US$)<input className={campo} inputMode="decimal" placeholder="Ex.: 200" value={stopFinanceiro} onChange={e => setStopFinanceiro(e.target.value)} /></label>
      </div>}
      <p className="mt-3 text-xs text-slate-400">1 tick = {TICKS_FUTUROS[ativo].toLocaleString('pt-BR')} ponto · valor por tick/contrato: US$ {formatar(valorTick)} · use ticks inteiros.</p>
      {resultado ? <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-live="polite">
        {ticksAlvo !== null && <div className="rounded-xl border border-emerald-700 p-4 text-emerald-300"><span>Preço do alvo</span><strong className="block text-2xl">{formatar(resultado.alvo)}</strong><p className="mt-1 text-xs">{ticksAlvo} ticks · ganho estimado: <strong>US$ {formatar(dinheiro(ticksAlvo) ?? 0)}</strong></p></div>}
        {ticksStop !== null && <div className="rounded-xl border border-rose-700 p-4 text-rose-300"><span>Preço do stop</span><strong className="block text-2xl">{formatar(resultado.stop)}</strong><p className="mt-1 text-xs">{ticksStop} ticks · perda estimada: <strong>US$ {formatar(dinheiro(ticksStop) ?? 0)}</strong></p></div>}
      </div> : <p className="mt-4 text-sm text-amber-200">Informe uma entrada válida, quantidade inteira de micros contratos e o alvo ou stop para calcular.</p>}
      <p className="mt-3 text-xs text-slate-400">Valores brutos, sem taxas, comissões ou slippage. Preços calculados, sem cotação ao vivo.</p>
    </> : <>
      <p className="mt-2 text-sm text-slate-300">Informe o lote, o capital próprio, o bônus, a alavancagem e o nível de Stop Out. O spread é carregado automaticamente do card inicial do ativo selecionado. Os preços são apenas referências para estimar a margem e o preço aproximado do encerramento; você pode editá-los.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label>Ativo<select className={campo} value={ativoCfd} onChange={e => { const next = e.target.value as AtivoCfd; setAtivoCfd(next); const base = next === 'XAUUSD' ? 4000 : 20000; setEntradaCfd(String(base)); setAlvoCfd(String(base + 10)); setStopCfd(String(base - 10)); }}><option value="XAUUSD">XAUUSD · Ouro</option><option value="NASDAQ">Nasdaq CFD</option></select></label>
        <label>Direção<select className={campo} value={direcaoCfd} onChange={e => setDirecaoCfd(e.target.value as 'compra' | 'venda')}><option value="compra">Compra</option><option value="venda">Venda</option></select></label>
        {campoCfd('Preço de entrada',entradaCfd,setEntradaCfd,'Ex.: 4200,00')}
        {campoCfd('Quantidade de lotes',lotesCfd,setLotesCfd,'Ex.: 0,10')}
        {campoCfd('Preço do Take Profit',alvoCfd,setAlvoCfd)}
        {campoCfd('Preço do Stop Loss',stopCfd,setStopCfd)}
        {campoCfd('Saldo próprio (US$)',saldoProprio,setSaldoProprio)}
        {campoCfd('Bônus (US$)',bonus,setBonus)}
        {campoCfd('Alavancagem (1:X)',alavancagem,setAlavancagem,'Ex.: 500')}
        {campoCfd('Stop Out da corretora (%)',stopoutPct,setStopoutPct,'Ex.: 50')}
      </div>
      {resultadoCfd ? <div className="mt-4 space-y-3" aria-live="polite">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-cyan-900 bg-[#091a20] p-3"><span className="text-xs text-slate-400">Capital operacional</span><strong className="mt-1 block text-lg text-cyan-200">US$ {formatar(resultadoCfd.capitalOperacional)}</strong><span className="text-[11px] text-slate-500">Saldo próprio + bônus</span></div>
          <div className="rounded-xl border border-cyan-900 bg-[#091a20] p-3"><span className="text-xs text-slate-400">Margem necessária</span><strong className="mt-1 block text-lg text-cyan-200">US$ {formatar(resultadoCfd.margem)}</strong></div>
          <div className="rounded-xl border border-emerald-800 bg-[#091a20] p-3"><span className="text-xs text-slate-400">Lucro líquido no alvo</span><strong className="mt-1 block text-lg text-emerald-300">US$ {formatar(resultadoCfd.ganhoAlvo)}</strong></div>
          <div className="rounded-xl border border-rose-800 bg-[#091a20] p-3"><span className="text-xs text-slate-400">Prejuízo líquido no stop</span><strong className="mt-1 block text-lg text-rose-300">US$ {formatar(resultadoCfd.perdaStop)}</strong></div>
        </div>
        <div className="rounded-xl border border-amber-700 bg-[#171a1b] p-4 text-amber-200">
          <span className="text-sm">Perda estimada até o Stop Out</span>
          <strong className="mt-1 block text-3xl">US$ {formatar(resultadoCfd.prejuizoStopOut)}</strong>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <span>Patrimônio no Stop Out: <strong>US$ {formatar(resultadoCfd.margem * numero(stopoutPct)! / 100)}</strong></span>
            <span>Preço aproximado do Stop Out: <strong>{resultadoCfd.precoStopOut === null ? 'Não alcançável acima de zero' : formatar(resultadoCfd.precoStopOut)}</strong></span>
          </div>
          <p className="mt-2 text-xs text-amber-100/80">Direção: {direcaoCfd} · {formatar(resultadoCfd.valorPorPonto)} US$ por ponto de variação.</p>
        </div>
        {resultadoCfd.margemLivre < 0 && <p className="text-sm text-amber-200">A margem necessária supera o capital operacional informado; a conta começaria abaixo do nível de margem exigido.</p>}
      </div> : <p className="mt-4 text-sm text-amber-200">Informe lotes, saldo próprio e bônus válidos para calcular. O capital operacional precisa ser maior que zero.</p>}
      <p className="mt-3 text-xs leading-relaxed text-slate-400">Premissas: XAUUSD = 100 oz por lote e Nasdaq CFD = US$ 1 por ponto/lote. Spread obtido automaticamente dos parâmetros do card inicial do ativo (Gold ou Nasdaq), aplicado uma vez por lote à operação: reduz o ganho, aumenta o prejuízo e aproxima o preço estimado de Stop Out. Margem estimada pelo preço de referência × tamanho do contrato × lotes ÷ alavancagem. O bônus entra integralmente no patrimônio. A perda até o Stop Out é calculada até o patrimônio atingir o percentual informado sobre a margem. Não inclui comissão, swap, slippage, conversão cambial nem regras especiais da corretora; confirme a especificação e a fórmula de margem no MT5.</p>
    </>}
  </section>;
}
