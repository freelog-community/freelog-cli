/** 本轮授权链的单步读取适配；不配置全局传输，也不更改注入读取或其它写入能力。 */
import { FServiceAPI } from './api';
import type { PlatformRead } from './response';

type AuthorizationReadApis = Partial<
  Record<
    | 'nodeDetails'
    | 'resourceInfo'
    | 'resourceVersions'
    | 'typeInfo'
    | 'presentableDetails'
    | 'presentableList'
    | 'contracts',
    PlatformRead
  >
>;

/** Bind each default SDK read to its current step's timeout/signal; caller retains unrelated API ports. */
export function authorizationReadApis(
  controls: { timeout: number; signal: AbortSignal },
  injected?: AuthorizationReadApis,
): Required<AuthorizationReadApis> {
  return {
    nodeDetails: injected?.nodeDetails ?? ((params) => FServiceAPI.Node.details(params as never, controls)),
    resourceInfo: injected?.resourceInfo ?? ((params) => FServiceAPI.Resource.info(params as never, controls)),
    resourceVersions:
      injected?.resourceVersions ??
      ((params) => FServiceAPI.Resource.getVersionListByResourceID(params as never, controls)),
    typeInfo: injected?.typeInfo ?? ((params) => FServiceAPI.ResourceType.getInfoByCode(params as never, controls)),
    presentableDetails:
      injected?.presentableDetails ?? ((params) => FServiceAPI.Exhibit.presentableDetails(params as never, controls)),
    presentableList:
      injected?.presentableList ?? ((params) => FServiceAPI.Exhibit.presentableList(params as never, controls)),
    contracts: injected?.contracts ?? ((params) => FServiceAPI.Contract.batchContracts(params as never, controls)),
  };
}
