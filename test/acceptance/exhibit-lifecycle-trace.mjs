/** Verify installed command stdout and independent GET DTOs against fixed node-side operations. */
import { commandMatches as command, sdkMatches as sdk } from './dev-lifecycle-evidence.mjs';
import { isDeepStrictEqual as equal } from 'node:util';
const parsed = (o, label) => {
  try {
    return JSON.parse(o.actions.find((a) => a.label === label).result.stdout);
  } catch {
    return null;
  }
};
const templates = { image: '6a9fc973272256003047ec1d', collection: '6aaf492e5932b800300f1ec4' };
export function exhibitTrace(kind, o) {
  const s = o.facts.exhibits?.[kind];
  if (!s) return false;
  const { work, resourceId } = s,
    nodeId = o.facts.nodeBefore?.nodeId,
    id = s.created?.exhibitId;
  if (
    !sdk(o, 'node-before', `/v2/nodes/${nodeId}`, o.facts.nodeBefore) ||
    !sdk(o, 'node-after', `/v2/nodes/${nodeId}`, o.facts.nodeAfter)
  )
    return false;
  const inventory = (prefix) => {
    const pages = o.reads.filter((r) => r.label.startsWith(prefix));
    if (
      !pages.length ||
      !pages.every((r, index) =>
        sdk(o, r.label, '/v2/presentables', r.data, { nodeId, skip: index * 50, limit: 50, onlineStatus: 2 }),
      )
    )
      return null;
    const rows = pages.flatMap((r) => r.data.dataList);
    if (rows.length !== pages[0].data.totalItem) return null;
    return rows.map((row) =>
      Object.fromEntries(
        [
          'presentableId',
          'nodeId',
          'presentableName',
          'presentableTitle',
          'version',
          'onlineStatus',
          'autoUpdateStatus',
          'subjectType',
        ].map((key) => [key, row[key] ?? null]),
      ),
    );
  };
  const old = inventory('old-exhibits-before-'),
    after = inventory('old-exhibits-after-');
  if (
    !old ||
    !after ||
    !equal(old, o.facts.originalExhibits) ||
    !equal(
      after.filter((r) => old.some((b) => b.presentableId === r.presentableId)),
      o.facts.finalOriginalExhibits,
    )
  )
    return false;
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
  const catalog = parsed(o, `${kind}-templates`),
    template = catalog?.templates?.find((t) => t.id === templates[kind] && t.parameters?.length === 0);
  if (!template || template.fingerprint !== s.consumerTemplate?.fingerprint || template.id !== s.consumerTemplate.id)
    return false;
  const policyId = s.consumerPolicy?.policyId;
  const fixed = [
    ['add', [...add, '--sign-policy', `${resourceId}=${s.sourcePolicy?.policyId}`], s.created],
    ['same-source-add', add, s.reused],
    ['show', ['exhibit', 'show', id]],
    ['templates', ['exhibit', 'policy', 'template', 'list', id]],
    [
      'policy-apply',
      [
        'exhibit',
        'policy',
        'template',
        'apply',
        id,
        template.id,
        '--fingerprint',
        template.fingerprint,
        '--name',
        '验收永久免费',
        '--yes',
      ],
    ],
    ['policy-list', ['exhibit', 'policy', 'list', id], s.policyList],
    ['policy-off', ['exhibit', 'policy', 'set', id, '--policy-id', policyId, '--off', '--yes']],
    ['policy-on', ['exhibit', 'policy', 'set', id, '--policy-id', policyId, '--on', '--yes']],
    ['online', ['exhibit', 'online', id, '--yes']],
    ['offline', ['exhibit', 'offline', id, '--yes']],
    [
      'last-policy',
      ['exhibit', 'policy', 'set', id, '--policy-id', policyId, '--off', '--yes'],
      undefined,
      'EXHIBIT_LAST_POLICY',
    ],
  ];
  if (!fixed.every(([label, args, value, error]) => command(o, `${kind}-${label}`, args, work, value, error)))
    return false;
  const sourceRead = o.reads.some((r) => r.label === `${kind}-source-after-policy`)
    ? 'source-after-policy'
    : 'source-before';
  if (
    !sdk(o, `${kind}-${sourceRead}`, `/v2/resources/${resourceId}`, s.baseline) ||
    !s.baseline.policies.some(
      (p) => p.policyId === s.sourcePolicy.policyId && p.policyText === s.sourcePolicy.policyText && p.status === 1,
    )
  )
    return false;
  for (const [label, value] of [
    ['contracts-before', s.contractsBefore],
    ['contracts-created', s.contractsCreated],
    ['contracts-reused', s.contractsReused],
    ['contracts-final', s.contractsFinal],
  ])
    if (
      !sdk(o, `${kind}-${label}`, '/v2/contracts/list', value, {
        subjectIds: resourceId,
        licenseeId: nodeId,
        licenseeIdentityType: 2,
      })
    )
      return false;
  for (const [label, value] of [
    ['created-read', s.initial],
    ['policy-off-read', s.policyOff],
    ['policy-on-read', s.policyOn],
    ['online-read', s.online],
    ['offline-read', s.offline],
    ['final-read', s.final],
  ])
    if (!sdk(o, `${kind}-${label}`, `/v2/presentables/${id}`, value)) return false;
  const prefix = kind === 'image' ? [] : ['collection'];
  if (
    !command(o, `${kind}-source-online`, [...prefix, 'online', '--resource', `id:${resourceId}`, '--yes'], work) ||
    !command(o, `${kind}-source-restore`, [...prefix, 'offline', '--resource', `id:${resourceId}`, '--yes'], work) ||
    !sdk(o, `${kind}-source-restored`, `/v2/resources/${resourceId}`, s.restored)
  )
    return false;
  if (kind === 'collection')
    return (
      command(
        o,
        'collection-version-rejected',
        ['exhibit', 'version', 'set', id, '--version', '1.0.0', '--yes'],
        work,
        undefined,
        'EXHIBIT_VERSION_UNSUPPORTED',
      ) &&
      command(
        o,
        'collection-auto-rejected',
        ['exhibit', 'version', 'auto', id, '--on', '--yes'],
        work,
        undefined,
        'EXHIBIT_VERSION_UNSUPPORTED',
      )
    );
  const negatives = [
    ['version-missing', ['exhibit', 'version', 'set', id, '--yes'], 'EXHIBIT_VERSION_REQUIRED'],
    [
      'version-invalid',
      ['exhibit', 'version', 'set', id, '--version', '999.999.999', '--yes'],
      'EXHIBIT_VERSION_INVALID',
    ],
    ['auto-neither', ['exhibit', 'version', 'auto', id, '--yes'], 'EXHIBIT_AUTO_UPDATE_REQUIRED'],
    ['auto-both', ['exhibit', 'version', 'auto', id, '--on', '--off', '--yes'], 'EXHIBIT_AUTO_UPDATE_REQUIRED'],
  ];
  if (!negatives.every(([label, args, error]) => command(o, `image-${label}`, args, work, undefined, error)))
    return false;
  return (
    command(
      o,
      'image-version-set',
      ['exhibit', 'version', 'set', id, '--version', '1.2.0', '--yes'],
      work,
      s.versionSet,
    ) &&
    sdk(o, 'image-version-read', `/v2/presentables/${id}`, s.versionRead) &&
    ['off', 'on', 'final-off'].every((suffix) =>
      command(
        o,
        `image-auto-${suffix}`,
        ['exhibit', 'version', 'auto', id, suffix === 'on' ? '--on' : '--off', '--yes'],
        work,
      ),
    ) &&
    sdk(o, 'image-auto-off-read', `/v2/presentables/${id}`, s.autoOff) &&
    sdk(o, 'image-auto-on-read', `/v2/presentables/${id}`, s.autoOn) &&
    command(o, 'image-final-fixed-version', ['exhibit', 'version', 'set', id, '--version', '1.0.0', '--yes'], work)
  );
}
