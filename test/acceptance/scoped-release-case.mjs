/** Catalog registration has no evaluator or process dependencies. */
export const scopedReleaseProducer = 'verify-scoped-release.mjs';
export const scopedReleaseCase = Object.freeze({
  id: 'INTEROP.CLI_TO_CONSOLE.RELEASE_SCOPE',
  kind: 'product-case',
  required: false,
  parentRule: 'INTEROP.CLI_TO_CONSOLE',
  script: scopedReleaseProducer,
  title:
    'Fixed CLI: native storage, a published PNG, first exhibit signing and owned collection readback in dev Console',
  assertionIds: Object.freeze([
    'run-binding',
    'owned-collection',
    'storage-source',
    'version-publication',
    'first-signing-and-reuse',
    'browser-observations',
  ]),
  designRefs: Object.freeze(
    [
      { path: 'packages/cli/engineering/产品设计/存储空间.md', section: '原生存储导入（第二切片）' },
      { path: 'packages/cli/engineering/产品设计/ARCHITECTURE/05-版本工作稿与独立命令.md', section: '4. 提交' },
      { path: 'packages/cli/engineering/产品设计/节点与展品/README.md', section: '4. 节点签约与展品创建' },
      { path: 'packages/cli/engineering/产品设计/PHASE/合集/README.md', section: '所有已有合集命令的共同定位规则' },
    ].map(Object.freeze),
  ),
});
