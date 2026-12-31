import { describe, expect, it } from 'vitest';
import { getLocalSendInterfaceStatus } from '../src/main/plugins/ios-import/wireless';

describe('LocalSend LAN adapter enumeration is isolated from other imports', () => {
  it('reports explicit permission failure and exposes no unverified interface', () => {
    const status = getLocalSendInterfaceStatus(() => { throw new Error('EPERM'); });
    expect(status.interfaces).toEqual([]);
    expect(status.error).toContain('EPERM');
  });
  it('only lists verified private non-loopback IPv4 interfaces', () => {
    const address=(a:string,internal=false)=>({address:a,netmask:'255.255.255.0',family:'IPv4' as const,mac:'00:00:00:00:00:00',internal,cidr:a+'/24'});
    const result=getLocalSendInterfaceStatus(()=>({wifi:[address('192.168.1.25')],lo:[address('127.0.0.1',true)],public:[address('8.8.8.8')]}));
    expect(result).toEqual({interfaces:[{name:'wifi',address:'192.168.1.25',netmask:'255.255.255.0'}]});
  });
});
