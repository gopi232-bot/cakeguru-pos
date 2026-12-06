import { orderRows, saleLines } from './common.js';
import { PAY_LABEL, autoTotals, col, groupBy, ncol, outletSql, sum } from '../../../lib/report-filters.js';
import { round2 } from '../../../lib/money.js';
import { db } from '../../../db.js';
import { today } from '../../../lib/dates.js';
import { WA_INCLUDED } from '../../../sync-hub.js';

export const onlineReports = {
  online_orders(p, range) {
    const ords = orderRows({ ...p, status: p.status || 'all' }, range).filter(o => o.platform || o.channel === 'shop');
    const rows = ords.map(o => ({
      order_id: o.id,
      bill: o.bill,
      day: o.day,
      time: o.time,
      platform: o.platform || 'Online shop',
      order_no: o.platform_order_no || '',
      status: o.status === 'cancelled' ? 'Cancelled' : 'Done',
      my_amount: o.my_amount,
      discount: o.discount,
      platform_discount: o.platform_discount,
      tax: o.tax,
      total: o.total,
      commission: o.platform_commission,
      payout: round2(o.total - o.platform_commission),
    }));
    const cols = [
      col('bill', 'Bill'),
      col('day', 'Date', 'date'),
      col('time', 'Time'),
      col('platform', 'Platform'),
      col('order_no', 'Platform order no.'),
      col('status', 'Status'),
      col('my_amount', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('platform_discount', 'Of which platform-funded', 'money'),
      col('tax', 'Tax', 'money'),
      col('total', 'Total', 'money'),
      col('commission', 'Commission', 'money'),
      col('payout', 'Payout due', 'money'),
    ];
    const live = rows.filter(r => r.status !== 'Cancelled');
    return {
      kpis: [
        { label: 'Online orders', value: live.length, fmt: 'int' },
        { label: 'Total', value: sum(live, 'total'), fmt: 'money' },
        { label: 'Commission', value: sum(live, 'commission'), fmt: 'money' },
      ],
      tables: [{ title: 'Online orders', columns: cols, rows, totals: autoTotals(cols, live) }],
    };
  },
  platforms(p, range) {
    const ords = orderRows(p, range).filter(o => o.platform || o.channel === 'shop');
    const per = [...groupBy(ords, o => o.platform || 'Online shop')].map(([platform, os]) => ({
      platform,
      orders: os.length,
      gross: sum(os, 'my_amount'),
      discount: sum(os, 'discount'),
      merchant_discount: round2(sum(os, 'discount') - sum(os, 'platform_discount')),
      platform_discount: sum(os, 'platform_discount'),
      total: sum(os, 'total'),
      commission: sum(os, 'platform_commission'),
      payout: round2(sum(os, 'total') - sum(os, 'platform_commission')),
      avg: round2(sum(os, 'total') / os.length),
    }));
    const pcols = [
      col('platform', 'Platform'),
      col('orders', 'Orders', 'int'),
      col('gross', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('merchant_discount', 'Funded by us', 'money'),
      col('platform_discount', 'Funded by platform', 'money'),
      col('total', 'Total', 'money'),
      col('commission', 'Commission', 'money'),
      col('payout', 'Payout', 'money'),
      ncol('avg', 'Average order', 'money'),
    ];
    const plat = new Map(ords.map(o => [o.id, o.platform || 'Online shop']));
    const lines = saleLines(p, range).filter(l => plat.has(l.order_id));
    const names = [...new Set(plat.values())].sort();
    const items = [...groupBy(lines, l => l.name)]
      .map(([name, ls]) => {
        const r = { name, qty: sum(ls, 'qty'), total: sum(ls, 'total') };
        for (const n of names)
          r[`p_${n}`] = sum(
            ls.filter(l => plat.get(l.order_id) === n),
            'qty',
          );
        return r;
      })
      .sort((a, b) => b.total - a.total);
    const icols = [col('name', 'Item'), ...names.map(n => col(`p_${n}`, n, 'num')), col('qty', 'Total qty', 'num'), col('total', 'Total', 'money')];
    return {
      kpis: [
        { label: 'Platforms', value: per.length, fmt: 'int' },
        { label: 'Payout', value: sum(per, 'payout'), fmt: 'money' },
      ],
      tables: [
        { title: 'Platform summary', columns: pcols, rows: per, totals: autoTotals(pcols, per) },
        { title: 'Item performance by platform', columns: icols, rows: items, totals: autoTotals(icols, items) },
      ],
      notes: ['Commission is worked out from the % set for each platform in Settings → Online platforms.'],
    };
  },
  wallet(p, range) {
    const K = { topup: 'Top-up', spend: 'Spent on a bill', refund: 'Refund into wallet', adjust: 'Adjustment' };
    const rows = db
      .prepare(
        `SELECT w.*, c.name, c.phone, COALESCE(o.invoice_no, CASE WHEN o.id IS NULL THEN '' ELSE '#' || o.id END) AS bill FROM wallet_txns w JOIN customers c ON c.id = w.customer_id
      LEFT JOIN orders o ON o.id = w.order_id WHERE date(w.created_at) BETWEEN ? AND ? ${outletSql(p, 'w.outlet_id')} ORDER BY w.id`,
      )
      .all(range.from, range.to)
      .map(w => ({
        order_id: w.order_id,
        at: w.created_at,
        customer: w.name,
        phone: w.phone || '',
        kind: K[w.kind] || w.kind,
        method: w.method ? PAY_LABEL[w.method] || w.method : '',
        bill: w.bill,
        amount: w.amount,
        by: w.created_by || '',
      }));
    const cols = [
      col('at', 'When', 'datetime'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('kind', 'Transaction'),
      col('method', 'Paid by'),
      col('bill', 'Bill'),
      col('amount', 'Amount', 'money'),
      col('by', 'By'),
    ];
    const bal = db
      .prepare('SELECT name, phone, wallet_balance FROM customers WHERE wallet_balance > 0.009 ORDER BY wallet_balance DESC')
      .all()
      .map(c => ({ name: c.name, phone: c.phone || '', balance: c.wallet_balance }));
    return {
      kpis: [
        {
          label: 'Topped up',
          value: sum(
            rows.filter(r => r.amount > 0 && r.kind === 'Top-up'),
            'amount',
          ),
          fmt: 'money',
        },
        {
          label: 'Spent',
          value: -sum(
            rows.filter(r => r.kind === 'Spent on a bill'),
            'amount',
          ),
          fmt: 'money',
        },
        { label: 'Held in wallets now', value: sum(bal, 'balance'), fmt: 'money' },
      ],
      tables: [
        { title: 'Wallet transactions', columns: cols, rows, totals: autoTotals(cols, rows) },
        {
          title: 'Wallet balances',
          columns: [col('name', 'Customer'), col('phone', 'Phone'), col('balance', 'Balance', 'money')],
          rows: bal,
          totals: { name: 'Total', balance: sum(bal, 'balance') },
        },
      ],
    };
  },
  gift_cards(p, range) {
    const K = { issue: 'Sold', redeem: 'Redeemed', refund: 'Refund onto card' };
    const rows = db
      .prepare(
        `SELECT t.*, g.code, g.name, COALESCE(o.invoice_no, CASE WHEN o.id IS NULL THEN '' ELSE '#' || o.id END) AS bill FROM gift_txns t JOIN gift_cards g ON g.id = t.card_id
      LEFT JOIN orders o ON o.id = t.order_id WHERE date(t.created_at) BETWEEN ? AND ? ${outletSql(p, 't.outlet_id')} ORDER BY t.id`,
      )
      .all(range.from, range.to)
      .map(t => ({
        order_id: t.order_id,
        at: t.created_at,
        code: t.code,
        name: t.name || '',
        kind: K[t.kind] || t.kind,
        method: t.method ? PAY_LABEL[t.method] || t.method : '',
        bill: t.bill,
        amount: t.amount,
        by: t.created_by || '',
      }));
    const cols = [
      col('at', 'When', 'datetime'),
      col('code', 'Card'),
      col('name', 'Holder'),
      col('kind', 'Transaction'),
      col('method', 'Paid by'),
      col('bill', 'Bill'),
      col('amount', 'Amount', 'money'),
      col('by', 'By'),
    ];
    const cards = db
      .prepare('SELECT * FROM gift_cards WHERE balance > 0.009 AND active = 1 ORDER BY expires_on')
      .all()
      .map(g => ({
        code: g.code,
        name: g.name || '',
        issued: g.created_at.slice(0, 10),
        initial: g.initial,
        balance: g.balance,
        expires: g.expires_on || '',
        status: g.expires_on && g.expires_on < today() ? 'Expired' : 'Live',
      }));
    const ccols = [
      col('code', 'Card'),
      col('name', 'Holder'),
      col('issued', 'Sold', 'date'),
      col('initial', 'Value', 'money'),
      col('balance', 'Balance', 'money'),
      col('expires', 'Expires', 'date'),
      col('status', 'Status'),
    ];
    return {
      kpis: [
        {
          label: 'Sold',
          value: sum(
            rows.filter(r => r.kind === 'Sold'),
            'amount',
          ),
          fmt: 'money',
        },
        {
          label: 'Redeemed',
          value: -sum(
            rows.filter(r => r.kind === 'Redeemed'),
            'amount',
          ),
          fmt: 'money',
        },
        { label: 'Outstanding on cards', value: sum(cards, 'balance'), fmt: 'money' },
      ],
      tables: [
        { title: 'Gift card transactions', columns: cols, rows, totals: autoTotals(cols, rows) },
        { title: 'Cards with a balance', columns: ccols, rows: cards, totals: autoTotals(ccols, cards) },
      ],
    };
  },
  whatsapp(p, range) {
    const from = `${range.from.slice(0, 7)}-01`,
      to = `${range.to.slice(0, 7)}-31`;
    const names = Object.fromEntries(
      db
        .prepare('SELECT id, name FROM outlets')
        .all()
        .map(o => [o.id, o.name]),
    );
    const counts = db
      .prepare(
        `SELECT substr(m.sent_at, 1, 7) AS month, o.outlet_id, m.event, COUNT(*) AS n FROM whatsapp_messages m JOIN orders o ON o.id = m.order_id
      WHERE m.status = 'sent' AND date(m.sent_at) BETWEEN ? AND ? ${outletSql(p, 'o.outlet_id')} GROUP BY month, o.outlet_id, m.event`,
      )
      .all(from, to);
    const by = new Map();
    for (const c of counts) {
      const k = `${c.month}|${c.outlet_id}`;
      const r =
        by.get(k) ||
        by
          .set(k, {
            month: c.month,
            outlet: names[c.outlet_id] || `Outlet ${c.outlet_id}`,
            confirmed: 0,
            payment_link: 0,
            paid: 0,
            ready: 0,
            reminder: 0,
            sent: 0,
          })
          .get(k);
      r[c.event] = (r[c.event] || 0) + c.n;
      r.sent += c.n;
    }
    const rows = [...by.values()]
      .sort((a, b) => b.month.localeCompare(a.month) || a.outlet.localeCompare(b.outlet))
      .map(r => ({ ...r, included: WA_INCLUDED, extra: Math.max(0, r.sent - WA_INCLUDED), left: Math.max(0, WA_INCLUDED - r.sent) }));
    const failed = db
      .prepare(
        `SELECT COUNT(*) AS n FROM whatsapp_messages m JOIN orders o ON o.id = m.order_id
      WHERE m.status = 'failed' AND date(m.created_at) BETWEEN ? AND ? ${outletSql(p, 'o.outlet_id')}`,
      )
      .get(from, to).n;
    const cols = [
      col('month', 'Month'),
      col('outlet', 'Outlet'),
      col('confirmed', 'Order confirmed', 'num'),
      col('payment_link', 'Payment link', 'num'),
      col('paid', 'Payment received', 'num'),
      col('ready', 'Ready', 'num'),
      col('reminder', 'Reminder', 'num'),
      col('sent', 'Sent', 'num'),
      { ...col('included', 'Included in plan', 'num'), nosum: true },
      { ...col('left', 'Still included', 'num'), nosum: true },
      col('extra', 'Above the plan', 'num'),
    ];
    return {
      kpis: [
        { label: 'Messages sent', value: sum(rows, 'sent') },
        { label: 'Above the plan', value: sum(rows, 'extra') },
        { label: 'Failed (not charged)', value: failed },
      ],
      notes: [
        `The plan includes ${WA_INCLUDED.toLocaleString('en-IN')} WhatsApp messages per outlet each calendar month (R119). Whole months are counted, so the dates chosen are widened to full months.`,
      ],
      tables: [{ title: 'WhatsApp messages by outlet and month', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
};
