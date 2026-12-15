/** Finite installed CLI phases; policy meaning is checked from compiled persisted text, never the title. */
import { cpSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { validateRetainedArtifact } from './lifecycle-artifact.mjs';
import { pureFreePolicy } from './exhibit-lifecycle-evidence.mjs';
import { requireFact } from './dev-lifecycle-runtime.mjs';

export const freeTemplates = Object.freeze({
  image: '6a9fc973272256003047ec1d',
  collection: '6aaf492e5932b800300f1ec4',
});
export async function prepareExhibitSource(context, kind, source) {
  const o = context.observations,
    work = context.work(`source-${kind}`),
    resourceId = source.resourceId;
  context.login(work, `${kind}-source-login`);
  const info = (label) =>
    context.read(`${kind}-${label}`, () =>
      context.sdk.Resource.info({ resourceIdOrName: resourceId, isLoadPolicyInfo: 1, isLoadLatestVersionInfo: 1 }),
    );
  let baseline = await info('source-before');
  requireFact(
    baseline.userId === o.owner.userId &&
      baseline.status === 4 &&
      baseline.subjectType === (kind === 'image' ? 1 : 4) &&
      baseline.baseUpcastResources?.length === 0,
    'Same-run source owner/status/subject/upcast does not match.',
    'BLOCKED',
  );
  if (kind === 'image') {
    const artifact = validateRetainedArtifact(source.retainedArtifact, { evidenceDir: o.evidenceDir, runId: o.runId });
    cpSync(artifact, path.join(work, 'image.png'));
    context.cli('image-source-bind', ['bind', resourceId, '--artifact', 'image.png', '--yes'], work, {
      format: 'text',
    });
    const versions = await context.read('image-source-versions', () =>
      context.sdk.Resource.getVersionListByResourceID({ resourceId }),
    );
    requireFact(
      versions.some((v) => v.version === '1.0.0') && versions.some((v) => v.version === '1.2.0'),
      'Latest same-run bind lifecycle 1.2.0 is required.',
      'BLOCKED',
    );
  } else context.cli('collection-source-bind', ['collection', 'bind', resourceId, '--yes'], work, { format: 'text' });
  let policy = baseline.policies.find((p) => p.status === 1 && pureFreePolicy(p.policyText));
  const prefix = kind === 'image' ? [] : ['collection'],
    selector = ['--resource', `id:${resourceId}`];
  if (!policy) {
    const catalog = context.cli(
      `${kind}-source-templates`,
      [...prefix, 'policy', 'template', 'list', ...selector],
      work,
    );
    const template = catalog.templates.find((t) => t.id === freeTemplates[kind] && t.parameters.length === 0);
    requireFact(template, 'The explicitly chosen free source template is unavailable.', 'BLOCKED');
    context.cli(
      `${kind}-source-policy-apply`,
      [
        ...prefix,
        'policy',
        'template',
        'apply',
        template.id,
        '--template-fingerprint',
        template.fingerprint,
        '--name',
        `展品验收${o.runId.slice(0, 10)}`,
        ...selector,
        '--yes',
      ],
      work,
      { format: 'text' },
    );
    baseline = await info('source-after-policy');
    policy = baseline.policies.find((p) => p.policyName === `展品验收${o.runId.slice(0, 10)}` && p.status === 1);
    requireFact(
      pureFreePolicy(policy?.policyText),
      'Persisted compiled source policy is not unconditional free; no signing issued.',
      'BLOCKED',
    );
  }
  context.cli(`${kind}-source-online`, [...prefix, 'online', ...selector, '--yes'], work, {
    format: kind === 'collection' ? 'text' : 'json',
  });
  return {
    kind,
    work,
    resourceId,
    baseline,
    sourcePolicy: { policyId: policy.policyId, policyText: policy.policyText },
  };
}
export async function exerciseExhibit(context, state, nodeId) {
  const { kind, resourceId, work } = state,
    o = context.observations;
  const cli = (label, args, options) => context.cli(`${kind}-${label}`, args, work, options);
  const contracts = (label) =>
    context.read(`${kind}-${label}`, () =>
      context.sdk.Contract.batchContracts({
        subjectIds: resourceId,
        licenseeId: nodeId,
        licenseeIdentityType: 2,
        isLoadPolicyInfo: 1,
      }),
    );
  state.contractsBefore = await contracts('contracts-before');
  requireFact(
    state.contractsBefore.length === 0,
    'Same-run source already signed to this node; no new exhibit created.',
    'BLOCKED',
  );
  const add = [
    'exhibit',
    'add',
    resourceId,
    '--node',
    String(nodeId),
    '--name',
    `qa-ex-${kind}-${o.runId.slice(0, 12)}`,
    '--version',
    '1.0.0',
    '--yes',
  ];
  state.created = cli('add', [...add, '--sign-policy', `${resourceId}=${state.sourcePolicy.policyId}`]);
  context.persist();
  const exhibitId = state.created.exhibitId;
  requireFact(/^[a-f0-9]{24}$/u.test(exhibitId ?? ''), 'New exhibit identity is missing.');
  const detail = (label) =>
    context.read(`${kind}-${label}`, () =>
      context.sdk.Exhibit.presentableDetails({ presentableId: exhibitId, isLoadPolicyInfo: 1, isLoadAuthContract: 1 }),
    );
  state.initial = await detail('created-read');
  state.contractsCreated = await contracts('contracts-created');
  const [contract] = state.contractsCreated;
  requireFact(
    state.created.reused === false &&
      state.created.paymentPerformed === false &&
      state.created.nodeId === nodeId &&
      state.created.resourceId === resourceId &&
      state.created.version === '1.0.0' &&
      state.initial.nodeId === nodeId &&
      state.initial.resourceInfo?.resourceId === resourceId &&
      state.initial.version === '1.0.0' &&
      state.contractsCreated.length === 1 &&
      typeof contract?.contractId === 'string' &&
      Boolean(contract.contractId.trim()) &&
      contract.subjectId === resourceId &&
      contract.subjectType === state.baseline.subjectType &&
      String(contract.licenseeId) === String(nodeId) &&
      contract.licenseeIdentityType === 2 &&
      contract.policyId === state.sourcePolicy.policyId &&
      contract.status === 0 &&
      contract.authStatus === 1,
    'Created exhibit or exact free node contract differs from independent readback.',
  );
  // 已有同源展品仅在无显式新策略时复用，合约保持由独立查询验证。
  state.reused = cli('same-source-add', add);
  state.contractsReused = await contracts('contracts-reused');
  requireFact(
    state.reused.reused === true &&
      state.reused.exhibitId === exhibitId &&
      isDeepStrictEqual(state.contractsCreated, state.contractsReused),
    'Existing exhibit reuse did not preserve the same exact contract.',
  );
  cli('show', ['exhibit', 'show', exhibitId]);
  const templates = cli('templates', ['exhibit', 'policy', 'template', 'list', exhibitId]);
  const template = templates.templates.find((t) => t.id === freeTemplates[kind] && t.parameters.length === 0);
  requireFact(template, 'Explicit free consumer template unavailable.', 'BLOCKED');
  state.consumerTemplate = { id: template.id, fingerprint: template.fingerprint };
  cli('policy-apply', [
    'exhibit',
    'policy',
    'template',
    'apply',
    exhibitId,
    template.id,
    '--fingerprint',
    template.fingerprint,
    '--name',
    '验收永久免费',
    '--yes',
  ]);
  state.policyList = cli('policy-list', ['exhibit', 'policy', 'list', exhibitId]);
  state.consumerPolicy = state.policyList.policies.find((p) => p.policyName === '验收永久免费');
  requireFact(
    pureFreePolicy(state.consumerPolicy?.policyText),
    'Consumer policy compiled to a different meaning; no online request issued.',
    'BLOCKED',
  );
  const set = (label, on) =>
    cli(label, [
      'exhibit',
      'policy',
      'set',
      exhibitId,
      '--policy-id',
      state.consumerPolicy.policyId,
      on ? '--on' : '--off',
      '--yes',
    ]);
  set('policy-off', false);
  state.policyOff = await detail('policy-off-read');
  set('policy-on', true);
  state.policyOn = await detail('policy-on-read');
  cli('online', ['exhibit', 'online', exhibitId, '--yes']);
  state.online = await detail('online-read');
  cli(
    'last-policy',
    ['exhibit', 'policy', 'set', exhibitId, '--policy-id', state.consumerPolicy.policyId, '--off', '--yes'],
    { errorCode: 'EXHIBIT_LAST_POLICY' },
  );
  cli('offline', ['exhibit', 'offline', exhibitId, '--yes']);
  state.offline = await detail('offline-read');
  if (kind === 'image') {
    cli('version-missing', ['exhibit', 'version', 'set', exhibitId, '--yes'], {
      errorCode: 'EXHIBIT_VERSION_REQUIRED',
    });
    cli('version-invalid', ['exhibit', 'version', 'set', exhibitId, '--version', '999.999.999', '--yes'], {
      errorCode: 'EXHIBIT_VERSION_INVALID',
    });
    state.versionSet = cli('version-set', ['exhibit', 'version', 'set', exhibitId, '--version', '1.2.0', '--yes']);
    state.versionRead = await detail('version-read');
    cli('version-return', ['exhibit', 'version', 'set', exhibitId, '--version', '1.0.0', '--yes']);
    cli('auto-neither', ['exhibit', 'version', 'auto', exhibitId, '--yes'], {
      errorCode: 'EXHIBIT_AUTO_UPDATE_REQUIRED',
    });
    cli('auto-both', ['exhibit', 'version', 'auto', exhibitId, '--on', '--off', '--yes'], {
      errorCode: 'EXHIBIT_AUTO_UPDATE_REQUIRED',
    });
    cli('auto-off', ['exhibit', 'version', 'auto', exhibitId, '--off', '--yes']);
    state.autoOff = await detail('auto-off-read');
    cli('auto-on', ['exhibit', 'version', 'auto', exhibitId, '--on', '--yes']);
    state.autoOn = await detail('auto-on-read');
    cli('auto-final-off', ['exhibit', 'version', 'auto', exhibitId, '--off', '--yes']);
    cli('final-fixed-version', ['exhibit', 'version', 'set', exhibitId, '--version', '1.0.0', '--yes']);
  } else {
    cli('version-rejected', ['exhibit', 'version', 'set', exhibitId, '--version', '1.0.0', '--yes'], {
      errorCode: 'EXHIBIT_VERSION_UNSUPPORTED',
    });
    cli('auto-rejected', ['exhibit', 'version', 'auto', exhibitId, '--on', '--yes'], {
      errorCode: 'EXHIBIT_VERSION_UNSUPPORTED',
    });
  }
  state.final = await detail('final-read');
  state.contractsFinal = await contracts('contracts-final');
  context.persist();
}
