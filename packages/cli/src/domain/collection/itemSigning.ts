/**
 * 添加单品前核验必要上抛合同：只复用正确合集主体的生效合同，缺项先去浏览器处理。
 * 乙方是资源合集(type=4)，甲方类型来自真实来源详情；既不是个人合同，也不是单品自己的合同。
 * 合同成立不等于已付款/当前授权，更不等于目录已写入；目录阶段由 items.ts 继续。
 * 本函数不签新合同；旧签约现场仍由 collection publish resume <操作ID> 只读核验。
 * 业务依据：engineering/产品设计/PHASE/合集/单品/01-添加单品.md。
 */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import type { InteractionOptions } from '../../ports/interaction';
import { querySubjectContracts, isContractId, type ContractFact } from '../authorization/contracts/facts';
import { readContractSubjects, assertContractSubjectsUnchanged } from '../authorization/contracts/subjects';
import { browserContractRequired } from '../authorization/browser';
import { collectionOperationScope, assertCollectionOperationActor } from './operations';
import type { RemoteOperationScope } from '../../local/remoteOperations';
import type { CollectionItemApis } from './items';
import { collectionItemStageError } from './itemStages';

type Candidate = { resourceId: string; version: string; upcasts: string[] };
type Input = InteractionOptions & {
  cwd: string;
  homeDir?: string;
  yes?: boolean;
  collectionId: string;
  candidates: Candidate[];
  signPolicies?: readonly string[];
  apis?: CollectionItemApis;
};

/** 整批先读合同；任何必要上抛缺合同均在目录写入前拒绝，不再询问新签策略。 */
export async function planCollectionItemSigning(input: Input) {
  const upstreamIds = [...new Set(input.candidates.flatMap((item) => item.upcasts))];
  const selections = new Map<string, string>();
  for (const raw of input.signPolicies ?? []) {
    const parts = raw.split('=');
    if (
      parts.length !== 2 ||
      !isContractId(parts[0]) ||
      !isContractId(parts[1]) ||
      !upstreamIds.includes(parts[0]) ||
      selections.has(parts[0])
    )
      throw new CliError('上游签约映射必须唯一且属于本次必要上抛', 'COLLECTION_ITEM_SIGN_POLICY_INVALID');
    selections.set(parts[0], parts[1]);
  }
  const info = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  const subjects = await readContractSubjects(upstreamIds, info);
  const assertSubjects = () => assertContractSubjectsUnchanged(subjects, info);
  const readContracts = () =>
    upstreamIds.length
      ? querySubjectContracts({
          subjects,
          licensee: { id: input.collectionId, type: 4 },
          query: input.apis?.batchContracts,
        })
      : Promise.resolve([] as ContractFact[]);
  const before = await readContracts();
  for (const sourceId of upstreamIds) {
    const policyId = selections.get(sourceId);
    const active = before.filter(
      (row) => row.subjectId === sourceId && row.status === 0 && (!policyId || row.policyId === policyId),
    );
    if (active.length) continue;
    throw browserContractRequired({
      licensee: { id: input.collectionId, type: 4 },
      subjects: [subjects.find((row) => row.id === sourceId)!],
    });
  }
  return { upstreamIds, subjects, selections, readContracts, assertSubjects };
}

/** Caller holds project/account locks; re-read every required contract immediately before catalogue work. */
export async function executeCollectionItemSigning(
  input: Input & {
    plan: Awaited<ReturnType<typeof planCollectionItemSigning>>;
    revalidate: () => Promise<void>;
    scope?: RemoteOperationScope;
    onRetainedContract?: (contractId: string) => void;
  },
) {
  const scope = input.scope ?? collectionOperationScope(input);
  try {
    await input.revalidate();
    await input.plan.assertSubjects();
    const current = await input.plan.readContracts();
    await input.plan.assertSubjects();
    assertCollectionOperationActor(input, scope);
    const contracts = current.filter(
      (row) =>
        row.status === 0 &&
        (!input.plan.selections.has(row.subjectId) || input.plan.selections.get(row.subjectId) === row.policyId),
    );
    const missing = input.plan.subjects.filter((subject) => !contracts.some((row) => row.subjectId === subject.id));
    if (missing.length)
      throw browserContractRequired({ licensee: { id: input.collectionId, type: 4 }, subjects: missing });
    for (const contract of contracts) input.onRetainedContract?.(contract.contractId);
    return contracts;
  } catch (error) {
    throw collectionItemStageError(error, {
      retainedContractIds: [],
      directorySent: false,
      collectionId: input.collectionId,
    });
  }
}
