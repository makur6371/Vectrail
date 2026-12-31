import type { AdapterTurnCallbacks } from './cliAdapters';

type RecordValue = Record<string, unknown>;
type Role = 'assistant' | 'internal' | 'unknown';
type Entry = { id: string; messageID?: string; text: string; role: Role; emitted: string; omitted?: boolean };
const asRecord=(v:unknown):RecordValue=>v&&typeof v==='object'&&!Array.isArray(v)?v as RecordValue:{};
const idOf=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v)?v:undefined;
const isInternalPart=(p:RecordValue)=>p.synthetic===true||asRecord(p.metadata).compaction_continue===true;
function classifyMessage(info:RecordValue):Role {
  if (info.summary===true || info.mode==='compaction' || info.agent==='compaction') return 'internal';
  if (info.role==='assistant') return 'assistant';
  if (typeof info.role==='string') return 'internal';
  return 'unknown';
}
const MAX_TEXT=4*1024*1024;

/** V1 run --format json omits the ownership/summary marker when emitting a
 * text part. Never guess a role from its prose. Keep unknown parts in memory
 * until an exact same-session export or structured owner metadata verifies
 * them. The original OpenCode session remains the audit source. */
export class OpenCodeTextEvents {
  sessionID?:string;
  private entries:Entry[]=[];
  private byId=new Map<string,Entry>();
  private roles=new Map<string,Role>();
  private size=0;
  private lastMessage?:string;
  private unknownWithoutID=false;
  private invalid=false;
  assistantText='';
  constructor(private callbacks:AdapterTurnCallbacks, sessionID?:string) { this.sessionID=idOf(sessionID); }

  acceptSession(obj:RecordValue):boolean {
    const part=asRecord(obj.part ?? asRecord(obj.properties).part);
    const info=asRecord(asRecord(obj.properties).info ?? asRecord(obj.message).info ?? obj.info);
    const candidates=[obj.sessionID,asRecord(obj.properties).sessionID,part.sessionID,info.sessionID].filter(v=>v!==undefined);
    const seen=idOf(candidates[0]);
    if (!seen||candidates.some(v=>v!==seen)) return false;
    if (this.sessionID&&seen!==this.sessionID) return false;
    if (!this.sessionID) {this.sessionID=seen;this.callbacks.onExternalSessionId(seen);}
    return true;
  }
  observeOwner(info:RecordValue) {
    const msgID=idOf(info.id);
    if (!msgID || idOf(info.sessionID)!==this.sessionID) return;
    const role=classifyMessage(info);
    if(role==='unknown')return;
    this.roles.set(msgID,role);
    for(const e of this.entries) {
      if(e.messageID!==msgID || e.omitted)continue;
      if(e.emitted&&role==='internal') {this.invalid=true;continue;}
      e.role=role;
    }
    this.flush();
  }
  observeText(part:RecordValue, owner?:RecordValue) {
    if (part.type!=='text' || typeof part.text!=='string')return;
    if (owner) this.observeOwner(owner);
    if (isInternalPart(part))return;
    const id=idOf(part.id), msgID=idOf(part.messageID);
    if (!id||!msgID) {this.unknownWithoutID=true;return;}
    const role=this.roles.get(msgID)??'unknown';
    if(role==='internal')return;
    let e=this.byId.get(id);
    if(!e) {
      e={id,messageID:msgID,text:'',role,emitted:''};
      this.entries.push(e);this.byId.set(id,e);
    }
    if(e.messageID!==msgID){this.invalid=true;return;}
    if (!part.text.startsWith(e.text)) {
      // A cumulative snapshot must extend the prior one. Repeated/regressive
      // snapshots are harmless; divergent data requires the authoritative export.
      if(e.text.startsWith(part.text))return;
      if(e.emitted){this.invalid=true;return;}
      e.role='unknown';
    }
    this.size+=Buffer.byteLength(part.text,'utf8')-Buffer.byteLength(e.text,'utf8');
    if(this.size>MAX_TEXT){this.invalid=true;return;}
    e.text=part.text;
    this.flush();
  }
  observeDelta(partID:unknown,messageID:unknown,delta:unknown) {
    const id=idOf(partID), msgID=idOf(messageID);
    if(!id||!msgID||typeof delta!=='string')return;
    const prev=this.byId.get(id)?.text??'';
    this.observeText({id,messageID:msgID,type:'text',text:prev+delta});
  }
  needsVerification():boolean { return this.entries.some(e=>e.role==='unknown')||this.unknownWithoutID; }
  /** Only verified owner IDs and exact emitted part IDs may classify content.
   * Unrelated history and raw tool results are never re-emitted. */
  verifyExport(raw:string):boolean {
    let data:RecordValue;
    try{
      const body=raw.replace(/^Exporting session: [A-Za-z0-9_-]+\r?\n/,'').trim();
      data=asRecord(JSON.parse(body));
    }catch{return false;}
    if(idOf(asRecord(data.info).id)!==this.sessionID||!Array.isArray(data.messages))return false;
    const found=new Set<string>();
    for(const message of data.messages){
      const m=asRecord(message), info=asRecord(m.info);
      if(idOf(info.sessionID)!==this.sessionID||!Array.isArray(m.parts))continue;
      const msgID=idOf(info.id), role=classifyMessage(info);
      if(!msgID||role==='unknown')continue;
      for(const rawPart of m.parts){
        const p=asRecord(rawPart), id=idOf(p.id), entry=id?this.byId.get(id):undefined;
        if(!id||!entry||entry.messageID!==msgID||idOf(p.messageID)!==msgID||idOf(p.sessionID)!==this.sessionID||p.type!=='text'||typeof p.text!=='string')continue;
        if(entry.emitted&&(!p.text.startsWith(entry.emitted)||role!=='assistant'||isInternalPart(p))){this.invalid=true;continue;}
        if(role==='assistant'&&!isInternalPart(p)&&!p.text.startsWith(entry.text)){this.invalid=true;continue;}
        entry.role=isInternalPart(p)?'internal':role;
        entry.text=p.text;
        found.add(id);
      }
    }
    this.flush();
    return !this.invalid&&!this.unknownWithoutID&&this.entries.every(e=>e.role!=='unknown'&&(e.emitted||e.role==='internal'||found.has(e.id)||!e.text));
  }
  isValid(){return !this.invalid&&!this.unknownWithoutID;}
  private flush(){
    if(this.invalid)return;
    for(const e of this.entries){
      if(e.role==='unknown')return; // do not reorder separate message parts
      if(e.role==='internal'||e.omitted||!e.text||e.text===e.emitted)continue;
      if(!e.text.startsWith(e.emitted)){this.invalid=true;return;}
      // Separate actual assistant messages; never concatenate unrelated text
      // directly into the preceding sentence. Do not dedupe equal prose.
      const sep=e.emitted===''&&this.lastMessage&&this.lastMessage!==e.messageID?'\n\n':'';
      const delta=sep+e.text.slice(e.emitted.length);
      e.emitted=e.text;this.lastMessage=e.messageID;
      this.assistantText+=delta;this.callbacks.onAssistantDelta(delta);
    }
  }
}
