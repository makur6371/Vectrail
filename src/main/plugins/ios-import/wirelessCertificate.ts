import { generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';

// Minimal ephemeral, self-signed TLS identity. No private key is committed or persisted.
function der(tag:number, bytes:Buffer):Buffer {
  const n=bytes.length;const len=n<128?Buffer.from([n]):Buffer.from([0x80+(n>255?2:1),...(n>255?[n>>>8,n&255]:[n])]);
  return Buffer.concat([Buffer.from([tag]),len,bytes]);
}
const seq=(...b:Buffer[])=>der(0x30,Buffer.concat(b));
const oid=(hex:string)=>der(6,Buffer.from(hex,'hex'));
const integer=(b:Buffer)=>der(2,b);
const alg=seq(oid('2a864886f70d01010b'),der(5,Buffer.alloc(0))); // sha256WithRSAEncryption
const commonName=seq(der(0x31,seq(oid('550403'),der(0x0c,Buffer.from('Vectrail LocalSend')))));
function utc(d:Date){return der(0x17,Buffer.from(d.toISOString().slice(2,19).replace(/[-:T]/g,'')+'Z'));}
export function createLocalSendCertificate(){
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const before=new Date(Date.now()-3600000),after=new Date(Date.now()+86400000*7);
  const serial=randomBytes(16);serial[0]=(serial[0]&127)||1;
  const tbs=seq(der(0xa0,integer(Buffer.from([2]))),integer(serial),alg,commonName,seq(utc(before),utc(after)),commonName,publicKey.export({type:'spki',format:'der'}));
  const certDER=seq(tbs,alg,der(3,Buffer.concat([Buffer.from([0]),sign('sha256',tbs,privateKey)])));
  const cert='-----BEGIN CERTIFICATE-----\n'+certDER.toString('base64').match(/.{1,64}/g)!.join('\n')+'\n-----END CERTIFICATE-----\n';
  return {cert,key:privateKey.export({type:'pkcs8',format:'pem'}),fingerprint:new X509Certificate(cert).fingerprint256.replace(/:/g,'').toLowerCase()};
}
