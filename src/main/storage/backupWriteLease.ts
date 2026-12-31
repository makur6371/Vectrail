import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// All supported writer processes must register BEFORE any storage initialization.
// Crash records intentionally fail closed; never reap a PID/mtime automatically.
export const WRITER_ADMISSION_DIR = '.vectrail-writer-admission-v1';
type Owner = { version: 1; pid: number; nonce: string; kind: 'desktop'|'cli'; startedAt: number };
export type IdleProof = () => { verified: boolean; reasons: readonly string[] };
const blocked = (message: string) => new Error(`Data operation blocked: ${message}`);
function ensureDirectory(dir: string): void {
  try { fs.mkdirSync(dir,{mode:0o700}); }
  catch(e) { if((e as NodeJS.ErrnoException).code!=='EEXIST') throw e; }
  const st=fs.lstatSync(dir); if(!st.isDirectory() || st.isSymbolicLink()) throw blocked('Invalid admission directory.');
}
function readRecord(file:string): Owner {
  const st=fs.lstatSync(file); if(!st.isFile()||st.isSymbolicLink()||st.size>4096)throw blocked('Unknown admission record.');
  const v=JSON.parse(fs.readFileSync(file,'utf8')) as Owner;
  if(v.version!==1||!Number.isSafeInteger(v.pid)||v.pid<1||typeof v.nonce!=='string'||!/^[-a-f0-9]{36}$/.test(v.nonce)||!['desktop','cli'].includes(v.kind)||!Number.isFinite(v.startedAt))throw blocked('Invalid admission record.');
  return v;
}
function sameOwner(a:Owner,b:Owner):boolean { return a.pid===b.pid&&a.nonce===b.nonce&&a.kind===b.kind&&a.startedAt===b.startedAt; }
function writeRecord(file:string,owner:Owner):void {
  const fd=fs.openSync(file,'wx',0o600);
  try { fs.writeFileSync(fd,JSON.stringify(owner));fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
export class BackupWriteLease {
  private readonly owner:Owner;
  private readonly directory:string;
  private readonly ownRecord:string;
  private readonly exclusiveRecord:string;
  private active=0;
  private closeWaitable=0;
  private exclusive=false;
  private closed=false;
  private sealed=false;
  constructor(root:string,kind:Owner['kind']) {
    // Root is the same strict canonical durable profile for CLI and Desktop.
    const canonical=fs.realpathSync(root);
    this.directory=path.join(canonical,WRITER_ADMISSION_DIR);
    ensureDirectory(this.directory);
    this.owner={version:1,pid:process.pid,nonce:randomUUID(),kind,startedAt:Date.now()};
    this.ownRecord=path.join(this.directory,`writer-${this.owner.nonce}.json`);
    this.exclusiveRecord=path.join(this.directory,'exclusive.json');
    this.withGate(()=>{
      if(fs.readdirSync(this.directory).includes('exclusive.json'))throw blocked('A backup/restore operation is active or interrupted. Finish it before opening another writer.');
      writeRecord(this.ownRecord,this.owner);
    });
  }
  private withGate<T>(operation:()=>T):T {
    const gate=path.join(this.directory,'gate');
    try { fs.mkdirSync(gate,{mode:0o700}); }
    catch(e) { if((e as NodeJS.ErrnoException).code==='EEXIST')throw blocked('Another admission transaction is active or interrupted. Retry only after its owner has finished.');throw e; }
    // If a crash leaves the gate, admission fails closed; no blind stale timeout.
    // Record the transaction owner too (a crash between mkdir and write is unknown).
    const gateOwner=path.join(gate,'owner.json');
    writeRecord(gateOwner,this.owner);
    try { operationGuard(this.directory); return operation(); }
    finally {
      if(!sameOwner(readRecord(gateOwner),this.owner))throw blocked('Admission transaction ownership changed.');
      fs.unlinkSync(gateOwner);fs.rmdirSync(gate);
    }
  }
  private assertOwner():void {
    if(this.closed||!sameOwner(readRecord(this.ownRecord),this.owner))throw blocked('Writer admission is not owned by this instance.');
  }
  // Synchronous admission before the invoked operation has any opportunity to await.
  enter():()=>void { return this.enterClassified(false); }
  private enterClassified(waitable:boolean):()=>void {
    if(this.closed||this.exclusive||this.sealed)throw blocked('Finish backup/restore before writing.');
    this.active++;if(waitable)this.closeWaitable++;
    let done=false; return()=>{if(!done){done=true;this.active--;if(waitable)this.closeWaitable--;}};
  }
  run<T>(operation:()=>T):T {return this.runClassified(operation,false);}
  /** Explicitly called only for the bounded startup/status check, never for task writes. */
  runCloseWaitableProbe<T>(operation:()=>T):T {return this.runClassified(operation,true);}
  private runClassified<T>(operation:()=>T,waitable:boolean):T {
    const release=this.enterClassified(waitable);
    try {
      const result=operation();
      if(result!==null&&result!==undefined&&typeof (result as {then?:unknown}).then==='function')return Promise.resolve(result).finally(release) as T;
      release();return result;
    } catch(e) {release();throw e;}
  }
  get busy():boolean {return this.exclusive;}
  get writesSealed():boolean {return this.sealed;}
  sealWrites():()=>void {if(this.active!==0||this.sealed)throw blocked('Operations still running or already sealed.');this.sealed=true;let done=false;return()=>{if(!done&&!this.closed){done=true;this.sealed=false;}};}
  get inFlight():number {return this.active;}
  get closeWaitableInFlight():number {return this.closeWaitable;}
  // Host must audit ALL background writers, including pending timers, startup,
  // imports/listeners, detached jobs, native dialogs and exit. Default no proof.
  acquireExclusive(proveIdle:IdleProof):()=>void {
    if(this.closed||this.exclusive||this.sealed||this.active!==0)throw blocked('An application operation is still running.');
    const proof=proveIdle();
    if(!proof.verified||proof.reasons.length)throw blocked('Cannot establish idle storage. '+proof.reasons.join('; '));
    this.withGate(()=>{
      this.assertOwner();
      const expected=path.basename(this.ownRecord);
      const others=fs.readdirSync(this.directory).filter(x=>x!=='gate'&&x!==expected);
      if(others.length)throw blocked('Another writer or interrupted admission record exists. Close all other Vectrail instances; interrupted records require verified recovery.');
      writeRecord(this.exclusiveRecord,this.owner);
      this.exclusive=true;
    });
    let released=false;
    return()=>{
      if(released)return;
      this.withGate(()=>{
        this.assertOwner();
        if(!sameOwner(readRecord(this.exclusiveRecord),this.owner))throw blocked('Exclusive lease ownership changed.');
        fs.unlinkSync(this.exclusiveRecord);
        this.exclusive=false;released=true;
      });
    };
  }
  // Call after ALL callbacks/listeners/children have settled, before process exit.
  close():void {
    if(this.closed)return;
    if(this.exclusive||this.active)throw blocked('Operations still running; cannot release writer admission.');
    this.withGate(()=>{this.assertOwner();fs.unlinkSync(this.ownRecord);this.closed=true;});
  }
  // Diagnostic only; unknown/reused/live/dead PID is never permission to delete.
  inspectOwners():Array<{pid:number;kind:Owner['kind'];possiblyAlive:boolean}> {
    return fs.readdirSync(this.directory).filter(n=>n.startsWith('writer-')).map(n=>{
      const owner=readRecord(path.join(this.directory,n));let possiblyAlive=true;
      try {process.kill(owner.pid,0);}catch(e){if((e as NodeJS.ErrnoException).code==='ESRCH')possiblyAlive=false;}
      return {pid:owner.pid,kind:owner.kind,possiblyAlive};
    });
  }
}
function operationGuard(directory:string):void {const st=fs.lstatSync(directory);if(!st.isDirectory()||st.isSymbolicLink())throw blocked('Invalid admission directory.');}
