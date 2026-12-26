import {render,screen,fireEvent} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {SimulacaoFuturos} from '../components/platform/SimulacaoFuturos';
import {calcularCfd,precosFuturos,TICKS_FUTUROS} from '../lib/platform/simulacao-futuros';
import {Platform} from '../components/platform/Platform';
import {defaultState} from '../lib/platform/engine';
vi.mock('@/integrations/supabase/client',()=>({supabase:{auth:{getSession:vi.fn(async()=>({data:{session:null}}))}}}));
vi.mock('@/lib/auditoria-registro',()=>({registrarAuditoria:vi.fn(async()=>{})}));
vi.mock('@tanstack/react-router',async()=>{const actual=await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');const React=await vi.importActual<typeof import('react')>('react');return {...actual,Link:({children,to,...props}:any)=>React.createElement('a',{href:typeof to==='string'?to:'#',...props},children)};});
it('mantém somente os micros MGC e MNQ nos futuros',()=>{
 expect(Object.keys(TICKS_FUTUROS)).toEqual(['MGC','MNQ']);
 expect(precosFuturos(3991.5,122,100,.1,true)).toEqual({alvo:4003.7,stop:3981.5});
 expect(precosFuturos(20000,20,10,.25,true)).toEqual({alvo:20005,stop:19997.5});
 expect(precosFuturos(3991.55,122,100,.1,true)).toBeNull();
});
it('exibe preços futuros e permite inverter o lado',()=>{
 render(<SimulacaoFuturos spreadGold={0} spreadNasdaq={0}/>); fireEvent.change(screen.getByLabelText('Preço de entrada'),{target:{value:'3991,5'}});
 fireEvent.change(screen.getByLabelText('Alvo em ticks'),{target:{value:'122'}});
 expect(screen.getByText('4.003,70')).toBeInTheDocument();
 fireEvent.change(screen.getByLabelText('Direção'),{target:{value:'venda'}});
 expect(screen.getByText('3.979,30')).toBeInTheDocument();
});
it('inclui saldo próprio e bônus no Stop Out do CFD',()=>{
 const r=calcularCfd({ativo:'XAUUSD',direcao:'compra',entrada:4000,lotes:0.1,alvo:4010,stop:3980,spread:0,saldoProprio:100,bonus:200,alavancagem:500,stopoutPct:50});
 expect(r?.capitalOperacional).toBe(300); expect(r?.margem).toBe(80); expect(r?.precoStopOut).toBe(3974);
 expect(r?.ganhoAlvo).toBe(100); expect(r?.perdaStop).toBe(200);
});
it('calcula stop out de venda e margem do Nasdaq CFD',()=>{
 const r=calcularCfd({ativo:'NASDAQ',direcao:'venda',entrada:20000,lotes:2,alvo:19900,stop:20050,spread:0,saldoProprio:1000,bonus:500,alavancagem:500,stopoutPct:50});
 expect(r?.margem).toBe(80); expect(r?.precoStopOut).toBe(20730); expect(r?.precoAlvo).toBe(19900);
});
it('permite informar os dados CFD pela interface',()=>{
 render(<SimulacaoFuturos spreadGold={0} spreadNasdaq={0}/>); fireEvent.click(screen.getByRole('button',{name:'Forex / CFD'}));
 fireEvent.change(screen.getByLabelText('Preço de entrada'),{target:{value:'4000'}});
 fireEvent.change(screen.getByLabelText('Preço do Take Profit'),{target:{value:'4010'}});
 fireEvent.change(screen.getByLabelText('Preço do Stop Loss'),{target:{value:'3980'}});
 fireEvent.change(screen.getByLabelText('Saldo próprio (US$)'),{target:{value:'100'}});
 fireEvent.change(screen.getByLabelText('Bônus (US$)'),{target:{value:'200'}});
 expect(screen.getByText('3.974,00')).toBeInTheDocument();
});
it('edita ticks do alvo no card e abre simulação pelo menu',async()=>{
 const s=defaultState();s.activeTab='ouro';s.assets.ouro.days[0]!.mnq=4;
 render(<Platform load={async()=>JSON.stringify(s)} save={async()=>true} isAdmin officialAcceptedAt={null}/>);
 const ticks=await screen.findAllByLabelText('Alvo em ticks'); fireEvent.change(ticks[0]!,{target:{value:'122'}});
 expect(screen.getAllByLabelText('Meta bruta $')[0]).toHaveValue('488');
 fireEvent.click(screen.getByRole('button',{name:'Simulação',hidden:true}));
 expect(screen.getByLabelText('Preço de entrada')).toBeInTheDocument();
});
