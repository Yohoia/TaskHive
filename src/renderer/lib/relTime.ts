// Relative time, as the original's time module prints it (web-beautified entry module 938):
// rounded units, "yesterday", "n days ago" under 30 days, then a short month/day date.
import { bcp47, currentLocale, translate, type Locale } from './i18n';

export function relativeTime(ts: number, locale: Locale = currentLocale(), now = Date.now()): string {
  const t = (key: string, params?: Record<string, number>) => translate(locale, key, params);
  const delta = now - ts;
  if (delta < 60_000) return t('time.just_now');
  const minutes = Math.round(delta / 60_000);
  if (minutes < 60) return t(minutes === 1 ? 'time.minute_ago' : 'time.minutes_ago', { n: minutes });
  const hours = Math.round(delta / 3_600_000);
  if (hours < 24) return t(hours === 1 ? 'time.hour_ago' : 'time.hours_ago', { n: hours });
  const days = Math.round(delta / 86_400_000);
  if (days === 1) return t('time.yesterday');
  if (days < 30) return t('time.days_ago', { n: days });
  return new Date(ts).toLocaleDateString(bcp47(locale), { month: 'short', day: 'numeric' });
}

export function timeUntil(ts: number, locale: Locale = currentLocale(), now = Date.now()): string {
  const t = (key: string, params?: Record<string, number | string>) => translate(locale, key, params);
  const delta = ts - now;
  if (delta < 60_000) return t('time.soon');
  const total = Math.round(delta / 60_000);
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const minutes = total % 60;
  const parts = [
    days === 1 ? t('time.dur_day') : days ? t('time.dur_days', { n: days }) : '',
    hours ? t('time.dur_hours', { n: hours }) : '',
    minutes ? t('time.dur_minutes', { n: minutes }) : '',
  ].filter(Boolean);
  return t('time.in_duration', { duration: parts.join(' ') });
}

export function absoluteTime(ts: number, locale: Locale = currentLocale()): string {
  return new Date(ts).toLocaleString(bcp47(locale), {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}
