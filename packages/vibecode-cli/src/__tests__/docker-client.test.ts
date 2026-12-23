import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { listContainers, resolveDockerEndpoint } from '../lib/docker-client';

describe('docker-client', () => {
  describe('resolveDockerEndpoint', () => {
    it('defaults to the standard socket', () => {
      expect(resolveDockerEndpoint({})).toEqual({ socketPath: '/var/run/docker.sock' });
    });
    it('parses unix://, bare paths and tcp://', () => {
      expect(resolveDockerEndpoint({ DOCKER_HOST: 'unix:///run/user/1000/docker.sock' })).toEqual({
        socketPath: '/run/user/1000/docker.sock',
      });
      expect(resolveDockerEndpoint({ DOCKER_HOST: '/tmp/d.sock' })).toEqual({ socketPath: '/tmp/d.sock' });
      expect(resolveDockerEndpoint({ DOCKER_HOST: 'tcp://10.1.2.3:2376' })).toEqual({ host: '10.1.2.3', port: 2376 });
      expect(resolveDockerEndpoint({ DOCKER_HOST: 'tcp://dockerhost' })).toEqual({ host: 'dockerhost', port: 2375 });
    });
    it('rejects unsupported schemes', () => {
      expect(() => resolveDockerEndpoint({ DOCKER_HOST: 'ssh://user@host' })).toThrow('Unsupported DOCKER_HOST');
    });
  });

  describe('listContainers against a local unix-socket server', () => {
    let dir: string;
    let sock: string;
    let server: http.Server;
    let handler: http.RequestListener;

    beforeEach(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dockc-'));
      sock = path.join(dir, 'd.sock');
      server = http.createServer((req, res) => handler(req, res));
      await new Promise<void>((r) => server.listen(sock, r));
    });
    afterEach(async () => {
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('requests /containers/json and returns the parsed list', async () => {
      let seen = '';
      handler = (req, res) => {
        seen = `${req.method} ${req.url}`;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify([{ Id: 'abc', Names: ['/web'], Image: 'nginx', State: 'running', Status: 'Up 1h' }]));
      };
      const list = await listContainers({ DOCKER_HOST: `unix://${sock}` });
      expect(seen).toBe('GET /containers/json');
      expect(list).toEqual([{ Id: 'abc', Names: ['/web'], Image: 'nginx', State: 'running', Status: 'Up 1h' }]);
    });

    it('rejects on a non-200 response', async () => {
      handler = (_req, res) => {
        res.statusCode = 500;
        res.end('boom');
      };
      await expect(listContainers({ DOCKER_HOST: `unix://${sock}` })).rejects.toThrow('HTTP 500');
    });

    it('rejects on invalid JSON', async () => {
      handler = (_req, res) => res.end('not json');
      await expect(listContainers({ DOCKER_HOST: `unix://${sock}` })).rejects.toThrow('invalid JSON');
    });

    it('rejects when the socket does not exist', async () => {
      await expect(listContainers({ DOCKER_HOST: `unix://${path.join(dir, 'missing.sock')}` })).rejects.toThrow();
    });
  });
});
