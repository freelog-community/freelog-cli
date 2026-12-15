/**
 * CliError保存安全message与机器码；进程JSON出口另投影category/outcome。
 * 内部DTO保留code/message，不向状态文件、批次子项或恢复记录塞进程元数据。
 * 用户处理指引见根docs/参考与排障/故障排查与恢复.md。
 */

import { AuthCommandError } from '@freelog-cli/auth-cli';
import { platformErrorDescription } from './platformError';
import { failureMetadata, hasJsonFlag, type FailureMetadata } from './errorOutcome';

// 类别只来自真实授权受控错误，不把任意CliError/Error附加字段提升为模块协议。
const moduleCategories = new WeakMap<CliError, unknown>();

export type CliErrorJson = {
  code: string;
  message: string;
};

export class CliError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'CliError';
    this.code = code;
  }

  toJSON(): CliErrorJson {
    return serializeCliError(this);
  }
}

/** 内部安全双字段投影；进程出口由machineCliError补充分类，code缺省为CLI_ERROR。 */
export function serializeCliError(error: CliError): CliErrorJson {
  return {
    code: error.code ?? 'CLI_ERROR',
    message: error.message,
  };
}

/** 按调用形态选出口格式：--json 输出单行 JSON，其余直接给中文 message。 */
export function formatCliError(error: CliError, argv: readonly string[]): string {
  if (hasJsonFlag(argv)) {
    return encodeMachineJson(machineCliError(error));
  }
  return error.message;
}

/** Public machine projection; internal/batch DTO code/message serializers keep their original contract. */
export function machineCliError(
  error: CliError,
  metadata: FailureMetadata = failureMetadata(error.code, moduleCategories.get(error)),
) {
  return { ...serializeCliError(error), category: metadata.category, outcome: metadata.outcome };
}

/** Keep control/direction characters as JSON data, including after a safe batch DTO is re-encoded. */
export function encodeMachineJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (char) =>
    char
      .split('')
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join(''),
  );
}

/** 保留受控业务错误和SDK有限投影；未知异常的原文、请求头及堆栈不进入输出。 */
export function normalizeCliError(error: unknown): CliError {
  if (error instanceof CliError) return error;
  if (error instanceof AuthCommandError) {
    const normalized = new CliError(error.message, error.code);
    moduleCategories.set(normalized, error.category);
    return normalized;
  }
  const platform = platformErrorDescription(error);
  if (platform) return new CliError(platform.message, platform.code);
  return new CliError(
    // i18n: cli.error.unexpected
    '命令执行失败；如涉及写入，请先核对实际结果，勿重复执行。',
    'CLI_UNEXPECTED_ERROR',
  );
}

/** 命令执行及 bootstrap 共用的安全出口；不重试、清状态或序列化原始异常。 */
export function reportCliError(
  error: unknown,
  argv: readonly string[],
  output: {
    writeOut?: (text: string) => void;
    writeErr?: (text: string) => void;
    json?: boolean;
    metadata?: FailureMetadata;
  } = {},
): number {
  const normalized = normalizeCliError(error);
  const metadata = output.metadata ?? failureMetadata(normalized.code, moduleCategories.get(normalized));
  const json = output.json ?? hasJsonFlag(argv);
  const text = `${json ? encodeMachineJson(machineCliError(normalized, metadata)) : normalized.message}\n`;
  if (json) {
    (
      output.writeOut ??
      ((value: string) => {
        process.stdout.write(value);
      })
    )(text);
  } else {
    (
      output.writeErr ??
      ((value: string) => {
        process.stderr.write(value);
      })
    )(text);
  }
  return metadata.exitCode;
}
