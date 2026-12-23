import React from 'react';
import { render } from 'ink-testing-library';
import { glob } from 'tinyglobby';
import fs from 'fs';
import axios from 'axios';
import FlyStatus, { findFlyTomlFiles, parseFlyToml, getFlyAppStatus } from '../commands/fly-status';

// Mock libraries
jest.mock('tinyglobby', () => ({ glob: jest.fn() }));
jest.mock('fs');
jest.mock('axios');

const mockedGlob = glob as jest.Mock;
const mockedFs = fs as jest.Mocked<typeof fs>;
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('Fly Status Command', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, FLY_API_TOKEN: 'test-token' };
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.clearAllMocks();
  });

  describe('getFlyAppStatus', () => {
    it('should return running status', async () => {
      mockedAxios.post.mockResolvedValue({ data: { data: { app: { status: 'running' } } } });
      const result = await getFlyAppStatus('my-app');
      expect(result).toEqual({ appName: 'my-app', status: 'running' });
    });

    it('should return stopped status', async () => {
      mockedAxios.post.mockResolvedValue({ data: { data: { app: { status: 'stopped' } } } });
      const result = await getFlyAppStatus('my-app');
      expect(result).toEqual({ appName: 'my-app', status: 'stopped' });
    });

    it('should return error on API failure', async () => {
      mockedAxios.post.mockRejectedValue(new Error('Network error'));
      const result = await getFlyAppStatus('my-app');
      expect(result).toEqual({ appName: 'my-app', status: 'error', error: 'API request failed' });
    });

    it('should return error if token is not set', async () => {
      delete process.env.FLY_API_TOKEN;
      const result = await getFlyAppStatus('my-app');
      expect(result).toEqual({ appName: 'my-app', status: 'error', error: 'FLY_API_TOKEN not set' });
    });
  });

  describe('parseFlyToml', () => {
    it('returns the app name from a typical fly.toml', () => {
      mockedFs.readFileSync.mockReturnValue(
        '# fly.toml\napp = "my-app"\nprimary_region = "ord"\n\n[build]\n  dockerfile = "Dockerfile"\n\n[[services]]\n  internal_port = 8080\n  protocol = "tcp"\n',
      );
      expect(parseFlyToml('fly.toml')).toBe('my-app');
    });

    it('supports TOML 1.0 values (inline tables, arrays, multi-line strings, dates)', () => {
      mockedFs.readFileSync.mockReturnValue(
        'app = \'literal-app\'\nbuilt = 1979-05-27T07:32:00Z\nports = [80, 443]\nenv = { A = "1", B = "2" }\nnote = """\nline1\nline2"""\n',
      );
      expect(parseFlyToml('fly.toml')).toBe('literal-app');
    });

    it('returns null when app is missing or not a string', () => {
      mockedFs.readFileSync.mockReturnValue('primary_region = "ord"\n');
      expect(parseFlyToml('fly.toml')).toBeNull();
      mockedFs.readFileSync.mockReturnValue('app = 5\n');
      expect(parseFlyToml('fly.toml')).toBeNull();
    });

    it('returns null for invalid TOML or an unreadable file', () => {
      mockedFs.readFileSync.mockReturnValue('app = = broken');
      expect(parseFlyToml('fly.toml')).toBeNull();
      mockedFs.readFileSync.mockImplementation(() => {
        throw new Error('ENOENT');
      });
      expect(parseFlyToml('fly.toml')).toBeNull();
    });
  });

  describe('FlyStatus Component', () => {
    it('should render the live status of applications', async () => {
      mockedGlob.mockResolvedValue(['fly.toml']);
      mockedFs.readFileSync.mockReturnValue('app = "live-app"');
      mockedAxios.post.mockResolvedValue({ data: { data: { app: { status: 'running' } } } });

      const { lastFrame } = render(<FlyStatus />);

      await new Promise(resolve => setTimeout(resolve, 100));

      expect(lastFrame()).toContain('live-app');
      expect(lastFrame()).toContain('running');
    });
  });
});
