import { AUTH_MODULE_PROTOCOL, type AuthCommandHost } from './contract.js';
import { AuthCommandError } from './error.js';
import { registerNodeSigningCommand } from '../commands/register.js';

/** 无网络、认证或写盘的纯装配入口；本期只注册已经实现的节点签入命令。 */
export function registerAuthCommands(host: AuthCommandHost): void {
  if (host.protocolVersion !== AUTH_MODULE_PROTOCOL)
    throw new AuthCommandError('授权模块与宿主协议版本不匹配', 'AUTH_HOST_PROTOCOL_UNSUPPORTED', { category: 'other' });
  registerNodeSigningCommand(host);
}
