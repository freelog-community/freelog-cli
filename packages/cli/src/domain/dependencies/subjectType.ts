/** 精确成功详情中的依赖来源类型；不从本地声明、标题或宿主类型推断。 */
export function dependencySubjectType(value: unknown): 1 | 4 | undefined {
  const type = Array.isArray(value) && value.length === 1 ? value[0] : value;
  return type === 1 || type === 4 ? type : undefined;
}
