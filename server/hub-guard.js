// R127: the BakeWise cloud on the internet (SYNC_ROLE=hub and HUB_PUBLIC=1) answers only what the cloud needs.
// Everything else the app can do (the till, PIN sign-in, devices, shop, portal, payments, finance) is refused before it runs.
// This is a list of what is allowed, so a new route stays closed on the cloud until it is added here.
const STATIC = /^\/(app\.js|app\/[\w-]+\.js|operator\.js|tables\.js|app\.css|pwa\.js|cloud\.js|site\.css|offline\.html|manifest-dashboard\.webmanifest|favicon\.ico|(icons|brand|brand\/fonts)\/[\w-][\w.-]*)$/;
const get = re => (m, p) => (m === 'GET' || m === 'HEAD') && re.test(p);
const post = re => (m, p) => m === 'POST' && re.test(p);
const OWNERS = [get(/^\/cloud$/), (m, p) => (m === 'GET' || m === 'POST') && /^\/api\/cloud\/[\w/-]+$/.test(p), post(/^\/sync\/v1\/(hello|push|heartbeat|backup)$/)];
const OPERATOR = [
  get(/^\/dashboard$/),
  get(/^\/api\/auth\/(info|me)$/),
  post(/^\/api\/auth\/(dash\/login|dash\/logout|logout|account\/password|account\/2fa\/(setup|enable))$/),
  // What the dashboard reads when it opens, to look at only.
  get(/^\/api\/(settings|products|cake-config|departments|outlets|day)$/),
  (m, p) => (m === 'GET' || m === 'POST' || m === 'PUT') && /^\/api\/staff(\/\d+(\/history)?)?$/.test(p),
  get(/^\/api\/rights$/),
  get(/^\/api\/sync\/status$/),
  (m, p) => (m === 'GET' || m === 'POST') && /^\/api\/hub\/[\w/-]+$/.test(p),
];
const BOTH = [get(/^\/healthz$/), get(STATIC)];
// Until the operator has their own password and one-time codes, only these work.
const BEFORE_CODES = /^\/(auth\/(me|logout|dash\/logout|account\/password|account\/2fa\/(setup|enable))|settings|products|cake-config|departments|outlets|day)$/;

// Routes ignore upper and lower case and a slash at the end, so the check does too. An encoded path never matches, so it is refused.
const plain = path => path.toLowerCase().replace(/\/+$/, '') || '/';
const host = v => String(v || '').trim().toLowerCase();

export function createHubGuard(env = process.env) {
  const on = env.SYNC_ROLE === 'hub' && env.HUB_PUBLIC === '1';
  const admin = host(env.HUB_ADMIN_HOST);   // when set, the operator's screens answer on that name only
  const guard = (req, res, next) => {
    const path = plain(req.path), onAdmin = !!admin && host(req.hostname) === admin;
    if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) return res.redirect(onAdmin ? '/dashboard' : '/cloud');
    const lists = !admin ? [BOTH, OWNERS, OPERATOR] : onAdmin ? [BOTH, OPERATOR] : [BOTH, OWNERS];
    if (lists.flat().some(allowed => allowed(req.method, path))) {
      delete req.headers['x-manager-pin'];   // nobody approves with a PIN here
      return next();
    }
    res.status(404);
    if (path.startsWith('/api') || req.method !== 'GET') return res.json({ error: 'Not available on the BakeWise cloud' });
    return res.type('text/plain').send('Not available on the BakeWise cloud');
  };
  // Runs after sign-in, with req.user set.
  const codes = (req, res, next) => {
    const u = req.user;
    if (BEFORE_CODES.test(plain(req.path))) return next();
    if (u.must_change_password) return res.status(403).json({ error: 'Choose your own password first', code: 'OWN_PASSWORD' });
    if (!u.totp_on) return res.status(403).json({ error: 'Turn on one-time codes first', code: 'CODES_NEEDED' });
    next();
  };
  return { on, guard, codes };
}

// A cloud on the internet must know it is talking to its own database. Returns the reason to refuse, or null.
export function databaseProblem(env = process.env) {
  if (env.HUB_PUBLIC !== '1' || !env.HUB_DATABASE_URL) return null;
  let url;
  try { url = new URL(env.HUB_DATABASE_URL); } catch { return 'HUB_DATABASE_URL is not a valid database address'; }
  const keys = [...url.searchParams.keys()];
  if (url.searchParams.get('sslmode') === 'disable' || keys.some(k => k === 'host' || k === 'hostaddr' || (/^ssl/.test(k) && k !== 'sslmode'))) {
    return 'HUB_DATABASE_URL must not change how the connection is secured. Remove host= and ssl settings from it';
  }
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
  if (!env.HUB_DATABASE_CA) return "Set HUB_DATABASE_CA to the database provider's certificate file, so the cloud can check it is talking to its own database";
  return null;
}
