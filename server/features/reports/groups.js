// Which group each report belongs to: the right it needs (rep.<group>) and who may run it. Used by the rights check.
import { can } from '../staff/rights.js';

export const REPORT_GROUP = Object.fromEntries(
  Object.entries({
    sales: [
      'executive',
      'summary',
      'collection',
      'daywise',
      'transactions',
      'orders',
      'paywise',
      'payments',
      'invoices',
      'timing',
      'counters',
      'returns',
      'expenses',
    ],
    items: ['items', 'item_status', 'item_day', 'item_hourly', 'item_bills', 'biller_items', 'category', 'cakes', 'groups'],
    tax: ['gst', 'item_tax', 'hsn', 'gstr1', 'irn'],
    customers: ['customers', 'due_received', 'advance', 'loyalty', 'discounts', 'concessions', 'offers', 'localities', 'feedback'],
    control: ['cancelled', 'estimates', 'kot_cancels', 'reprints', 'drawers', 'audit', 'settlement', 'nc_items'],
    staff: ['staff', 'kitchen_time', 'pax', 'waiters', 'commission', 'tips', 'kot_time'],
    stock: ['wastage', 'stock', 'expiry'],
    inventory: [
      'inv_stock',
      'inv_flow',
      'inv_consumption',
      'inv_order_use',
      'inv_costing',
      'inv_purchases',
      'inv_returns',
      'inv_supplier_pay',
      'inv_dues',
      'inv_transfers',
      'inv_variance',
      'inv_po',
      'inv_no_po',
      'inv_manual',
      'inv_wastage',
      'inv_asof',
      'ledger',
    ],
    online: ['online_orders', 'platforms', 'wallet', 'gift_cards', 'whatsapp'],
    cash: ['cash_dues', 'cash_payments', 'cash_day', 'cash_drawers'],
    kitchen: ['ck_orders', 'ck_flavours', 'ck_chefs', 'ck_delayed'],
  }).flatMap(([g, ks]) => ks.map(k => [k, g])),
);

// R79: the KOT reports the live kitchen sees. Neither carries a price.
export const KOT_REPORTS = ['kot_time', 'kot_slips'];
export const kotReport = req => KOT_REPORTS.includes(req.query.kind) && can(req.user, 'kot');
