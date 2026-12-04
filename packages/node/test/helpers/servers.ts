import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type tls from 'node:tls';

export interface SeenRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  rawHeaders: string[];
  /** SNI sent by the client (TLS servers only). */
  servername: string | undefined;
  /** The server-side address the client connected to. */
  localAddress: string | undefined;
}

export interface TestServer {
  readonly host: string;
  readonly port: number;
  /** TCP connections accepted so far. */
  readonly connections: number;
  readonly requests: SeenRequest[];
  close(): Promise<void>;
}

type Listening = net.Server | http.Server | https.Server | tls.Server;

async function track(
  server: Listening,
  host: string,
  requests: SeenRequest[],
  port = 0,
): Promise<TestServer> {
  const sockets = new Set<net.Socket>();
  let connections = 0;
  server.on('connection', (socket: net.Socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  return {
    host,
    port: typeof address === 'object' && address !== null ? address.port : 0,
    get connections() {
      return connections;
    },
    requests,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function remember(requests: SeenRequest[], request: http.IncomingMessage): void {
  const socket = request.socket as net.Socket & { servername?: string | false };
  requests.push({
    method: request.method ?? '',
    url: request.url ?? '',
    headers: request.headers,
    rawHeaders: request.rawHeaders,
    servername: typeof socket.servername === 'string' ? socket.servername : undefined,
    localAddress: socket.localAddress,
  });
}

/** Plain TCP server for misbehaving peers: the handler writes whatever bytes it likes. */
export function startRawServer(
  onSocket: (socket: net.Socket) => void,
  host = '127.0.0.1',
): Promise<TestServer> {
  return track(net.createServer(onSocket), host, []);
}

export function startHttpServer(
  handler: http.RequestListener,
  host = '127.0.0.1',
  port = 0,
): Promise<TestServer> {
  const requests: SeenRequest[] = [];
  const server = http.createServer((request, response) => {
    remember(requests, request);
    handler(request, response);
  });
  return track(server, host, requests, port);
}

export function startHttpsServer(
  credentials: { cert: string; key: string },
  handler: http.RequestListener,
  host = '127.0.0.1',
): Promise<TestServer> {
  const requests: SeenRequest[] = [];
  const server = https.createServer(
    { ...credentials, ALPNProtocols: ['h2', 'http/1.1'] },
    (request, response) => {
      remember(requests, request);
      handler(request, response);
    },
  );
  server.on('tlsClientError', () => {});
  return track(server, host, requests);
}

const FIXTURES = new URL('../fixtures/tls/', import.meta.url);

function pem(name: string): string {
  return fs.readFileSync(new URL(name, FIXTURES), 'utf8');
}

/** Test-only certificates and keys; see test/fixtures/tls/README.md. */
export const certs = {
  root: pem('root.pem'),
  intermediate: pem('intermediate.pem'),
  valid: { cert: pem('leaf-chain.pem'), key: pem('leaf.key') },
  missingIntermediate: { cert: pem('leaf.pem'), key: pem('leaf.key') },
  wrongHost: { cert: pem('wrong-host-chain.pem'), key: pem('wrong-host.key') },
  selfSigned: { cert: pem('self-signed.pem'), key: pem('self-signed.key') },
  expired: { cert: pem('expired-chain.pem'), key: pem('expired.key') },
};

/** Whether an address can be bound here (::1 needs IPv6; 127.0.0.2 is not available everywhere). */
export async function canBind(host: string): Promise<boolean> {
  const server = net.createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, () => resolve());
    });
    return true;
  } catch {
    return false;
  } finally {
    server.close();
  }
}

/** A port with nothing listening on it (bound, read, released). */
export async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
