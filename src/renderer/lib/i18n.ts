// i18n, following the original's locale runtime (web-beautified entry modules 931/932 and the
// locale hook around line 88520): four locales, the original string tables (lib/locales, extracted
// by scripts/extract-locales.mjs), dotted `section.key` lookups with {name} interpolation, the
// locale persisted under `tds.locale` (legacy `tds-locale` read as a fallback), the system locale
// otherwise, and <html lang> kept in sync. Keys without a dot resolve in the TaskHive-only overlay
// (lib/i18n-local.ts).
import { useSyncExternalStore } from 'react';
import en from './locales/en.json';
import zh from './locales/zh.json';
import zhTW from './locales/zh-TW.json';
import ja from './locales/ja.json';
import { LOCAL_EN, LOCAL_ZH } from './i18n-local';
import { getItem, setItem } from './storage';
import { desktopBridge } from './bridge';

export type Locale = 'en' | 'zh' | 'zh-TW' | 'ja';
export const LOCALES: Locale[] = ['en', 'zh', 'zh-TW', 'ja'];
export const LOCALE_LABELS: Record<Locale, string> = { en: 'English', zh: '简体中文', 'zh-TW': '繁體中文', ja: '日本語' };
const BCP47: Record<Locale, string> = { en: 'en-US', zh: 'zh-CN', 'zh-TW': 'zh-TW', ja: 'ja-JP' };
export const bcp47 = (locale: Locale): string => BCP47[locale];

type Messages = typeof en;
type Section = keyof Messages;
export type MessageKey = { [S in Section]: `${S}.${keyof Messages[S] & string}` }[Section];
export type LocalKey = keyof typeof LOCAL_ZH;
export type TKey = MessageKey | LocalKey;
export type TParams = Record<string, string | number>;
export type Translate = (key: TKey, params?: TParams) => string;

const MESSAGES: Record<Locale, Record<string, Record<string, string>>> = {
  en, zh, 'zh-TW': zhTW as Record<string, Record<string, string>>, ja: ja as Record<string, Record<string, string>>,
};
const LOCAL: Record<Locale, Record<string, string>> = { en: LOCAL_EN, zh: LOCAL_ZH, 'zh-TW': LOCAL_ZH, ja: LOCAL_EN };

const LOCALE_KEY = 'tds.locale';
const LEGACY_LOCALE_KEY = 'tds-locale';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as string[]).includes(value);
}

export function systemLocale(): Locale {
  let tag: string;
  try {
    tag = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase();
  } catch {
    return 'en';
  }
  if (tag.startsWith('zh')) return /hant|tw|hk|mo/.test(tag) ? 'zh-TW' : 'zh';
  const base = tag.split('-')[0];
  return isLocale(base) ? base : 'en';
}

function storedLocale(): Locale | null {
  const value = getItem(LOCALE_KEY);
  if (isLocale(value)) return value;
  const legacy = getItem(LEGACY_LOCALE_KEY);
  return isLocale(legacy) ? legacy : null;
}

function interpolate(text: string, params?: TParams): string {
  return params ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match)) : text;
}

export function translate(locale: Locale, key: string, params?: TParams): string {
  const dot = key.indexOf('.');
  if (dot < 0) return interpolate(LOCAL[locale][key] ?? LOCAL.en[key] ?? key, params);
  const section = key.slice(0, dot);
  const name = key.slice(dot + 1);
  return interpolate(MESSAGES[locale][section]?.[name] ?? MESSAGES.en[section]?.[name] ?? key, params);
}

let current: Locale = storedLocale() ?? systemLocale();
const listeners = new Set<() => void>();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export function currentLocale(): Locale {
  return current;
}

export function setLocale(next: Locale): void {
  current = next;
  setItem(LOCALE_KEY, next);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
    try {
      document.cookie = `${LEGACY_LOCALE_KEY}=${next}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      // cookies unavailable — the localStorage copy still applies
    }
  }
  desktopBridge()?.setLocale(next);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

// For non-hook call sites: translate in the current locale.
export function tr(key: TKey, params?: TParams): string {
  return translate(current, key, params);
}

export function useT(): { t: Translate; locale: Locale; setLocale: (locale: Locale) => void } {
  const locale = useSyncExternalStore(subscribe, currentLocale, currentLocale);
  return { t: (key, params) => translate(locale, key, params), locale, setLocale };
}

// The original's thinking-level labels (module 932 thinkingLabel/thinkingSelectOptions): an empty
// value is "Default"; unknown levels print verbatim.
export function thinkingLabel(t: Translate, level?: string | null): string {
  if (!level) return t('thinking.default');
  const key = `thinking.${level}` as TKey;
  const label = t(key);
  return label === key ? level : label;
}

export function thinkingSelectOptions(t: Translate, levels: string[]): { value: string; label: string }[] {
  return [{ value: '', label: thinkingLabel(t) }, ...levels.map(level => ({ value: level, label: thinkingLabel(t, level) }))];
}
