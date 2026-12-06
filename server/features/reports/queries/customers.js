import { autoTotals, basisDate, col, groupBy, ncol, orderScope, outletSql, sum, timeWindow } from '../../../lib/report-filters.js';
import { db } from '../../../db.js';
import { round2 } from '../../../lib/money.js';
import { orderRows } from './common.js';

export const customersReports = {
  concessions(p, range) {
    const { where, args } = orderScope(p, range);
    const day = basisDate(p);
    const codes = db
      .prepare(
        `SELECT o.id, ${day} AS day, o.discount_code AS code, o.discount_pct AS pct, o.discount_ref AS staff_mobile, o.discount_ref_name AS staff,
      c.name AS customer, o.taken_by, o.subtotal, o.discount FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
      WHERE ${where} AND o.discount_code IS NOT NULL ORDER BY day, o.id`,
      )
      .all(...args);
    const byCode = [
      ...codes
        .reduce((m, r) => {
          const x = m.get(r.code) || { code: r.code, bills: 0, discount: 0 };
          x.bills++;
          x.discount = round2(x.discount + r.discount);
          return m.set(r.code, x);
        }, new Map())
        .values(),
    ];
    const comps = db
      .prepare(
        `SELECT o.id, ${day} AS day, o.comp_reason AS reason, o.bill_name AS given_to, o.bill_phone AS phone, o.override_by AS approved_by, o.taken_by, o.subtotal AS value,
      (SELECT ROUND(SUM(oi.qty * COALESCE(pr.cost, 0)), 2) FROM order_items oi LEFT JOIN products pr ON pr.id = oi.product_id WHERE oi.order_id = o.id) AS cost,
      (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS items
      FROM orders o WHERE ${where} AND o.bill_kind = 'comp' ORDER BY day, o.id`,
      )
      .all(...args);
    const dues = db
      .prepare(
        `SELECT o.id, ${day} AS day, o.bill_name AS name, o.bill_phone AS phone, o.taken_by, o.total, o.paid, o.total - o.paid AS balance
      FROM orders o WHERE ${where} AND o.bill_kind = 'due' ORDER BY day, o.id`,
      )
      .all(...args);
    return {
      kpis: [
        { label: 'Discounts given', value: sum(codes, 'discount'), fmt: 'money' },
        { label: 'Complimentary (value)', value: sum(comps, 'value'), fmt: 'money' },
        { label: 'Due bills', value: dues.length, fmt: 'int' },
        { label: 'Dues still owed', value: sum(dues, 'balance'), fmt: 'money' },
      ],
      tables: [
        {
          title: 'Discounts by code',
          columns: [col('code', 'Code'), col('bills', 'Bills', 'int'), col('discount', 'Discount', 'money')],
          rows: byCode,
          totals: { code: 'Total', bills: codes.length, discount: sum(codes, 'discount') },
        },
        {
          title: 'Discounted bills',
          columns: [
            col('id', '#', 'int'),
            col('day', 'Date', 'date'),
            col('code', 'Code'),
            col('pct', '%', 'num'),
            col('staff_mobile', 'Staff mobile'),
            col('staff', 'Staff'),
            col('taken_by', 'Billed by'),
            col('subtotal', 'Bill value', 'money'),
            col('discount', 'Discount', 'money'),
          ],
          rows: codes,
          totals: { id: null, code: 'Total', subtotal: sum(codes, 'subtotal'), discount: sum(codes, 'discount') },
        },
        {
          title: 'Complimentary bills',
          columns: [
            col('id', '#', 'int'),
            col('day', 'Date', 'date'),
            col('items', 'Items'),
            col('reason', 'Reason'),
            col('given_to', 'Given to'),
            col('phone', 'Mobile'),
            col('approved_by', 'Approved by'),
            col('taken_by', 'Billed by'),
            col('value', 'Value', 'money'),
            col('cost', 'Cost', 'money'),
          ],
          rows: comps,
          totals: { id: null, items: 'Total', value: sum(comps, 'value'), cost: sum(comps, 'cost') },
        },
        {
          title: 'Due bills',
          columns: [
            col('id', '#', 'int'),
            col('day', 'Date', 'date'),
            col('name', 'Name'),
            col('phone', 'Mobile'),
            col('taken_by', 'Billed by'),
            col('total', 'Total', 'money'),
            col('paid', 'Paid', 'money'),
            col('balance', 'Still owed', 'money'),
          ],
          rows: dues,
          totals: { id: null, name: 'Total', total: sum(dues, 'total'), paid: sum(dues, 'paid'), balance: sum(dues, 'balance') },
        },
      ],
    };
  },
  customers(p, range) {
    const ords = orderRows(p, range).filter(o => o.bill_kind !== 'comp' && (o.customer_id || o.phone));
    const rows = [...groupBy(ords, o => (o.customer_id ? `c${o.customer_id}` : `p${o.phone}`))]
      .map(([, os]) => {
        const c = os[0];
        return {
          name: c.customer,
          phone: c.phone,
          address: os.map(o => o.delivery_address).find(Boolean) || '',
          bills: os.length,
          total: sum(os, 'total'),
          avg: round2(sum(os, 'total') / os.length),
          discount: sum(os, 'discount'),
          balance: sum(os, 'balance'),
          points_earned: sum(os, 'points_earned'),
          points_used: sum(os, 'points_used'),
          first: os[0].day,
          last: os.at(-1).day,
          bill_list: os.map(o => o.bill).join(', '),
        };
      })
      .sort((a, b) => b.total - a.total);
    const cols = [
      col('name', 'Customer'),
      col('phone', 'Phone'),
      col('address', 'Address'),
      col('bills', 'Bills', 'int'),
      col('total', 'Total spend', 'money'),
      ncol('avg', 'Average bill', 'money'),
      col('discount', 'Discount', 'money'),
      col('balance', 'Still owed', 'money'),
      col('points_earned', 'Points earned', 'int'),
      col('points_used', 'Points used', 'int'),
      col('first', 'First visit', 'date'),
      col('last', 'Last visit', 'date'),
      col('bill_list', 'Bills'),
    ];
    return {
      kpis: [
        { label: 'Customers', value: rows.length, fmt: 'int' },
        { label: 'Spend', value: sum(rows, 'total'), fmt: 'money' },
        { label: 'Average per customer', value: rows.length ? round2(sum(rows, 'total') / rows.length) : 0, fmt: 'money' },
      ],
      tables: [{ title: 'Customer spend', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ['Bills with a customer account or a mobile number. Walk-in bills without either are not listed.'],
    };
  },
  due_received(p, range) {
    const byBill = p.by === 'invoice';
    // A due bill's payments all count, even on the day it was made; on other bills only balances on older ones.
    const where = ['p.amount > 0', "p.method != 'credit'", "(o.bill_kind = 'due' OR date(o.created_at) < date(p.created_at))"],
      args = [];
    if (byBill) where.push('date(o.created_at) BETWEEN ? AND ?');
    else where.push('date(p.created_at) BETWEEN ? AND ?');
    args.push(range.from, range.to);
    timeWindow(p, 'p.created_at', where, args);
    const rows = db
      .prepare(
        `SELECT p.created_at AS at, o.id AS order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, date(o.created_at) AS bill_day, COALESCE(c.name, o.bill_name, '') AS customer,
        COALESCE(c.phone, o.bill_phone, '') AS phone, upper(p.method) AS method, p.amount, p.taken_by, o.total, o.total - o.paid AS balance, o.bill_kind
      FROM payments p JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ${outletSql(p, 'o.outlet_id')}
        ${p.phone ? 'AND COALESCE(c.phone, o.bill_phone) LIKE ?' : ''} ORDER BY p.created_at`,
      )
      .all(...args, ...(p.phone ? [`%${p.phone}%`] : []))
      .map(r => ({ ...r, kind: r.bill_kind === 'due' ? 'Due bill' : 'Order balance', balance: round2(r.balance) }));
    const cols = [
      col('at', 'Received', 'datetime'),
      col('bill', 'Bill no.'),
      col('bill_day', 'Bill date', 'date'),
      col('kind', 'Type'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('method', 'Method'),
      col('amount', 'Received', 'money'),
      col('taken_by', 'Taken by'),
      ncol('total', 'Bill total', 'money'),
      ncol('balance', 'Still owed', 'money'),
    ];
    return {
      kpis: [
        { label: 'Collected', value: sum(rows, 'amount'), fmt: 'money' },
        { label: 'Payments', value: rows.length, fmt: 'int' },
      ],
      tables: [{ title: 'Due payments received', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: [byBill ? 'Filtered by the bill date.' : 'Filtered by the date the money came in.'],
    };
  },
  advance(p, range) {
    const ords = orderRows({ ...p, basis: p.basis || 'entry' }, range).filter(o => o.type !== 'sale');
    const rows = ords.map(o => ({
      id: o.id,
      bill: o.bill,
      day: o.day,
      pickup: o.pickup_date || '',
      window: o.pickup_window || '',
      biller: o.order_taken_by || o.taken_by || '',
      otype: o.otype,
      status: o.status === 'fulfilled' ? 'Completed' : o.status === 'ready' ? 'Ready' : o.status === 'cancelled' ? 'Cancelled' : 'Open',
      customer: o.customer,
      phone: o.phone,
      address: o.delivery_address || '',
      my_amount: o.my_amount,
      discount: o.discount,
      tax: o.tax,
      delivery: o.delivery_charge,
      total: o.total,
      advance: o.paid,
      balance: o.balance,
    }));
    const cols = [
      col('bill', 'Order / bill no.'),
      col('day', 'Order date', 'date'),
      col('pickup', 'Delivery date', 'date'),
      col('window', 'Time'),
      col('biller', 'Taken by'),
      col('otype', 'Order type'),
      col('status', 'Status'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('address', 'Address'),
      col('my_amount', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('tax', 'Tax', 'money'),
      col('delivery', 'Delivery charge', 'money'),
      col('total', 'Total', 'money'),
      col('advance', 'Advance paid', 'money'),
      col('balance', 'Balance', 'money'),
    ];
    return {
      kpis: [
        { label: 'Orders', value: rows.length, fmt: 'int' },
        { label: 'Value', value: sum(rows, 'total'), fmt: 'money' },
        { label: 'Advance', value: sum(rows, 'advance'), fmt: 'money' },
        { label: 'Balance', value: sum(rows, 'balance'), fmt: 'money' },
      ],
      tables: [{ title: 'Advance orders', columns: cols, rows: rows.map(r => ({ ...r, order_id: r.id })), totals: autoTotals(cols, rows) }],
    };
  },
  loyalty(p, range) {
    const ords = orderRows(p, range).filter(o => o.customer_id && (o.points_earned || o.points_used));
    const rows = ords.map(o => ({
      id: o.id,
      bill: o.bill,
      day: o.day,
      customer: o.customer,
      phone: o.phone,
      total: o.total,
      earned: o.points_earned,
      used: o.points_used,
    }));
    const bal = new Map(
      db
        .prepare('SELECT id, loyalty_points FROM customers')
        .all()
        .map(c => [c.id, c.loyalty_points]),
    );
    const byCust = [...groupBy(ords, o => o.customer_id)]
      .map(([id, os]) => ({
        customer: os[0].customer,
        phone: os[0].phone,
        bills: os.length,
        earned: sum(os, 'points_earned'),
        used: sum(os, 'points_used'),
        balance: bal.get(id) || 0,
      }))
      .sort((a, b) => b.earned - a.earned);
    const c1 = [
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('bills', 'Bills', 'int'),
      col('earned', 'Points earned', 'int'),
      col('used', 'Points redeemed', 'int'),
      ncol('balance', 'Balance now', 'int'),
    ];
    const c2 = [
      col('bill', 'Bill no.'),
      col('day', 'Date', 'date'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('total', 'Bill total', 'money'),
      col('earned', 'Earned', 'int'),
      col('used', 'Redeemed', 'int'),
    ];
    return {
      kpis: [
        { label: 'Points earned', value: sum(rows, 'earned'), fmt: 'int' },
        { label: 'Points redeemed', value: sum(rows, 'used'), fmt: 'int' },
        { label: 'Members', value: byCust.length, fmt: 'int' },
      ],
      tables: [
        { title: 'By customer', columns: c1, rows: byCust, totals: autoTotals(c1, byCust) },
        { title: 'Loyalty transactions', columns: c2, rows: rows.map(r => ({ ...r, order_id: r.id })), totals: autoTotals(c2, rows) },
      ],
    };
  },
  discounts(p, range) {
    const ords = orderRows(p, range).filter(o => o.discount > 0.004 && o.bill_kind !== 'comp');
    const rows = ords.map(o => ({
      id: o.id,
      at: o.created_at,
      bill: o.bill,
      otype: o.otype,
      biller: o.taken_by || '',
      customer: o.customer,
      phone: o.phone,
      code: o.discount_code || (o.points_used ? 'Loyalty points' : ''),
      pct: o.discount_pct,
      reason: [o.discount_ref_name ? `Staff: ${o.discount_ref_name}` : o.discount_ref ? `Staff mobile ${o.discount_ref}` : '', o.override_note || '']
        .filter(Boolean)
        .join(' · '),
      my_amount: o.my_amount,
      discount: o.discount,
      tax: o.tax,
      round_off: o.round_off,
      total: o.total,
    }));
    const byType = [...groupBy(ords, o => o.otype)].map(([type, os]) => ({ type, bills: os.length, discount: sum(os, 'discount') }));
    const byCode = [...groupBy(rows, r => r.code || '—')].map(([code, rs]) => ({
      code,
      bills: rs.length,
      discount: sum(rs, 'discount'),
      sales: sum(rs, 'total'),
    }));
    const c1 = [
      col('at', 'Created', 'datetime'),
      col('bill', 'Bill no.'),
      col('otype', 'Order type'),
      col('biller', 'Biller'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('code', 'Coupon / code'),
      ncol('pct', 'Discount %', 'num'),
      col('reason', 'Reason'),
      col('my_amount', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('tax', 'Tax', 'money'),
      col('round_off', 'Round off', 'money'),
      col('total', 'Grand total', 'money'),
    ];
    const c2 = [col('type', 'Order type'), col('bills', 'Bills', 'int'), col('discount', 'Discount', 'money')];
    const c3 = [
      col('code', 'Coupon / code'),
      col('bills', 'Times used', 'int'),
      col('discount', 'Discount given', 'money'),
      col('sales', 'Sales on these bills', 'money'),
    ];
    return {
      kpis: [
        { label: 'Discounted bills', value: rows.length, fmt: 'int' },
        { label: 'Discount', value: sum(rows, 'discount'), fmt: 'money' },
      ],
      tables: [
        { title: 'By order type', columns: c2, rows: byType, totals: autoTotals(c2, byType) },
        { title: 'Coupon consumption', columns: c3, rows: byCode, totals: autoTotals(c3, byCode) },
        { title: 'Discounted bills', columns: c1, rows: rows.map(r => ({ ...r, order_id: r.id })), totals: autoTotals(c1, rows) },
      ],
    };
  },
  localities(p, range) {
    const ords = orderRows(p, range).filter(o => o.bill_kind !== 'comp');
    const loc = new Map(
      db
        .prepare('SELECT id, locality FROM customers')
        .all()
        .map(c => [c.id, c.locality]),
    );
    const rows = [...groupBy(ords, o => (o.customer_id && loc.get(o.customer_id)) || (o.customer_id ? 'No locality' : 'Walk-in'))]
      .map(([locality, os]) => ({
        locality,
        customers: new Set(os.map(o => o.customer_id).filter(Boolean)).size,
        bills: os.length,
        sales: sum(os, 'total'),
        per_bill: os.length ? round2(sum(os, 'total') / os.length) : 0,
        deliveries: os.filter(o => o.fulfillment === 'delivery').length,
      }))
      .sort((a, b) => b.sales - a.sales);
    const cols = [
      col('locality', 'Locality'),
      col('customers', 'Customers', 'int'),
      col('bills', 'Bills', 'int'),
      col('deliveries', 'Deliveries', 'int'),
      col('sales', 'Sales', 'money'),
      ncol('per_bill', 'Average bill', 'money'),
    ];
    return {
      kpis: [{ label: 'Localities', value: rows.filter(r => !['Walk-in', 'No locality'].includes(r.locality)).length, fmt: 'int' }],
      tables: [{ title: 'Locality wise', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ["Set a customer's locality on their customer card."],
    };
  },
  feedback(p, range) {
    const rows = db
      .prepare(
        `SELECT f.*, COALESCE(o.invoice_no, '#' || o.id) AS bill, o.outlet_id, COALESCE(c.name, o.bill_name, '') AS customer, COALESCE(c.phone, o.bill_phone, '') AS phone
      FROM feedback f JOIN orders o ON o.id = f.order_id LEFT JOIN customers c ON c.id = f.customer_id WHERE date(f.created_at) BETWEEN ? AND ? ${outletSql(p, 'o.outlet_id')} ORDER BY f.id`,
      )
      .all(range.from, range.to)
      .map(f => ({
        order_id: f.order_id,
        day: f.created_at.slice(0, 10),
        bill: f.bill,
        customer: f.customer,
        phone: f.phone,
        rating: f.rating,
        stars: '★'.repeat(f.rating) + '☆'.repeat(5 - f.rating),
        comment: f.comment || '',
        by: f.created_by || '',
      }));
    const cols = [
      col('day', 'Date', 'date'),
      col('bill', 'Bill'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('stars', 'Rating'),
      col('comment', 'Comment'),
      col('by', 'Taken by'),
    ];
    const dist = [5, 4, 3, 2, 1].map(n => ({ rating: '★'.repeat(n), count: rows.filter(r => r.rating === n).length }));
    const avg = rows.length ? round2(rows.reduce((a, r) => a + r.rating, 0) / rows.length) : 0;
    return {
      kpis: [
        { label: 'Average rating', value: avg, fmt: 'num' },
        { label: 'Responses', value: rows.length, fmt: 'int' },
      ],
      tables: [
        { title: 'Ratings', columns: [col('rating', 'Rating'), col('count', 'Responses', 'int')], rows: dist },
        { title: 'Feedback', columns: cols, rows },
      ],
    };
  },
  offers(p, range) {
    const ords = orderRows(p, range).filter(o => o.discount_code);
    const codes = new Map(
      db
        .prepare('SELECT * FROM discount_codes')
        .all()
        .map(c => [c.code, c]),
    );
    const rows = ords
      .filter(o => o.discount_auto || codes.get(o.discount_code)?.kind === 'bogo')
      .map(o => {
        const c = codes.get(o.discount_code) || {};
        return {
          order_id: o.id,
          bill: o.bill,
          day: o.day,
          offer: c.name || o.discount_code,
          code: o.discount_code,
          how: o.discount_auto ? 'Automatic' : 'Code',
          kind: c.kind === 'bogo' ? `Buy ${c.buy_qty} get ${c.get_qty}` : c.kind === 'flat' ? 'Flat off' : '% off',
          my_amount: o.my_amount,
          discount: o.discount,
          total: o.total,
        };
      });
    const cols = [
      col('bill', 'Bill'),
      col('day', 'Date', 'date'),
      col('offer', 'Offer'),
      col('kind', 'Type'),
      col('how', 'Applied'),
      col('my_amount', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('total', 'Total', 'money'),
    ];
    const byOffer = [...groupBy(rows, r => r.offer)].map(([offer, rs]) => ({
      offer,
      kind: rs[0].kind,
      bills: rs.length,
      discount: sum(rs, 'discount'),
      sales: sum(rs, 'total'),
    }));
    const ocols = [
      col('offer', 'Offer'),
      col('kind', 'Type'),
      col('bills', 'Bills', 'int'),
      col('discount', 'Discount given', 'money'),
      col('sales', 'Sales', 'money'),
    ];
    return {
      kpis: [
        { label: 'Bills', value: rows.length, fmt: 'int' },
        { label: 'Discount given', value: sum(rows, 'discount'), fmt: 'money' },
      ],
      tables: [
        { title: 'By offer', columns: ocols, rows: byOffer, totals: autoTotals(ocols, byOffer) },
        { title: 'Bills with automatic and buy-get offers', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
    };
  },
};
