# The BakeWise cloud on one server: a one-month trial

This sets up the BakeWise cloud on one Oracle Cloud server, for one client, for about a month (R127). Nothing here changes a shop's till. If this server stops, every shop keeps billing.

**What runs where**

| Part | Where | Who uses it |
|---|---|---|
| Operator portal | `https://admin.<your domain>` | BakeWise only: bakeries, plans, sites, invoices |
| Head office | `https://app.<your domain>` | The client's owner: own bakery only, to read |
| Address the sites report to | `https://app.<your domain>` | Each shop computer |
| POS and dashboard | The computer in the shop | The client's staff |

The cloud server does not offer the till, PIN sign-in, online shop, wholesale portal, payment pages or finance workspace. It answers "Not available" to them.

## What you need first (you do these yourself)

1. **A domain**, about ₹800 a year.
2. **An Oracle Cloud account.** Choose Mumbai or Hyderabad as the home region. It cannot be changed later. Oracle may take back an idle server on a free account. Upgrading to Pay As You Go is reported to avoid that; if you upgrade, set a budget alert first. Check Oracle's own pages for today's free limits and prices.
3. **A CA's advice** on bill numbers, before any bill is made on two systems at once.

Keep passwords, keys and the `.env` file off chat, email and documents.

## Part 1: The server

1. In Oracle Cloud: **Compute → Instances → Create**. Image **Ubuntu 24.04**. Shape **VM.Standard.A1.Flex** with 1 OCPU and 6 GB (inside the free limit when last checked, 2 Dec 2026). If it says out of capacity, try again later or use an AMD micro server only for a first look.
2. Let it make an SSH key and **download the private key**. Keep it safe; without it you cannot get in.
3. Under **Networking → Reserved public IPs**, give the server a reserved address, so it does not change.
4. In the subnet's **security list**, allow incoming TCP **80** and **443** from anywhere, and TCP **22** only from your own internet address if it is fixed. Open nothing else.
5. Where you bought the domain, add two **A records**, `admin` and `app`, both to the server's address.

Connect from your computer:

```
ssh -i <your key file> ubuntu@<server address>
```

Oracle's Ubuntu also has its own firewall on the server. Open the two web ports there and install Docker:

```
sudo iptables -I INPUT 5 -p tcp -m multiport --dports 80,443 -j ACCEPT
sudo netfilter-persistent save
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo apt install -y unattended-upgrades
```

Check that the new line comes before the REJECT line with `sudo iptables -L INPUT --line-numbers`. If not, use a smaller number in place of 5.

## Part 2: Install the cloud

1. Copy the app's code to `/opt/bakewise` on the server. Only these are needed: `server`, `public`, `scripts`, `deploy`, `package.json`, `package-lock.json`, `Dockerfile` and `.dockerignore`. **Never copy the `data` folder.**
2. Make the backup folder. The app writes to it, and your SSH user may read it:
   ```
   sudo mkdir -p /opt/bakewise-backups
   sudo chown 1000:$(id -g) /opt/bakewise-backups
   sudo chmod 2750 /opt/bakewise-backups
   ```
3. Settings. Put in your two names:
   ```
   cd /opt/bakewise
   cp deploy/cloud/.env.example deploy/cloud/.env
   chmod 600 deploy/cloud/.env
   nano deploy/cloud/.env
   ```
4. Start it:
   ```
   sudo docker compose --env-file deploy/cloud/.env -f deploy/cloud/docker-compose.yml up -d --build
   ```
5. Make the first operator. A temporary password is shown once on your screen:
   ```
   sudo docker compose --env-file deploy/cloud/.env -f deploy/cloud/docker-compose.yml exec app node scripts/first-owner.js "<your name>" <your email>
   ```
6. Open `https://admin.<your domain>`, sign in, choose your own password, and turn on one-time codes. Nothing else opens until both are done. Add a **second operator** under Staff, so a lost phone does not lock you out.

Only `admin` and `app` should answer, and `https://app.<your domain>/dashboard` should say "Not available".

