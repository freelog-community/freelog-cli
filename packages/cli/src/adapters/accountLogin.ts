/**
 * 真人验证码问答适配：只负责展示本地图形码及收集输入，平台请求和凭据持久化属于账号域。
 * SVG只在本地受限渲染为PNG，不作为可执行文档打开；临时图/页归本实例所有，dispose不递归删除目录。
 * 强制终止进程可能留下一张不含登录凭据的图片页，不能把finally清理说成强杀后也有保证。
 */
import { input, password } from '@inquirer/prompts';
import { mkdtemp, open as openFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import open from 'open';
import { CliError } from '../core/errors';
import type { CodeLoginInteraction } from '../ports/accountLogin';
import { renderCaptchaImage } from './captchaImage';
import { terminalInputQuestion } from './terminalInteraction';

/** 为一次验证码登录创建终端问答；调用方始终在finally中dispose，不保存验证码答案。 */
export function createCodeLoginInteraction(options: { openCaptcha?: boolean } = {}): {
  interaction: CodeLoginInteraction;
  dispose: () => Promise<void>;
} {
  let directory: string | undefined;
  let file: string | undefined;
  let pngFile: string | undefined;
  let codeDeliveryAnnounced = false;

  async function dispose(): Promise<void> {
    let failed = false;
    for (const [target, remove, release] of [
      [
        pngFile,
        unlink,
        () => {
          pngFile = undefined;
        },
      ],
      [
        file,
        unlink,
        () => {
          file = undefined;
        },
      ],
      [
        directory,
        rmdir,
        () => {
          directory = undefined;
        },
      ],
    ] as const) {
      if (!target) continue;
      try {
        await remove(target);
        release();
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') release();
        else failed = true;
      }
    }
    if (failed) console.error('临时验证码展示页未能完全清理；其中不包含登录凭据，请稍后删除。');
  }

  const interaction: CodeLoginInteraction = {
    async showCaptcha(svg) {
      if (directory || file || pngFile) await dispose();
      if (directory || file || pngFile) {
        throw new CliError('未能清理上一次图形验证码图片，请关闭图片后重试', 'LOGIN_CAPTCHA_DISPLAY_FAILED');
      }
      try {
        const png = await renderCaptchaImage(svg);
        directory = await mkdtemp(path.join(tmpdir(), 'freelog-login-captcha-'));
        const pngPath = path.join(directory, 'captcha.png');
        const pngHandle = await openFile(pngPath, 'wx', 0o600);
        // Owning the successfully opened inode precedes writing, so partial writes are also cleaned up.
        pngFile = pngPath;
        try {
          await pngHandle.writeFile(png);
        } finally {
          await pngHandle.close();
        }
        if (options.openCaptcha) {
          const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; base-uri 'none'; form-action 'none'"><title>Freelog 登录图形验证码</title><h1>登录图形验证码</h1><p>请在终端输入下方图片中的字符，不要发送到聊天中。</p><img alt="登录图形验证码" src="captcha.png"></html>`;
          const htmlPath = path.join(directory, 'captcha.html');
          const htmlHandle = await openFile(htmlPath, 'wx', 0o600);
          file = htmlPath;
          try {
            await htmlHandle.writeFile(html, { encoding: 'utf8' });
          } finally {
            await htmlHandle.close();
          }
        }
      } catch {
        // CLI-owned message; OSS has no key for this local rendering/file failure.
        throw new CliError('无法生成或保存图形验证码图片，请检查临时目录后重试', 'LOGIN_CAPTCHA_DISPLAY_FAILED');
      }
      // CLI-owned artifact labels; OSS has no corresponding keys. Agent must display PNG while this prompt waits.
      console.error(`验证码图片：${pngFile}`);
      if (file) {
        console.error(`图形验证码：${file}`);
        try {
          await open(file, { wait: false });
        } catch {
          console.error('无法自动打开图形验证码，请打开上面的本地文件后继续输入。');
        }
      }
    },
    async readCaptcha() {
      return terminalInputQuestion(input, {
        message: options.openCaptcha
          ? '图形验证码（请查看已打开的图片，或手动打开PNG）'
          : '图形验证码（请查看对话中的图片，或手动打开PNG）',
        validate: (value) => value.trim().length > 0 || '请输入图形验证码',
      });
    },
    async readCode(address) {
      // 仅展示有明确遮蔽符的单行地址，后端意外返回完整地址时也不回显。
      if (!codeDeliveryAnnounced) {
        const masked =
          address &&
          address.length <= 128 &&
          /\*/u.test(address) &&
          ![...address].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
            ? address
            : undefined;
        console.error(masked ? `验证码已发送至 ${masked}` : '验证码已发送，请查看手机短信或账号绑定邮箱。');
        codeDeliveryAnnounced = true;
      }
      return terminalInputQuestion(password, {
        message: '六位验证码（输入显示星号，按 Enter 提交；Ctrl+C 取消）',
        mask: '*',
        validate: (value) => /^\d{6}$/u.test(value) || '请输入六位数字验证码',
      });
    },
    reportRetry(message) {
      console.error(message);
    },
  };

  return { interaction, dispose };
}
