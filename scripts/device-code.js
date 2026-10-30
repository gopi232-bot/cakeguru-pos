// npm run device-code — a one-time code to set up a staff device (e.g. the first one, when no device is trusted yet).
import { createDeviceCode } from '../server/db.js';

const code = createDeviceCode('server console', 30);
console.log(`Device setup code: ${code}\nValid for 30 minutes, once. On the device, open the app and choose "Set up this device".`);
