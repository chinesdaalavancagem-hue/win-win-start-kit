import '@testing-library/jest-dom/vitest';
import {render as renderView,screen,fireEvent,waitFor} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import { createRouter, createRootRoute, RouterContextProvider } from '@tanstack/react-router';
import type { ReactElement } from 'react';
const testRouter = createRouter({ routeTree: createRootRoute() });
const render = (node: ReactElement) => renderView(<RouterContextProvider router={testRouter}>{node}</RouterContextProvider>);
import {Bancas} from '../components/platform/Bancas';
import {Platform} from '../components/platform/Platform';
import {definirParametroVest, margemVest, alavancagemVest, exposicaoVestUsd, normalizeState, defaultState, prepararMesaVest, limitesVest, computeAssetCalcs, taxasMesaDia, projetarPrimeiroPayout, simularSaque2, adicionarDiaGold, handleProfit, undoLast} from '../lib/platform/engine';
import {novaBanca,parseBancas,referenciaDaMesa} from '../lib/platform/bancas';
import {buildOfficialParams,isOfficialParams,applyOfficialParams} from '../lib/platform/official-params';
vi.mock('@/integrations/supabase/client',()=>({supabase:{auth:{getSession:vi.fn(async()=>({data:{session:null}}))}}}));
vi.mock('@/lib/auditoria-registro',()=>({registrarAuditoria:vi.fn(async()=>{})}));
const setup=()=>{const s=defaultState();prepararMesaVest(s);return s;};
it('GC-PERP deriva exposição dos movimentos favorável e contrário',()=>{
 const s=setup(),a=s.assets.ouro,d=a.days[0]!;
 a.params.vestPrecoIndice=3631.6;d.meta=2500;d.mll=1500;d.vestVariacaoFavoravelPontos=25;d.vestVariacaoContrariaPontos=15;
 expect(exposicaoVestUsd(a,d)).toBe(363160);
 expect(margemVest(a,'ouro',exposicaoVestUsd(a,d))).toBeCloseTo(14526.4);
 const c=computeAssetCalcs(a,'ouro')[0]!;expect(c.pontos).toBeCloseTo(25);expect(c.pontosReprova).toBeCloseTo(15,0);
});
it('GC-PERP usa a variação contrária informada sem ultrapassar o loss limit',()=>{
 const s=setup(),a=s.assets.ouro,d=a.days[0]!;
 a.params.vestPrecoIndice=3631.6;d.meta=2500;d.mll=1500;
 d.vestVariacaoFavoravelPontos=25;d.vestVariacaoContrariaPontos=10;
 expect(computeAssetCalcs(a,'ouro')[0]!.pontosReprova).toBe(10);
 d.vestVariacaoContrariaPontos=20;
 expect(computeAssetCalcs(a,'ouro')[0]!.pontosReprova).toBeLessThan(15);
});
it('GC-PERP calcula a exposição USD em vez de unidades fixas',()=>{
 const s=setup(),a=s.assets.ouro,c=computeAssetCalcs(a,'ouro')[0]!;
 expect(a.params.taxa).toBe(108.3);expect(a.params.mnq).toBe(1);
  expect(c.pontos).toBe(0);expect(c.ticksReprova).toBeUndefined();
  a.params.vestPrecoIndice=4000;a.days[0]!.vestExposicaoUsd=40000;
  const novo=computeAssetCalcs(a,'ouro')[0]!;expect(novo.pontos).toBe(200);expect(novo.pontosReprova).toBeCloseTo(59.8);expect(novo.reprova).toBeCloseTo(239.2);expect(novo.passa).toBe(-800);expect(taxasMesaDia(a,a.days[0]!)).toBe(2);
});
it("lucro líquido do CFD responde ao lote quando a cotação é válida", () => {
 const s=setup(),a=s.assets.ouro,d=a.days[0]!;
 a.params.vestPrecoIndice=4000;d.vestExposicaoUsd=10000;d.meta=500;
 d.lotes=0.10;const primeiro=computeAssetCalcs(a,"ouro")[0]!;
 d.lotes=0.20;const segundo=computeAssetCalcs(a,"ouro")[0]!;
 expect(segundo.reprova).toBeCloseTo(primeiro.reprova*2);
 expect(segundo.liquidoSeReprovar-primeiro.liquidoSeReprovar).toBeCloseTo(primeiro.reprova);
 expect(segundo.liquidoSeReprovar).toBeGreaterThan(primeiro.liquidoSeReprovar);
});
it('custos reduzem meta líquida e distância ao piso, sem mudar registros efetivos',()=>{
 const s=setup(),a=s.assets.ouro;a.params.vestPrecoIndice=4000;a.days[0]!.vestExposicaoUsd=40000;
 const c=computeAssetCalcs(a,'ouro')[0]!;
 expect(c.pontosReprova).toBeCloseTo(59.8);
 expect(projetarPrimeiroPayout(a,'ouro')).toEqual({lucro:200,bruto:200,liquido:180});
 a.attempt.resultadosMesaEod={'1':150};
 expect(projetarPrimeiroPayout(a,'ouro').liquido).toBe(135);
});
it('piso estático acompanha resultados, reinicia a financiada e conserva 600 após saque integral',()=>{
 const s=setup(),a=s.assets.ouro;
 adicionarDiaGold(a,'avaliacao');a.attempt.resultadosMesaEod={'0':300,'2':-100};
 expect(limitesVest(a,'ouro',1)).toEqual({saldo:10300,piso:9400,distancia:900});
 expect(limitesVest(a,'ouro',2)).toEqual({saldo:10000,piso:9400,distancia:600});
 adicionarDiaGold(a,'financiada');
 expect(limitesVest(a,'ouro',3)).toEqual({saldo:9900,piso:9400,distancia:500});
 const r=simularSaque2(s);expect(r.retirada).toBe(100);expect(r.saldoMesaInicial).toBe(0);
 expect(r.limites).toEqual([600]);expect(r.saque2Bruto).toBe(200);expect(r.saque2Liquido).toBe(180);
});
it('novas contas persistem; arquivos antigos e outras mesas não são reinterpretados',()=>{
 const s=setup(),v={...novaBanca('Vest',s),mesa:'vest' as const,taxaCompra:108.3};
 const top={...novaBanca('Topstep'),mesa:'topstep' as const,taxaCompra:96};
 const old={...novaBanca('Vest antiga'),mesa:'vest'};
 const doc=parseBancas(JSON.stringify({bancasVersion:1,bancas:[top,old,v],mesaAtiva:'vest',activeId:v.id,activeIdsMesa:{vest:v.id}}));
 expect(doc.bancas.map(b=>b.id)).toContain(v.id);expect(doc.contasArquivadas).toEqual([old]);
 expect(doc.bancas.find(b=>b.id===top.id)?.taxaCompra).toBe(96);
 expect(doc.mesaAtiva).toBe('vest');expect(doc.activeIdsMesa?.vest).toBe(v.id);
 expect(referenciaDaMesa(doc,'vest').assets.ouro.days).toEqual(s.assets.ouro.days);
 expect(parseBancas(JSON.stringify(doc)).contasArquivadas).toHaveLength(1);
});
it('publica e aplica parâmetros Vest sem substituir custo de compra ou histórico',()=>{
 const s=setup();s.assets.ouro.params.comissaoPorContrato=.25;
 const payload=buildOfficialParams(s,undefined,'vest');expect(isOfficialParams(payload)).toBe(true);
 const target=setup();target.assets.ouro.params.taxa=99;const log=structuredClone(target.log);
 applyOfficialParams(target,payload);
 expect(target.assets.ouro.params.taxa).toBe(99);expect(target.assets.ouro.params.comissaoPorContrato).toBe(.25);
 expect(target.log).toEqual(log);expect(target.assets.ouro.vestVersion).toBe(1);
});
it('registrar e desfazer ciclo mantém o split Vest e o histórico reversível',()=>{
 const s=setup();handleProfit(s,'ouro',-800);expect(s.assets.ouro.attempt.currentDayIndex).toBe(1);
 handleProfit(s,'ouro',-80);expect(s.log.at(-1)?.saque).toBe(180);
 undoLast(s);expect(s.log).toHaveLength(1);expect(s.assets.ouro.attempt.currentDayIndex).toBe(1);
});
it('MGC define exposição USD e a calculadora deriva as duas variações',()=>{
 const s=setup(),a=s.assets.ouro,d=a.days[0]!;
 a.params.vestPrecoIndice=3631.6;d.meta=2500;d.mll=1500;d.vestMgcContratos=4;
 expect(exposicaoVestUsd(a,d)).toBe(145264);
 const c=computeAssetCalcs(a,'ouro')[0]!;
 expect(c.pontos).toBeCloseTo(62.5);
 expect(c.pontosReprova).toBeCloseTo((1500-taxasMesaDia(a,d))/40);
});
it('card Vest recebe quantidade MGC e mostra variações calculadas',async()=>{
 const s=setup();s.assets.ouro.params.vestPrecoIndice=3631.6;
 render(<Platform load={async()=>JSON.stringify(s)} save={async()=>true} isAdmin officialAcceptedAt={null} mesaAtiva="vest"/>);
 expect((await screen.findAllByLabelText('Quantidade de MGC (equivalente)'))[0]).toHaveValue('0');
 expect(screen.queryByLabelText('Variação favorável (pontos)')).toBeNull();
 fireEvent.change(screen.getAllByLabelText('Quantidade de MGC (equivalente)')[0]!,{target:{value:'4'}});
 expect(await screen.findAllByText(/US\$ 145\.264/)).not.toHaveLength(0);
 expect(screen.getAllByText(/50 pontos/).length).toBeGreaterThan(0);
 expect(screen.getAllByLabelText('Meta bruta $')[0]).toHaveValue('2000');
 fireEvent.click(screen.getByRole('button',{name:'Meta geral',hidden:true}));
 expect(screen.getByText('Lucro disponível · 100%')).toBeInTheDocument();
 expect(screen.getAllByText(/Taxa taker GC-PERP estimada automaticamente/).length).toBeGreaterThan(0);
});
it('cria conta Vest pela interface com preço padrão e reabre o documento',async()=>{
 const old={...novaBanca('Topstep existente'),mesa:'topstep'};
 const doc={bancasVersion:1,bancas:[old],activeId:'',mesaAtiva:'vest'};
 const save=vi.fn(async(_raw:string)=>true);
 render(<Bancas load={async()=>JSON.stringify(doc)} save={save} isAdmin/>);
 fireEvent.click(await screen.findByRole('button',{name:'Cadastrar banca'}));
 fireEvent.change(screen.getByLabelText('Nome da nova banca'),{target:{value:'Minha Vest 10K'}});
 expect(screen.getByLabelText('Taxa de avaliação em dólares')).toHaveValue('108.30');
 fireEvent.click(screen.getByRole('button',{name:/Criar banca/}));
 await waitFor(()=>expect(save).toHaveBeenCalled());
 const reloaded=parseBancas(save.mock.calls.at(-1)![0]);
 expect(reloaded.bancas).toHaveLength(2);
 const created=reloaded.bancas.find(b=>b.mesa==='vest')!;
 expect(created.taxaCompra).toBe(108.3);expect(created.state.assets.ouro.params.mnq).toBe(1);
 expect(created.state.assets.ouro.days[0]!.meta).toBe(2000);
 expect(created.state.assets.ouro.params.mll).toBe(600);
 expect(reloaded.bancas[0]!.state.log).toEqual(old.state.log);
});

