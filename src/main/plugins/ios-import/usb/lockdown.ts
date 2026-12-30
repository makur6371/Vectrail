/* Adapted from AlexBeesley/ios_transfer @ fa74920d84be79faee6c56decabcb1a869fa13f4. MIT copyright Alex Beesley, 2026. Full license: LICENSE.ios_transfer. Vectrail changes: restricted read-only USB camera media client. */


import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import type net from 'node:net';
import type { Duplex } from 'node:stream';
import { ByteReader, writeAsync } from './framing';
import { buildPlist, parsePlistDict, type PlistDict } from './plist';
import { connectToDevice, readPairRecord, UsbmuxError } from './usbmux';

/**
 * Client for lockdownd, the device's service-broker on port 62078.
 *
 * Everything interesting (AFC, house arrest, backups) is reached by asking
 * lockdownd to start the service and hand back a port. That requires an
 * authenticated, TLS-protected session built from the pairing certificates the
 * host stored when the user first tapped "Trust This Computer".
 */

const LOCKDOWN_PORT = 62078;
const LABEL = 'ios-transfer';

export class LockdownError extends Error {
  constructor(message: string, readonly kind?: string) {
    super(message);
    this.name = 'LockdownError';
  }
}

export interface PairRecord {
  hostId: string;
  systemBuid: string;
  hostCertificate: string;
  hostPrivateKey: string;
  deviceCertificate: string;
}

function asPem(value: unknown): string {
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  if (typeof value === 'string') return value;
  return '';
}

function toPairRecord(dict: PlistDict): PairRecord | null {
  const record: PairRecord = {
    hostId: String(dict.HostID ?? ''),
    systemBuid: String(dict.SystemBUID ?? ''),
    hostCertificate: asPem(dict.HostCertificate),
    hostPrivateKey: asPem(dict.HostPrivateKey),
    deviceCertificate: asPem(dict.DeviceCertificate),
  };
  if (!record.hostId || !record.hostCertificate || !record.hostPrivateKey || !record.deviceCertificate || !record.systemBuid) return null;
  return record;
}

export async function loadPairRecord(udid: string): Promise<PairRecord> {
  const supplied=await readPairRecord(udid);
  const record=supplied?toPairRecord(supplied):null;
  if(record)return record;
  throw new LockdownError(
    'This iPhone is not paired with this PC yet. Unlock the phone, connect it by cable, and ' +
      'tap "Trust" when prompted.',
    'not-paired',
  );
}

/** TLS option sets tried in order; iOS wants a legacy-friendly handshake. */
const TLS_VARIANTS: tls.ConnectionOptions[] = [
  { minVersion: 'TLSv1' as const },
  { minVersion: 'TLSv1' as const, ciphers: 'ALL:@SECLEVEL=0' },
  {},
];

export interface ServiceDescriptor {
  port: number;
  useSsl: boolean;
}

