/** 发布包不携带 docs 手册；帮助输出提供公开的在线手册入口，不发起网络请求。 */
export function usageDocsUrl(): string {
  return 'https://widget-docs.freelog.cn/cli/';
}

/** 错误说明使用同一公开手册下的显式 HTML 地址。 */
export function outputDocsUrl(): string {
  return `${usageDocsUrl()}${encodeURIComponent('命令参考')}/index.html#${encodeURIComponent('退出码')}`;
}
