// Saved and scheduled reports: the business rules. See README.md.
import { outside } from '../../app-parts.js';
import { db, getSettings } from '../../db.js';
import { buildReport, renderReportCsv, renderReportHtml, reportXlsx, isReport } from '../reports/service.js';
import { nowLocal } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { log } from '../../log.js';
import nodemailer from 'nodemailer';

// schedule: { freq: daily|weekly|monthly, time: 'HH:MM', weekday: 0-6, monthday: 1-31 }
export function nextRun(schedule, after = nowLocal()) {
  if (!schedule) return null;
  const [hh, mm] = (schedule.time || '07:00').split(':').map(Number);
  const base = new Date(after.replace(' ', 'T'));
  for (let i = 0; i < 400; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    d.setHours(hh, mm, 0, 0);
    if (d <= base) continue;
    if (schedule.freq === 'weekly' && d.getDay() !== Number(schedule.weekday ?? 1)) continue;
    if (schedule.freq === 'monthly') {
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      if (d.getDate() !== Math.min(Number(schedule.monthday || 1), last)) continue;
    }
    const p2 = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(hh)}:${p2(mm)}:00`;
  }
  return null;
}
export function savedValues(b) {
  const name = String(b.name || '').trim();
  need(name, 'Name the report');
  need(isReport(b.kind), 'Unknown report');
  let schedule = null;
  if (b.schedule?.freq) {
    need(['daily', 'weekly', 'monthly'].includes(b.schedule.freq), 'Unknown schedule');
    need(/^\d{2}:\d{2}$/.test(b.schedule.time || ''), 'Pick a time');
    schedule = { freq: b.schedule.freq, time: b.schedule.time, weekday: Number(b.schedule.weekday ?? 1), monthday: Number(b.schedule.monthday ?? 1) };
  }
  const emails = String(b.email_to || '')
    .split(/[,;\s]+/)
    .filter(Boolean);
  for (const e of emails) need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e), `${e} isn't an email address`);
  const { taken_by, ...params } = b.params || {};
  buildReport(b.kind, params); // fails early on bad parameters
  return {
    name,
    kind: b.kind,
    params: JSON.stringify(params),
    schedule: schedule ? JSON.stringify(schedule) : null,
    email_to: emails.join(', ') || null,
    next_run: nextRun(schedule),
  };
}
export const savedView = r => ({ ...r, params: JSON.parse(r.params), schedule: r.schedule ? JSON.parse(r.schedule) : null });
export const getSavedReports = () => db.prepare('SELECT * FROM saved_reports ORDER BY name').all().map(savedView);
export const postSavedReports = req => {
  const v = savedValues(req.body);
  const r = db
    .prepare('INSERT INTO saved_reports (name, kind, params, schedule, email_to, next_run, created_by) VALUES (?,?,?,?,?,?,?)')
    .run(v.name, v.kind, v.params, v.schedule, v.email_to, v.next_run, req.user.name);
  return savedView(db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(r.lastInsertRowid));
};
export const putSavedReportsById = req => {
  const v = savedValues(req.body);
  db.prepare('UPDATE saved_reports SET name = ?, kind = ?, params = ?, schedule = ?, email_to = ?, next_run = ? WHERE id = ?').run(
    v.name,
    v.kind,
    v.params,
    v.schedule,
    v.email_to,
    v.next_run,
    req.params.id,
  );
  return savedView(db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(req.params.id));
};
export const deleteSavedReportsById = req => {
  db.prepare('DELETE FROM saved_reports WHERE id = ?').run(req.params.id);
  return { ok: true };
};
export const postSavedReportsByIdRun = req => {
  const r = db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(req.params.id);
  need(r, 'Unknown saved report');
  return { ...buildReport(r.kind, JSON.parse(r.params)), title: r.name };
};
export const postSavedReportsByIdSendNow = async (req, res) => {
  try {
    const run = await runSaved(Number(req.params.id), { reschedule: false });
    res.json(run);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};
export const getReportRuns = () =>
  db.prepare('SELECT id, saved_report_id, name, ran_at, emailed_to, email_error FROM report_runs ORDER BY id DESC LIMIT 50').all();
export const getReportRunsById = req => {
  const r = db.prepare('SELECT * FROM report_runs WHERE id = ?').get(req.params.id);
  need(r, 'Not found');
  return { ...r, model: JSON.parse(r.model) };
};
export function mailer() {
  const s = getSettings();
  if (!s.smtp_host) return null;
  // "test" builds the message without sending it (used to check scheduling end to end).
  if (s.smtp_host === 'test') return nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  return nodemailer.createTransport({
    host: s.smtp_host,
    port: Number(s.smtp_port) || 587,
    secure: s.smtp_secure === '1',
    auth: s.smtp_user ? { user: s.smtp_user, pass: s.smtp_pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  }); // R136: 10 seconds
}
export async function runSaved(id, { reschedule = true } = {}) {
  const r = db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(id);
  need(r, 'Unknown saved report');
  const model = { ...buildReport(r.kind, JSON.parse(r.params)), title: r.name };
  const runId = Number(
    db.prepare('INSERT INTO report_runs (saved_report_id, name, model) VALUES (?, ?, ?)').run(r.id, r.name, JSON.stringify(model)).lastInsertRowid,
  );
  if (reschedule && r.schedule) db.prepare('UPDATE saved_reports SET next_run = ? WHERE id = ?').run(nextRun(JSON.parse(r.schedule)), r.id);
  if (r.email_to) {
    const t = mailer();
    if (!t) db.prepare("UPDATE report_runs SET email_error = 'No email server set up (Settings → Reports email)' WHERE id = ?").run(runId);
    else {
      // R137: the email is a job: tried now, and again after 1, 5 and 30 minutes if the email server cannot be reached.
      outside.add('report-email', runId, 'email');
      await outside.runNow('report-email', runId).catch(() => {});
    }
  }
  return db.prepare('SELECT id, saved_report_id, name, ran_at, emailed_to, email_error FROM report_runs WHERE id = ?').get(runId);
}
export async function emailRun(ref) {
  const run = db.prepare('SELECT * FROM report_runs WHERE id = ?').get(Number(ref));
  const r = run && db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(run.saved_report_id);
  if (!run || !r?.email_to || run.emailed_to) return;
  const t = mailer();
  if (!t) {
    db.prepare("UPDATE report_runs SET email_error = 'No email server set up (Settings → Reports email)' WHERE id = ?").run(run.id);
    return;
  }
  const model = JSON.parse(run.model),
    s = getSettings();
  try {
    const info = await outside.call('email', () =>
      t.sendMail({
        from: s.smtp_from || s.smtp_user || `reports@${(s.bakery_name || 'bakery').replace(/\W+/g, '').toLowerCase()}.local`,
        to: r.email_to,
        subject: `${s.bakery_name} · ${run.name} · ${model.period.label}`,
        html: renderReportHtml(model),
        text: `${run.name}\n${model.period.label}\n\nThe full report is attached (Excel and CSV).`,
        attachments: [
          { filename: `${run.name.replace(/[^\w-]+/g, '_')}.xlsx`, content: reportXlsx(model) },
          { filename: `${run.name.replace(/[^\w-]+/g, '_')}.csv`, content: renderReportCsv(model) },
        ],
      }),
    );
    db.prepare('UPDATE report_runs SET emailed_to = ?, email_error = NULL WHERE id = ?').run(
      r.email_to + (info.message ? ` (test: ${info.message.length} bytes built, not sent)` : ''),
      run.id,
    );
  } catch (err) {
    db.prepare('UPDATE report_runs SET email_error = ? WHERE id = ?').run(String(err.message).slice(0, 300), run.id);
    throw err;
  }
}
export let schedulerBusy = false;
export async function runDueReports() {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    for (const r of db.prepare('SELECT id FROM saved_reports WHERE schedule IS NOT NULL AND next_run IS NOT NULL AND next_run <= ?').all(nowLocal())) {
      try {
        await runSaved(r.id);
      } catch (err) {
        log.error('reports', `scheduled report failed: ${err.message}`);
      }
    }
  } finally {
    schedulerBusy = false;
  }
}
