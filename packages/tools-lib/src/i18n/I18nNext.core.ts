import { createInstance, type Resource } from 'i18next';
import axios from 'axios';
import { getPlatform } from '../platform/runtime';
import type { LanguageKeyType } from '../platform/types';

const ossJsonUrl = 'https://freelog-i18n.oss-cn-shenzhen.aliyuncs.com/configs/i18n.json';
const ossJsonUrl_Test = 'https://freelog-i18n.oss-cn-shenzhen.aliyuncs.com/configs-test/i18n.json';

const allLanguage = [
  { value: 'en_US', label: 'English' },
  { value: 'zh_CN', label: '简体中文' },
] as const;

// 独立实例不继承业务 API 的响应解包、登录跳转等拦截器。
const resourceClient = axios.create({ withCredentials: false, timeout: 5000 });

export interface ResourceLoadState {
  status: 'loading' | 'ready' | 'error';
  hasResources: boolean;
  revision: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isResources(value: unknown): value is Resource {
  if (!isRecord(value)) return false;
  return ['zh_CN', 'en_US'].every((language) => {
    const bundle = value[language];
    if (!isRecord(bundle) || !isRecord(bundle.translation)) return false;
    const translations = Object.values(bundle.translation);
    return (language !== 'zh_CN' || translations.length > 0) && translations.every((text) => typeof text === 'string');
  });
}

export type I18nTextParser<T> = (html: string) => T;

export interface I18nResourceOptions {
  resources?: Resource;
  language?: LanguageKeyType;
  refresh?: boolean;
}

export class I18nNextCore<TAuto = string> {
  private readonly _engine = createInstance();
  private readonly _refresh: boolean;
  private _listeners: Set<() => void> = new Set();
  private _state: ResourceLoadState = { status: 'loading', hasResources: false, revision: 0 };
  private _readyPromise: Promise<void>;
  private _requestPromise: Promise<void> | null = null;
  private _currentLanguage: LanguageKeyType;
  private readonly _parseRichText?: I18nTextParser<TAuto>;

  constructor(parseRichText?: I18nTextParser<TAuto>, options: I18nResourceOptions = {}) {
    this._parseRichText = parseRichText;
    this._refresh = options.refresh ?? true;
    this._currentLanguage = options.language ?? (getPlatform().getLocale?.() || 'zh_CN');
    this.ready = this.ready.bind(this);
    this.retry = this.retry.bind(this);
    this.t = this.t.bind(this);
    this.exists = this.exists.bind(this);
    this.tAuto = this.tAuto.bind(this);
    this.tJSXElement = this.tJSXElement.bind(this);
    this.changeLanguage = this.changeLanguage.bind(this);
    this.getAllLanguage = this.getAllLanguage.bind(this);
    this.getCurrentLanguage = this.getCurrentLanguage.bind(this);
    this.subscribe = this.subscribe.bind(this);
    this.getResourceState = this.getResourceState.bind(this);
    this._readyPromise = this._initialize(options.resources);
  }

  // ready 表示页面可以使用翻译服务（含降级），网络失败不会让路由一直等待。
  ready(): Promise<void> {
    return this._readyPromise;
  }

  getResourceState(): ResourceLoadState {
    return this._state;
  }

  // 同时点击重试、多个订阅者调用时共用同一个请求。
  retry(): Promise<void> {
    if (!this._refresh) return this._readyPromise;
    if (this._requestPromise) return this._requestPromise;
    let finish!: () => void;
    const request = new Promise<void>((resolve) => {
      finish = resolve;
    });
    // 同步订阅回调可能再次 retry；先登记同一 Promise，再发布 loading。
    this._requestPromise = request;
    this._setState('loading');
    void this._fetchData()
      .then((resources) => {
        this._applyResourceBundle(resources);
        this._setState('ready', true);
      })
      .catch(() => {
        // 保留已有词表；无缓存时 i18next 返回 key，页面依然可以进入。
        this._setState('error');
      })
      .finally(() => {
        this._requestPromise = null;
        finish();
      });
    return request;
  }

  private _setState(status: ResourceLoadState['status'], hasResources = this._state.hasResources): void {
    this._state = { status, hasResources, revision: this._state.revision + 1 };
    this._listeners.forEach((listener) => listener());
  }

  private _readCache(): Resource | null {
    try {
      const raw = getPlatform().getI18nCache?.();
      const resources: unknown = raw ? JSON.parse(raw) : null;
      return isResources(resources) ? resources : null;
    } catch {
      // 缓存损坏或浏览器禁用存储时，按无缓存处理。
      return null;
    }
  }

