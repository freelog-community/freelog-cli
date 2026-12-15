/**
 * 节点自建合集创建，不签资源、不调用授权包。发送前持久化独立意图，未知结果只读恢复，绝不重发。
 * 同名查询必须明确null才允许创建；成功ACK仍须按名称和精确ID分别读回。
 */
import { CliError, machineCliError, normalizeCliError } from '../../../core/errors';
import { failureMetadata } from '../../../core/errorOutcome';
import { platformFailureMessage } from '../../../core/platformError';
import { normalizePlatformName } from '../../../core/platformName';
import { headlessPrompts } from '../../../core/headlessInteraction';
import { FServiceAPI, ApiResponseError } from '../../../platform/api';
import { object, request } from '../../../platform/response';
import { verifiedWriteRequest } from '../../../platform/writeResponse';
import {
  createRemoteOperation,
  markRemoteOperationSending,
  markRemoteOperationRejected,
  closeRemoteOperation,
  withRemoteOperationsLock,
  type RemoteOperationSnapshot,
} from '../../../local/remoteOperations';
import type { ExhibitCollectionCreatePlan } from '../../../local/exhibitCollectionOperationPlans';
import { assertNodeAccount, loadOwnedNode, nodeId } from '../../node/service';
import { assertNoNodePending } from '../../node/pending';
import { digest, exactId, operationScope } from '../access';
import { exhibitInfoPreview, prepareExhibitInfo, updateExhibitInfo } from '../info';
import {
  parseCollection,
  readCollection,
  withCollectionActor,
  type CollectionFact,
  type CollectionInput,
} from './access';
import { chooseExhibitCollectionType, resolveExhibitCollectionType } from './types';

async function lookup(input: CollectionInput, plan: ExhibitCollectionCreatePlan) {
  return request(
    input.apis?.presentableDetails ?? ((p) => FServiceAPI.Exhibit.presentableDetails(p as never)),
    {
      nodeId: plan.nodeId,
      presentableName: plan.presentableName,
      isLoadPolicyInfo: 1,
      isLoadResourceDetailInfo: 1,
      isLoadVersionProperty: 1,
    },
    'EXHIBIT_COLLECTION_LOOKUP_INVALID',
  );
}

/** 只比较创建意图的身份；合同加载等读取选项会改变附加字段，不能影响创建/恢复结论。 */
function creationIdentity(value: CollectionFact) {
  const { exhibit } = value;
  return {
    presentableId: exhibit.presentableId,
    nodeId: exhibit.nodeId,
    subjectType: exhibit.subjectType,
    presentableName: exhibit.presentableName,
    presentableTitle: exhibit.presentableTitle,
    resourceTypeCode: value.resourceTypeCode,
  };
}
function matches(raw: unknown, plan: ExhibitCollectionCreatePlan) {
  const result = parseCollection(raw);
  if (
    result.exhibit.nodeId !== plan.nodeId ||
    result.exhibit.presentableName !== plan.presentableName ||
    result.exhibit.presentableTitle !== plan.presentableTitle ||
    result.resourceTypeCode !== plan.resourceTypeCode
  )
    throw new CliError('创建读回与本次展品合集意图不一致', 'EXHIBIT_COLLECTION_CREATE_UNCONFIRMED');
  return result;
}

