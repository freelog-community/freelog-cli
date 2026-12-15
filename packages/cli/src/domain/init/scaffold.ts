import type { InteractionOptions } from '../../ports/interaction';
/** 创建首份本地资源状态；全部内容先落 staging，再安全提交到目标。 */

import { execa } from 'execa';
import { cp } from 'node:fs/promises';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {
  loadStorageSource,
  assertStorageSourceCurrent,
  type StorageSourceApis,
} from '../resource/version/storageSource';
import { CliError } from '../../core/errors';
import { getTypeInfo, type TypeApis, type TypeNode } from '../resourceTypes/service';
import { createIdentity } from '../../local/identity';
import { withInitLock } from '../../local/lock';
import type { IdentityRecord } from '../../local/types';
import { getTemplate, type TemplateItem, type TemplateTarget } from './templates';
import { normalizeArtifactPath } from '../../local/projectPath';
import { assertArtifactAnchor } from '../resource/version/zip';
import { extractTemplateArchive } from '../../core/templateArchive';

const processLimits = {
  shell: false,
  preferLocal: false,
  windowsHide: true,
  maxBuffer: 4 * 1024 * 1024,
  stripFinalNewline: false,
  verbose: 'none',
} as const;

export type TemplateSource = (input: { template: TemplateItem; targetDir: string }) => Promise<void>;

export type InitProjectInput = {
  cwd: string;
  dir?: string;
  shortcut?: TemplateTarget;
  typeCode?: string;
  artifact?: string;
  storageObject?: string;
  homeDir?: string;
  storageApis?: StorageSourceApis;
  template?: string;
  yes?: boolean;
  templateSource?: TemplateSource;
  typeApis?: TypeApis;
  /** 仅测试替身；生产走统一 TypeResolver。 */
  typeValidator?: (code: string) => Promise<TypeNode>;
} & InteractionOptions;

type RemoteManifest = { id?: unknown; npmName?: unknown; version?: unknown; tags?: unknown };

/** 将可选目录参数解析为绝对目标目录。 */
export function resolveTargetDir(input: Pick<InitProjectInput, 'cwd' | 'dir'>): string {
  return input.dir
    ? path.isAbsolute(input.dir)
      ? input.dir
      : path.resolve(input.cwd, input.dir)
    : path.resolve(input.cwd);
}

/**
 * 空状态容器（例如前置锁留下的目录）或唯一普通 auth 都不代表资源业务状态。
 * 模板只可接入这种初始状态，不得把其它项目文件当作可合并模板。
 */
function targetHasOnlyInitialState(targetDir: string): boolean {
  if (!existsSync(targetDir)) return false;
  let entries: string[];
  try {
    entries = readdirSync(targetDir);
  } catch {
    throw new CliError('目标目录不可读取，拒绝覆盖', 'INIT_TARGET_NOT_EMPTY');
  }
  if (entries.length === 0) return false;
  if (entries.length !== 1 || entries[0] !== '.freelog') return false;
  const stateDir = path.join(targetDir, '.freelog');
  return stateDirHasOnlyInitialState(stateDir);
}

function stateDirHasOnlyInitialState(stateDir: string): boolean {
  if (!existsSync(stateDir) || !lstatSync(stateDir).isDirectory() || lstatSync(stateDir).isSymbolicLink()) return false;
  const stateEntries = readdirSync(stateDir);
  if (stateEntries.length === 0) return true;
  if (stateEntries.length !== 1 || stateEntries[0] !== 'auth') return false;
  const auth = lstatSync(path.join(stateDir, 'auth'));
  return auth.isFile() && !auth.isSymbolicLink();
}

