// Screen: dashboard Home.
import { api } from './api.js';
import { $, S, WEEKDAYS, esc, fmtDate, money, round2, views } from './basics.js';

export const DAY_STATE = { open: ['paid', 'Open'], late: ['open', 'Closed · late sales'], start: ['', 'Not started'], unclosed: ['due', 'Not closed'] };
views.home = async main => {
  const d = await api('/dashboard');
  const sum = f => round2(d.outlets.reduce((a, o) => a + (Number(f(o)) || 0), 0));
  const pay = m => sum(o => o.payments[m]);
  const alerts = [];
  for (const o of d.outlets) {
    if (o.mode === 'unclosed')
      alerts.push(['due', `🌙 ${esc(o.name)}: ${esc(fmtDate(o.day.date))} hasn't been closed — nothing can be sold there until it is.`]);
    else if (o.day?.status === 'closing')
      alerts.push(['open', `⏳ ${esc(o.name)}: End of Day prepared by ${esc(o.day.prepared_by)}, waiting for finance's approval.`]);
    if (o.expiring > 0) alerts.push(['due', `⚠ ${esc(o.name)}: ${o.expiring} item${o.expiring === 1 ? '' : 's'} at or past best-before.`]);
    if (o.low_stock > 0) alerts.push(['low', `📦 ${esc(o.name)}: ${o.low_stock} product${o.low_stock === 1 ? '' : 's'} low on stock.`]);
    if (o.indents > 0)
      alerts.push([
        'open',
        o.kind === 'kitchen'
          ? `🚛 ${esc(o.name)}: ${o.indents} indent${o.indents === 1 ? '' : 's'} to dispatch.`
          : `🚛 ${esc(o.name)}: ${o.indents} indent${o.indents === 1 ? '' : 's'} on the way, not yet received.`,
      ]);
  }
  if (d.quotes.n) alerts.push(['open', `💬 ${d.quotes.n} quote${d.quotes.n === 1 ? '' : 's'} waiting for a deposit (${money(d.quotes.total)}).`]);
  if (d.overdue.n) alerts.push(['due', `🚚 ${d.overdue.n} overdue wholesale invoice${d.overdue.n === 1 ? '' : 's'} (${money(d.overdue.owed)}).`]);
  const maxT = Math.max(1, ...d.trend.map(t => t.total));
  const hour = new Date().getHours();
  main.innerHTML = `
    <div class="toolbar"><h1>${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${esc(S.user.name)}</h1><span class="grow"></span>
      <span class="muted">${esc(fmtDate(d.today))}</span><button class="btn sm" id="hm-refresh">↻ Refresh</button></div>
    <div class="grid g4">
      <div class="card kpi"><div class="v">${money(sum(o => o.sales.total))}</div><div class="l">Counter sales today · ${sum(o => o.sales.n)} bills</div></div>
      <div class="card kpi"><div class="v">${money(sum(o => o.taken.total))}</div><div class="l">Orders taken today · ${sum(o => o.taken.n)}</div></div>
      <div class="card kpi"><div class="v">${money(pay('cash') + pay('upi') + pay('card') + pay('online') + pay('other') + pay('bank'))}</div>
        <div class="l">Money in today · cash ${money(pay('cash'))} · UPI ${money(pay('upi'))} · card ${money(pay('card'))}${pay('online') ? ` · online ${money(pay('online'))}` : ''}</div></div>
      <div class="card kpi"><div class="v">${sum(o => o.due)}</div><div class="l">Pickups &amp; deliveries due today · ${sum(o => o.ready)} ready</div></div>
    </div>
    <div class="spacer"></div>
    <div class="grid g2">
      <div class="card"><h2>Needs attention</h2>${
        alerts.length ? `<ul class="alert-list">${alerts.map(([cls, t]) => `<li class="${cls}">${t}</li>`).join('')}</ul>` : '<p class="muted">All clear ✓</p>'
      }</div>
      <div class="card"><h2>Last 7 days</h2><div class="bars">${d.trend.map(t => `<div class="bar" style="height:${(t.total / maxT) * 100}%" data-tip="${esc(fmtDate(t.date))}: ${esc(money(t.total))}"></div>`).join('')}</div>
        <div class="bar-labels small muted">${d.trend.map(t => `<span>${esc(WEEKDAYS[new Date(`${t.date}T12:00:00`).getDay()])}</span>`).join('')}</div></div>
    </div>
    <div class="spacer"></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Outlet</th><th>Today's day</th><th class="num">Counter sales</th><th class="num">Orders taken</th>
      <th class="num">Cash</th><th class="num">UPI</th><th class="num">Card</th><th class="num">Due today</th><th class="num">Low stock</th><th>Drawer</th></tr></thead><tbody>
      ${d.outlets
        .map(o => {
          const [cls, txt] = DAY_STATE[o.mode] || ['', o.mode];
          return `<tr>
        <td><strong>${o.kind === 'kitchen' ? '🏭' : '🏬'} ${esc(o.name)}</strong></td>
        <td><span class="badge ${cls}">${o.day?.status === 'closing' ? 'Awaiting approval' : txt}</span></td>
        <td class="num">${money(o.sales.total)} <span class="muted small">(${o.sales.n})</span></td><td class="num">${money(o.taken.total)}</td>
        <td class="num">${money(o.payments.cash || 0)}</td><td class="num">${money(o.payments.upi || 0)}</td><td class="num">${money(o.payments.card || 0)}</td>
        <td class="num">${o.due}${o.ready ? ` <span class="muted small">(${o.ready} ready)</span>` : ''}</td>
        <td class="num">${o.low_stock ? `<span class="badge low">${o.low_stock}</span>` : '0'}</td><td>${o.drawer_open ? 'Open' : '<span class="muted">Closed</span>'}</td></tr>`;
        })
        .join('')}
    </tbody></table></div>
    <p class="small muted">Figures are by the date things happened today, for all outlets. Use Reports for business-day totals and other periods.</p>`;
  $('#hm-refresh').onclick = () => views.home(main);
};
