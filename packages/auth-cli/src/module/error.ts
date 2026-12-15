/** 授权模块声明业务阶段，宿主唯一推导outcome和退出码；不开放任意类别。 */
export type AuthFailureCategory =
  'input' | 'auth' | 'not_found' | 'rejected' | 'result_unknown' | 'processing' | 'cancelled' | 'other';

/** 仅保存可公开的消息、稳定错误码和显式类别，不接受HTTP配置、cause或原始认证异常。 */
export class AuthCommandError extends Error {
  readonly category: AuthFailureCategory;

  constructor(
    message: string,
    readonly code: string,
    options: { category: AuthFailureCategory },
  ) {
    super(message);
    this.name = 'AuthCommandError';
    this.category = options.category;
  }
}
