/** 真人验证码登录交互能力；答案只在本次调用内存中流转，不进入命令参数或持久化文件。 */
export interface CodeLoginInteraction {
  showCaptcha(svg: string): Promise<void>;
  readCaptcha(): Promise<string>;
  readCode(address?: string): Promise<string>;
  /** 真人问答反馈。缺省时单次执行，便于无交互消费者直接处理错误。 */
  reportRetry?(message: string): void;
}
