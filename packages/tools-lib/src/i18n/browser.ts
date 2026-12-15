import * as React from 'react';
import BrowserI18nNext from './I18nNext.browser';

export default function createBrowserI18n() {
  const i18nNext = new BrowserI18nNext();

  function useResourcesTick(): number {
    return React.useSyncExternalStore(
      i18nNext.subscribe,
      () => i18nNext.getResourceState().revision,
      () => 0,
    );
  }

  return { i18nNext, useResourcesTick };
}
