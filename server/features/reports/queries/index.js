import { salesReports } from './sales.js';
import { billsReports } from './bills.js';
import { customersReports } from './customers.js';
import { itemsReports } from './items.js';
import { taxReports } from './tax.js';
import { staffReports } from './staff.js';
import { otherReports } from './other.js';
import { stockReports } from './stock.js';
import { controlReports } from './control.js';
import { kitchenReports } from './kitchen.js';
import { cashReports } from './cash.js';
import { inventoryReports } from './inventory.js';
import { purchasesReports } from './purchases.js';
import { onlineReports } from './online.js';

// Every report's builder, by its kind (REPORTS in ../service.js). One file per report group (../groups.js); sales and inventory are each in two files.
export const builders = {
  ...salesReports,
  ...billsReports,
  ...customersReports,
  ...itemsReports,
  ...taxReports,
  ...staffReports,
  ...otherReports,
  ...stockReports,
  ...controlReports,
  ...kitchenReports,
  ...cashReports,
  ...inventoryReports,
  ...purchasesReports,
  ...onlineReports,
};
