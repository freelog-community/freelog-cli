/** Upstream licensors may be normal resources or collections; their licensee never determines that type. */
import { CliError } from '../../../core/errors';
import { contractResponseData, isContractId, type ContractSubject } from './facts';
import { throwPlatformReadError } from '../../../platform/readRequest';

type ReadInfo = (params: Record<string, unknown>) => Promise<unknown>;
const invalid = () => new CliError('无法确认签约来源的精确身份和类型，未执行写入', 'CONTRACT_SUBJECT_RESPONSE_INVALID');

/** Take the immutable subject type only from a successful info response for this exact ID. */
export function contractSubjectFromInfo(response: unknown, resourceId: string): ContractSubject {
  const data = contractResponseData(response);
  if (
    !isContractId(resourceId) ||
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    !('resourceId' in data) ||
    data.resourceId !== resourceId ||
    !('subjectType' in data) ||
    (data.subjectType !== 1 && data.subjectType !== 4)
  )
    throw invalid();
  return { id: resourceId, type: data.subjectType };
}

/** Resolve every upstream before querying contracts, without guessing from an empty list or a resource type code. */
export async function readContractSubjects(ids: readonly string[], read: ReadInfo): Promise<ContractSubject[]> {
  if (new Set(ids).size !== ids.length || ids.some((id) => !isContractId(id))) throw invalid();
  const subjects: ContractSubject[] = [];
  for (const id of ids) {
    let response: unknown;
    try {
      response = await read({ resourceIdOrName: id });
    } catch (error) {
      throwPlatformReadError(error, {
        message: '无法确认签约来源的精确身份和类型，未执行写入',
        code: 'CONTRACT_SUBJECT_RESPONSE_INVALID',
      });
    }
    subjects.push(contractSubjectFromInfo(response, id));
  }
  return subjects;
}

/** Re-prove the selected identity/type snapshot after asynchronous waits and before any later write or cleanup. */
export async function assertContractSubjectsUnchanged(
  subjects: readonly ContractSubject[],
  read: ReadInfo,
): Promise<void> {
  const current = await readContractSubjects(
    subjects.map((subject) => subject.id),
    read,
  );
  if (current.some((subject, index) => subject.type !== subjects[index]!.type))
    throw new CliError('签约来源的类型已变化，未继续写入或收尾', 'CONTRACT_SUBJECT_CHANGED');
}