/** Keep creation and optional info edits as separately verified platform writes. */
export async function createExhibitCollection(
  input: CollectionInput & {
    node: number;
    title?: string;
    name?: string;
    type?: string;
    cover?: string;
    intro?: string;
    tags?: string[];
  },
) {
  const scope = operationScope(input);
  const { cwd, cover, intro, tags } = input;
  const prepared = [cover, intro, tags].some((value) => value !== undefined)
    ? prepareExhibitInfo({ cwd, cover, intro, tags })
    : undefined;
  let verifiedCreation: CollectionFact | undefined;
  const creation = withCollectionActor(input, () =>
    withRemoteOperationsLock(scope, async () => {
      const node = await loadOwnedNode({ ...input, node: nodeId(input.node) });
      assertNodeAccount(input, scope.userId, scope.env);
      assertNoNodePending(scope, node.nodeId);
      const prompts = input.prompts ?? headlessPrompts;
      const field = async (value: string | undefined, message: string) => {
        if (value !== undefined) return value;
        if (!prompts.isInteractive())
          throw new CliError('请提供 --title、--name 和 --type', 'EXHIBIT_COLLECTION_FIELDS_REQUIRED');
        return prompts.askInput(message, 'stderr');
      };
      const title = (await field(input.title, '展品合集标题')).trim();
      const originalName = await field(input.name, '展品合集授权标识');
      const name = normalizePlatformName(originalName.trim());
      if (!title || title.length > 100)
        throw new CliError('展品合集标题须1至100字符', 'EXHIBIT_COLLECTION_TITLE_INVALID');
      if (!name || name.length > 60)
        throw new CliError('展品合集授权标识规范化后须1至60字符', 'EXHIBIT_COLLECTION_NAME_INVALID');
      const typeCode = input.type ?? (await chooseExhibitCollectionType(input));
      const type = await resolveExhibitCollectionType(input, typeCode);
      const plan: ExhibitCollectionCreatePlan = {
        nodeId: node.nodeId,
        presentableName: name,
        presentableTitle: title,
        resourceTypeCode: type.code,
      };
      if ((await lookup(input, plan)) !== null)
        throw new CliError('该节点已存在相同授权标识的展品', 'EXHIBIT_COLLECTION_NAME_EXISTS');
      assertNodeAccount(input, scope.userId, scope.env);
      await prompts.confirmWrite(
        JSON.stringify(
          {
            create: plan,
            typePath: type.path,
            ...(originalName.trim() === name ? {} : { originalName }),
            ...(prepared ? { detailsAfterCreate: exhibitInfoPreview(prepared.explicit, prepared.cover) } : {}),
          },
          null,
          2,
        ),
        input.yes,
        'stderr',
      );
      assertNodeAccount(input, scope.userId, scope.env);
      await loadOwnedNode({ ...input, node: node.nodeId });
      const freshType = await resolveExhibitCollectionType(input, type.code);
      if (freshType.code !== type.code || (await lookup(input, plan)) !== null)
        throw new CliError('确认期间节点标识或类型已变化，请重新核对', 'EXHIBIT_COLLECTION_CHANGED');
      assertNodeAccount(input, scope.userId, scope.env);
      assertNoNodePending(scope, node.nodeId);
      let record = createRemoteOperation(scope, {
        kind: 'exhibit-collection-create',
        targetType: 2,
        targetId: String(node.nodeId),
        sourceId: String(node.nodeId),
        policyIds: [],
        previousIds: [],
        requestSha256: digest(plan),
        collectionCreatePlan: plan,
      });
      record = markRemoteOperationSending(scope, record);
      let acknowledged = false;
      try {
        const data = await verifiedWriteRequest(
          input.apis?.createCollection ?? ((p) => FServiceAPI.Exhibit.createPresentableCollection(p as never)),
          plan,
        );
        acknowledged = true;
        if (!object(data)) throw new CliError('创建响应没有精确展品ID', 'EXHIBIT_COLLECTION_CREATE_UNCONFIRMED');
        const id = exactId(data.presentableId);
        const byName = matches(await lookup(input, plan), plan);
        const byId = await readCollection(input, id);
        if (byName.exhibit.presentableId !== id || digest(creationIdentity(byName)) !== digest(creationIdentity(byId)))
          throw new CliError('创建名称和ID读回不一致', 'EXHIBIT_COLLECTION_CREATE_UNCONFIRMED');
        assertNodeAccount(input, scope.userId, scope.env);
        closeRemoteOperation(scope, record);
        // 完成创建收尾后，即使切换账号或环境也要保留原操作的已确认 ID。
        verifiedCreation = byId;
        return byId;
      } catch (error) {
        if (!acknowledged && error instanceof ApiResponseError && error.rejection) {
          try {
            assertNodeAccount(input, scope.userId, scope.env);
            markRemoteOperationRejected(scope, record, error.rejection);
          } catch {
            throw unknown(record, error);
          }
          throw new CliError(
            `创建展品合集失败：${platformFailureMessage(error, '平台拒绝本次创建')}；操作ID ${record.operation.operationId}，先 exhibit recover`,
            'EXHIBIT_COLLECTION_CREATE_REJECTED',
          );
        }
        throw unknown(record, error);
      }
    }),
  );
  try {
    const created = await creation;
    if (!prepared) return created;
    const { presentableId, nodeId: collectionNodeId } = created.exhibit;
    assertNodeAccount(input, scope.userId, scope.env);
    // The initial confirmation already covers these exact snapshotted fields.
    const { exhibit } = await updateExhibitInfo(
      { ...input, exhibitId: presentableId, prompts: headlessPrompts, yes: true },
      { nodeId: collectionNodeId, prepared },
    );
    const { presentableIntro, tags, coverImages } = exhibit;
    return { ...created, details: { status: 'saved' as const, presentableIntro, tags, coverImages } };
  } catch (cause) {
    if (!prepared || !verifiedCreation) throw cause;
    const created = verifiedCreation;
    const { presentableId } = created.exhibit;
    const error = normalizeCliError(cause);
    const metadata = failureMetadata(error.code, error.code === 'EXHIBIT_WRITE_REJECTED' ? 'rejected' : undefined);
    return {
      ...created,
      details: {
        status: 'failed' as const,
        ...machineCliError(error, metadata),
        message: `展品合集 ${presentableId} 已创建，资料操作未完成：${error.message}。请用原账号执行 exhibit collection show ${presentableId} 查询，按提示核验后用原 ID 执行 exhibit update，勿重复创建。`,
      },
    };
  }
}
function unknown(record: RemoteOperationSnapshot, cause: unknown) {
  const reason = platformFailureMessage(cause, '');
  return new CliError(
    `展品合集创建结果待核验${reason ? `：${reason}` : ''}；操作ID ${record.operation.operationId}，先 exhibit recover，不要重复创建`,
    'EXHIBIT_COLLECTION_CREATE_UNKNOWN',
  );
}

/** 恢复仅核既有事实；sending未找到不代表没创建，不清记录也不重发。 */
export async function verifyExhibitCollectionCreation(input: CollectionInput, record: RemoteOperationSnapshot) {
  const operation = record.operation;
  if (operation.kind !== 'exhibit-collection-create' || !operation.collectionCreatePlan)
    throw new CliError('不是展品合集创建记录', 'EXHIBIT_COLLECTION_RECOVERY_INVALID');
  const scope = operationScope(input);
  const plan = operation.collectionCreatePlan;
  try {
    await loadOwnedNode({ ...input, node: plan.nodeId });
    if (operation.state === 'prepared') return { confirmed: true };
    const raw = await lookup(input, plan);
    if (operation.state === 'rejected') return { confirmed: raw === null };
    if (raw === null) return { confirmed: false };
    const byName = matches(raw, plan);
    const byId = await readCollection(input, byName.exhibit.presentableId);
    return {
      confirmed: digest(creationIdentity(byName)) === digest(creationIdentity(byId)),
      exhibitId: byId.exhibit.presentableId,
    };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}
