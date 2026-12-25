/*
 * Purpose: small formatting helpers for sizes and durations shown to people.
 * Added: v1.0.0
 * Notes: Pure, tested in core.test.mjs. Latin digits in every language (open decision O-03 default). formatRelative added in v1.1.0, formatDay in v1.2.0,
 *   formatSpan, formatLeft and formatMoment in v1.2.1 (English only: they are used by the admin panel).
 */
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/**
 * "5 minutes ago" in the page language with Latin digits (O-03). `thenSec` and `nowSec` are epoch seconds.
 * Returns an empty string when there is no time yet (0 or missing).
 */
export function formatRelative(thenSec, nowSec, lang = 'en') {
  if (!Number.isFinite(thenSec) || thenSec <= 0) return '';
  const diff = Math.round(thenSec - nowSec);
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(`${lang}-u-nu-latn`, { numeric: 'auto' });
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

/** "12 Jan 2027" in the page language with Latin digits (O-03). `sec` is epoch seconds; empty text when there is no time. */
export function formatDay(sec, lang = 'en') {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const locale = lang === 'bn' ? 'bn-BD-u-nu-latn' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(sec * 1000));
}

/** A length of time in plain English: 1800 -> "30 minutes", 90 * 60 -> "1 h 30 min", 3 * 86400 -> "3 days". Used for the open time of a link. */
export function formatSpan(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 minutes';
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  // Round first, then split: rounding the parts apart could say "23 h 60 min".
  const total = Math.round(seconds / 60);
  if (total < 60) return plural(total, 'minute');
  if (total < 1440) return total % 60 ? `${Math.floor(total / 60)} h ${total % 60} min` : plural(total / 60, 'hour');
  const inHours = Math.round(seconds / 3600);
  const days = Math.floor(inHours / 24);
  const hours = inHours % 24;
  return hours && days < 3 ? `${days} d ${hours} h` : plural(days + (hours >= 12 && days >= 3 ? 1 : 0), 'day');
}

/** How long a link still has: "29 minutes left", "3 days left". Empty text once the time is over. */
export function formatLeft(endSec, nowSec) {
  const left = endSec - nowSec;
  if (!Number.isFinite(left) || left <= 0) return '';
  if (left < 60) return 'Less than a minute left';
  return `${formatSpan(left)} left`;
}

/** "21 Dec 2026, 14:30" (24-hour, the viewer's time zone): the exact end of a link that may be open only minutes. English, for the admin panel. */
export function formatMoment(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(sec * 1000));
}
