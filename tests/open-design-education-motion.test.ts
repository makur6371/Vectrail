import {describe,it,expect} from 'vitest';
import vm from 'node:vm';
import {openDesignEducationPresets} from '../src/shared/openDesignEducationMotion';
function execute(html:string) {
  let commands: unknown[]=[];
  const ctx = new Proxy<Record<string,unknown>>({},{
    get(_t,p){ if(p==='measureText')return(s:string)=>({width:Array.from(s).length*29}); return (...args:unknown[])=>commands.push([p,...args]);},
    set(_t,p,v){commands.push([p,v]);return true;}
  });
  const window: {__vectrailSeek?: (t:number)=>void}={};
  const document={getElementById:()=>({getContext:()=>ctx})};
  const script=html.match(/<script>([\s\S]*)<\/script>/)?.[1];
  expect(script).toBeTruthy();
  vm.runInNewContext(script!,{window,document});
  return(t:number)=>{commands=[];window.__vectrailSeek!(t);return JSON.stringify(commands);};
}
describe('OpenDesign educational motion',()=>{
  const base={width:1280,height:720,duration:6,title:'AI 原理 </script><img src=x onerror=alert(1)>',subtitle:'甲:12|乙:36|丙:42',accentColor:'#448844'};
  it('contains eleven distinct native presets',()=>{expect(openDesignEducationPresets.length).toBe(11);expect(new Set(openDesignEducationPresets.map(x=>x.id)).size).toBe(11);});
  for(const preset of openDesignEducationPresets)it(preset.id+' seeks repeatably in both orientations',()=>{
    for(const spec of [base,{...base,width:720,height:1280,dark:true,transparent:true}]){
      const html=preset.build(spec);
      expect(html).not.toContain('</script><img');
      expect(html).not.toMatch(/https?:\/\/|requestAnimationFrame|setInterval|Date\.now|Math\.random/);
      const seek=execute(html);const frame=seek(3.1);expect(frame.length).toBeGreaterThan(100);
      expect(seek(0)).not.toEqual(frame);expect(seek(3.1)).toEqual(frame);
      expect(seek(0)).toEqual(seek(-20));expect(seek(100)).toEqual(seek(6));
    }
  });
  it('applies semantic color tokens and ignores invalid injected values',()=>{ const p=openDesignEducationPresets[7]; const themeTokens={background:'#102030',surface:'#203040',text:'#304050',muted:'#405060',accentSecondary:'#506070',border:'#607080'};const frame=execute(p.build({...base,themeTokens}))(6); for(const color of Object.values(themeTokens))expect(frame).toContain(color);expect(p.build({...base,themeTokens:{background:'url(https://invalid)'}})).not.toContain('https://invalid'); });
  it('marks example data and sanitizes color',()=>{const html=openDesignEducationPresets[1].build({...base,subtitle:'',accentColor:'red; fetch()'});const frame=execute(html)(6);expect(frame).toContain('示例数据');expect(html).toContain('#597E62');expect(html).not.toContain('red; fetch()');});
});