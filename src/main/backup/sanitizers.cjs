const crypto = require('node:crypto');
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
const fail=m=>{throw Error(m)};
const str=(x,max=300)=>typeof x==='string'&&x.length<=max&&![...x].some(c=>c.charCodeAt(0)<32);
const endpoint=x=>{try{const u=new URL(x);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||!str(x,1000))return;return u.toString()}catch{}};
const protocols=['openai-chat','openai-responses','anthropic-messages','gemini-native'];
const authKinds=['api-key','gateway-key','bearer-token','none-loopback'];
// Export only the audited fields. Never copy arbitrary settings or encrypted blobs.
function sanitizeSettings(value) {
  const result={};if(!plain(value))fail('Invalid settings');
  for(const k of ['autoSave','magicAnimated'])if(typeof value[k]==='boolean')result[k]=value[k];
  if(plain(value.cloudAi)){
    const c=value.cloudAi,out={apiKey:'',asrApiKey:''};
    for(const k of ['baseUrl','asrBaseUrl'])if(endpoint(c[k]))out[k]=endpoint(c[k]);
    for(const k of ['model','asrModel'])if(str(c[k]))out[k]=c[k];
    if(protocols.includes(c.protocol))out.protocol=c.protocol;
    if(authKinds.includes(c.authKind))out.authKind=c.authKind;
    if(['openai','elevenlabs'].includes(c.asrProvider))out.asrProvider=c.asrProvider;
    result.cloudAi=out;
  }
  if(plain(value.providerDirectory)&&Array.isArray(value.providerDirectory.profiles)){
    const profiles=[];
    for(const p of value.providerDirectory.profiles){
      if(!plain(p)||!str(p.id)||!str(p.name,100)||!endpoint(p.baseUrl)||!protocols.includes(p.protocol)||!authKinds.includes(p.authKind)||!Array.isArray(p.models)||!p.models.length||!p.models.every(m=>str(m)))continue;
      profiles.push({id:p.id,name:p.name,baseUrl:endpoint(p.baseUrl),protocol:p.protocol,models:[...new Set(p.models)],credentialRef:crypto.randomUUID(),authKind:p.authKind,source:str(p.source)?p.source:'manual',enabled:false,verification:'untested',revision:1});
    }
    result.providerDirectory={profiles};
  }
  // Plugin enabled state intentionally not copied: a restored plugin cannot run until reauthorized.
  return result;
}

module.exports = { sanitizeSettings };