export class LockdownClient {
  private reader: ByteReader;
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private stream: Duplex,
    readonly deviceId: number,
    private readonly pairRecord: PairRecord,
  ) {
    this.reader = new ByteReader(stream);
  }

  private async send(payload: PlistDict): Promise<void> {
    const body = buildPlist({ Label: LABEL, ...payload });
    const header = Buffer.alloc(4);
    header.writeUInt32BE(body.length, 0);
    await writeAsync(this.stream, Buffer.concat([header, body]));
  }

  private async receive(): Promise<PlistDict> {
    const header = await this.reader.read(4);
    const length = header.readUInt32BE(0);
    if (length === 0 || length > 32 * 1024 * 1024) {
      throw new LockdownError('malformed lockdown frame (length ' + length + ')');
    }
    const reply = parsePlistDict(await this.reader.read(length));
    if (reply.Error) {
      throw new LockdownError('lockdown refused the request: ' + String(reply.Error), String(reply.Error));
    }
    return reply;
  }

  /**
   * Sends one request and waits for its reply.
   *
   * lockdown has no request IDs — replies are matched by arrival order — so
   * calls are serialized. Without this, concurrent callers interleave their
   * writes and then race for each other's replies, which leaves the connection
   * permanently out of sync.
   */
  private request(payload: PlistDict): Promise<PlistDict> {
    const run = this.queue.then(
      () => this.sendAndReceive(payload),
      () => this.sendAndReceive(payload),
    );
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async sendAndReceive(payload: PlistDict): Promise<PlistDict> {
    await this.send(payload);
    return this.receive();
  }

  /** Opens a lockdown connection and brings up an authenticated TLS session. */
  static async connect(deviceId: number, pairRecord: PairRecord): Promise<LockdownClient> {
    let lastError: unknown = null;

    for (const variant of TLS_VARIANTS) {
      let socket: net.Socket | null = null;
      try {
        socket = await connectToDevice(deviceId, LOCKDOWN_PORT);
        const client = new LockdownClient(socket, deviceId, pairRecord);

        const type = await client.request({ Request: 'QueryType' });
        if (String(type.Type ?? '') !== 'com.apple.mobile.lockdown') {
          throw new LockdownError('unexpected service on the lockdown port: ' + String(type.Type));
        }

        const session = await client.request({
          Request: 'StartSession',
          HostID: pairRecord.hostId,
          SystemBUID: pairRecord.systemBuid,
        });

        if (session.EnableSessionSSL === true) {
          await client.upgradeToTls(variant);
        }
        return client;
      } catch (err) {
        socket?.destroy();
        lastError = err;
        // A pairing problem will not be fixed by a different cipher list.
        if (err instanceof LockdownError && err.kind) throw err;
        if (err instanceof UsbmuxError) throw err;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new LockdownError('could not establish a lockdown session');
  }

  private upgradeToTls(variant: tls.ConnectionOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      // Hand the raw socket over cleanly: stop our framing reader first.
      this.reader.dispose();
      const plain = this.stream as net.Socket;

      let secure: tls.TLSSocket;
      try {
        secure = tls.connect({
          socket: plain,
          key: this.pairRecord.hostPrivateKey,
          cert: this.pairRecord.hostCertificate,
          // The device presents a self-signed certificate from its own pairing
          // authority; trust is established by the client certificate instead.
          rejectUnauthorized: false,
          ...variant,
        });
      } catch (err) {
        reject(err);
        return;
      }

      const onError = (err: Error) => {
        secure.destroy();
        reject(err);
      };
      secure.setTimeout(12000,()=>secure.destroy(new Error('USB TLS timeout')));
      secure.once('error', onError);
      secure.once('secureConnect', () => {
        try { const peer=secure.getPeerCertificate().raw; if (!peer || !(new X509Certificate(peer).raw.equals(new X509Certificate(this.pairRecord.deviceCertificate).raw))) throw new Error(); } catch { secure.destroy(); reject(new LockdownError('Device certificate did not match this PC pairing; reconnect and trust the device.','pair-mismatch')); return; }
        secure.off('error', onError);
        secure.setNoDelay(true);
        this.stream = secure;
        this.reader = new ByteReader(secure);
        resolve();
      });
    });
  }

  async startService(service: string): Promise<ServiceDescriptor> {
    if (service !== 'com.apple.afc') throw new LockdownError('Service not allowed');
    const reply = await this.request({ Request: 'StartService', Service: service });
    const port = Number(reply.Port ?? 0);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new LockdownError('lockdown did not return a port for ' + service);
    return { port, useSsl: reply.EnableServiceSSL === true };
  }

  /** Opens a fresh stream to a service started via {@link startService}. */
  async openServiceStream(service: string): Promise<Duplex> {
    const descriptor = await this.startService(service);
    const socket = await connectToDevice(this.deviceId, descriptor.port);
    if (!descriptor.useSsl) return socket;

    return new Promise<Duplex>((resolve, reject) => {
      const secure = tls.connect({
        socket,
        key: this.pairRecord.hostPrivateKey,
        cert: this.pairRecord.hostCertificate,
        rejectUnauthorized: false,
        minVersion: 'TLSv1',
      });
      const onError = (err: Error) => {
        secure.destroy();
        reject(err);
      };
      secure.setTimeout(12000,()=>secure.destroy(new Error('USB TLS timeout')));
      secure.once('error', onError);
      secure.once('secureConnect', () => {
        try { const peer=secure.getPeerCertificate().raw; if (!peer || !(new X509Certificate(peer).raw.equals(new X509Certificate(this.pairRecord.deviceCertificate).raw))) throw new Error(); } catch { secure.destroy(); reject(new LockdownError('Device certificate did not match this PC pairing; reconnect and trust the device.','pair-mismatch')); return; }
        secure.off('error', onError);
        secure.setNoDelay(true);
        resolve(secure);
      });
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.reader.dispose();
    this.stream.destroy();
  }
}
