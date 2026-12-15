import { AuthCliError } from '../errors.js';
import type { HttpClient } from '../http/client.js';
import type { AuthPrompts } from '../ui/prompts.js';
import type { AuthScene, SceneRunParams, SceneRunResult } from '../types.js';
import { AUTH_SCENES } from '../types.js';
import { runResourceToNodeForm } from './resource-to-node/formSession.js';

export interface SceneHandlerContext {
  http: HttpClient;
  prompts: AuthPrompts;
}

type SceneHandler = (ctx: SceneHandlerContext, params: SceneRunParams) => Promise<SceneRunResult>;

const handlers: Partial<Record<AuthScene, SceneHandler>> = {
  resourceToNode: async (ctx, params) => {
    if (params.scene !== 'resourceToNode') {
      throw new AuthCliError('场景参数不匹配', 'INVALID_SCENE_PARAMS');
    }
    return runResourceToNodeForm({ http: ctx.http, prompts: ctx.prompts, params });
  },
};

export function isAuthScene(value: string): value is AuthScene {
  return (AUTH_SCENES as readonly string[]).includes(value);
}

export async function dispatchScene(ctx: SceneHandlerContext, params: SceneRunParams): Promise<SceneRunResult> {
  const handler = Object.hasOwn(handlers, params.scene) ? handlers[params.scene] : undefined;
  if (!handler) {
    throw new AuthCliError(`场景尚未实现: ${params.scene}`, 'SCENE_NOT_IMPLEMENTED');
  }
  return handler(ctx, params);
}
