import React from 'react';
import { render } from 'ink-testing-library';
import K8sStatus, { getK8sPodStatus } from '../commands/k8s-status';
import { listNamespacedPods } from '../lib/kube-client';

jest.mock('../lib/kube-client');

const mockedList = listNamespacedPods as jest.MockedFunction<typeof listNamespacedPods>;

describe('K8s Status Command', () => {
  const mockListNamespacedPod = jest.fn();

  beforeEach(() => {
    mockedList.mockImplementation(async (ns: string) => (await mockListNamespacedPod(ns)).items);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getK8sPodStatus', () => {
    it('should return pod statuses on success', async () => {
      const mockPods = {
        items: [
          { metadata: { name: 'pod-1', creationTimestamp: new Date().toISOString() }, status: { phase: 'Running', containerStatuses: [{ restartCount: 0 }] } },
          { metadata: { name: 'pod-2', creationTimestamp: new Date().toISOString() }, status: { phase: 'Succeeded', containerStatuses: [{ restartCount: 2 }] } },
        ],
      };
      mockListNamespacedPod.mockResolvedValue(mockPods);

      const statuses = await getK8sPodStatus();
      expect(statuses).toHaveLength(2);
      expect(statuses[0].name).toBe('pod-1');
      expect(statuses[0].status).toBe('Running');
      expect(statuses[1].name).toBe('pod-2');
      expect(statuses[1].restarts).toBe(2);
    });

    it('should throw an error on API failure', async () => {
      mockListNamespacedPod.mockRejectedValue(new Error('API Error'));
      await expect(getK8sPodStatus()).rejects.toThrow('Failed to fetch pod status from Kubernetes.');
    });
  });

  describe('K8sStatus Component', () => {
    it('should render the list of pods', async () => {
      const mockPods = { items: [{ metadata: { name: 'ui-pod-1' }, status: { phase: 'Running' } }] };
      mockListNamespacedPod.mockResolvedValue(mockPods);

      const { lastFrame } = render(<K8sStatus />);

      await new Promise(resolve => setTimeout(resolve, 100));

      expect(lastFrame()).toContain('ui-pod-1');
      expect(lastFrame()).toContain('Running');
    });

    it('should render an error message on failure', async () => {
      mockListNamespacedPod.mockRejectedValue(new Error('API Error'));

      const { lastFrame } = render(<K8sStatus />);

      await new Promise(resolve => setTimeout(resolve, 100));

      expect(lastFrame()).toContain('Error: Failed to fetch pod status from Kubernetes.');
    });
  });
});
