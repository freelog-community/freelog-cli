import type { AuthRuntime } from '../../module/contract.js';

export type PlatformRead = (params: Record<string, unknown>) => Promise<unknown>;
export type NodeSigningApis = Partial<
  Record<
    | 'nodeList'
    | 'nodeDetails'
    | 'resourceInfo'
    | 'resourceVersions'
    | 'typeInfo'
    | 'presentableDetails'
    | 'presentableList'
    | 'contracts'
    | 'createPresentable',
    PlatformRead
  >
>;
export type NodeSigningInput = {
  runtime: AuthRuntime;
  apis?: NodeSigningApis;
  yes?: boolean;
};
export type Source = {
  resourceId: string;
  resourceName: string;
  resourceTitle: string;
  subjectType: 1 | 4;
  resourceTypeCode: string;
  latestVersion: string;
  status: number;
  policies: unknown[];
  baseUpcastResources: unknown[];
};
export type OwnedNode = { nodeId: number; nodeTitle: string; nodeName: string };
export type ExhibitFact = {
  presentableId: string;
  nodeId: number;
  presentableName: string;
  onlineStatus: 0 | 1;
  resourceId: string;
};
