// Customers: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import {
  deleteCustomersById,
  getCustomers,
  getCustomersBirthdays,
  getCustomersById,
  postCustomers,
  postCustomersByIdLoyalty,
  putCustomersById,
} from './service.js';

// Customers
export function registerCustomers(app) {
  app.get('/api/customers', h(getCustomers));
  app.get('/api/customers/birthdays', h(getCustomersBirthdays));
  app.get('/api/customers/:id', h(getCustomersById));
  app.post('/api/customers', h(postCustomers));
  app.put('/api/customers/:id', h(putCustomersById));
  app.post('/api/customers/:id/loyalty', h(postCustomersByIdLoyalty));
  app.delete('/api/customers/:id', h(deleteCustomersById));
}
