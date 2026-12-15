/**
 * 节点+资源侧的展品整体授权事实，供独立check、普通上架和主题激活共同使用。
 * 合同authStatus仅是单份合同事实，不能替代此结果；本模块不签约、支付或维护未决记录。
 * 用于展品上架、主题和换版后的内部核验。失败/超时不猜授权，账号切换时拒绝返回旧主体结果。
 */
import { CliError } from '../../core/errors';
import { safePlatformMessage } from '../../core/platformError';
import { FServiceAPI } from '../../platform/api';
import { throwPlatformReadError } from '../../platform/readRequest';
import { object, responseData } from '../../platform/response';
import { assertNodeAccount, nodeId } from '../node/service';
import { exactId, operationScope, type ExhibitInput } from './access';

export type ExhibitAuthorizationResult = {
  exhibitId: string;
  nodeId: number;
  authType: 3;
  isAuth: boolean;
  authCode?: number;
  referee?: number;
  defaulterIdentityType?: number;
  error?: string;
};

/** 读取已由调用方核实归属的精确展品；这里只投影可信授权结果，不读取合同或本地稿。 */
export async function readExhibitAuthResult(
  input: ExhibitInput,
  node: number,
  exhibitId: string,
  invalidCode = 'EXHIBIT_AUTH_RESULT_INVALID',
): Promise<ExhibitAuthorizationResult> {
  const scope = operationScope(input);
  const params = { nodeId: nodeId(node), authType: 3 as const, presentableIds: exactId(exhibitId) };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new CliError('展品授权查询超时，未继续操作', invalidCode));
      }, 30_000);
    });
    const read =
      input.apis?.batchAuth ??
      ((p) =>
        FServiceAPI.Exhibit.batchAuth(p as never, {
          timeout: 30_000,
          signal: controller.signal,
        }));
    const response = await Promise.race([read(params), deadline]);
    const rows = responseData(response, invalidCode);
    if (object(response) && 'errcode' in response && response.errcode !== 0)
      throw new CliError('展品授权响应的成功码不一致', invalidCode);
    if (
      !Array.isArray(rows) ||
      rows.length !== 1 ||
      !object(rows[0]) ||
      rows[0].presentableId !== exhibitId ||
      (rows[0].nodeId !== undefined && rows[0].nodeId !== node) ||
      typeof rows[0].isAuth !== 'boolean'
    )
      throw new CliError('展品授权结果不完整或不属于目标', invalidCode);
    const row = rows[0];
    const result: ExhibitAuthorizationResult = { exhibitId, nodeId: node, authType: 3, isAuth: row.isAuth as boolean };
    for (const key of ['authCode', 'referee', 'defaulterIdentityType'] as const) {
      if (row[key] !== undefined) {
        if (!Number.isSafeInteger(row[key])) throw new CliError('展品授权诊断字段不可信', invalidCode);
        result[key] = Number(row[key]);
      }
    }
    if (row.error !== undefined) {
      if (typeof row.error !== 'string') throw new CliError('展品授权错误说明不可信', invalidCode);
      result.error = safePlatformMessage(row.error) ?? '平台未返回可展示的授权错误说明';
    }
    return result;
  } catch (error) {
    if (error instanceof CliError) throw error;
    return throwPlatformReadError(error, { code: invalidCode, message: '展品授权查询失败，未继续操作' });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort();
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/** 上架前提与查询结果分开；拒绝时尚未创建本次远端意图，不付款或自动修复授权。 */
export async function assertExhibitAuthorized(input: ExhibitInput, node: number, exhibitId: string): Promise<void> {
  const result = await readExhibitAuthResult(input, node, exhibitId);
  if (!result.isAuth)
    throw new CliError(
      `展品尚未通过所属节点及资源侧授权，请到 Console 核对展品 ${exhibitId} 的资源授权`,
      'EXHIBIT_AUTH_REQUIRED',
    );
}
