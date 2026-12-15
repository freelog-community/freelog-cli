import { I18nNextCore } from './I18nNext.core';
import catalog from './console-catalog.json';

export default class NodeI18nNext extends I18nNextCore<string> {
  constructor() {
    super(undefined, {
      language: 'zh_CN',
      refresh: false,
      resources: {
        zh_CN: {
          translation: Object.fromEntries(
            Object.entries(catalog.translations).map(([key, value]) => [key, value.zh_CN]),
          ),
        },
      },
    });
  }
}
