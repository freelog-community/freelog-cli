/** 确认后只提交一次；创建结果不确定时直接返回错误，不保存本地恢复状态。 */
import { ApiResponseError, classifyApiResponse } from '@freelog-cli/tools-lib2/node';
import { AuthCommandError } from '../../module/error.js';
import { postPresentable } from '../../api/presentables.js';
import { buildCreatePresentableBody } from './form.js';
import { object } from './queries.js';
import type { SigningContext } from './load.js';
import type { ExhibitAddInput } from './run.js';
import type { CollectedResourceToNodeForm } from './interact.js';

function unknownCreation() {
  return new AuthCommandError('创建展品结果未确认，请查询节点展品，勿直接重试', 'EXHIBIT_CREATE_UNKNOWN', {
    category: 'result_unknown',
  });
}

export async function submitSigning(
  input: ExhibitAddInput,
  context: SigningContext,
  form: CollectedResourceToNodeForm,
) {
  input.runtime.assertAccount();
  const body = buildCreatePresentableBody({
    nodeId: context.nodeId,
    version: context.version,
    resource: context.resource,
    presentableTitle: form.presentableTitle,
    presentableName: form.presentableName,
    autoUpdateStatus: context.autoUpdateStatus,
    policyIds: form.policyIds,
  });
  let raw: unknown;
  try {
    raw = await (input.apis?.createPresentable ?? postPresentable)({ ...body });
  } catch (error) {
    if (error instanceof ApiResponseError && error.rejection) throw error;
    // 通用超时和取消不能确定 POST 是否已生效，确认及账号检查在请求发出前处理。
    if (error instanceof AuthCommandError && error.category !== 'other' && error.category !== 'cancelled') throw error;
    throw unknownCreation();
  }
  const response = classifyApiResponse(raw);
  if (response.kind === 'rejected') throw new ApiResponseError('平台拒绝创建展品', raw, response.errCode);
  if (response.kind !== 'success' || !object(raw)) throw unknownCreation();
  const data: unknown = Object.getOwnPropertyDescriptor(raw, 'data')?.value;
  if (!object(data)) throw unknownCreation();
  const exhibitId: unknown = Object.getOwnPropertyDescriptor(data, 'presentableId')?.value;
  if (typeof exhibitId !== 'string' || !exhibitId.trim()) throw unknownCreation();
  return {
    exhibitId,
    nodeId: context.nodeId,
    resourceId: context.source.resourceId,
    version: context.version,
    reused: false,
    paymentPerformed: false,
  };
}
