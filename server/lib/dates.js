// Shared helpers for dates and times (Sprint 4, server/lib/). Dates are 'YYYY-MM-DD' text in the shop's local time.
import { db } from '../db.js';

const pad = n => String(n).padStart(2, '0');
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const weekdayOf = date => new Date(`${date}T12:00:00`).getDay();
export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
export const fmtShort = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
export const addDaysStr = (d, n) => {
  const x = new Date(`${d}T12:00:00`);
  x.setDate(x.getDate() + n);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
};
// 'YYYY-MM-DD HH:MM:SS', as SQLite's datetime('now','localtime') writes it, so stored and compared times match.
export const nowLocal = () => db.prepare("SELECT datetime('now','localtime') AS t").get().t;
export const minutesBetween = (a, b) => Math.max(0, (Date.parse(b.replace(' ', 'T')) - Date.parse(a.replace(' ', 'T'))) / 60000);
