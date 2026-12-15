/** Run the release's dev journey using its verified, isolated CLI installation. */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { readIterationPlan } from '../../scripts/release/iteration.mjs';
import { requireInstalledCli } from '../verify-command-parameters.mjs';
import { consoleSdkRead } from '../verify-console-roundtrip.mjs';
import {
  assertLifecycleRead,
  digest,
  lifecyclePreflight,
  lifecycleRepo,
  requireFact,
} from './dev-lifecycle-runtime.mjs';
import { freeTemplates } from './exhibit-lifecycle-actions.mjs';
import { pureFreePolicy } from './exhibit-lifecycle-evidence.mjs';
import { iterationScope, selectIterationAcceptance } from './iteration-scope.mjs';
import { readPrivateJson } from './read-private-json.mjs';
import { scopedReleaseCase } from './scoped-release-case.mjs';

// The node and bucket were prepared for dev acceptance. The author collection is a read-only fixture.
const nodeId = 80000557;
const testBucket = 'audio-parse-test-20261118';
const collectionPrefix = 'qa-collection-path-';
const typeCode = 'RT005001';
const version = '1.0.0';
const isId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/u.test(value);
const isPolicyId = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9_.-]+$/u.test(value) && value !== '.' && value !== '..';

function selectCollection(data, account) {
  const rows = Array.isArray(data) ? data : data?.dataList;
  const collection =
    Array.isArray(rows) &&
    rows.find(
      (row) =>
        row?.userId === account.userId &&
        row.subjectType === 4 &&
        isId(row.resourceId) &&
        typeof row.resourceTitle === 'string' &&
        row.resourceTitle.trim() &&
        typeof row.resourceName === 'string' &&
        row.resourceName.startsWith(`${account.username}/${collectionPrefix}`),
    );
  requireFact(collection, 'Expected an owned dev collection catalog fixture.', 'BLOCKED');
  const { resourceId, resourceTitle, resourceName, userId, subjectType, status } = collection;
  return { resourceId, resourceTitle, resourceName, userId, subjectType, status };
}

function exhibitIdentity(detail) {
  const { presentableId, nodeId, presentableName, presentableTitle, version, onlineStatus } = detail;
  return {
    presentableId,
    nodeId,
    presentableName,
    presentableTitle,
    resourceId: detail.resourceInfo?.resourceId ?? detail.resourceId,
    version,
    onlineStatus,
  };
}

