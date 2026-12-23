import React from 'react';
import { render } from 'ink-testing-library';
import { App } from '../index';
import { glob } from 'tinyglobby';

// Mock the ESM-only Kubernetes client, which Jest cannot load under CommonJS
jest.mock('@kubernetes/client-node', () => ({ KubeConfig: jest.fn(), CoreV1Api: jest.fn() }));

// Mock tinyglobby since the fly-status command uses it
jest.mock('tinyglobby', () => ({
  glob: jest.fn(),
}));

const mockedGlob = glob as jest.Mock;

describe('CLI App Routing', () => {
  it('should render the help message by default', () => {
    const { lastFrame } = render(<App args={[]} />);
    expect(lastFrame()).toContain('Welcome to VibeCode CLI!');
    expect(lastFrame()).toContain('fly-status');
  });

  it('should render the FlyStatus component when passed the fly-status argument', () => {
    mockedGlob.mockResolvedValue([]);
    const { lastFrame } = render(<App args={['fly-status']} />);
    expect(lastFrame()).toContain('Checking Fly.io application status...');
  });
});
