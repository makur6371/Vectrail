import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type {Socket} from 'node:net';

interface RuntimeEndpoint {port:number;pid:number;runtimeId:string}
const runtimeIdPattern=/^[0-9a-f]{32}$/;
// The copied script is deliberately self-contained: no app imports, home or
// profile scans, stale default port or environment-based profile redirection.
// Only the packaged --mcp entry may supply its own resolved active Runtime.
function readRegularFile(file:string,maxBytes:number):string {
  const before=fs.lstatSync(file);
  if(!before.isFile()||before.isSymbolicLink()||before.size>maxBytes)throw Error('Unsafe runtime record');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
  try {const actual=fs.fstatSync(fd);if(!actual.isFile()||actual.size>maxBytes||actual.ino!==before.ino||actual.dev!==before.dev)throw Error('Runtime record changed');return fs.readFileSync(fd,'utf8');}
  finally {fs.closeSync(fd);}
}
function requestedPort(explicit?:number):number|undefined {
  const raw=process.env.VECTRAIL_MCP_PORT??process.env.EDITROOM_MCP_PORT;
  const envPort=raw===undefined?undefined:/^[0-9]+$/.test(raw)?Number(raw):NaN;
  const valid=(port:number)=>Number.isInteger(port)&&port>0&&port<=65535;
  if((explicit!==undefined&&!valid(explicit))||(envPort!==undefined&&!valid(envPort))||(explicit!==undefined&&envPort!==undefined&&explicit!==envPort))throw Error('Invalid or conflicting MCP port');
  return explicit??envPort;
}
function resolveEndpoint(runtimeDir:string,explicit?:number):RuntimeEndpoint {
  const meta=fs.lstatSync(runtimeDir);if(!meta.isDirectory()||meta.isSymbolicLink())throw Error('Unsafe Runtime directory');
  const value=JSON.parse(readRegularFile(path.join(runtimeDir,'mcp-port.json'),4096)) as Partial<RuntimeEndpoint>;
  if(!Number.isInteger(value.port)||value.port!<1||value.port!>65535||!Number.isInteger(value.pid)||value.pid!<1||typeof value.runtimeId!=='string'||!runtimeIdPattern.test(value.runtimeId))throw Error('Invalid Runtime endpoint');
  const port=requestedPort(explicit);if(port!==undefined&&port!==value.port)throw Error('MCP port does not match this Runtime');
  return value as RuntimeEndpoint;
}
/** Identity check contains no project data or capability token. An old/stale
 * listener at a recycled port cannot receive a draft tool request. */
function verifyEndpoint(endpoint:RuntimeEndpoint,agent:http.Agent):Promise<Socket> {
  return new Promise((resolve,reject)=>{
    const req=http.get({hostname:'127.0.0.1',port:endpoint.port,path:'/health',agent,headers:{'X-Vectrail-Runtime-Id':endpoint.runtimeId}},res=>{
      const socket=res.socket;const chunks:Buffer[]=[];let count=0;res.on('data',(c:Buffer)=>{count+=c.length;if(count>4096){req.destroy(Error('Invalid Runtime response'));return;}chunks.push(c);});
      res.on('error',reject);res.on('end',()=>{try{const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(res.statusCode!==200||result.runtimeId!==endpoint.runtimeId||result.port!==endpoint.port)throw Error('Runtime identity mismatch');if(!socket||socket.destroyed)throw Error('Runtime connection closed');resolve(socket);}catch(e){reject(e);}});
    });req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('Runtime check timed out')));
  });
}

function readDraftToken(): string | undefined {
  const file = process.env.VECTRAIL_MCP_DRAFT_CAPABILITY_FILE;
  if (file === undefined) return undefined;
  // Stale or unreadable scoped configuration must never send a tokenless
  // request. The file carries the secret, not CLI flags or global settings.
  try {
    const token = readRegularFile(file,128).trim();
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('invalid');
    return token;
  } catch {
    throw new Error('The Vectrail editing session has ended or is unavailable.');
  }
}

async function forwardToServer(line: string, endpoint:RuntimeEndpoint): Promise<string | undefined> {
  // Validate scoped capability before any request; never send it to a stale listener.
  const token=readDraftToken();
  const agent=new http.Agent({keepAlive:true,maxSockets:1});
  try{
  const verifiedSocket=await verifyEndpoint(endpoint,agent);
  return await new Promise((resolve, reject) => {
    const data = Buffer.from(line, 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port:endpoint.port,
        agent,
        path: '/mcp',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Vectrail-Runtime-Id': endpoint.runtimeId,
          'Content-Length': data.byteLength,
          'X-Vectrail-Client': process.env.VECTRAIL_MCP_CLIENT || process.env.EDITROOM_MCP_CLIENT || 'Codex',
          ...(token ? { 'X-Vectrail-Draft-Token': token } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode === 202) resolve(undefined);
          else resolve(Buffer.concat(chunks).toString('utf8'));
        });
      }
    );
    req.on('error', reject);
    // Do not send token or tool bytes over a newly opened socket if the
    // verified listener closed/restarted between health and POST.
    req.once('socket',socket=>{if(socket!==verifiedSocket){req.destroy(Error('Runtime connection changed'));return;}req.end(data);});
  });
  }finally{agent.destroy();}
}

export function runStdioMcpBridge(port?: number,runtimeDir:string=__dirname): void {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let inFlight = 0;
  let stdinClosed = false;
  const maybeExit = () => {
    if (stdinClosed && inFlight === 0) process.exit(0);
  };
  rl.on('close', () => {
    stdinClosed = true;
    maybeExit();
  });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    inFlight++;
    try {
      const reply = await forwardToServer(trimmed, resolveEndpoint(runtimeDir,port));
      if (reply) process.stdout.write(`${reply}\n`);
    } catch {
      let id: unknown = null;
      try {
        id = (JSON.parse(trimmed) as { id?: unknown }).id ?? null;
      } catch {
        id = null;
      }
      if (id !== null) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: {
              code: -32000,
              message: process.env.VECTRAIL_MCP_DRAFT_CAPABILITY_FILE === undefined
                ? 'This Vectrail Runtime is not available. Launch the intended profile and use its current MCP bridge and port.'
                : 'The Vectrail editing session has ended or is unavailable.',
            },
          }) + '\n'
        );
      }
    } finally {
      inFlight--;
      maybeExit();
    }
  });
}

if (require.main === module) {
  runStdioMcpBridge();
}
