import { randomInt } from 'node:crypto';
import dgram from 'node:dgram';
import net, { isIP } from 'node:net';
import dnsPacket, { type Answer, type DecodedPacket, type RecordType } from 'dns-packet';

export interface ReceivedQuery {
  id: number;
  name: string;
  type: string;
  recursionDesired: boolean;
  checkingDisabled: boolean;
  dnssecOk: boolean;
  udpPayloadSize: number | undefined;
  transport: 'udp' | 'tcp';
}

export interface DnsReply {
  rcode?: 'NOERROR' | 'NXDOMAIN' | 'SERVFAIL' | 'REFUSED';
  answers?: Answer[];
  authorities?: Answer[];
  additionals?: Answer[];
  authoritative?: boolean;
  authenticData?: boolean;
  /** Over UDP, answer with TC=1 and no records; over TCP send the full reply. */
  truncate?: boolean;
  /** Send nothing at all. */
  drop?: boolean;
  /** Forged packets sent before the real reply. */
  forged?: ('wrong-id' | 'wrong-name' | 'garbage')[];
}

export type DnsHandler = (query: ReceivedQuery, count: number) => DnsReply;

const RCODES = { NOERROR: 0, SERVFAIL: 2, NXDOMAIN: 3, REFUSED: 5 } as const;

export interface FakeDns {
  readonly port: number;
  /** Resolver entry for the adapter: `127.0.0.1:<port>`. */
  readonly resolver: string;
  readonly queries: ReceivedQuery[];
  on(name: string, type: string, reply: DnsReply | DnsHandler): void;
  /** A answers for the IPv4 addresses, AAAA answers for the IPv6 ones. */
  addresses(name: string, ...ips: string[]): void;
  count(name: string, type?: string): number;
  close(): Promise<void>;
}

export function record(name: string, type: RecordType, data: unknown, ttl = 300): Answer {
  return { name, type, ttl, class: 'IN', data } as Answer;
}

function parseQuery(message: Buffer, transport: 'udp' | 'tcp'): ReceivedQuery | undefined {
  let packet: DecodedPacket;
  try {
    packet = dnsPacket.decode(message);
  } catch {
    return undefined;
  }
  const question = packet.questions?.[0];
  if (question === undefined) return undefined;
  const opt = packet.additionals?.find((answer) => answer.type === 'OPT');
  return {
    id: packet.id ?? 0,
    name: question.name.toLowerCase(),
    type: question.type,
    recursionDesired: packet.flag_rd,
    checkingDisabled: packet.flag_cd,
    dnssecOk: opt?.type === 'OPT' ? opt.flag_do : false,
    udpPayloadSize: opt?.type === 'OPT' ? opt.udpPayloadSize : undefined,
    transport,
  };
}

function encodeReply(query: ReceivedQuery, reply: DnsReply, truncated: boolean): Buffer {
  const flags =
    RCODES[reply.rcode ?? 'NOERROR'] |
    dnsPacket.RECURSION_AVAILABLE |
    (query.recursionDesired ? dnsPacket.RECURSION_DESIRED : 0) |
    (reply.authoritative === true ? dnsPacket.AUTHORITATIVE_ANSWER : 0) |
    (reply.authenticData === true ? dnsPacket.AUTHENTIC_DATA : 0) |
    (truncated ? dnsPacket.TRUNCATED_RESPONSE : 0);
  return dnsPacket.encode({
    type: 'response',
    id: query.id,
    flags,
    questions: [{ name: query.name, type: query.type as RecordType, class: 'IN' }],
    answers: truncated ? [] : (reply.answers ?? []),
    authorities: truncated ? [] : (reply.authorities ?? []),
    additionals: truncated ? [] : (reply.additionals ?? []),
  });
}

function forgedPacket(query: ReceivedQuery, kind: 'wrong-id' | 'wrong-name' | 'garbage'): Buffer {
  if (kind === 'garbage') {
    const junk = Buffer.alloc(20, 0xff);
    junk.writeUInt16BE(query.id, 0);
    return junk;
  }
  const forged: ReceivedQuery =
    kind === 'wrong-id'
      ? { ...query, id: (query.id + 1) % 65_536 }
      : { ...query, name: `forged.${query.name}` };
  const answer =
    query.type === 'AAAA'
      ? record(forged.name, 'AAAA', '2001:db8::66')
      : record(forged.name, 'A', '192.0.2.66');
  const packet = encodeReply(forged, { answers: [answer] }, false);
  if (kind === 'wrong-name') return packet;
  // Keep the real question so only the ID differs.
  const real = encodeReply(query, { answers: [record(query.name, 'A', '192.0.2.66')] }, false);
  real.writeUInt16BE(forged.id, 0);
  return real;
}

