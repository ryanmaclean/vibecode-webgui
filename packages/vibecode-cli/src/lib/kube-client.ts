import http from 'http';
import https from 'https';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { parse as parseYaml } from 'yaml';

/** The subset of the Kubernetes Pod object this CLI reads. */
export interface KubePod {
  metadata?: { name?: string; creationTimestamp?: string };
  status?: { phase?: string; containerStatuses?: { restartCount: number }[] };
}

interface Connection {
  server: string;
  ca?: Buffer;
  cert?: Buffer;
  key?: Buffer;
  insecure: boolean;
  token?: string;
  basic?: string;
  exec?: { command: string; args?: string[]; env?: { name: string; value: string }[] };
}

const readData = (inline: unknown, file: unknown, baseDir: string): Buffer | undefined => {
  if (typeof inline === 'string') return Buffer.from(inline, 'base64');
  if (typeof file === 'string') return fs.readFileSync(path.resolve(baseDir, file));
  return undefined;
};

/**
 * Builds connection settings from a kubeconfig (KUBECONFIG, else ~/.kube/config,
 * with first-file-wins for a path list) or, when none exists, the in-cluster
 * service account. Supports bearer token (inline or file), client certificate,
 * basic auth, CA data/file, insecure-skip-tls-verify and exec credential plugins.
 * Auth providers that need a bundled SDK (legacy auth-provider: gcp/azure/oidc)
 * are not supported; use an exec plugin instead.
 */
export const loadConnection = (env: NodeJS.ProcessEnv = process.env): Connection => {
  const paths = (env.KUBECONFIG ? env.KUBECONFIG.split(path.delimiter) : [path.join(os.homedir(), '.kube', 'config')]).filter(
    (p) => p && fs.existsSync(p),
  );
  if (paths.length === 0) return inCluster(env);

  const file = paths[0];
  const cfg: any = parseYaml(fs.readFileSync(file, 'utf8'));
  const baseDir = path.dirname(file);
  const ctxName = cfg['current-context'];
  const ctx = (cfg.contexts ?? []).find((c: any) => c.name === ctxName)?.context;
  if (!ctx) throw new Error('kubeconfig has no current context');
  const cluster = (cfg.clusters ?? []).find((c: any) => c.name === ctx.cluster)?.cluster;
  if (!cluster?.server) throw new Error('kubeconfig cluster has no server');
  const user = (cfg.users ?? []).find((u: any) => u.name === ctx.user)?.user ?? {};
  if (user['auth-provider']) throw new Error('kubeconfig auth-provider is not supported; use an exec plugin');

  const conn: Connection = {
    server: String(cluster.server).replace(/\/+$/, ''),
    ca: readData(cluster['certificate-authority-data'], cluster['certificate-authority'], baseDir),
    cert: readData(user['client-certificate-data'], user['client-certificate'], baseDir),
    key: readData(user['client-key-data'], user['client-key'], baseDir),
    insecure: cluster['insecure-skip-tls-verify'] === true,
  };
  if (typeof user.token === 'string') conn.token = user.token;
  else if (typeof user.tokenFile === 'string') conn.token = fs.readFileSync(path.resolve(baseDir, user.tokenFile), 'utf8').trim();
  else if (user.username && user.password) conn.basic = Buffer.from(`${user.username}:${user.password}`).toString('base64');
  else if (user.exec?.command) conn.exec = user.exec;
  return conn;
};

const inCluster = (env: NodeJS.ProcessEnv): Connection => {
  const dir = '/var/run/secrets/kubernetes.io/serviceaccount';
  if (!env.KUBERNETES_SERVICE_HOST || !fs.existsSync(path.join(dir, 'token'))) {
    throw new Error('No kubeconfig found and not running in a cluster');
  }
  const host = env.KUBERNETES_SERVICE_HOST.includes(':') ? `[${env.KUBERNETES_SERVICE_HOST}]` : env.KUBERNETES_SERVICE_HOST;
  return {
    server: `https://${host}:${env.KUBERNETES_SERVICE_PORT ?? '443'}`,
    ca: fs.readFileSync(path.join(dir, 'ca.crt')),
    token: fs.readFileSync(path.join(dir, 'token'), 'utf8').trim(),
    insecure: false,
  };
};

const execToken = (spec: NonNullable<Connection['exec']>): Promise<string> =>
  new Promise((resolve, reject) => {
    const env = { ...process.env, ...Object.fromEntries((spec.env ?? []).map((e) => [e.name, e.value])) };
    execFile(spec.command, spec.args ?? [], { env, timeout: 30000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(new Error('Kubernetes exec credential plugin failed'));
      try {
        const token = JSON.parse(stdout)?.status?.token;
        if (typeof token !== 'string') throw new Error('no token');
        resolve(token);
      } catch {
        reject(new Error('Kubernetes exec credential plugin returned no token'));
      }
    });
  });

/** GET /api/v1/namespaces/<ns>/pods. */
export const listNamespacedPods = async (
  namespace: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<KubePod[]> => {
  const conn = loadConnection(env);
  const token = conn.token ?? (conn.exec ? await execToken(conn.exec) : undefined);
  const url = new URL(`${conn.server}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods`);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  else if (conn.basic) headers.Authorization = `Basic ${conn.basic}`;

  const lib = url.protocol === 'https:' ? https : http;
  const options: https.RequestOptions = {
    method: 'GET',
    headers,
    timeout: 15000,
    ...(url.protocol === 'https:'
      ? { ca: conn.ca, cert: conn.cert, key: conn.key, rejectUnauthorized: !conn.insecure }
      : {}),
  };
  return new Promise((resolve, reject) => {
    const req = lib.request(url, options, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`Kubernetes API returned HTTP ${res.statusCode}`));
        try {
          resolve((JSON.parse(Buffer.concat(chunks).toString('utf8')).items ?? []) as KubePod[]);
        } catch {
          reject(new Error('Kubernetes API returned invalid JSON'));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Kubernetes API request timed out')));
    req.on('error', reject);
    req.end();
  });
};
