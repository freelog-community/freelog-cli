import { Command } from 'commander';
import { createAuthSession } from '../session.js';
import { AuthCliError } from '../errors.js';
import { isAuthEnv } from '../http/env.js';
import { isAuthScene } from '../domain/registry.js';
import type { AuthScene, SceneRunParams } from '../types.js';
import { readTokenFromFile } from './read-token-file.js';

async function main(argv: string[]): Promise<number> {
  const program = new Command();
  program
    .name('freelog-auth-cli')
    .description('Freelog auth CLI — currently implements resourceToNode')
    .requiredOption('--token-file <path>', '登录态 token 文件路径（文件内容为 Bearer token 原文）')
    .requiredOption('--env <env>', '环境: dev | test | prod')
    .requiredOption('--scene <scene>', '授权场景（与 authorization-processor mainAppType 一致）')
    .option('--resource-id <id>', '普通资源或资源合集的 ID（resourceToNode 必填）')
    .option('--node-id <id>', '节点 ID（resourceToNode 必填）')
    .option('--version <version>', '普通资源默认最新已发行版本，资源合集固定 1.0.0')
    .option('--title <title>', '展品标题（可选，缺省交互）')
    .option('--name <name>', '展品授权标识（显式提供时不再提问）')
    .option(
      '--policy <policyId>',
      '策略 ID，可重复',
      (value, previous: string[]) => [...previous, value],
      [] as string[],
    )
    .option('--yes', '非交互提交：须明确策略，跳过全部提问与确认', false)
    .showHelpAfterError()
    .parse(argv);

  const opts = program.opts<{
    tokenFile: string;
    env: string;
    scene: string;
    resourceId?: string;
    nodeId?: string;
    version?: string;
    title?: string;
    name?: string;
    policy: string[];
    yes?: boolean;
  }>();

  if (!isAuthEnv(opts.env)) {
    throw new AuthCliError(`无效 env: ${opts.env}`, 'INVALID_INIT');
  }
  if (!isAuthScene(opts.scene)) {
    throw new AuthCliError(`无效 scene: ${opts.scene}`, 'INVALID_SCENE_PARAMS');
  }

  const scene = opts.scene as AuthScene;
  let params: SceneRunParams;
  if (scene === 'resourceToNode') {
    if (!opts.resourceId || !opts.nodeId) {
      throw new AuthCliError('resourceToNode 需要 --resource-id、--node-id', 'INVALID_SCENE_PARAMS');
    }
    const nodeId = Number(opts.nodeId);
    if (!Number.isFinite(nodeId)) {
      throw new AuthCliError('nodeId 无效', 'INVALID_SCENE_PARAMS');
    }
    params = {
      scene: 'resourceToNode',
      resourceId: opts.resourceId,
      nodeId,
      version: opts.version,
      presentableTitle: opts.title,
      presentableName: opts.name,
      policyIds: opts.policy.length ? opts.policy : undefined,
      yes: Boolean(opts.yes),
    };
  } else {
    params = { scene };
  }

  const token = await readTokenFromFile(opts.tokenFile);
  const session = createAuthSession({ token, env: opts.env });
  const result = await session.run(params);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return 0;
}

/** pnpm 复合脚本在 Windows 上可能把字面量 `--` 转发给 argv；commander 会把它当作选项结束符。 */
function normalizeArgv(argv: string[]): string[] {
  if (argv.length >= 3 && argv[2] === '--') {
    return [argv[0]!, argv[1]!, ...argv.slice(3)];
  }
  return argv;
}

main(normalizeArgv(process.argv)).catch((error: unknown) => {
  if (error instanceof AuthCliError) {
    process.stderr.write(`[${error.code}] ${error.message}\n`);
    process.exitCode = 1;
    return;
  }
  process.stderr.write('授权操作失败；如已提交创建，请先通过宿主核验，不要重复执行。\n');
  process.exitCode = 1;
});