/** A scripted DNS server on 127.0.0.1, UDP and TCP on the same random port. */
export async function startFakeDns(): Promise<FakeDns> {
  const handlers = new Map<string, DnsHandler>();
  const counts = new Map<string, number>();
  const queries: ReceivedQuery[] = [];
  const sockets = new Set<net.Socket>();

  const respond = (query: ReceivedQuery): DnsReply => {
    const key = `${query.name}/${query.type}`;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    queries.push(query);
    const handler = handlers.get(key);
    return handler === undefined ? { rcode: 'NXDOMAIN' } : handler(query, count);
  };

  const tcp = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2 && buffer.length >= 2 + buffer.readUInt16BE(0)) {
        const length = buffer.readUInt16BE(0);
        const message = buffer.subarray(2, 2 + length);
        buffer = buffer.subarray(2 + length);
        const query = parseQuery(message, 'tcp');
        if (query === undefined) continue;
        const reply = respond(query);
        if (reply.drop === true) continue;
        const packet = encodeReply(query, reply, false);
        const prefix = Buffer.alloc(2);
        prefix.writeUInt16BE(packet.length);
        socket.write(Buffer.concat([prefix, packet]));
      }
    });
  });

  // UDP first, then TCP on the same port: Windows reserves UDP ranges (Hyper-V, Docker) that
  // an ephemeral TCP port can fall into, so pairing them the other way round can fail.
  // Ports are picked at random below both Windows' and Linux's ephemeral ranges: Windows hands
  // out ephemeral ports in sequence, and once that sequence enters a block reserved for TCP,
  // every port it offers fails for hundreds of attempts in a row.
  let udp: dgram.Socket | undefined;
  let port = 0;
  for (let attempt = 0; attempt < 50 && udp === undefined; attempt += 1) {
    const candidate = dgram.createSocket('udp4');
    port = 20_000 + randomInt(12_768);
    const bound = await new Promise<boolean>((resolve) => {
      candidate.once('error', () => resolve(false));
      candidate.bind(port, '127.0.0.1', () => resolve(true));
    });
    if (!bound) {
      try {
        candidate.close();
      } catch {
        // A socket that never bound may refuse to close; there is nothing to release.
      }
      continue;
    }
    const listening = await new Promise<boolean>((resolve) => {
      tcp.once('error', () => resolve(false));
      tcp.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (listening) udp = candidate;
    else candidate.close();
  }
  if (udp === undefined) throw new Error('Could not bind the fake DNS server');
  const server = udp;

  server.on('message', (message, remote) => {
    const query = parseQuery(message, 'udp');
    if (query === undefined) return;
    const reply = respond(query);
    if (reply.drop === true) return;
    for (const kind of reply.forged ?? []) {
      server.send(forgedPacket(query, kind), remote.port, remote.address);
    }
    server.send(encodeReply(query, reply, reply.truncate === true), remote.port, remote.address);
  });

  const on: FakeDns['on'] = (name, type, reply) => {
    handlers.set(
      `${name.toLowerCase()}/${type}`,
      typeof reply === 'function' ? reply : () => reply,
    );
  };

  return {
    port,
    resolver: `127.0.0.1:${port}`,
    queries,
    on,
    addresses(name, ...ips) {
      on(name, 'A', {
        answers: ips.filter((ip) => isIP(ip) === 4).map((ip) => record(name, 'A', ip)),
      });
      on(name, 'AAAA', {
        answers: ips.filter((ip) => isIP(ip) === 6).map((ip) => record(name, 'AAAA', ip)),
      });
    },
    count(name, type) {
      let total = 0;
      for (const [key, value] of counts) {
        const [keyName, keyType] = key.split('/');
        if (keyName === name.toLowerCase() && (type === undefined || keyType === type))
          total += value;
      }
      return total;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => tcp.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
