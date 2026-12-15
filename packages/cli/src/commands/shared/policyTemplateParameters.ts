/** 模板参数的共同输入能力；菜单、名称编辑、编译和真正提交仍由各命令拥有。 */
import type { PromptChannel, PromptPort } from '../../ports/interaction';
import type { PolicyTemplate, TemplateParamInput, TemplateValue } from '../../domain/policy/template';

type Field = PolicyTemplate['fields'][number];
type Option = Field['options'][number];

/** 保留槽位顺序和字符串传参协议，不在编辑阶段猜测是否已有合法值。 */
export function templateInputs(values: ReadonlyMap<number, TemplateValue>): TemplateParamInput[] {
  return [...values.entries()].map(([slot, value]) => ({ slot, value: String(value) }));
}

/**
 * select与普通输入只有一处实现；显示文字、通道及选择值类型显式来自调用者。
 * 作者侧保留定义中的boolean/number，展品侧保留原字符串输入；完整校验仍在原提交时机。
 */
export async function readTemplateParameter(
  field: Field,
  prompts: Pick<PromptPort, 'askInput' | 'selectQuestion'>,
  presentation: {
    message: string;
    optionLabel: (option: Option) => string;
    selectionValue: 'definition' | 'input';
    channel?: PromptChannel;
  },
): Promise<TemplateValue> {
  if (field.type !== 'select') return prompts.askInput(presentation.message, presentation.channel);
  const value = await prompts.selectQuestion(
    presentation.message,
    field.options.map((option) => ({ name: presentation.optionLabel(option), value: String(option.value) })),
    presentation.channel,
  );
  return presentation.selectionValue === 'definition'
    ? field.options.find((option) => String(option.value) === value)!.value
    : value;
}