it('alavancagem Vest muda só margem, persiste e acompanha Saque 2',()=>{
 const s=setup(),a=s.assets.ouro;
 const antes=computeAssetCalcs(a,'ouro'),fx=a.params.marginPerLot;
 expect(margemVest(a,'ouro',10000)).toBe(400);
 definirParametroVest(s,'ouro','vestPrecoIndice',4100);
 expect(margemVest(a,'ouro',10000)).toBe(400);
 definirParametroVest(s,'saque2','vestAlavancagem',10);
 expect(margemVest(a,'ouro',10000)).toBe(1000);
 expect(margemVest(s.assets.saque2,'saque2',5000)).toBe(500);
 expect(computeAssetCalcs(a,'ouro')).toEqual(antes);expect(a.params.marginPerLot).toBe(fx);
 definirParametroVest(s,'ouro','vestAlavancagem',26);expect(alavancagemVest(a,'ouro')).toBe(10);
 const restored=normalizeState(JSON.parse(JSON.stringify(s)));expect(restored.assets.ouro.params.vestAlavancagem).toBe(10);
 const payload=buildOfficialParams(s,undefined,'vest');expect(isOfficialParams(payload)).toBe(true);
 const target=setup();applyOfficialParams(target,payload);expect(margemVest(target.assets.ouro,'ouro',10000)).toBe(1000);
 payload.assets.ouro.params.vestAlavancagem=26;expect(isOfficialParams(payload)).toBe(false);
});
it('edita alavancagem Vest e mostra margem por card',async()=>{
 const s=setup();render(<Platform load={async()=>JSON.stringify(s)} save={async()=>true} isAdmin officialAcceptedAt={null} mesaAtiva="vest"/>);
 fireEvent.change(await screen.findByLabelText('Alavancagem da Vest'),{target:{value:'10'}});
 const price=screen.getByLabelText(/Cotação de referência/);
 fireEvent.change(price,{target:{value:'4100'}});fireEvent.blur(price);
 await waitFor(()=>expect(screen.getAllByText(/Margem aproximada na Vest \(10x\): 0 USDC/).length).toBeGreaterThan(0));
});
