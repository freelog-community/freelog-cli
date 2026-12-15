/**
 * 工作区状态的目录定位，不读取身份、事务或锁。
 * 基础存储模块共同依赖此处，避免“身份写入要持锁、锁恢复事务又依赖身份”的导入环。
 * 这里只组合路径；目录所有权、链接及文件形状由各读写模块继续校验。
 */
import path from 'node:path';

/** 返回工作区状态目录；不创建目录或恢复未完成操作。 */
export function freelogDir(cwd: string): string {
  return path.join(path.resolve(cwd), '.freelog');
}