/** 分类本次可接入的目标；认证选择器和空容器由提交时的分类结果原样保留。 */
function assertInitialTarget(
  targetDir: string,
  adoptExistingProject: boolean,
): { targetExisted: boolean; preserveInitialState: boolean; adoptExistingProject: boolean } {
  if (!entryExists(targetDir)) return { targetExisted: false, preserveInitialState: false, adoptExistingProject };
  const targetStat = lstatSync(targetDir);
  if (!targetStat.isDirectory() || targetStat.isSymbolicLink())
    throw new CliError('目标目录不是普通目录，拒绝覆盖', 'INIT_TARGET_NOT_EMPTY');
  const entries = readdirSync(targetDir);
  if (entries.length === 0) return { targetExisted: true, preserveInitialState: false, adoptExistingProject };
  if (targetHasOnlyInitialState(targetDir))
    return { targetExisted: true, preserveInitialState: true, adoptExistingProject };
  if (adoptExistingProject) {
    const stateDir = path.join(targetDir, '.freelog');
    if (!entryExists(stateDir)) return { targetExisted: true, preserveInitialState: false, adoptExistingProject: true };
    if (stateDirHasOnlyInitialState(stateDir))
      return { targetExisted: true, preserveInitialState: true, adoptExistingProject: true };
  }
  throw new CliError('目标目录不是空目录，拒绝覆盖', 'INIT_TARGET_NOT_EMPTY');
}

