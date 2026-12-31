import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,it,expect} from 'vitest';
import {WorkMemoryPanel,type WorkMemoryView,type WorkMemoryStatus} from '../src/renderer/components/WorkMemoryPanel';
const base:WorkMemoryView={scope:{kind:'home',homeId:'supervisor'},version:1,goal:{value:'Retained goal'},facts:[],tasks:[]};
const render=(status?:WorkMemoryStatus,extra:Record<string,unknown>={})=>renderToStaticMarkup(createElement(WorkMemoryPanel,{compactHome:true,onRemember:()=>{},snapshot:{...base,tasks:status?[{id:'qa-task',brief:'Visible synthetic stage',phase:'review',status,attempt:1,baseRevision:null}]:[]},...extra}));
describe('Home work memory compact presentation',()=>{
 it('empty/saved goal or completed work uses a quiet entry, no full-width banner',()=>{
  expect(render()).toContain('data-variant="compact"');
  expect(render()).toContain('Goals &amp; progress');
  expect(render('completed')).toContain('data-variant="compact"');
  expect(render('completed')).toContain('1/1');
 });
 for(const status of ['planned','running','review','save-required','interrupted','failed','conflict','paused'] as const)
  it('keeps '+status+' visible in the full status panel',()=>{const html=render(status);expect(html).toContain('data-variant="attention"');expect(html).toContain('Visible synthetic stage');expect(html).toContain('0/1');});
 it('busy, loading or error remain visible; project panel does not use home compact mode',()=>{
  for(const extra of [{busy:true},{loading:true},{error:'Synthetic error'}])expect(render(undefined,extra)).toContain('data-variant="attention"');
  expect(render(undefined,{compactHome:false})).toContain('data-variant="expanded"');
 });
});
