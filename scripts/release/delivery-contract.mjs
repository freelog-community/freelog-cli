/** Registered traceability only; these broad obligations do not claim field-level coverage. */
import { createHash } from 'node:crypto';
import { accountLoginCases } from '../../test/acceptance/account-login-evidence.mjs';
import { collectionEditCases } from '../../test/acceptance/collection-edit-evidence.mjs';
import { collectionFormCases } from '../../test/acceptance/collection-form-evidence.mjs';
import { collectionIdentityCases } from '../../test/acceptance/collection-identity-evidence.mjs';
import { collectionItemsCases } from '../../test/acceptance/collection-items-evidence.mjs';
import { collectionLifecycleCases } from '../../test/acceptance/collection-lifecycle-evidence.mjs';
import { collectionListingCases } from '../../test/acceptance/collection-listing-evidence.mjs';
import { collectionPublishPreflightCases } from '../../test/acceptance/collection-publish-preflight-evidence.mjs';
import { collectionPublishPreviewCases } from '../../test/acceptance/collection-publish-preview-evidence.mjs';
import { collectionReadonlyCases } from '../../test/acceptance/collection-readonly-evidence.mjs';
import { collectionRecoveryCases } from '../../test/acceptance/collection-recovery-evidence.mjs';
import { collectionRulesCases } from '../../test/acceptance/collection-rules-evidence.mjs';
import { collectionSelectionCases } from '../../test/acceptance/collection-selection-evidence.mjs';
import { commandParameterCases } from '../../test/acceptance/command-parameter-cases.mjs';
import { consoleRoundtripCases } from '../../test/acceptance/console-roundtrip-evidence.mjs';
import { exhibitLifecycleCases } from '../../test/acceptance/exhibit-lifecycle-evidence.mjs';
import { resourceManagementCases } from '../../test/acceptance/resource-management-evidence.mjs';
import { resourceManagementMatrixCases } from '../../test/acceptance/resource-management-matrix-evidence.mjs';
import { resourceRecoveryCases } from '../../test/acceptance/resource-recovery-evidence.mjs';
import { resourceSyncCases } from '../../test/acceptance/resource-sync-evidence.mjs';
import { scopedReleaseCase } from '../../test/acceptance/scoped-release-case.mjs';
import { storageLifecycleCases } from '../../test/acceptance/storage-lifecycle-evidence.mjs';
import { typeInitCases } from '../../test/acceptance/type-init-evidence.mjs';
import { versionLifecycleCases } from '../../test/acceptance/version-lifecycle-evidence.mjs';

const design = 'packages/cli/engineering/产品设计';
const fields = 'packages/cli/engineering/产品设计/字段级校验对照表.md';
const leaves = [
  ...commandParameterCases,
  ...accountLoginCases,
  ...typeInitCases,
  ...versionLifecycleCases,
  ...resourceRecoveryCases,
  ...resourceManagementMatrixCases,
  ...resourceSyncCases,
  ...resourceManagementCases,
  ...consoleRoundtripCases,
  ...collectionLifecycleCases,
  ...collectionRecoveryCases,
  ...collectionItemsCases,
  ...collectionSelectionCases,
  ...collectionEditCases,
  ...collectionIdentityCases,
  ...collectionRulesCases,
  ...collectionListingCases,
  ...collectionReadonlyCases,
  ...collectionFormCases,
  ...collectionPublishPreflightCases,
  ...collectionPublishPreviewCases,
  ...storageLifecycleCases,
  ...exhibitLifecycleCases,
  scopedReleaseCase,
];
export const deliveryRules = Object.freeze(
  [
    ['COMMAND.PARAMETER_CONTRACT', [`${design}/COMMANDS.md`]],
    ['VERSION.UPDATE_MATRIX', [`${design}/ARCHITECTURE/05-版本工作稿与独立命令.md`]],
    ['RESOURCE.MANAGEMENT_MATRIX', [`${design}/PHASE/单资源/管理/00-总览.md`]],
    ['COLLECTION.MANAGEMENT_MATRIX', [`${design}/PHASE/合集/README.md`]],
    ['INTEROP.CLI_TO_CONSOLE', [fields, `${design}/PHASE/单资源/版本表单/01-属性.md`]],
    ['INTEROP.CONSOLE_TO_CLI', [fields, `${design}/PHASE/单资源/版本表单/01-属性.md`]],
    ['PLATFORM.SUPPORTED_MATRIX', ['README.md', 'RELEASE.md', 'packages/cli/engineering/研发规范/README.md']],
    ['POLICY.COLLECTION.SELECTED_TEMPLATES', [`${design}/ARCHITECTURE/09-参数化策略模板.md`]],
    ['POLICY.TTY.REAL_PAGINATION', [`${design}/ARCHITECTURE/09-参数化策略模板.md`]],
  ].map(([id, designPaths]) => {
    const mapped = leaves.filter((leaf) => leaf.parentRule === id);
    return Object.freeze({
      id,
      designPaths: Object.freeze([
        ...new Set([
          ...designPaths,
          ...mapped.flatMap((leaf) => leaf.designRefs.map((ref) => ref.path)),
          'packages/cli/engineering/研发规范/05-迭代计划与跨端验收.md',
        ]),
      ]),
      caseIds: Object.freeze([id, ...mapped.map((leaf) => leaf.id)]),
    });
  }),
);

export function deliveryContractSha256() {
  return createHash('sha256').update(JSON.stringify(deliveryRules)).digest('hex');
}
