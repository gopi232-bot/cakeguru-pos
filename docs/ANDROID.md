# Android apps

Cake Guru has four installable apps, all served by the same server, so every update reaches them at once:

| App | For | Address | Colour |
|---|---|---|---|
| **Cake Guru POS** | Counter staff and bakers: till, orders, production, stock, End of Day | `/` | Deep teal |
| **CG Dashboard** | Owner, managers, office: every outlet, products, reports, wholesale, staff, settings | `/dashboard` | Near-black teal |
| **Order cakes** | Retail customers: shop, cake designer, order tracking | `/shop` | Cake Guru teal |
| **Wholesale** | Wholesale buyers: portal | `/portal` | Muted teal |

They are *installable web apps* (PWAs): an icon on the home screen, a full-screen window, app shortcuts, and a "No connection" page when offline. Business data always comes live from the server; nothing is stored on the phone.

## 1. Install straight from Chrome (free, today)

This needs the app online over **HTTPS**: the Cloudflare address, the cloud server, or the demo link from `Start demo.cmd`. On the shop's plain `http://192.168.x.x:3000` address, Android can only add a home-screen shortcut.

1. Open the address in **Chrome** on the Android phone or tablet.
2. Tap **📲 Install app** (staff sidebar, or **Get the app** at the top of the shop). If the button isn't shown, use Chrome's menu **⋮ → Install app**.
3. The icon appears on the home screen and in the app drawer.

Staff phones used away from the shop still need a one-time device setup code (**Staff → Devices**) for the POS. The dashboard app only needs the person's dashboard sign-in.

## 2. Publish on Google Play (later)

The Play Store versions are thin wrappers (Trusted Web Activities) around the same web apps. You need:

- the permanent domain (for example `orders.yourbakery.in`) with HTTPS;
- a **Google Play developer account** (one-time US$25), created by you;
- a computer with Node.js, Java 17 and about 2 GB free (Bubblewrap downloads the Android tools it needs).

For each app (`deploy/android/staff`, `deploy/android/dashboard` and `deploy/android/shop`):

1. Edit `twa-manifest.json`: replace `orders.yourbakery.in` with your domain everywhere, and choose the package name (`packageId`), for example `in.yourbakery.staff`. Package names can never change once published.
2. Install Bubblewrap and build:
   ```bash
   npm install -g @bubblewrap/cli
   ```
   ```bash
   bubblewrap update
   ```
   ```bash
   bubblewrap build
   ```
   The first build asks to create a signing key (`android.keystore`). **Keep the keystore and its passwords safe and backed up**: without them you cannot update the app.
3. In Play Console create the app, upload `app-release-bundle.aab`, fill in the store listing (screenshots, description, privacy policy URL) and send it for review.
4. In Play Console → **Test and release → App integrity**, copy the **SHA-256 certificate fingerprint** of the app signing key.
5. In Cake Guru → **Settings → Android apps**, enter both package names and the fingerprint(s), and save. Check `https://<your domain>/.well-known/assetlinks.json` shows them.

Once the fingerprint is in place the Play Store apps open full-screen with no browser bar. Until then they still work, with a thin address bar at the top.

**Updates:** the screens update by themselves whenever the server is updated. Rebuild and re-upload an app only to change its name, icon, colours or shortcuts (raise `appVersionCode` each time).

**Icons:** `python deploy/android/make-icons.py` redraws them in `public/icons/` (change the colours at the top of the script).
