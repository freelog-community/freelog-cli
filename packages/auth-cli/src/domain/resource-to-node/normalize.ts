/** Copied rules from authorization-processor `exhibit-identifier.ts`. */

export const EXHIBIT_NAME_ILLEGAL_CHART_PATTERN = /\s|\\|\/|:|\*|\?|"|<|>|\||@|#|\$/g;

export const EXHIBIT_NAME_EMOJI_PATTERN = /([\p{Emoji_Presentation}\u200D]+(?:\p{Emoji}\uFE0F)?|(?:\p{Emoji}\uFE0F))/gu;

export function normalizeExhibitTitle(raw: string | null | undefined): string {
  let result = raw || '';
  if (result.startsWith(' ') || result.endsWith(' ')) {
    result = result.trim();
  }
  return result;
}

export function normalizeExhibitName(raw: string | null | undefined): string {
  let result = raw || '';
  let endFlag = false;
  let startFlag = false;
  result = result
    .replace(EXHIBIT_NAME_ILLEGAL_CHART_PATTERN, '_')
    .replace(/_+/g, '_')
    .replace(EXHIBIT_NAME_EMOJI_PATTERN, '_');

  if (result.endsWith('_')) {
    endFlag = true;
  }
  if (result.startsWith('_')) {
    startFlag = true;
  }

  result = result
    .split('_')
    .filter((str) => str)
    .join('_');

  return `${startFlag ? '_' : ''}${result}${endFlag ? '_' : ''}`;
}

export function exhibitNameInputHasIllegalCharacters(value: string): boolean {
  EXHIBIT_NAME_ILLEGAL_CHART_PATTERN.lastIndex = 0;
  EXHIBIT_NAME_EMOJI_PATTERN.lastIndex = 0;
  return EXHIBIT_NAME_ILLEGAL_CHART_PATTERN.test(value) || EXHIBIT_NAME_EMOJI_PATTERN.test(value);
}

export function defaultExhibitNameFromResourceName(resourceName: string): string {
  const parts = resourceName.split('/');
  return parts.length > 1 ? parts[1]! : resourceName;
}
