# Putting Cake Guru online

Customers can only use the online shop (`/shop`), the wholesale portal (`/portal`) and payment links (`/pay/…`) once the app is reachable on the internet over HTTPS. This guide covers three ways to do that, what keeps it safe, and backups.

## What protects the app once it's online

| Layer | What it does |
|---|---|
| **HTTPS** | Cloudflare (route A) or Caddy (route B) provides the certificate. The app marks cookies `Secure` and sends HSTS whenever a visitor arrives over HTTPS. |
| **Trusted devices** | Staff screens open only on the shop's own network or on devices set up with a one-time code (Staff → Devices). From anywhere else, people see a "set up this device" screen and never reach the PIN pad. |
| **PIN lockouts** | 5 wrong PINs on one device pause it for a minute. 30 wrong PINs across the shop in 15 minutes pause PIN sign-in everywhere for 15 minutes. Restarting the app clears the pause. |
| **Public pages** | The shop, portal and payment pages are rate-limited, re-price everything on the server, and use their own logins. |
| **Browser hardening** | A strict Content-Security-Policy (no inline scripts), no framing, `nosniff`, and a same-origin referrer. |
| **Backups** | A nightly snapshot of the database **and** the cake photos, plus an optional second copy somewhere else. |

Before going live:

1. Set up the first owner with their own PIN and password (on the server computer at `http://localhost`, or `npm run first-owner` on a server with no screen). An older installation that still has an easy PIN such as the old default must change it (Staff page, or 🔑).
2. In **Settings → Security & backups**, keep **Staff sign-in only on trusted devices** ticked.
3. Under **Staff → Devices**, set up the phones and laptops that staff use away from the shop.
4. In **Settings → Payments & links**, set **Public web address** to your new `https://…` address. Payment links and QR codes use it.

This guide is for one bakery's own server. For the BakeWise cloud that serves many bakeries, use `CLOUD-TRIAL.md`.

## Choosing a route

| | A. Shop PC + Cloudflare Tunnel | B. Cloud server (VPS) + Caddy | C. Platform with a disk (Render, Railway, Fly.io) |
|---|---|---|---|
| Monthly cost | Free (domain ~₹800/yr) | ~₹400–800 | ~₹600–1,500 |
| Till works when the shop's internet is down | **Yes** | No | No |
| Online shop works when the shop PC is off | No | **Yes** | **Yes** |
| Opening router ports | Not needed | Not applicable | Not applicable |
| Upkeep | Keep the PC on; Windows updates | OS updates | Least |
| Backups | **Must** copy offsite (OneDrive etc.) | Provider snapshots + `BACKUP_DIR` | Download regularly |

**Recommendation: route A** if the shop PC stays on during opening hours. The till keeps working when the internet drops, and nothing is exposed except through Cloudflare. Choose B if online orders must be taken 24/7 with the PC switched off.

You create the accounts (domain registrar, Cloudflare, or a VPS provider) and enter any payment details yourself.

---

## Route A — Shop PC + Cloudflare Tunnel

The app keeps running on the shop PC, and tablets in the shop still use `http://<PC-IP>:3000`. Cloudflare's `cloudflared` service makes an **outgoing** connection to Cloudflare, so customers reach `https://orders.yourbakery.in` with no open ports on your router.

1. **Domain:** buy one (or use one you have) and add it to a free Cloudflare account. Cloudflare will ask you to change the domain's nameservers at the registrar.
2. **Start with Windows:** in an administrator PowerShell, in the app folder, run:
   ```bash
   powershell -ExecutionPolicy Bypass -File deploy\windows\install-startup-task.ps1
   ```
   This starts the app at boot and restarts it if it stops. Logs go to `data\server.log`.
3. **Tunnel:** in Cloudflare go to **Zero Trust → Networks → Tunnels → Create a tunnel** (type *Cloudflared*), and name it `cake-guru`.
   - Choose Windows and run the `cloudflared service install …` command it shows, in an administrator prompt. The tunnel then runs as a Windows service.
   - Under **Public hostname**, set subdomain `orders`, your domain, and service **HTTP** `localhost:3000`.
4. Open `https://orders.yourbakery.in/shop` on your phone using mobile data, not Wi-Fi.
5. **Offsite backups:** in **Settings → Security & backups → Also copy each backup to**, enter a folder that OneDrive or Google Drive syncs, for example `C:\Users\Shop\OneDrive\Cake Guru backups`.
6. **Optional, extra lock:** in Cloudflare **Zero Trust → Access**, add an application for the hostname that requires an email one-time PIN. Add a **Bypass** application, for everyone, covering:
   - customer pages: `/shop`, `/portal`, `/pay/*`
   - their API and photos: `/api/shop/*`, `/api/portal/*`, `/uploads/*`
   - their files: `/shop.js`, `/shop.css`, `/portal.js`, `/site.css`

   Test the shop on mobile data afterwards.

**How trust works here:** devices on the shop Wi-Fi that connect straight to `http://<PC-IP>:3000` are trusted, so the till needs no setup. Anything arriving through the tunnel is treated as outside, even on the shop Wi-Fi, and needs a device code once.

**PC settings:** set Windows to never sleep while plugged in. Give the PC a fixed IP in the router so tablets keep finding it.

## Route B — Cloud server with Docker + Caddy

