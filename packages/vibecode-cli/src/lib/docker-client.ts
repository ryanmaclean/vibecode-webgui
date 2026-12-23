import http from 'http';

/** The subset of the Docker Engine "List containers" response this CLI reads. */
export interface DockerContainer {
  Id: string;
  Names: string[];
  Image: string;
  State: string;
  Status: string;
}

const DEFAULT_SOCKET = '/var/run/docker.sock';

/**
 * Resolves where the Docker Engine API is reachable, using the same DOCKER_HOST
 * convention as the docker CLI: unix:///path, tcp://host:port or http://host:port.
 * TLS endpoints (https:// or DOCKER_TLS_VERIFY) are not supported.
 */
export const resolveDockerEndpoint = (
  env: NodeJS.ProcessEnv = process.env,
): http.RequestOptions => {
  const host = env.DOCKER_HOST;
  if (!host) return { socketPath: DEFAULT_SOCKET };
  if (host.startsWith('unix://')) return { socketPath: host.slice('unix://'.length) };
  if (host.startsWith('/')) return { socketPath: host };
  const m = /^(?:tcp|http):\/\/([^:/]+)(?::(\d+))?\/?$/.exec(host);
  if (!m) throw new Error(`Unsupported DOCKER_HOST: ${host}`);
  return { host: m[1], port: m[2] ? Number(m[2]) : 2375 };
};

const getJson = <T>(endpoint: http.RequestOptions, path: string): Promise<T> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { ...endpoint, path, method: 'GET', headers: { Accept: 'application/json' }, timeout: 10000 },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode !== 200) {
            reject(new Error(`Docker API returned HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(body) as T);
          } catch (e) {
            reject(new Error('Docker API returned invalid JSON'));
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Docker API request timed out')));
    req.on('error', reject);
    req.end();
  });

/** GET /containers/json: running containers (the equivalent of `docker ps`). */
export const listContainers = (env: NodeJS.ProcessEnv = process.env): Promise<DockerContainer[]> =>
  getJson<DockerContainer[]>(resolveDockerEndpoint(env), '/containers/json');
