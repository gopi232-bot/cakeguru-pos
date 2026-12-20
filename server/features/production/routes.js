// Production: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { getLayerReport, getProduction } from './service.js';

// Production planning
export function registerProduction(app) {
  app.get('/api/production', h(getProduction));
  // Sponge layers to bake (flavour × size) and fillings to make, from every custom cake due on a date.
  // R86: a cake order (flavour and weight) needs one sponge of that flavour and size, eggless kept apart.
  app.get('/api/layer-report', h(getLayerReport));
}
