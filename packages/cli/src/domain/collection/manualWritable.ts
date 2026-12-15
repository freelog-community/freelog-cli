/** One manual-directory write rule shared by edits and existing-item authorization. Read-only queries do not call it. */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { parseCollectionCollectRules } from './collectRules';
import type { ResolvedCollectionTarget } from './target';

/** Refuse manual writes for frozen/RSS/automatically collected directories without restricting read-only inspection. */
export async function assertCollectionManualWritable(
  target: ResolvedCollectionTarget,
  apis?: { getRules?: (params: Record<string, unknown>) => Promise<unknown> },
): Promise<void> {
  if (target.info.status === 2) throw new CliError('冻结合集不能修改目录草稿', 'COLLECTION_FROZEN');
  if (target.info.rssSource === 'yes' || (typeof target.info.feedUrl === 'string' && target.info.feedUrl.trim()))
    throw new CliError('RSS 合集不能手工修改目录', 'COLLECTION_RSS_READONLY');
  const getRules = apis?.getRules ?? ((params) => FServiceAPI.Resource.getCollectionCollectRules(params as never));
  const rules = parseCollectionCollectRules(await getRules({ resourceId: target.resourceId }));
  if (rules.status === 1) throw new CliError('自动收录开启时不能手工修改目录', 'COLLECTION_AUTO_COLLECTING');
}
