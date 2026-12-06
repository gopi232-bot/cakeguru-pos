import { addTax, autoTotals, basisDate, col, groupBy, isInterState, ncol, orderScope, outletSql, sum, taxColumns } from '../../../lib/report-filters.js';
import { db, getSettings } from '../../../db.js';
import { round2 } from '../../../lib/money.js';
import { gstLines, saleLines } from './common.js';

export const taxReports = {
  gst(p, range) {
    const { where, args } = orderScope({ ...p, basis: p.basis || 'fulfilment' }, range);
    const split = getSettings().gst_split === 'igst' ? 'igst' : 'cgst_sgst';
    const orders = db
      .prepare(
        `SELECT ${basisDate({ basis: p.basis || 'fulfilment' })} AS day, (o.subtotal - o.discount - CASE WHEN o.tax_inclusive = 1 THEN o.tax ELSE 0 END) AS value, o.tax, o.delivery_charge AS delivery, o.total
      FROM orders o WHERE ${where}`,
      )
      .all(...args);
    const period = d => (p.group === 'month' ? d.slice(0, 7) : d);
    const rowsMap = new Map(),
      rates = new Map();
    for (const o of orders) {
      const key = period(o.day);
      const r = rowsMap.get(key) || { period: key, invoices: 0, taxable: 0, exempt: 0, tax: 0, delivery: 0, total: 0 };
      r.invoices++;
      if (o.tax > 0.004) r.taxable = round2(r.taxable + o.value);
      else r.exempt = round2(r.exempt + o.value);
      r.tax = round2(r.tax + o.tax);
      r.delivery = round2(r.delivery + o.delivery);
      r.total = round2(r.total + o.total);
      rowsMap.set(key, r);
    }
    // By rate from the invoice lines (an invoice can carry several rates).
    for (const l of gstLines(p, range)) {
      const rr = rates.get(l.rate) || { rate: l.rate, invoices: new Set(), value: 0, tax: 0 };
      rr.invoices.add(l.order_id);
      rr.value = round2(rr.value + l.taxable);
      rr.tax = round2(rr.tax + l.tax);
      rates.set(l.rate, rr);
    }
    for (const rr of rates.values()) rr.invoices = rr.invoices.size;
    const halve = r => (split === 'igst' ? { igst: r.tax } : { cgst: round2(r.tax / 2), sgst: round2(r.tax - round2(r.tax / 2)) });
    const rows = [...rowsMap.values()].sort((a, b) => a.period.localeCompare(b.period)).map(r => ({ ...r, ...halve(r) }));
    const taxCols = split === 'igst' ? [col('igst', 'IGST', 'money')] : [col('cgst', 'CGST', 'money'), col('sgst', 'SGST', 'money')];
    const totals = {
      period: 'Total',
      invoices: orders.length,
      taxable: sum(rows, 'taxable'),
      exempt: sum(rows, 'exempt'),
      tax: sum(rows, 'tax'),
      delivery: sum(rows, 'delivery'),
      total: sum(rows, 'total'),
    };
    Object.assign(totals, halve(totals));
    return {
      kpis: [
        { label: 'Taxable value', value: totals.taxable, fmt: 'money' },
        { label: 'Exempt / nil-rated', value: totals.exempt, fmt: 'money' },
        { label: 'Tax collected', value: totals.tax, fmt: 'money' },
        ...taxCols.map(c => ({ label: c.label, value: totals[c.key], fmt: 'money' })),
      ],
      tables: [
        {
          title: p.group === 'month' ? 'By month' : 'By day',
          columns: [
            col('period', p.group === 'month' ? 'Month' : 'Day', p.group === 'month' ? 'text' : 'date'),
            col('invoices', 'Invoices', 'int'),
            col('taxable', 'Taxable value', 'money'),
            col('exempt', 'Exempt', 'money'),
            ...taxCols,
            col('tax', 'Total tax', 'money'),
            col('delivery', 'Delivery', 'money'),
            col('total', 'Invoice value', 'money'),
          ],
          rows,
          totals,
        },
        {
          title: 'By tax rate',
          columns: [col('rate', 'Rate %', 'num'), col('invoices', 'Invoices', 'int'), col('value', 'Value', 'money'), col('tax', 'Tax', 'money')],
          rows: [...rates.values()].sort((a, b) => b.rate - a.rate),
        },
      ],
      notes: [
        `${split === 'igst' ? 'IGST (inter-state)' : 'CGST + SGST split equally (intra-state)'} — change in Settings → Money.`,
        'Tax is worked out per item at the rate charged at the time. Delivery charges are listed separately and were not taxed.',
        'Check these figures with your accountant before filing.',
      ],
    };
  },
  gstr1(p, range) {
    const s = getSettings();
    const inter = s.gst_split === 'igst';
    const pos = s.state_code ? `${s.state_code}` : '';
    const lines = gstLines({ ...p, basis: 'fulfilment' }, range);
    const split = tax => (inter ? { igst: tax, cgst: 0, sgst: 0 } : { igst: 0, cgst: round2(tax / 2), sgst: round2(tax - round2(tax / 2)) });
    const b2bMap = new Map(),
      b2cMap = new Map(),
      hsnMap = new Map();
    let nil = 0;
    for (const l of lines) {
      if (l.rate === 0) nil = round2(nil + l.taxable);
      if (l.gstin) {
        const k = `${l.order_id}|${l.rate}`;
        const r = b2bMap.get(k) || {
          gstin: l.gstin,
          receiver: l.customer,
          invoice: `${l.order_id}`,
          date: l.day,
          value: l.invoice_value,
          pos,
          rate: l.rate,
          taxable: 0,
          tax: 0,
        };
        r.taxable = round2(r.taxable + l.taxable);
        r.tax = round2(r.tax + l.tax);
        b2bMap.set(k, r);
      } else if (l.rate > 0) {
        const r = b2cMap.get(l.rate) || { type: 'OE', pos, rate: l.rate, taxable: 0, tax: 0 };
        r.taxable = round2(r.taxable + l.taxable);
        r.tax = round2(r.tax + l.tax);
        b2cMap.set(l.rate, r);
      }
      const hk = `${l.hsn || ''}|${l.rate}`;
      const h = hsnMap.get(hk) || { hsn: l.hsn || '—', uqc: 'NOS', rate: l.rate, qty: 0, value: 0, taxable: 0, tax: 0 };
      h.qty = round2(h.qty + l.qty);
      h.taxable = round2(h.taxable + l.taxable);
      h.tax = round2(h.tax + l.tax);
      h.value = round2(h.value + l.taxable + l.tax);
      hsnMap.set(hk, h);
    }
    const withSplit = r => ({ ...r, ...split(r.tax) });
    const b2b = [...b2bMap.values()].map(withSplit),
      b2c = [...b2cMap.values()].sort((a, b) => a.rate - b.rate).map(withSplit);
    const hsn = [...hsnMap.values()].sort((a, b) => String(a.hsn).localeCompare(b.hsn) || a.rate - b.rate).map(withSplit);
    const taxCols = [col('igst', 'IGST', 'money'), col('cgst', 'CGST', 'money'), col('sgst', 'SGST', 'money')];
    const tot = rows => ({ taxable: sum(rows, 'taxable'), tax: sum(rows, 'tax'), igst: sum(rows, 'igst'), cgst: sum(rows, 'cgst'), sgst: sum(rows, 'sgst') });
    return {
      kpis: [
        { label: 'Taxable value', value: sum(hsn, 'taxable'), fmt: 'money' },
        { label: 'Tax', value: sum(hsn, 'tax'), fmt: 'money' },
        { label: 'B2B invoices', value: new Set(b2b.map(r => r.invoice)).size, fmt: 'int' },
        { label: 'Nil-rated', value: nil, fmt: 'money' },
      ],
      tables: [
        {
          title: 'B2B — invoices to registered buyers (4A)',
          columns: [
            col('gstin', 'GSTIN of recipient'),
            col('receiver', 'Receiver name'),
            col('invoice', 'Invoice no.'),
            col('date', 'Invoice date', 'date'),
            col('value', 'Invoice value', 'money'),
            col('pos', 'Place of supply'),
            col('rate', 'Rate %', 'num'),
            col('taxable', 'Taxable value', 'money'),
            ...taxCols,
          ],
          rows: b2b,
          totals: { gstin: 'Total', ...tot(b2b) },
        },
        {
          title: 'B2C small — by rate (7)',
          columns: [col('type', 'Type'), col('pos', 'Place of supply'), col('rate', 'Rate %', 'num'), col('taxable', 'Taxable value', 'money'), ...taxCols],
          rows: b2c,
          totals: { type: 'Total', ...tot(b2c) },
        },
        {
          title: 'HSN summary (12)',
          columns: [
            col('hsn', 'HSN'),
            col('uqc', 'UQC'),
            col('qty', 'Total quantity', 'num'),
            col('rate', 'Rate %', 'num'),
            col('value', 'Total value', 'money'),
            col('taxable', 'Taxable value', 'money'),
            ...taxCols,
          ],
          rows: hsn,
          totals: { hsn: 'Total', qty: sum(hsn, 'qty'), value: sum(hsn, 'value'), ...tot(hsn) },
        },
        {
          title: 'Nil-rated, exempt and non-GST (8)',
          columns: [col('what', 'Description'), col('value', 'Value', 'money')],
          rows: [{ what: inter ? 'Inter-state supplies to unregistered persons' : 'Intra-state supplies to unregistered persons — nil rated', value: nil }],
        },
      ],
      notes: [
        `Invoices are counted on the date the order was completed or delivered. Place of supply: ${pos || 'set your state code in Settings → Money'}.`,
        inter ? 'All supplies are treated as inter-state (IGST), per Settings → Money.' : 'All supplies are treated as intra-state (CGST + SGST).',
        'Buyers with a GSTIN on their account appear under B2B. Large inter-state B2C invoices (B2CL) and credit notes are not produced here.',
        'Use the CSV with the GST offline tool or your accountant, and check every figure before filing.',
      ],
    };
  },
  item_tax(p, range) {
    const lines = saleLines(p, range).filter(l => !p.category || l.category === p.category);
    const inter = isInterState();
    const rows = [...groupBy(lines, l => `${l.product_id || l.name}|${l.rate}`)]
      .map(([, ls]) => {
        const r = {
          category: ls[0].category,
          name: ls[0].name,
          hsn: ls[0].hsn,
          rate: ls[0].rate,
          qty: sum(ls, 'qty'),
          value: sum(ls, 'value'),
          discount: sum(ls, 'share'),
          free_qty: sum(
            ls.filter(l => l.bill_kind === 'comp'),
            'qty',
          ),
        };
        for (const l of ls) addTax(r, l.rate, l.tax, l.taxable, inter);
        r.total = sum(ls, 'total');
        return r;
      })
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    const cols = [
      col('category', 'Category'),
      col('name', 'Item'),
      col('hsn', 'HSN'),
      col('qty', 'Qty', 'num'),
      col('value', 'Net amount', 'money'),
      col('free_qty', '100% discount qty', 'num'),
      col('discount', 'Discount', 'money'),
      col('taxable', 'Taxable', 'money'),
      col('exempt', 'Exempt', 'money'),
      ...taxColumns(
        lines.map(l => l.rate),
        inter,
      ),
      ncol('rate', 'Tax %', 'num'),
      col('tax', 'Total tax', 'money'),
      col('total', 'Total amount', 'money'),
    ];
    return {
      kpis: [
        { label: 'Taxable', value: sum(rows, 'taxable'), fmt: 'money' },
        { label: 'Tax', value: sum(rows, 'tax'), fmt: 'money' },
      ],
      tables: [{ title: 'Tax by item', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  hsn(p, range) {
    const lines = saleLines({ ...p, basis: p.basis || 'fulfilment' }, range).filter(
      l => (!p.category || l.category === p.category) && (!p.hsn || String(l.hsn).startsWith(p.hsn)),
    );
    const inter = isInterState();
    const rows = [...groupBy(lines, l => `${l.hsn}|${l.category}|${l.rate}`)]
      .map(([, ls]) => {
        const r = {
          hsn: ls[0].hsn || '—',
          category: ls[0].category,
          rate: ls[0].rate,
          qty: sum(ls, 'qty'),
          value: sum(ls, 'value'),
          discount: sum(ls, 'share'),
        };
        for (const l of ls) addTax(r, l.rate, l.tax, l.taxable, inter);
        r.total = sum(ls, 'total');
        return r;
      })
      .sort((a, b) => String(a.hsn).localeCompare(String(b.hsn)) || a.category.localeCompare(b.category));
    const cols = [
      col('hsn', 'HSN'),
      col('category', 'Category'),
      ncol('rate', 'Rate %', 'num'),
      col('qty', 'Qty', 'num'),
      col('value', 'Our value', 'money'),
      col('discount', 'Discount', 'money'),
      col('taxable', 'Taxable', 'money'),
      col('exempt', 'Exempt', 'money'),
      ...taxColumns(
        lines.map(l => l.rate),
        inter,
      ),
      col('tax', 'Total tax', 'money'),
      col('total', 'Total amount', 'money'),
    ];
    return {
      kpis: [
        { label: 'HSN codes', value: new Set(rows.map(r => r.hsn)).size, fmt: 'int' },
        { label: 'Tax', value: sum(rows, 'tax'), fmt: 'money' },
      ],
      tables: [{ title: 'HSN wise', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  irn(p, range) {
    const rows = db
      .prepare(
        `SELECT o.*, c.name AS buyer, c.gstin FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE c.gstin IS NOT NULL AND c.gstin != '' AND o.status != 'cancelled' AND o.invoice_no IS NOT NULL AND date(COALESCE(o.fulfilled_at, o.created_at)) BETWEEN ? AND ? ${outletSql(p, 'o.outlet_id')}
      ORDER BY o.fulfilled_at`,
      )
      .all(range.from, range.to)
      .map(o => ({
        order_id: o.id,
        bill: o.invoice_no,
        day: (o.fulfilled_at || o.created_at).slice(0, 10),
        buyer: o.buyer,
        gstin: o.gstin,
        taxable: round2(o.subtotal - o.discount - (o.tax_inclusive ? o.tax : 0)),
        tax: o.tax,
        total: o.total,
        irn: o.irn ? `${o.irn.slice(0, 12)}…` : '',
        ack_no: o.irn_ack_no || '',
        ack_date: o.irn_ack_date || '',
        status: o.irn ? 'IRN generated' : 'Pending',
      }));
    const cols = [
      col('bill', 'Invoice'),
      col('day', 'Date', 'date'),
      col('buyer', 'Buyer'),
      col('gstin', 'GSTIN'),
      col('taxable', 'Taxable', 'money'),
      col('tax', 'Tax', 'money'),
      col('total', 'Total', 'money'),
      col('status', 'E-invoice'),
      col('irn', 'IRN'),
      col('ack_no', 'Ack no.'),
      col('ack_date', 'Ack date'),
    ];
    return {
      kpis: [
        { label: 'B2B invoices', value: rows.length, fmt: 'int' },
        { label: 'Without IRN', value: rows.filter(r => !r.irn).length, fmt: 'int' },
      ],
      tables: [{ title: 'GSTIN invoices and IRN', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: [
        'Download the e-invoice JSON from the bill (or for a period from Reports → GSTIN invoices), upload it on the e-invoice portal, then record the IRN on the bill.',
      ],
    };
  },
};