**Where the data is.** For the trial, leave the two database lines in `.env` empty. The cloud's data is then one file on the server, and one nightly backup holds all of it. Hosted PostgreSQL (Supabase) is for later: save its certificate file in `deploy/cloud/certs`, fill in both lines, and the server refuses to start if it cannot check that certificate. Supabase's free plan pauses when quiet and keeps no backups.

## Part 3: Backups

- Every night at 23:30 the server saves a copy on itself and in `/opt/bakewise-backups`, and keeps 14. The operator portal shows the last backup, and any problem with it.
- **Both copies are on one server, so they are not enough.** Copy them to your own computer every day:
  ```
  powershell -ExecutionPolicy Bypass -File deploy\cloud\pull-backups.ps1 -Server ubuntu@<server address> -Key <your key file> -To <a folder on an encrypted disk>
  ```
  It warns when the newest backup is over 30 hours old. Windows Task Scheduler can run it daily.
- The backup holds the operators' sign-in details and the client's sales. Keep it private.

**Restore (practise it in week 1, on a spare folder or server):**

```
sudo docker compose --env-file deploy/cloud/.env -f deploy/cloud/docker-compose.yml stop app
sudo docker compose --env-file deploy/cloud/.env -f deploy/cloud/docker-compose.yml run --rm app node scripts/restore.js /backups/<file name>
sudo docker compose --env-file deploy/cloud/.env -f deploy/cloud/docker-compose.yml start app
```

Always stop the app first. The replaced database is kept beside the new one. Each site then sends its work again by itself. Check each site's figures against the shop afterwards. Bakeries, sites or owner logins added after that backup must be added again.

With PostgreSQL there are two files a night: the server's own (`cakeguru-….db`, operators' sign-ins) and the cloud's (`bakewise-cloud-….json.gz`, every bakery and BakeWise's invoices). The second goes back into an **empty** database only: `… run --rm app node scripts/cloud-backup.mjs restore /backups/<file>`. The same file moves the cloud from this server's file to PostgreSQL: make one with `… exec app node scripts/cloud-backup.mjs`.

## Part 4: Updating, and getting out

- **Update:** make a backup (`… exec app npm run backup`), copy the new code over, then run the same `up -d --build`. Update the cloud before the shops.
- **Lost phone, no second operator:** `… exec app node scripts/set-login.js "<name>" <email> --reset-codes`. It shows a new temporary password. Codes must be turned on again.
- **Never** use `down -v`. The `-v` deletes the data.
- **Moving to another server:** set it up as above, restore the latest backup there, then change the two A records. Nothing changes at the shops.
- **Stopping the trial:** take a last backup, stop the server, and delete it in Oracle only after the backup opens on another computer. The shops keep working by themselves.

## Part 5: The month

Use one shop computer first. The old system stays the one that counts, until the CA has answered and the client agrees to switch.

| Week | Do | Pass when |
|---|---|---|
| 1 | Server, backup, one practised restore. Add the bakery, its plan, one site, the owner's login. Link one shop computer | The shop's figures at `/cloud` match its Z report. The restore worked |
| 2 | Staff bill on real days. Pull out the internet for an hour on a busy day | Billing never stopped, and the figures caught up with nothing missing or twice |
| 3 | Second outlet on its own computer. Change the plan. Restart the server on purpose | Both outlets agree with their Z reports for 5 days running. The plan reaches the shop |
| 4 | Invoice the client (a sample), cash and day close checked against the old system, client's comments | No unexplained rupee difference, and the client wants to go on |

Stop and go back to the old system if a bill is lost or doubled, a till stops when the cloud is down, or one bakery ever sees another's figures.

**What this month cannot prove:** many bakeries at once, Oracle staying up (a free account has no promise), and the things not built yet: menu and staff sent down from head office (Stage 2), guided owner set-up, stock and cake orders between sites, and one-time codes for owners at `/cloud`. A shop's outlets on separate computers show together in head office, but each is still run on its own.
