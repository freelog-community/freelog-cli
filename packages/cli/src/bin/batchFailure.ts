/** Only these named failures have verified public batch DTOs; arbitrary exceptions never serialize themselves. */
import { ResourceSyncBatchFailure, resourceSyncBatchJson } from '../commands/project/resource';
import { aggregateFailureMetadata } from '../core/errorOutcome';
import { encodeMachineJson, machineCliError } from '../core/errors';
import { CollectionItemAddPartialFailure, collectionItemAddJson } from '../domain/collection/itemAddResult';

/** 只投影两个具名批次；保留原分组，同时让文本/JSON使用同一聚合退出语义。 */
export function batchFailure(error: unknown) {
  if (error instanceof ResourceSyncBatchFailure) {
    const metadata = aggregateFailureMetadata(
      error.batch.results.flatMap((item) => (item.status === 'failed' ? [item.error.code] : [])),
    );
    return {
      metadata,
      json: encodeMachineJson({
        ...JSON.parse(resourceSyncBatchJson(error.batch)),
        error: machineCliError(error, metadata),
      }),
    };
  }
  if (error instanceof CollectionItemAddPartialFailure) {
    const metadata = aggregateFailureMetadata([error.code]);
    return {
      metadata,
      json: encodeMachineJson({
        ...JSON.parse(collectionItemAddJson(error.result)),
        error: machineCliError(error, metadata),
      }),
    };
  }
  return undefined;
}
