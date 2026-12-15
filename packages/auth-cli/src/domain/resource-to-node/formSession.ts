import type { HttpClient } from '../../http/client.js';
import type { AuthPrompts } from '../../ui/prompts.js';
import type { ResourceToNodeParams, ResourceToNodeResult } from '../../types.js';
import { buildCreatePresentableBody } from './form.js';
import { collectResourceToNodeForm } from './interact.js';
import { loadResourceToNodeContext } from './load.js';
import { submitResourceToNode } from './form.js';

export interface RunResourceToNodeOptions {
  http: HttpClient;
  prompts: AuthPrompts;
  params: ResourceToNodeParams;
}

export async function runResourceToNodeForm(options: RunResourceToNodeOptions): Promise<ResourceToNodeResult> {
  const { http, prompts, params } = options;
  const ctx = await loadResourceToNodeContext(http, {
    resourceId: params.resourceId,
    nodeId: params.nodeId,
    version: params.version,
  });
  const form = await collectResourceToNodeForm({
    http,
    ctx,
    prompts,
    presentableTitle: params.presentableTitle,
    presentableName: params.presentableName,
    policyIds: params.policyIds,
    yes: params.yes,
  });
  const body = buildCreatePresentableBody({
    nodeId: ctx.nodeId,
    version: ctx.version,
    resource: ctx.resource,
    presentableTitle: form.presentableTitle,
    presentableName: form.presentableName,
    autoUpdateStatus: ctx.autoUpdateStatus,
    policyIds: form.policyIds,
  });
  return submitResourceToNode(http, body);
}
