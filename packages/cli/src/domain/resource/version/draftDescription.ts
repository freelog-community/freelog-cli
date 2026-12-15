/** 工作稿描述：只有更新稿（有 fromVersion）能改；首版稿描述恒空串。 */

import { CliError } from '../../../core/errors';
import { writeDraft } from '../../../local/draft';
import { beginDraftEdit } from './draftEdit';
import { withProjectLock } from '../../../local/lock';

/** 只写工作稿的 description 字段；只有更新稿（有 fromVersion）能改，首版稿失败；线上描述走 version description。 */
export async function setDraftDescription(cwd: string, description: string, file?: string): Promise<string> {
  return withProjectLock(cwd, () => setDraftDescriptionLocked(cwd, description, file), 'version-draft-description');
}

async function setDraftDescriptionLocked(cwd: string, description: string, file?: string): Promise<string> {
  const edit = await beginDraftEdit(cwd, { file });
  const { identity, draft } = edit;
  if (!draft.fromVersion) {
    // i18n: cli.draft.description_first
    throw new CliError('首版稿不能改描述，发行后用 version description', 'DRAFT_DESCRIPTION_FIRST');
  }
  draft.description = description;
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return description;
}
