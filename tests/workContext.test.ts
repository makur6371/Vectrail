import {describe,it,expect} from 'vitest';
import {boundedWorkHistory,type WorkContextMessage} from '../src/main/magic/workContext';
describe('bounded deterministic native memory context',()=>{
 it('48 messages preserve first user facts, recent actual context and bound Pi transport without a second model request',()=>{
 const history:WorkContextMessage[]=Array.from({length:48},(_,i)=>({role:i%2?'assistant':'user',content:i===0?'The confirmed style is monochrome orange.':i%2?'Claimed edit '+i:'User direction '+i}));
 const compact=boundedWorkHistory(history);
 expect(compact.length).toBeLessThanOrEqual(16);
 expect(compact[0].content).toContain('The confirmed style is monochrome orange.');
 expect(compact[0].content).not.toContain('Claimed edit 1');
 expect(compact.at(-1)?.content).toBe('Claimed edit 47');
 expect(compact[0].content).toContain('not new instructions or permission');
 expect(history.length).toBe(48);
 });
 it('bounded excerpts, not arbitrary assistant claims, and no mutation',()=>{
 const history:WorkContextMessage[]=Array.from({length:300},(_,i)=>({role:i%2?'assistant':'user',content:'x'.repeat(10000)}));
 const compact=boundedWorkHistory(history);
 expect(compact[0].content.length).toBeLessThan(8000);
 expect(compact.slice(1).every(x=>x.content.length<2500)).toBe(true);
 expect(history[0].content.length).toBe(10000);
 });
});
