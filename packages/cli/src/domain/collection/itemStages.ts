/** Safe phase receipts preserve real completed contracts without serializing transport errors. */
import { CliError, normalizeCliError } from '../../core/errors';

/** Keep controlled error codes and completed contract facts; never expose a transport exception or imply rollback. */
export function collectionItemStageError(
  error: unknown,
  input: { retainedContractIds: readonly string[]; directorySent: boolean; operationId?: string; collectionId: string },
): CliError {
  const safe = normalizeCliError(error);
  const receipts: string[] = [];
  const ids = [...new Set(input.retainedContractIds)];
  if (ids.length && !ids.every((id) => safe.message.includes(id)))
    receipts.push(`已建立/复用的合同仍保留：${ids.join(', ')}；不表示已获得授权，也未回滚合同。`);
  const phase = input.directorySent ? '目录请求已发送，结果按本次记录核验，勿重复执行。' : '目录请求未发送。';
  if (!safe.message.includes(phase)) receipts.push(phase);
  if (input.operationId)
    receipts.push(
      `请先 collection publish resume ${input.operationId} --resource id:${input.collectionId} 核验；显式 --apply --yes 只收尾，不重发。`,
    );
  return new CliError([safe.message, ...receipts].join('\n'), safe.code);
}
