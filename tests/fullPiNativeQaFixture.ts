/** Explicit test-only actual Full SDK worker from the official manager's
 * isolated host harness. Never use a system CLI, legacy worker or fake SDK. */
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {expect} from 'vitest';
import {locateNodeBootstrap} from '../src/main/magic/nodeBootstrap';
import {setFullPiWorkerForTest,fullPiRuntimeReady} from '../src/main/magic/fullPiSession';
import {getFullPiRuntimeSelection,setFullPiSdkEnabled} from '../src/main/settings';
const sha=(p:string)=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
export function enableFullPiNativeQa(){
 if(process.env.VITEST!=='true')throw Error('Explicit actual Full QA only');
 const worker=path.resolve('native-agent-full/full-session-worker.mjs'),pinned=path.resolve('resources/full-pi-plan/full-session-worker.mjs'),approvedNode=process.env.VECTRAIL_TEST_BUNDLED_NODE;
 if(!approvedNode||!path.isAbsolute(approvedNode))throw Error('Exact actual target Node must be supplied by official manager QA');
 const node=locateNodeBootstrap(path.dirname(approvedNode));expect(node).toBe(approvedNode);
 const plan=JSON.parse(fs.readFileSync(path.resolve('resources/full-pi-plan/plan.json'),'utf8'));expect(sha(approvedNode)).toBe(plan.nodeSha256);
 expect(node,'Actual app-owned Node bootstrap required').toBeTruthy();expect(fs.lstatSync(worker).isFile()).toBe(true);expect(sha(worker)).toBe(sha(pinned));
 setFullPiWorkerForTest({node:node!,worker});setFullPiSdkEnabled(true);expect(getFullPiRuntimeSelection()).toBe('full-sdk');expect(fullPiRuntimeReady()).toBe(true);
}
export function clearFullPiNativeQa(){setFullPiWorkerForTest(undefined);}
