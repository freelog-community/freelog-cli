/** Aligns with authorization-processor `MainAppType`. */
export type AuthScene =
  | 'resourceToNode'
  | 'resourceInMarkdownEditor'
  | 'resourceInVersionUpdate'
  | 'resourceInBatchPublish'
  | 'resourceInfo'
  | 'resourceDepAuth'
  | 'resourceInExhibit'
  | 'objectInStorage'
  | 'exhibitInRuntime'
  | 'resourcesPool'
  | 'contractDetail';

export const AUTH_SCENES: readonly AuthScene[] = [
  'resourceToNode',
  'resourceInMarkdownEditor',
  'resourceInVersionUpdate',
  'resourceInBatchPublish',
  'resourceInfo',
  'resourceDepAuth',
  'resourceInExhibit',
  'objectInStorage',
  'exhibitInRuntime',
  'resourcesPool',
  'contractDetail',
] as const;

export type AuthEnv = 'dev' | 'test' | 'prod';

export interface CreateAuthSessionOptions {
  token: string;
  env: AuthEnv;
  /**
   * 可选。freelog-cli 在 dev/test 登录后主要靠 Cookie（authInfo/uid）；
   * 有则随请求附带，与 tools-lib getHeaders 一致。
   */
  cookie?: string;
}

export interface ResourceToNodeParams {
  scene: 'resourceToNode';
  resourceId: string;
  nodeId: number;
  /** 普通资源默认最新已发行版本，资源合集固定 1.0.0。 */
  version?: string;
  /** Optional prefill for title prompt default when omitted from interactive default chain. */
  presentableTitle?: string;
  /**
   * 显式传入时直接校验并使用，不重复询问；未提供时交互补齐。
   * `yes`：可省略；省略则用资源短名默认，且不再提问。
   */
  presentableName?: string;
  policyIds?: readonly string[];
  /**
   * true：非交互。须已提供 policyIds；presentableName 可省略（默认资源短名）；跳过全部提问与最终确认。
   * false/缺省：交互（仅补缺字段，仍作最终确认）。
   */
  yes?: boolean;
}

export type SceneRunParams = ResourceToNodeParams | { scene: Exclude<AuthScene, 'resourceToNode'> };

export interface ResourceToNodeResult {
  presentableId: string;
  nodeId: number;
}

export type SceneRunResult = ResourceToNodeResult;

export interface ResourcePolicy {
  policyId: string;
  policyName: string;
  /** 平台翻译后的完整条款，用于选择及最终确认；不能凭名称推断免费。 */
  policyText: string;
  status: number;
}

export interface ResourceInfo {
  resourceId: string;
  resourceTitle: string;
  resourceName: string;
  resourceTypeCode: string;
  subjectType: number;
  policies: ResourcePolicy[];
  latestVersion?: string;
}

export interface CreatePresentableBody {
  nodeId: number;
  resourceId: string;
  version: string;
  presentableTitle: string;
  presentableName: string;
  autoUpdateStatus: 0 | 1;
  batchSignContracts: Array<{
    resourceId: string;
    subjectType: number;
    policyIds: string[];
  }>;
  authExcludedItems: [];
}
