import { execaSync } from 'execa';

/** Run argv without a shell; project only bounded output and a fixed error, never ExecaError. */
export function runCommandSync(
  command,
  args,
  { cwd, env = process.env, timeout, maxBuffer = 16 * 1024 * 1024, input, stdio = ['pipe', 'pipe', 'pipe'] } = {},
) {
  try {
    const result = execaSync(command, args, {
      cwd,
      env,
      extendEnv: false,
      timeout,
      maxBuffer,
      input,
      stdio,
      encoding: 'utf8',
      shell: false,
      preferLocal: false,
      windowsHide: true,
      stripFinalNewline: false,
      reject: false,
      verbose: 'none',
    });
    const incomplete =
      result.timedOut ||
      result.isCanceled ||
      result.isMaxBuffer ||
      (result.failed && !Number.isInteger(result.exitCode) && !result.signal);
    return {
      status: !incomplete && Number.isInteger(result.exitCode) ? result.exitCode : null,
      signal: result.signal ?? null,
      ...(incomplete ? { error: new Error('PROCESS_EXECUTION_FAILED') } : {}),
      timedOut: result.timedOut === true,
      stdout: typeof result.stdout === 'string' ? result.stdout : '',
      stderr: typeof result.stderr === 'string' ? result.stderr : '',
    };
  } catch {
    return {
      status: null,
      signal: null,
      timedOut: false,
      error: new Error('PROCESS_EXECUTION_FAILED'),
      stdout: '',
      stderr: '',
    };
  }
}
