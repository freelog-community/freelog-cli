/** Revalidate the original RC reports against the published package and tagged design. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { selectIterationAcceptance } from '../../test/acceptance/iteration-scope.mjs';
import { validateAcceptanceReport } from '../../test/acceptance/protocol.mjs';
import { deliveryRules } from './delivery-contract.mjs';
import { readDeliveryEvidence } from './delivery.mjs';
import { ITERATION_PLAN_PATH, readIterationEvidence, readIterationPlan } from './iteration.mjs';
import { sameSourceRevision, validSourceRevision } from './source-revision.mjs';
import { releaseVersion } from './version.mjs';

const tar = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('tar');
const PACKAGE = '@freelog/cli';
const REGISTRY = 'https://registry.npmjs.org/';
const MANIFEST = 'package.json';
const BIN = 'dist/bin/index.js';
const MAX_AGE = 86_400_000;
const MAX_DATA = 32 * 1024 * 1024;
const hex256 = /^[a-f0-9]{64}$/u;
const hex512 = /^[a-f0-9]{128}$/u;
const gitObject = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const digest = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');

function check(condition, reason) {
  if (!condition) throw new Error(`RC_EVIDENCE: ${reason}`);
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function regularBytes(file, directory) {
  check(
    typeof file === 'string' &&
      path.isAbsolute(file) &&
      path.resolve(file) === file &&
      inside(directory, file) &&
      realpathSync(file) === file,
    'noncanonical artifact path',
  );
  const entry = lstatSync(file);
  check(entry.isFile() && entry.size <= MAX_DATA, 'invalid artifact file');
  return readFileSync(file);
}

function git(root, args) {
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))),
    GIT_NO_REPLACE_OBJECTS: '1',
  };
  const result = spawnSync('git', ['--no-optional-locks', '--literal-pathspecs', '-C', root, ...args], {
    env,
    timeout: 20_000,
    maxBuffer: MAX_DATA,
    windowsHide: true,
  });
  check(result.status === 0 && !result.error && !result.signal, 'tagged Git input is unavailable');
  return result.stdout;
}

function taggedBytes(root, commit, file) {
  check(
    typeof file === 'string' &&
      file.length <= 300 &&
      !file.includes('\\') &&
      !file.includes(':') &&
      file.split('/').every((part) => part && part !== '.' && part !== '..'),
    'invalid tagged path',
  );
  const info = git(root, ['ls-tree', '--format=%(objectmode) %(objecttype) %(objectname)', commit, '--', file])
    .toString('utf8')
    .trim();
  const match = /^100(?:644|755) blob ([a-f0-9]+)$/u.exec(info);
  check(match && gitObject.test(match[1]), 'tagged input is not a regular file');
  return git(root, ['cat-file', 'blob', match[1]]);
}

function matchTaggedDigest(bytes, expected) {
  check(hex256.test(expected), 'invalid expected source digest');
  if (digest(bytes) === expected) return bytes;
  const text = bytes.toString('utf8');
  const lf = text.replaceAll('\r\n', '\n');
  const crlf = lf.replaceAll('\n', '\r\n');
  // Historical Windows checkouts can differ in line endings, never in content.
  check(
    Buffer.from(text, 'utf8').equals(bytes) && !lf.includes('\r') && (text === lf || text === crlf),
    'tagged input has no supported checkout representation',
  );
  const other = Buffer.from(text === lf ? crlf : lf, 'utf8');
  check(digest(other) === expected, 'historical digest differs from tagged bytes');
  return other;
}

async function inspectArchive(bytes, expectedVersion, binHash) {
  const files = new Map();
  const targets = new Set([`package/${MANIFEST}`, `package/${BIN}`]);
  await new Promise((resolve, reject) => {
    const listing = tar.t({
      strict: true,
      onReadEntry(entry) {
        if (!targets.has(entry.path)) return;
        if (files.has(entry.path) || entry.type !== 'File' || entry.size > MAX_DATA) {
          reject(new Error('RC_EVIDENCE: invalid npm archive entry'));
          return;
        }
        const chunks = [];
        files.set(entry.path, chunks);
        entry.on('data', (chunk) => chunks.push(chunk));
      },
    });
    listing.once('end', resolve);
    listing.once('error', reject);
    listing.end(bytes);
  });
  check(files.size === targets.size, 'npm archive lacks the CLI manifest or bin');
  const manifest = JSON.parse(Buffer.concat(files.get(`package/${MANIFEST}`)).toString('utf8'));
  check(
    manifest.name === PACKAGE &&
      manifest.version === expectedVersion &&
      Object.keys(manifest.bin ?? {}).length === 1 &&
      [BIN, `./${BIN}`].includes(manifest.bin?.['freelog-cli']) &&
      digest(Buffer.concat(files.get(`package/${BIN}`))) === binHash,
    'npm archive does not match the RC executable identity',
  );
  return manifest;
}

function verifyOriginalPublication(directory, candidateFile, candidate, read, integrity, now) {
  const receipt = read('publication.json');
  check(
    receipt.schemaVersion === 2 &&
      receipt.packageName === PACKAGE &&
      receipt.registry === REGISTRY &&
      receipt.version === candidate.version &&
      receipt.npmTag === 'next' &&
      receipt.candidateFile === candidateFile &&
      receipt.purpose === candidate.purpose &&
      sameSourceRevision(receipt.sourceRevision, candidate.sourceRevision) &&
      receipt.sourceFingerprint === candidate.sourceFingerprint &&
      receipt.tarballSha512 === candidate.tarballSha512,
    'original publication does not belong to this RC',
  );
  if (receipt.state === 'VERIFIED') {
    check(receipt.integrity === integrity && Date.parse(receipt.finishedAt) >= now, 'RC verification receipt differs');
    return;
  }
  check(receipt.state === 'PUBLISHED_UNVERIFIED', 'npm did not acknowledge the RC publication');
  const readback = read('registry-readback.json');
  check(
    readback.version === candidate.version &&
      readback.npmTag === 'next' &&
      readback.integrity === integrity &&
      sameSourceRevision(readback.sourceRevision, candidate.sourceRevision) &&
      readback.tarballSha512 === candidate.tarballSha512 &&
      readback.binSha256 === candidate.binSha256 &&
      Date.parse(readback.verifiedAt) >= now &&
      digest(regularBytes(readback.tarball, directory), 'sha512') === candidate.tarballSha512 &&
      digest(regularBytes(readback.cliBin, directory)) === candidate.binSha256,
    'download and install readback differs from the published RC',
  );
}

function auditOriginalReports({ root, candidate, candidateFile, read, now }) {
  const directory = path.dirname(candidateFile);
  const commit = candidate.sourceRevision.commit;
  const acceptance = read('acceptance.json');
  const recordedDelivery = read('delivery.json');
  const iteration = read('iteration.json');
  check(
    acceptance.releaseApproved === true &&
      Date.parse(acceptance.startedAt) >= Date.parse(candidate.createdAt) &&
      iteration.planSha256 === acceptance.planSha256,
    'original RC never received approval',
  );
  const planBytes = matchTaggedDigest(taggedBytes(root, commit, ITERATION_PLAN_PATH), iteration.planSha256);
  const rcPlan = JSON.parse(planBytes.toString('utf8'));
  const expectedPaths = new Set(deliveryRules.flatMap((rule) => rule.designPaths));
  const designHashes = new Map();
  for (const { designs } of recordedDelivery.rules) {
    for (const { path: file, sha256 } of designs) {
      check(
        expectedPaths.has(file) && (!designHashes.has(file) || designHashes.get(file) === sha256),
        'unexpected or inconsistent historical design reference',
      );
      designHashes.set(file, sha256);
    }
  }
  check(designHashes.size === expectedPaths.size, 'historical delivery traceability is incomplete');

  const tmp = realpathSync(os.tmpdir());
  const snapshot = mkdtempSync(path.join(tmp, 'freelog-rc-proof-'));
  function put(file, bytes) {
    const out = path.resolve(snapshot, file);
    check(inside(snapshot, out), 'historical source escaped its snapshot');
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, bytes, { flag: 'wx' });
  }
  try {
    put(ITERATION_PLAN_PATH, planBytes);
    put('packages/cli/CHANGELOG.md', taggedBytes(root, commit, 'packages/cli/CHANGELOG.md'));
    for (const [file, sha256] of designHashes) put(file, matchTaggedDigest(taggedBytes(root, commit, file), sha256));
    for (const file of new Set(rcPlan.changes.flatMap((change) => change.designRefs))) {
      if (!designHashes.has(file)) put(file, taggedBytes(root, commit, file));
    }
    const verified = { candidate, candidateFile };
    const { plan, planSha256 } = readIterationPlan(candidate, snapshot);
    check(plan.acceptanceScope === 'iteration' && plan.promotion === undefined, 'RC scope cannot authorize promotion');
    const delivery = readDeliveryEvidence(verified, { repoRoot: snapshot, now });
    const { caseCount } = validateAcceptanceReport(acceptance, {
      purpose: candidate.purpose,
      sourceRevision: candidate.sourceRevision,
      sourceFingerprint: candidate.sourceFingerprint,
      tarballSha512: candidate.tarballSha512,
      cliBin: candidate.cliBin,
      candidateDir: directory,
      now,
      iteration: { ...selectIterationAcceptance(plan), planSha256 },
    });
    readIterationEvidence(verified, {
      repoRoot: snapshot,
      now,
      acceptance,
      delivery: delivery.report,
      expectedPlanSha256: planSha256,
    });
    return { plan, caseCount };
  } finally {
    check(
      path.dirname(snapshot) === tmp &&
        path.basename(snapshot).startsWith('freelog-rc-proof-') &&
        realpathSync(snapshot) === snapshot,
      'unexpected temporary source path',
    );
    rmSync(snapshot, { recursive: true, force: true });
  }
}

/** The caller obtains publishedAt and integrity from a fresh read of the exact npm version. */
export async function verifyRcBusinessEvidence({
  repoRoot,
  rcCandidateFile,
  rcVersion,
  rcCommit,
  publishedAt,
  integrity,
}) {
  check(releaseVersion(rcVersion)?.npmTag === 'next' && gitObject.test(rcCommit), 'invalid RC identity');
  const now = Date.parse(publishedAt);
  check(
    typeof publishedAt === 'string' && Number.isFinite(now) && now <= Date.now(),
    'invalid registry publication time',
  );
  const root = realpathSync(repoRoot);
  const candidateFile = path.resolve(root, rcCandidateFile);
  const directory = path.dirname(candidateFile);
  check(
    path.basename(candidateFile) === 'candidate.json' &&
      path.dirname(directory) === path.join(root, '.artifacts', 'release') &&
      realpathSync(directory) === directory,
    'RC candidate must be directly inside this repository .artifacts/release/<id>',
  );
  const read = (name) => JSON.parse(regularBytes(path.join(directory, name), directory).toString('utf8'));
  const candidate = read('candidate.json');
  const created = Date.parse(candidate.createdAt);
  const tag = `refs/tags/${PACKAGE}@${rcVersion}`;
  check(
    candidate.schemaVersion === 2 &&
      candidate.packageName === PACKAGE &&
      candidate.version === rcVersion &&
      candidate.repoRoot === root &&
      candidate.purpose === 'release' &&
      validSourceRevision(candidate.sourceRevision) &&
      candidate.sourceRevision.clean === true &&
      candidate.sourceRevision.commit === rcCommit &&
      Number.isFinite(created) &&
      now - created >= 0 &&
      now - created <= MAX_AGE &&
      hex256.test(candidate.sourceFingerprint) &&
      hex256.test(candidate.binSha256) &&
      hex512.test(candidate.tarballSha512),
    'historical candidate identity or age differs',
  );
  check(
    git(root, ['rev-parse', '--verify', `${tag}^{commit}`])
      .toString('utf8')
      .trim() === rcCommit &&
      git(root, ['rev-parse', '--verify', `${tag}^{tree}`])
        .toString('utf8')
        .trim() === candidate.sourceRevision.tree,
    'tagged commit or tree differs from the RC',
  );
  git(root, ['merge-base', '--is-ancestor', rcCommit, 'HEAD']);

  const packageDirectory = path.join(directory, 'install', 'node_modules', PACKAGE);
  check(
    candidate.tarballPath === path.join(directory, `freelog-cli-${rcVersion}.tgz`) &&
      candidate.installRoot === path.join(directory, 'install') &&
      candidate.cliBin === path.join(packageDirectory, BIN) &&
      integrity === `sha512-${Buffer.from(candidate.tarballSha512, 'hex').toString('base64')}` &&
      digest(regularBytes(candidate.cliBin, directory)) === candidate.binSha256,
    'npm integrity, archive or installed bin differs',
  );
  const archive = regularBytes(candidate.tarballPath, directory);
  check(digest(archive, 'sha512') === candidate.tarballSha512, 'archive differs from npm integrity');
  verifyOriginalPublication(directory, candidateFile, candidate, read, integrity, now);
  const manifest = await inspectArchive(archive, rcVersion, candidate.binSha256);
  const installed = JSON.parse(regularBytes(path.join(packageDirectory, MANIFEST), directory).toString('utf8'));
  check(isDeepStrictEqual(manifest, installed), 'RC installed manifest differs from its npm archive');
  const audit = auditOriginalReports({ root, candidate, candidateFile, read, now });
  return { candidate, manifest, ...audit };
}