  private async _initialize(initialResources?: Resource): Promise<void> {
    const cached = initialResources ?? (this._refresh ? this._readCache() : null);
    try {
      // initImmediate:false + supplied resources initializes synchronously in i18next.
      const initialized = this._engine.init({
        lng: this._currentLanguage,
        fallbackLng: 'zh_CN',
        keySeparator: false,
        nsSeparator: false,
        initImmediate: false,
        // Own the store and exclude inherited Object keys from literal translation lookups.
        resources: JSON.parse(
          JSON.stringify(cached ?? { zh_CN: { translation: {} }, en_US: { translation: {} } }),
          (_key, value) => (isRecord(value) ? Object.assign(Object.create(null), value) : value),
        ),
        interpolation: { escapeValue: false, prefix: '{', suffix: '}' },
      });
      this._state = { ...this._state, hasResources: cached !== null };
      if (!this._refresh) {
        this._setState('ready', cached !== null);
        await initialized;
        return;
      }
      await initialized;
      const refreshing = this.retry();
      // 缓存可用时立即放行，网络更新在后台完成。
      if (!cached) await refreshing;
    } catch {
      this._setState('error');
    }
  }

  t(this: I18nNextCore<TAuto>, key: string, options?: { [key: string]: any }): string {
    const k = key.trim();
    const out = this._engine.t(k, options);
    return out == null ? k : String(out);
  }

  exists(this: I18nNextCore<TAuto>, key: string): boolean {
    return this._engine.exists(key.trim());
  }

  tJSXElement(this: I18nNextCore<TAuto>, key: string, options?: { [key: string]: any }): string | TAuto {
    return this.tAuto(key, options);
  }

  tAuto(this: I18nNextCore<TAuto>, key: string, options?: { [key: string]: any }): string | TAuto {
    const k = key.trim();
    const raw = this._engine.t(k, options);
    const i18nStr = raw == null ? k : String(raw);
    const trimmed = i18nStr.trim();
    const wrappedI18nDiv = /^<div\s+class\s*=\s*["']i18n["']/i.test(trimmed);
    const containsHtmlTag = /<\/?[a-zA-Z][a-zA-Z0-9]*\b[^>]*>/.test(trimmed);
    if (!wrappedI18nDiv && !containsHtmlTag) return i18nStr;
    if (this._parseRichText) return this._parseRichText(trimmed);
    // Preserve Node's existing string/whitespace behavior without a browser parser.
    return wrappedI18nDiv ? trimmed : i18nStr;
  }

  changeLanguage(this: I18nNextCore<TAuto>, lng: LanguageKeyType): void {
    this._currentLanguage = lng;
    if (this._refresh) getPlatform().setLocale?.(lng);
    void this._engine.changeLanguage(lng);
  }

  getAllLanguage(this: I18nNextCore<TAuto>): typeof allLanguage {
    return allLanguage;
  }

  getCurrentLanguage(this: I18nNextCore<TAuto>): LanguageKeyType {
    return this._currentLanguage;
  }

  subscribe(this: I18nNextCore<TAuto>, listener: () => void): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  private _applyResourceBundle(this: I18nNextCore<TAuto>, resources: Resource): void {
    const zh = resources.zh_CN?.translation;
    const en = resources.en_US?.translation;
    if (zh && typeof zh === 'object') {
      this._engine.addResourceBundle('zh_CN', 'translation', zh, true, true);
    }
    if (en && typeof en === 'object') {
      this._engine.addResourceBundle('en_US', 'translation', en, true, true);
    }
  }

  private async _fetchData(): Promise<Resource> {
    const platform = getPlatform();
    const useProdBundle = platform.useProdI18nBundle?.() ?? platform.getEnv() === 'prod';
    const url = useProdBundle ? ossJsonUrl : ossJsonUrl_Test;
    const { data }: { data: unknown } = await resourceClient.get(url + '?timestamp=' + Date.now());
    if (!isRecord(data) || Object.keys(data).length === 0) {
      throw new Error('Invalid translation response');
    }
    const zh_CN: Record<string, string> = Object.create(null);
    const en_US: Record<string, string> = Object.create(null);
    for (const [key, value] of Object.entries(data)) {
      if (
        !isRecord(value) ||
        typeof value.zh_CN !== 'string' ||
        (value.en_US != null && typeof value.en_US !== 'string')
      ) {
        throw new Error('Invalid translation entry');
      }
      zh_CN[key] = value.zh_CN;
      if (typeof value.en_US === 'string') en_US[key] = value.en_US;
    }
    const resources: Resource = {
      zh_CN: { translation: zh_CN },
      en_US: { translation: en_US },
    };
    try {
      platform.setI18nCache?.(JSON.stringify(resources));
    } catch {
      // 写缓存失败（禁用存储/配额用尽）不影响本次成功加载的词表。
    }
    return resources;
  }
}
