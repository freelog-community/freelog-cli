import { withCommandExecution, WORKSPACE_EXECUTION } from '../shared/execution';
/** 账号登录装配：密码保留脚本入口，验证码只在真人TTY问答中提交，不接收秘密命令参数。 */

import { input as askInput, password as askPassword } from '@inquirer/prompts';
import { Command, Option } from 'commander';
import { addSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { isInteractive } from '../../core/tty';
import { loginAccount } from '../../domain/account/login';
import { loginByCodeAccount } from '../../domain/account/loginByCode';
import { assertLoginTargetAvailable } from '../../domain/account/loginCredentials';
import { MAX_LOGIN_ATTEMPTS, PasswordLoginRejected } from '../../domain/account/loginRejection';
import { createCodeLoginInteraction } from '../../adapters/accountLogin';
import { terminalInputQuestion } from '../../adapters/terminalInteraction';
import { resolveCwd } from '../../local/context';
import { getEnv } from '../../domain/env';

/** 登录命令装配。 */
export function createLoginCommand(): Command {
  const command = addSharedOptions(new Command('login'));
  command
    .description('登录')
    .option('--global', '写入全局凭据')
    .option('--login-name <name>', '登录名')
    .option('--password-stdin', '从标准输入读密码')
    .option('--open-captcha', '验证码登录时自动打开浏览器展示图片；默认仅输出PNG路径')
    .addOption(
      new Option('--method <method>', '登录方式：密码或手机验证码').choices(['password', 'code']).default('password'),
    )
    .action(async function (
      this: Command,
      options: {
        global?: boolean;
        loginName?: string;
        passwordStdin?: boolean;
        method?: 'password' | 'code';
        openCaptcha?: boolean;
      },
    ) {
      const shared = (this as Command).optsWithGlobals() as { yes?: boolean; cwd?: string; json?: boolean };
      const target = { cwd: resolveCwd(shared.cwd), global: options.global };
      if (options.openCaptcha && options.method !== 'code') {
        // CLI-owned option conflict; no matching Console i18n key.
        throw new CliError('--open-captcha 仅用于 --method code 验证码登录', 'LOGIN_CAPTCHA_METHOD_REQUIRED');
      }
      if (options.method === 'code') {
        if (!isInteractive() || shared.yes || shared.json || options.passwordStdin) {
          throw new CliError(
            '验证码登录需要交互终端，请去掉 --yes、--json 和 --password-stdin，由本人输入验证码',
            'LOGIN_CODE_INTERACTIVE_REQUIRED',
          );
        }
        // 在问答和创建验证码展示文件之前检查，避免已登录工程仍触发发码交互。
        assertLoginTargetAvailable(target);
        const readLoginName = () =>
          terminalInputQuestion(askInput, {
            message: '登录名（手机号、账号或邮箱）',
            validate: (value) => !!value.trim() || '请输入登录名',
          });
        const loginName = options.loginName ?? (await readLoginName());
        const { interaction, dispose } = createCodeLoginInteraction({ openCaptcha: options.openCaptcha === true });
        try {
          const auth = await loginByCodeAccount({
            ...target,
            loginName,
            interaction,
            ...(options.loginName === undefined ? { readLoginNameAgain: readLoginName } : {}),
          });
          console.log(`登录成功：${auth.loginName}`);
        } finally {
          await dispose();
        }
        return;
      }
      const ci = shared.yes === true;
      if (ci && (!options.loginName || !options.passwordStdin)) {
        throw new CliError('--yes 登录必须同时提供 --login-name 与 --password-stdin', 'LOGIN_YES_FLAGS');
      }
      if (!ci && !process.stdin.isTTY && (!options.loginName || !options.passwordStdin)) {
        throw new CliError('非交互登录请使用 --login-name --password-stdin --yes', 'LOGIN_NON_TTY_FLAGS');
      }
      assertLoginTargetAvailable(target);
      const env = getEnv();
      const loginName = options.loginName ?? (await terminalInputQuestion(askInput, { message: '登录名' }));
      const interactiveRetry = isInteractive() && !ci && !shared.json && !options.passwordStdin;
      for (let attempt = 1; ; attempt++) {
        if (attempt > 1) assertLoginTargetAvailable(target);
        const password = options.passwordStdin
          ? undefined
          : await terminalInputQuestion(askPassword, {
              message: 'Freelog 平台密码（输入显示星号，按 Enter 提交）',
              mask: '*',
              validate: (value) => value.length > 0 || '请提供密码',
            });
        if (getEnv() !== env) {
          throw new CliError('登录期间环境已改变，未保存凭据，请重新执行登录', 'LOGIN_ENV_CHANGED');
        }
        if (process.stdin.isTTY && !options.passwordStdin && !shared.json) {
          console.error(`正在登录 ${env}，请稍候……`);
        }
        try {
          const auth = await loginAccount({
            ...target,
            loginName,
            password,
            passwordStdin: options.passwordStdin,
            yes: shared.yes,
          });
          console.log(`登录成功：${auth.loginName}`);
          return;
        } catch (error) {
          if (!interactiveRetry || attempt >= MAX_LOGIN_ATTEMPTS || !(error instanceof PasswordLoginRejected)) {
            throw error;
          }
          console.error(`${error.message}，请重新输入密码。`);
        }
      }
    });
  return withCommandExecution(command, { ...WORKSPACE_EXECUTION, pending: 'allow' }, {});
}
