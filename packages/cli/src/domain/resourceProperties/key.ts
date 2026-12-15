import { CliError } from '../../core/errors';

const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,29}$/;

/** Shared Console property-key rule: ASCII letter first, then letters/digits/underscore, at most 30. */
export function assertValidKey(key: string): void {
  if (!KEY_RE.test(key)) {
    // i18n: alert_naming_convention_key
    throw new CliError('请输入英文字母、数字或下划线，首字符必须为字母，长度不能超过30个字符', 'FORM_KEY_INVALID');
  }
}