1. Rent a small Linux VPS (1 vCPU, 1 GB RAM is enough) in a region near you. Install Docker.
2. At your DNS provider, create an **A record**: `orders.yourbakery.in` → the server's IP.
3. Copy the app to the server, then run:
   ```bash
   cp deploy/.env.example deploy/.env    # set DOMAIN and TZ
   docker compose -f deploy/docker-compose.yml up -d --build
   ```
   Caddy obtains the HTTPS certificate automatically. Only ports 80 and 443 are public.
4. **The first owner and staff device:** a new server has no staff. Create the owner:
   ```bash
   docker compose -f deploy/docker-compose.yml exec app npm run first-owner -- "<name>" owner@yourbakery.in <password>
   ```
   Nothing is "local" on a cloud server, so also create a setup code:
   ```bash
   docker compose -f deploy/docker-compose.yml exec app npm run device-code
   ```
   Open the site on your laptop, enter the code, sign in, then add other devices from **Staff → Devices**.
   The owner signs in to the dashboard from anywhere with that password, chooses a new one, and sets a PIN under Staff.
5. **Firewall:** allow only 22 (SSH), 80 and 443, for example `ufw allow OpenSSH; ufw allow 80,443/tcp; ufw enable`. Use SSH keys, not passwords.
6. **Backups:** turn on the provider's automatic snapshots. Also mount a storage box or second disk and set `BACKUP_DIR` (see the comments in `docker-compose.yml`). Download a backup to the shop PC now and then.

**Without Docker:** install Node 24+ and Caddy. Put the app in `/opt/cake-guru`, run `npm ci --omit=dev`, and install `deploy/cake-guru.service` (systemd) and `deploy/Caddyfile`. The service binds the app to `127.0.0.1`, so only Caddy can reach it.

If you move an existing shop to the cloud, restore your latest backup there first (see below).

## Route C — Platform with a persistent disk

Deploy from the `Dockerfile` and attach a persistent volume mounted at `/data`. Without one, **every deploy wipes your data**. Set `TZ`, and create the first device code from the platform's shell (`npm run device-code`). Platforms terminate HTTPS for you; set `TRUST_PROXY` to what the platform documents (often `1`).

---

## Starting on the shop PC, moving to the cloud later

Keep **the same web address** (for example `orders.yourbakery.in`) the whole time. Payment links, QR codes, portal invites and set-up staff devices all keep working after the move, and customers notice nothing.

When it's time to move (a quiet evening, after closing):

1. Set up the cloud server (route B) and check it works on a temporary name, for example `new.yourbakery.in`.
2. On the shop PC, **stop the app**, then run `npm run backup`. That backup is the final copy of the PC's data.
3. Copy that file to the server, then restore it there:
   ```bash
   docker compose -f deploy/docker-compose.yml stop app
   docker compose -f deploy/docker-compose.yml run --rm -v /path/to/backup.db:/restore.db app npm run restore -- /restore.db
   docker compose -f deploy/docker-compose.yml start app
   ```
4. Point `orders.yourbakery.in` at the server:
   - Either delete the tunnel's public hostname and add a DNS **A record** to the server (proxied through Cloudflare, SSL mode **Full (strict)**);
   - or install `cloudflared` on the server too and move the public hostname to `http://app:3000`, which needs no open ports at all.
5. Shop tablets were trusted because they were on the shop Wi-Fi. A cloud server can't see your Wi-Fi, so give each one a setup code once (**Staff → Devices**). Devices already set up keep working.
6. Keep the shop PC's `data` folder for a few weeks as a fallback, but don't start the app there again: two copies taking orders would split your data.

## Backups

- **Automatic:** every night at the time in Settings (23:30 by default). If the app was off at that time, it takes one at the next start. The newest 14 backups are kept, which is also configurable.
- **Where:** `data/backups/`, plus the extra folder if one is set. Each file is a complete SQLite database **including the cake photos**.
- **By hand:** **Settings → Security & backups → Back up now**, or `npm run backup` on the server. Admins can download any backup from the same card.
- **Restore:**
  1. Stop the app (on Windows, end the *Cake Guru POS* scheduled task; with Docker, `docker compose stop app`).
  2. Run:
     ```bash
     npm run restore -- cakeguru-2026-10-21_233000-auto.db
     ```
     It accepts a file name from `data/backups/` or a full path. The database being replaced is kept as `cakeguru.db.before-restore-<time>`.
  3. Start the app again.

  The script refuses to run while the app is up.
- **Test a restore** once on a spare PC so you know it works before you need it.

## Settings from the environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the app listens on |
| `HOST` | `0.0.0.0` | Address to listen on; use `127.0.0.1` behind a proxy on the same machine |
| `DB_PATH` | `data/cakeguru.db` | Database file. Photos (`uploads/`) and `backups/` live next to it |
| `TRUST_PROXY` | `loopback` | Which proxies' `X-Forwarded-*` headers to believe (Express syntax). `uniquelocal` in Docker |
| `TRUST_LOCAL_NETWORK` | *(unset)* | `0` means never trust "the shop network", which is right for any cloud server |
| `BACKUP_DIR` | *(unset)* | Folder that receives a copy of every backup. Overrides the Settings field |
| `TZ` | system | Time zone for order dates, reports and the backup time |

`GET /healthz` returns `{"ok":true}` for uptime monitors (UptimeRobot, Better Stack and similar).
