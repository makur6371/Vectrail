import type {MediaSandboxRuntime,ScriptTool,SandboxResult} from './script';
// A trusted loader must supply the exact pinned package, verified worker and WASM resources.
// No renderer/model-supplied module path, no arbitrary Node VM.
interface CodemodeInstance{
 execute(code:string,options:{signal:AbortSignal}):Promise<SandboxResult>;
 close():Promise<void>;
}
export interface CodemodePackage {
 CodemodeSandbox:new(options:{tools:{name:string;description:string;execute:(input:unknown,context:{signal?:AbortSignal})=>Promise<unknown>}[];timeoutMs:number;memoryLimitBytes:number;workerUrl:string|URL;wasm:unknown;acquireWorker:()=>()=>void;onWorkerStarted:(exited:Promise<void>)=>void})=>CodemodeInstance;
 loadQuickJSWasm(path:string):unknown;
}
export class PiCodemodeRuntime implements MediaSandboxRuntime{
 private occupied=false;
 constructor(private pkg:CodemodePackage,private resources:{workerUrl:URL;wasmPath:string}){}
 async execute(code:string,tools:readonly ScriptTool[],limits:{timeoutMs:number;memoryLimitBytes:number},signal?:AbortSignal):Promise<SandboxResult>{
   if(this.occupied)throw Error('Media sandbox busy');
   const controller=new AbortController(), combined=AbortSignal.any([controller.signal,...(signal?[signal]:[])]);
   combined.throwIfAborted();
   const workers:Promise<void>[]=[], outstanding=new Set<Promise<unknown>>();
   this.occupied=true;
   let workerReserved=false;
   const keepAlive=setInterval(()=>{},1000);
   let sandbox:CodemodeInstance|undefined;
   try{sandbox=new this.pkg.CodemodeSandbox({
     tools:tools.map(t=>({name:t.name,description:t.description,execute:(input,context)=>{
       const s=AbortSignal.any([combined,...(context.signal?[context.signal]:[])]);s.throwIfAborted();
       const p=Promise.resolve().then(()=>t.execute(input,s));outstanding.add(p);void p.then(()=>outstanding.delete(p),()=>outstanding.delete(p));return p;
     }})),
     timeoutMs:Math.min(15_000,limits.timeoutMs),memoryLimitBytes:Math.min(32*1024*1024,limits.memoryLimitBytes),
     workerUrl:this.resources.workerUrl,wasm:this.pkg.loadQuickJSWasm(this.resources.wasmPath),
     acquireWorker:()=>{if(workerReserved)throw Error('Media sandbox limit');workerReserved=true;return ()=>{workerReserved=false}},
     onWorkerStarted:exited=>workers.push(exited)
   });
   return await sandbox.execute(code,{signal:combined})}
   finally{
     controller.abort();
     try{try{await sandbox?.close()}finally{await Promise.allSettled(workers);await Promise.allSettled([...outstanding])}}
     finally{this.occupied=false;clearInterval(keepAlive)}
   }
 }
}
