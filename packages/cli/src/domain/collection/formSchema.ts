/** 当前合集类型的只读填写规则；独立于已发布表单与本地操作稿。 */
import { CliError } from '../../core/errors';
import type { InteractionOptions } from '../../ports/interaction';
import {
  describeSystemAttributeValue,
  type SystemAttributeValueDescription,
} from '../resourceProperties/systemAttributes';
import { assertCollectionOperationActor, collectionOperationScope } from './operations';
import { getCollectionTypeInfo, type CollectionTypeApis } from './resourceTypes';
import { loadCollectionSystemRules, type CollectionSystemApis } from './systemAttributes';
import { resolveCollectionTarget, type CollectionTargetApis } from './target';

export type CollectionFormSchemaApis = CollectionTargetApis & CollectionTypeApis & CollectionSystemApis;
export type CollectionFormSchema = {
  schemaVersion: 1;
  environment: string;
  resourceId: string;
  resourceTypeCode: string;
  supportsOptionalConfig: boolean;
  reservedAttributes: Array<{ key: string; name: string }>;
  systemInputs: Array<{ key: string; name: string } & SystemAttributeValueDescription>;
};

/** 仅查询当前本人合集与元规则；末次await后重核actor/env，无稿、锁或恢复副作用。 */
export async function readCollectionFormSchema(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    homeDir?: string;
    apis?: CollectionFormSchemaApis;
  },
): Promise<CollectionFormSchema> {
  const scope = collectionOperationScope(input);
  const target = await resolveCollectionTarget(input);
  const type = await getCollectionTypeInfo(target.typeCode, input.apis);
  const rules = await loadCollectionSystemRules(type, input.apis);
  assertCollectionOperationActor(input, scope);
  if (target.info.userId !== scope.userId)
    throw new CliError('合集归属与查询账号不一致，未返回规则', 'COLLECTION_IDENTITY_MISMATCH');
  return {
    schemaVersion: 1,
    environment: scope.env,
    resourceId: target.resourceId,
    resourceTypeCode: target.typeCode,
    supportsOptionalConfig: type.resourceConfig?.supportOptionalConfig === 2,
    reservedAttributes: rules.namespace.map(({ key, name }) => ({ key, name })),
    systemInputs: rules.attrs
      .filter(({ insertMode }) => insertMode === 2)
      .map((attribute) => ({
        key: attribute.key,
        name: attribute.name,
        ...describeSystemAttributeValue(attribute),
      })),
  };
}
