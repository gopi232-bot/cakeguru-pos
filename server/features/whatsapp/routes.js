// WhatsApp: the requests. Each handler is in service.js. See README.md.
import { outside } from '../../app-parts.js';
import { h } from '../../lib/http.js';
import { postOrdersByIdWhatsappByMsgIdRetry, postSettingsWhatsappTest, sendQueuedMessage } from './service.js';

// WhatsApp (Cloud API)
export function registerWhatsApp(app) {
  outside.handle('whatsapp', sendQueuedMessage);
  app.post('/api/settings/whatsapp-test', h(postSettingsWhatsappTest));
  app.post('/api/orders/:id/whatsapp/:msgId/retry', h(postOrdersByIdWhatsappByMsgIdRetry));
}