export async function runScopedDev({ env, evidenceDir, runId, installed }) {
  requireFact(
    path.isAbsolute(evidenceDir) && realpathSync(evidenceDir) === evidenceDir,
    'Unsafe dev evidence directory.',
  );
  const verifiedInstall = requireInstalledCli({ ...env, FREELOG_TEST_CLI_BIN: installed.cliBin });
  requireFact(
    verifiedInstall.version === installed.version && verifiedInstall.binSha256 === installed.binSha256,
    'Installed release identity changed before dev acceptance.',
    'BLOCKED',
  );
  const output = path.join(evidenceDir, 'scoped-dev.json');
  const context = lifecyclePreflight(
    'scoped-release',
    { ...env, FREELOG_TEST_CLI_BIN: installed.cliBin, FREELOG_TEST_RUN_ID: runId, FREELOG_TEST_SUITE_REPORT: output },
    ['--env', 'dev'],
  );
  const { candidate, candidateFile } = context;
  const binding = JSON.parse(env.FREELOG_TEST_SCOPED_RELEASE_BINDING ?? 'null');
  requireFact(
    env.FREELOG_TEST_CANDIDATE_MODE === '1' &&
      candidate.purpose === 'release' &&
      candidate.sourceRevision.clean === true &&
      evidenceDir === path.join(path.dirname(candidateFile), 'evidence', runId) &&
      binding?.sourceFingerprint === candidate.sourceFingerprint &&
      binding?.tarballSha512 === candidate.tarballSha512,
    'Scoped dev writes require this frozen release candidate and its evidence directory.',
    'BLOCKED',
  );
  const { plan } = readIterationPlan(candidate, lifecycleRepo);
  requireFact(
    plan.acceptanceScope === iterationScope && selectIterationAcceptance(plan).caseIds.includes(scopedReleaseCase.id),
    'The frozen release plan did not select this scoped dev journey.',
    'BLOCKED',
  );
  const { root, startedAt, sourceFingerprint, tarballSha512 } = context.observations;
  const cwd = path.join(root, 'guided-use');
  mkdirSync(cwd);
  const observations = {
    runId,
    startedAt,
    source: { version: installed.version, binSha256: installed.binSha256, sourceFingerprint, tarballSha512 },
    cli: [],
    reads: [],
  };
  const result = { observations };
  const persist = () => writeFileSync(`${output}.progress.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${output}.progress.json`, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });

  const { primary } = readPrivateJson(path.join(lifecycleRepo, 'test/.freelog-test-credentials.local.json'));
  requireFact(
    typeof primary?.loginName === 'string' &&
      /^freelog[a-z0-9_-]+$/iu.test(primary.loginName) &&
      typeof primary.password === 'string' &&
      primary.password.length > 0 &&
      !/[\r\n]/u.test(primary.password),
    'Authorized primary test credential is unavailable.',
    'BLOCKED',
  );
  const helpers = await import('../scenario-helpers.mjs');
  const sdk = await import('../../packages/tools-lib/dist/node.mjs');

  function cli(label, args, { auth = false, preview = false } = {}) {
    requireFact(!observations.cli.some((action) => action.label === label), 'Repeated dev acceptance step.');
    requireFact(digest(readFileSync(installed.cliBin)) === installed.binSha256, 'Installed CLI bin changed.');
    const action = { label, command: auth ? ['login'] : args, at: new Date().toISOString(), exitCode: null };
    observations.cli.push(action);
    persist();
    let child;
    try {
      child = spawnSync(process.execPath, [installed.cliBin, ...args, '--env', 'dev', '--json', '--cwd', cwd], {
        cwd,
        env: context.env,
        input: auth ? `${primary.password}\n` : '',
        encoding: 'utf8',
        timeout: context.budget.timeout(55_000),
        maxBuffer: 2_000_000,
        windowsHide: true,
      });
    } catch {
      throw new Error(`Installed CLI process failed at ${label}; child diagnostics withheld.`);
    }
    action.exitCode = child.status ?? null;
    if (!auth) {
      try {
        action.stdoutJson = JSON.parse(helpers.redact(child.stdout));
      } catch {
        // A successful command must provide valid, releasable JSON; keep exit only on parse failure.
      }
      if (preview) action.previewCount = (child.stderr?.match(/导入存储元数据：/gu) ?? []).length;
    }
    persist();
    requireFact(child.status === 0 && !child.error && !child.signal, `Installed CLI failed at ${label}.`);
    requireFact(auth || Object.hasOwn(action, 'stdoutJson'), `Expected JSON output at ${label}.`);
    return action.stdoutJson;
  }

  function observe(label, fields) {
    const safe = JSON.parse(helpers.redact(JSON.stringify(fields)));
    observations.reads.push({ label, at: new Date().toISOString(), fields: safe });
    persist();
    return safe;
  }

  async function read(label, query, project) {
    let response;
    try {
      response = await consoleSdkRead(context.budget, sdk, query);
    } catch {
      throw new Error(`Independent dev read failed at ${label}; transport diagnostics withheld.`);
    }
    requireFact(
      response?.ret === 0 && response.errCode === 0 && Object.hasOwn(response, 'data'),
      `Invalid response at ${label}.`,
    );
    return observe(label, project(response.data));
  }

  try {
    await context.budget.call(() => helpers.loginForApi(primary));
  } catch {
    throw new Error('Independent dev login failed; authentication diagnostics withheld.');
  }
  const guard = sdk.FUtil.Axios.interceptors.request.use(assertLifecycleRead);
  try {
    const account = await read(
      'primary identity',
      () => sdk.FServiceAPI.User.currentUserInfo({}),
      ({ userId, username }) => ({ userId, username }),
    );
    requireFact(
      Number.isSafeInteger(account.userId) && account.userId > 0 && account.username === primary.loginName,
      'Independent dev API account does not match the primary test account.',
      'BLOCKED',
    );
    cli('primary CLI login', ['login', '--login-name', primary.loginName, '--password-stdin', '--yes'], { auth: true });
    const selector = path.join(cwd, '.freelog', 'auth');
    requireFact(
      existsSync(selector) && lstatSync(selector).isFile() && realpathSync(selector) === selector,
      'Isolated CLI login selector is missing or unsafe.',
    );
    const identity = readPrivateJson(selector);
    requireFact(
      identity.env === 'dev' && identity.userId === account.userId && identity.username === account.username,
      'Installed CLI account does not match the primary dev test account.',
    );
    observe('isolated CLI identity', { userId: identity.userId, username: identity.username });
    result.account = account;

    const type = cli('inspect type', ['type', 'info', typeCode]);
    requireFact(type.code === typeCode, 'Installed CLI returned another resource type.');
    const collection = await read(
      'owned collection baseline',
      () =>
        sdk.FServiceAPI.Resource.list({
          userId: account.userId,
          isSelf: 1,
          subjectType: 4,
          limit: 30,
          skip: 0,
        }),
      (data) => selectCollection(data, account),
    );
    const collectionSelector = ['--resource', `id:${collection.resourceId}`];
    const log = cli('author collection log page', ['collection', 'log', 'list', ...collectionSelector]);
    const all = cli('author collection log all', [
      'collection',
      'log',
      'list',
      '--all',
      '--yes',
      ...collectionSelector,
    ]);
    requireFact(
      Array.isArray(log) &&
        log.length > 0 &&
        Array.isArray(all) &&
        equal(all.slice(0, log.length), log) &&
        all.every((entry) => entry?.resourceId === collection.resourceId),
      'The collection log page differs from the beginning of the full collection log.',
    );
    const items = cli('author collection current items', ['collection', 'item', 'list', ...collectionSelector]);
    requireFact(
      Array.isArray(items) &&
        isId(items[0]?.resourceId) &&
        typeof items[0]?.resourceTitle === 'string' &&
        items[0].resourceTitle.trim(),
      'The read-only dev catalog fixture has no observable item.',
    );
    // Console's item row displays the underlying resource title; itemTitle is the separate directory label.
    result.collection = {
      id: collection.resourceId,
      title: collection.resourceTitle,
      itemResourceTitle: items[0].resourceTitle,
    };

    const buckets = cli('read own test storage buckets', ['storage', 'bucket', 'list']);
    requireFact(
      Array.isArray(buckets) &&
        buckets.some(({ bucketName, userId }) => bucketName === testBucket && userId === account.userId),
      'The approved dev bucket is not owned by the primary account.',
      'BLOCKED',
    );
    const nodes = cli('list own nodes', ['node', 'list']);
    requireFact(
      nodes.data?.some((row) => row.nodeId === nodeId && row.ownerUserId === account.userId && row.status === 1),
      'The approved dev node is unavailable or no longer owned by the primary account.',
      'BLOCKED',
    );

    const sampleName = `qa-${digest(runId).slice(0, 16)}`;
    const title = `CLI ${installed.version} 验收 ${sampleName}`;
    const filename = `${sampleName}.png`;
    const file = path.join(cwd, filename);
    helpers.writeUniquePng(file);
    const sha1 = digest(readFileSync(file), 'sha1');
    const uploaded = cli('upload fresh sample', ['storage', 'upload', file, '--bucket', testBucket, '--yes']);
    requireFact(
      isId(uploaded.objectId) &&
        uploaded.bucketName === testBucket &&
        uploaded.objectName === filename &&
        uploaded.sha1 === sha1 &&
        uploaded.userId === account.userId,
      'The installed upload did not return the expected storage object.',
    );
    const object = cli('read upload', ['storage', 'show', uploaded.objectId]);
    requireFact(
      object.objectId === uploaded.objectId &&
        object.bucketName === testBucket &&
        object.objectName === filename &&
        object.sha1 === sha1 &&
        object.userId === account.userId,
      'Readback differs from the uploaded sample.',
    );
    result.storage = { id: object.objectId, bucketName: testBucket, filename, sha1 };

    const shell = cli('create storage-backed resource', [
      'create',
      '--name',
      sampleName,
      '--title',
      title,
      '--type',
      typeCode,
      '--storage-object',
      object.objectId,
      '--yes',
    ]);
    requireFact(
      isId(shell.resourceId) && shell.name === sampleName && shell.typeCode === typeCode,
      'The installed CLI did not create the expected image shell.',
    );
    const resourceId = shell.resourceId;
    const resourceSelector = ['--resource', `id:${resourceId}`];
    const prep = cli('prepare storage-backed version', ['create-version', '--prepare', ...resourceSelector, '--yes']);
    requireFact(
      prep.resourceId === resourceId && prep.outcome === 'prepared' && prep.draftRetained === true,
      'The local first-version draft was not prepared.',
    );
    cli('add local field to replace', [
      'version',
      'attr',
      'add',
      `名称=验收草稿备注 键=qaNote 值=${sampleName}`,
      ...resourceSelector,
      '--yes',
    ]);
    const before = cli('read draft before import', ['version', 'show', '--local', ...resourceSelector]);
    requireFact(
      before.customPropertyDescriptors?.some(({ key }) => key === 'qaNote'),
      'Draft fixture field is missing.',
    );
    const imported = cli(
      'import selected storage attributes',
      ['version', 'draft', 'import-storage', object.objectId, '--groups', 'attributes', ...resourceSelector, '--yes'],
      { preview: true },
    );
    requireFact(
      imported.imported === true &&
        equal(imported.groups, ['attributes']) &&
        observations.cli.at(-1).previewCount === 1,
      'Storage import failed or printed the preview more or less than once.',
    );
    const after = cli('read prepared draft', ['version', 'show', '--local', ...resourceSelector]);
    requireFact(
      Array.isArray(after.customPropertyDescriptors) &&
        !after.customPropertyDescriptors.some(({ key }) => key === 'qaNote') &&
        after.fileSha1 === sha1 &&
        after.filename === filename,
      'Imported draft does not retain the expected artifact and cleared fields.',
    );
    const published = cli('publish first version', ['create-version', ...resourceSelector, '--yes']);
    requireFact(
      published.resourceId === resourceId &&
        published.outcome === 'published' &&
        published.version === version &&
        published.draftRetained === false,
      'The first image version did not publish.',
    );
    const image = cli('read exact version', ['version', 'show', '--version', version, ...resourceSelector]);
    const projectVersion = ({ resourceId, version, filename, fileSha1, userId }) => ({
      resourceId,
      version,
      filename,
      fileSha1,
      userId,
    });
    const independent = await read(
      'read exact version independently',
      () => sdk.FServiceAPI.Resource.resourceVersionInfo1({ resourceId, version }),
      projectVersion,
    );
    requireFact(
      equal(projectVersion(image), { resourceId, version, filename, fileSha1: sha1, userId: account.userId }) &&
        equal(independent, projectVersion(image)),
      'CLI and API version facts differ from the published image.',
    );
    result.image = { id: resourceId, version, title, filename };

    const templates = cli('find approved free image policy', ['policy', 'template', 'list', ...resourceSelector]);
    const template = templates.templates?.find((row) => row.id === freeTemplates.image && row.parameters?.length === 0);
    requireFact(
      template && typeof template.fingerprint === 'string' && template.fingerprint.length > 0,
      'The approved free policy template is unavailable.',
    );
    const policyName = `验收免费${sampleName.slice(-8)}`;
    cli('create free source policy', [
      'policy',
      'template',
      'apply',
      template.id,
      '--template-fingerprint',
      template.fingerprint,
      '--name',
      policyName,
      ...resourceSelector,
      '--yes',
    ]);
    const source = await read(
      'read source policy terms',
      () =>
        sdk.FServiceAPI.Resource.info({
          resourceIdOrName: resourceId,
          isLoadPolicyInfo: 1,
          isLoadLatestVersionInfo: 1,
        }),
      ({ resourceId, resourceName, resourceTitle, userId, baseUpcastResources, policies }) => ({
        resourceId,
        resourceName,
        resourceTitle,
        userId,
        baseUpcastResources: Array.isArray(baseUpcastResources)
          ? baseUpcastResources.map((row) => row.resourceId)
          : null,
        policies: policies
          ?.filter((row) => row.policyName === policyName)
          .map(({ policyId, policyName, status, policyText }) => ({ policyId, policyName, status, policyText })),
      }),
    );
    requireFact(
      source.resourceId === resourceId &&
        source.resourceName === `${account.username}/${sampleName}` &&
        source.resourceTitle === title &&
        source.userId === account.userId &&
        equal(source.baseUpcastResources, []) &&
        source.policies?.length === 1,
      'The signing source differs from the newly published test image.',
    );
    const [policy] = source.policies;
    requireFact(
      isPolicyId(policy.policyId) && policy.status === 1 && pureFreePolicy(policy.policyText),
      'The source policy is not the expected enabled unconditional free policy.',
    );
    const online = cli('publish sample visibility for signing', ['online', ...resourceSelector, '--yes']);
    requireFact(
      online.resourceId === resourceId && online.status === 1 && online.changed === true,
      'The newly published image did not go online.',
    );
    const name = `ex-${sampleName}`;
    const node = await read(
      'confirm approved node before signing',
      () => sdk.FServiceAPI.Node.details({ nodeId }),
      ({ nodeId, ownerUserId, status }) => ({ nodeId, ownerUserId, status }),
    );
    requireFact(
      equal(node, { nodeId, ownerUserId: account.userId, status: 1 }),
      'The approved node changed during acceptance; no signing request was issued.',
    );
    const signing = ['exhibit', 'add', resourceId, '--node', String(nodeId), '--name', name];
    const created = cli('sign test source once', [
      ...signing,
      '--version',
      version,
      '--sign-policy',
      `${resourceId}=${policy.policyId}`,
      '--yes',
    ]);
    requireFact(
      isId(created.exhibitId) &&
        created.nodeId === nodeId &&
        created.resourceId === resourceId &&
        created.version === version &&
        created.reused === false &&
        created.paymentPerformed === false,
      'First signing did not return the expected new unpaid exhibit.',
    );
    const detail = cli('read created exhibit', ['exhibit', 'show', created.exhibitId]);
    const expected = {
      presentableId: created.exhibitId,
      nodeId,
      presentableName: name,
      presentableTitle: title,
      resourceId,
      version,
      onlineStatus: 0,
    };
    requireFact(equal(exhibitIdentity(detail), expected), 'New exhibit identity differs from the signing inputs.');
    const existing = cli('keep already created exhibit', signing);
    requireFact(
      existing.exhibitId === created.exhibitId &&
        existing.nodeId === nodeId &&
        existing.reused === true &&
        existing.onlineStatus === 0,
      'Reuse did not return the same exhibit.',
    );
    const afterReuse = cli('read exhibit after reuse', ['exhibit', 'show', created.exhibitId]);
    requireFact(equal(detail, afterReuse), 'Reuse modified the existing exhibit.');
    const sdkExhibit = await read(
      'read exhibit independently',
      () =>
        sdk.FServiceAPI.Exhibit.presentableDetails({
          presentableId: created.exhibitId,
          isLoadPolicyInfo: 1,
          isLoadAuthContract: 1,
        }),
      exhibitIdentity,
    );
    requireFact(equal(sdkExhibit, expected), 'Independent exhibit identity differs from the signing inputs.');
    result.exhibit = { id: created.exhibitId, name, resourceName: source.resourceName, policyName, title, nodeId };
    observations.completedAt = new Date().toISOString();
    persist();
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
    return result;
  } finally {
    sdk.FUtil.Axios.interceptors.request.eject(guard);
    sdk.FUtil.configurePlatform({ getHeaders: async () => ({}) });
  }
}
