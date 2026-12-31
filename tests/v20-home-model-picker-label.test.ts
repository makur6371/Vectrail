import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {HomeModelPicker,shortSupervisorModelName,supervisorModelName} from '../src/renderer/components/HomeModelPicker';
import {providerModelOptionId} from '../src/shared/providerProfiles';
it('closed model button displays short real model with brand; exact full provider/model remains title and option identity',()=>{
 const idA=providerModelOptionId('provider-a','gateway/openai/gpt-6.1'),idB=providerModelOptionId('provider-b','gateway/openai/gpt-6.1');expect(idA).not.toBe(idB);expect(shortSupervisorModelName(idA)).toBe('gpt-6.1');expect(supervisorModelName(idA)).toBe('gateway/openai/gpt-6.1');
 const markup=renderToStaticMarkup(createElement(HomeModelPicker,{models:[{id:idA,group:'Provider A',displayName:'Provider A / gateway/openai/gpt-6.1',source:'manual',providerRevision:1},{id:idB,group:'Provider B',displayName:'Provider B / gateway/openai/gpt-6.1',source:'manual',providerRevision:2}],selected:idA,disabled:false,choose:()=>{},label:'Choose model',unavailableLabel:'Unavailable'}));
 expect(markup).toContain('data-testid="workbench-model"');expect(markup).toContain('title="Provider A / gateway/openai/gpt-6.1"');expect(markup).toContain('data-model-brand="openai"');expect(markup).toContain('>gpt-6.1</span>');expect(markup).not.toContain('>Provider A / gateway');
});