/** 完整等待每个子树复制，临时下载目录只能在全部完成后清理。 */
async function copyDirectoryContents(sourceDir: string, targetDir: string): Promise<void> {
  for (const entry of readdirSync(sourceDir)) {
    await cp(path.join(sourceDir, entry), path.join(targetDir, entry), {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
  }
}

function parsePackFilename(stdout: string): string {
  try {
    const filename = (JSON.parse(stdout) as Array<{ filename?: unknown }>)[0]?.filename;
    if (typeof filename === 'string' && filename) return filename;
  } catch {
    /* normalized below */
  }
  throw new CliError('模板下载失败：npm 未返回安装包', 'TEMPLATE_DOWNLOAD_FAILED');
}

function validateRemoteTemplate(packageDir: string, template: TemplateItem): string {
  const manifestPath = path.join(packageDir, 'template.manifest.json');
  const templateDir = path.join(packageDir, 'template');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new CliError('模板校验失败：缺少或无法读取 template.manifest.json', 'TEMPLATE_INVALID');
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw new CliError('模板校验失败：清单必须为对象', 'TEMPLATE_INVALID');
  const manifest = raw as RemoteManifest;
  const tags = Array.isArray(manifest.tags) ? manifest.tags : [];
  let realDirectory = false;
  try {
    const stat = lstatSync(templateDir);
    realDirectory = stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    /* Missing template is a controlled schema failure. */
  }
  if (
    manifest.id !== template.id ||
    manifest.npmName !== template.npmName ||
    manifest.version !== template.version ||
    !tags.every((tag) => typeof tag === 'string') ||
    !tags.includes('runtime') ||
    !template.targets.every((target) => tags.includes(target)) ||
    !realDirectory
  ) {
    throw new CliError('模板校验失败：线上模板与受控清单不一致', 'TEMPLATE_INVALID');
  }
  return templateDir;
}

/** 从固定 npm name@version 取得包，仅复制验证后的 template/，禁用生命周期脚本。 */
export async function installRemoteTemplate(input: { template: TemplateItem; targetDir: string }): Promise<void> {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-template-'));
  const downloadDir = path.join(tempDir, 'download');
  const extractDir = path.join(tempDir, 'extract');
  mkdirSync(downloadDir);
  mkdirSync(extractDir);
  try {
    let stdout: string;
    try {
      ({ stdout } = await execa(
        'npm',
        [
          'pack',
          `${input.template.npmName}@${input.template.version}`,
          '--ignore-scripts',
          '--json',
          '--pack-destination',
          downloadDir,
        ],
        { ...processLimits, cwd: tempDir, timeout: 60_000 },
      ));
    } catch {
      throw new CliError(`模板下载失败：${input.template.id}`, 'TEMPLATE_DOWNLOAD_FAILED');
    }
    const archivePath = path.join(downloadDir, parsePackFilename(stdout));
    try {
      await extractTemplateArchive(archivePath, extractDir);
    } catch {
      throw new CliError(`模板解包失败：${input.template.id}`, 'TEMPLATE_EXTRACT_FAILED');
    }
    await copyDirectoryContents(
      validateRemoteTemplate(path.join(extractDir, 'package'), input.template),
      input.targetDir,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/** 内容及文件身份共同界定本次移动项；目录中新出现的第三方内容也会改变摘要。 */
function stagingEntryFingerprint(file: string): string {
  const stat = lstatSync(file);
  const identity = [stat.dev, stat.ino, stat.mode, stat.uid, stat.gid];
  const content = stat.isSymbolicLink()
    ? ['link', readlinkSync(file)]
    : stat.isDirectory()
      ? [
          'directory',
          readdirSync(file)
            .sort()
            .map((name) => [name, stagingEntryFingerprint(path.join(file, name))]),
        ]
      : ['file', createHash('sha256').update(readFileSync(file)).digest('hex')];
  return createHash('sha256')
    .update(JSON.stringify([identity, content]))
    .digest('hex');
}

/** existsSync会把悬空链接当成不存在；移动/回滚不能覆盖这种未知条目。 */
function entryExists(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** 同文件系统提交；多项移动失败时仅逆序回滚本次仍可确认未变的条目。 */
function commitStaging(
  stagingDir: string,
  targetDir: string,
  targetExisted: boolean,
  adoptExistingProject: boolean,
): void {
  const original = stagingEntryFingerprint(stagingDir);
  let preserveInitialState = false;
  const journal: Array<{ source: string; destination: string; fingerprint: string }> = [];
  const move = (source: string, destination: string) => {
    if (entryExists(destination)) {
      throw new CliError('目标目录在初始化期间被修改，未覆盖未知文件', 'INIT_TARGET_CHANGED');
    }
    const fingerprint = stagingEntryFingerprint(source);
    renameSync(source, destination);
    journal.push({ source, destination, fingerprint });
  };
  try {
    if (!targetExisted) {
      move(stagingDir, targetDir);
      return;
    }
    // 下载期间允许登录/退出，但不能把新增的业务状态或模板根目录文件并入工程。
    // 重新分类也让最初空根目录后来出现唯一 auth 时仍合并，而不是覆盖它。
    try {
      const current = assertInitialTarget(targetDir, adoptExistingProject);
      if (!current.targetExisted) throw new Error('Target disappeared');
      preserveInitialState = current.preserveInitialState;
    } catch {
      throw new CliError('目标目录在初始化期间被修改，未覆盖未知文件', 'INIT_TARGET_CHANGED');
    }
    if (adoptExistingProject && !preserveInitialState) {
      move(path.join(stagingDir, '.freelog'), path.join(targetDir, '.freelog'));
      rmdirSync(stagingDir);
      return;
    }
    for (const entry of readdirSync(stagingDir)) {
      const source = path.join(stagingDir, entry);
      const destination = path.join(targetDir, entry);
      if (preserveInitialState && entry === '.freelog') {
        for (const stateEntry of readdirSync(source))
          move(path.join(source, stateEntry), path.join(destination, stateEntry));
      } else move(source, destination);
    }
    // 非递归移除空容器；新出现的未知内容会使提交停止，不能随清理被删除。
    if (preserveInitialState) rmdirSync(path.join(stagingDir, '.freelog'));
    rmdirSync(stagingDir);
  } catch (error) {
    let incomplete = false;
    // .freelog空容器可能已被移除；只补回本次的staging容器，供逆序移动使用。
    if (preserveInitialState && !existsSync(path.join(stagingDir, '.freelog'))) {
      try {
        mkdirSync(path.join(stagingDir, '.freelog'));
      } catch {
        incomplete = true;
      }
    }
    for (const entry of journal.reverse()) {
      try {
        if (entryExists(entry.source) || stagingEntryFingerprint(entry.destination) !== entry.fingerprint) {
          incomplete = true;
          continue;
        }
        renameSync(entry.destination, entry.source);
      } catch {
        incomplete = true;
      }
    }
    try {
      if (stagingEntryFingerprint(stagingDir) !== original) incomplete = true;
    } catch {
      incomplete = true;
    }
    if (incomplete) {
      throw new CliError(
        `初始化回滚未完成，请核对目标 ${targetDir} 与暂存目录 ${stagingDir}；未删除无法确认的数据`,
        'INIT_ROLLBACK_INCOMPLETE',
      );
    }
    rmSync(stagingDir, { recursive: true, force: true });
    if (error instanceof CliError) throw error;
    throw new CliError('初始化提交失败，已回滚本次移动，请核对后重试', 'INIT_COMMIT_FAILED');
  }
}

/** 初始化普通资源或固定类型的主题/插件模板工程。 */
export async function initProject(input: InitProjectInput): Promise<IdentityRecord> {
  if (input.storageObject && (input.artifact || input.shortcut))
    throw new CliError('--storage-object不能与本地产物或模板初始化同时使用', 'ARTIFACT_SOURCE_CONFLICT');
  const targetDir = resolveTargetDir(input);
  return withInitLock(targetDir, async () => {
    const shortcut = input.shortcut;
    const adoptExistingProject = !shortcut;
    // 锁内再次检查，避免确认后另一进程先把目标写成非空。
    const initialTarget = assertInitialTarget(targetDir, adoptExistingProject);
    if (shortcut && input.yes && !input.template) {
      throw new CliError('init theme / widget 使用 --yes 时必须带 --template', 'INIT_TEMPLATE_REQUIRED');
    }
    if (!shortcut && !input.typeCode?.trim()) {
      throw new CliError('请选择资源类型', 'INIT_TYPE_REQUIRED');
    }

    if (!shortcut && !input.artifact?.trim() && !input.storageObject) {
      throw new CliError('init 必须通过 --artifact 关联本地产物', 'INIT_ARTIFACT_REQUIRED');
    }

    const typeCode =
      shortcut === 'theme'
        ? 'RT001'
        : shortcut === 'widget'
          ? 'RT002'
          : (await (input.typeValidator ?? ((code) => getTypeInfo(code, input.typeApis)))(input.typeCode!)).code;
    const artifact = input.storageObject
      ? undefined
      : shortcut
        ? 'dist'
        : normalizeArtifactPath(targetDir, input.artifact!);
    const storageSource = input.storageObject
      ? (await loadStorageSource({ ...input, objectId: input.storageObject, apis: input.storageApis })).source
      : undefined;
    if (storageSource) await assertStorageSourceCurrent({ ...input, apis: input.storageApis }, storageSource);
    if (!shortcut && artifact) assertArtifactAnchor(typeCode, path.resolve(targetDir, artifact), targetDir);
    const template = shortcut && input.template ? getTemplate(input.template, shortcut) : undefined;
    if (shortcut && !template) throw new CliError('请选择模板', 'INIT_TEMPLATE_REQUIRED');

    const parent = path.dirname(targetDir);
    mkdirSync(parent, { recursive: true });
    const stagingDir = mkdtempSync(path.join(parent, `.${path.basename(targetDir)}.freelog-init-`));
    try {
      if (template) await (input.templateSource ?? installRemoteTemplate)({ template, targetDir: stagingDir });
      if (shortcut && artifact) mkdirSync(path.join(stagingDir, artifact), { recursive: true });
      const created = createIdentity(stagingDir, {
        subject: 'resource',
        typeCode,
        ...(storageSource ? { storageSource } : { filePath: artifact }),
      });
      commitStaging(stagingDir, targetDir, initialTarget.targetExisted, adoptExistingProject);
      return { ...created, n: created.n };
    } catch (error) {
      if (!(error instanceof CliError && error.code === 'INIT_ROLLBACK_INCOMPLETE'))
        rmSync(stagingDir, { recursive: true, force: true });
      throw error;
    }
  });
}
