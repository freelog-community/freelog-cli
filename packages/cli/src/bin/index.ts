/**
 * CLI 进程入口：装配平台（环境、凭据）→ 交给 program 解析执行 → 顶层错误兜底。
 * 未转换异常不得落到 Node 原始堆栈出口；bootstrap 和模块装配失败也复用安全报告。
 * 人工排查从这里确认实际运行产物，再沿program→commands→domain定位；本文件导入即执行，
 * 注册树检查应调用program的createProgram，不要导入这里触发真实命令。
 */

import { CliError, reportCliError } from '../core/errors';
import { isSupportedNodeVersion, MIN_NODE_VERSION } from '../core/nodeVersion.mjs';
import { prepareInteractiveTerminal } from '../platform/os/interactive-terminal.mjs';

try {
  if (!isSupportedNodeVersion(process.versions.node)) {
    throw new CliError(
      `需要 Node.js ${MIN_NODE_VERSION} 或更高版本，请升级到受支持的 LTS 版本。`,
      'NODE_VERSION_UNSUPPORTED',
    );
  }
  prepareInteractiveTerminal();
  // 延后加载平台与命令树，使加载过程的异常也被本出口捕获。
  const { bootstrapPlatform } = await import('../platform/bootstrap');
  bootstrapPlatform();
  const { runCli } = await import('./program');
  process.exitCode = await runCli(process.argv, { from: 'node', installed: true });
} catch (error) {
  process.exitCode = reportCliError(error, process.argv);
}
