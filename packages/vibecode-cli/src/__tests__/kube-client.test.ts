import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { listNamespacedPods, loadConnection } from '../lib/kube-client';

const kubeconfig = (server: string, user: string) => `
apiVersion: v1
kind: Config
current-context: c1
contexts:
- name: c1
  context: {cluster: k1, user: u1}
clusters:
- name: k1
  cluster:
    server: ${server}
    insecure-skip-tls-verify: true
users:
- name: u1
  user:
${user}
`;

describe('kube-client', () => {
  let dir: string;
  let server: http.Server;
  let port: number;
  let seen: { url?: string; auth?: string } = {};
  let status = 200;
  let body = '{"items":[]}';

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kubec-'));
    seen = {};
    status = 200;
    body = '{"items":[]}';
    server = http.createServer((req, res) => {
      seen = { url: req.url, auth: req.headers.authorization };
      res.statusCode = status;
      res.end(body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as any).port;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const writeCfg = (user: string) => {
    const f = path.join(dir, 'config');
    fs.writeFileSync(f, kubeconfig(`http://127.0.0.1:${port}/`, user));
    return { KUBECONFIG: f } as NodeJS.ProcessEnv;
  };

  it('lists pods with a bearer token from the kubeconfig', async () => {
    body = JSON.stringify({ items: [{ metadata: { name: 'p1' }, status: { phase: 'Running' } }] });
    const pods = await listNamespacedPods('team a', writeCfg('    token: abc123'));
    expect(seen.url).toBe('/api/v1/namespaces/team%20a/pods');
    expect(seen.auth).toBe('Bearer abc123');
    expect(pods[0].metadata?.name).toBe('p1');
  });

  it('reads a token from tokenFile relative to the kubeconfig', async () => {
    fs.writeFileSync(path.join(dir, 'tok'), 'filetoken\n');
    await listNamespacedPods('default', writeCfg('    tokenFile: tok'));
    expect(seen.auth).toBe('Bearer filetoken');
  });

  it('uses basic auth when username and password are set', async () => {
    await listNamespacedPods('default', writeCfg('    username: bob\n    password: pw'));
    expect(seen.auth).toBe(`Basic ${Buffer.from('bob:pw').toString('base64')}`);
  });

  it('gets a token from an exec credential plugin', async () => {
    const plugin = path.join(dir, 'plugin.sh');
    fs.writeFileSync(plugin, '#!/bin/sh\necho \'{"status":{"token":"exectok"}}\'\n', { mode: 0o755 });
    await listNamespacedPods('default', writeCfg(`    exec:\n      command: ${plugin}\n      apiVersion: client.authentication.k8s.io/v1`));
    expect(seen.auth).toBe('Bearer exectok');
  });

  it('rejects on a non-200 response and on invalid JSON', async () => {
    const env = writeCfg('    token: t');
    status = 403;
    await expect(listNamespacedPods('default', env)).rejects.toThrow('HTTP 403');
    status = 200;
    body = 'nope';
    await expect(listNamespacedPods('default', env)).rejects.toThrow('invalid JSON');
  });

  it('refuses unsupported auth-provider config and missing context', () => {
    expect(() => loadConnection(writeCfg('    auth-provider:\n      name: gcp'))).toThrow('auth-provider');
    const f = path.join(dir, 'empty');
    fs.writeFileSync(f, 'apiVersion: v1\n');
    expect(() => loadConnection({ KUBECONFIG: f })).toThrow('no current context');
  });

  it('fails clearly when there is no kubeconfig and no cluster', () => {
    expect(() => loadConnection({ KUBECONFIG: path.join(dir, 'absent') })).toThrow('not running in a cluster');
  });
});
