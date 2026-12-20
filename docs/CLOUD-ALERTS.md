# Alerts from the BakeWise cloud (Sprint 1, R131 and R132)

The BakeWise cloud watches every shop computer that is linked to it. When something goes wrong it sends a message to a Telegram chat. This page says what the owner sets up once, and how to check it works.

## What sends a message

- A shop computer has not reported for 4 minutes while its business day is open. Each computer reports every minute, so a stopped till is noticed within 5 minutes.
- A shop has made no backup for 26 hours.
- A shop has sent no backup to the cloud for 26 hours.
- A shop logged more than 10 errors in an hour.
- A shop computer's disk is over 85% full.

Each problem is sent once, and a second message says when it is fixed. A computer switched off after End of Day is not an alarm. The messages hold the bakery's name, the shop's number and name, and counts or times. Never bills, customer names or phone numbers.

## 1. Make the Telegram bot (the owner, about 5 minutes, free)

1. In Telegram, open a chat with **@BotFather** and send `/newbot`. Give it a name, for example "BakeWise alerts". BotFather replies with the bot's **token**. Treat it like a password: do not paste it into chat, email or a document.
2. Make a Telegram group for the people who should get alerts, and add the bot to it. Send any message in the group.
3. Find the group's **chat id**: open `https://api.telegram.org/bot<token>/getUpdates` in a browser (with the token in place of `<token>`) and look for `"chat":{"id":-100...`. That number, with its minus sign, is the chat id.
4. On the cloud server, add two lines to the cloud's settings file (`.env.cloud`, beside `HUB_DATABASE_URL`), then restart the cloud:

   ```
   TELEGRAM_BOT_TOKEN=<the token from BotFather>
   TELEGRAM_CHAT_ID=<the chat id>
   ```

The operator portal's **Shops → Installations** page says "Alerts are not being sent" until both are set.

## 2. An outside check on the cloud itself (the owner, free)

The cloud cannot report its own outage, so one free outside service checks it. For example UptimeRobot (free plan, checks every 5 minutes):

1. Make an account at uptimerobot.com.
2. Add a monitor: type **HTTP(s)**, address `https://<the cloud's app address>/healthz`, every 5 minutes.
3. Choose how it tells you: email, or its Telegram integration into the same group.

`/healthz` answers `{"ok":true}` when the cloud and its database are working. It holds no data.

## 3. The done check on a test computer

1. Install the shop package on a spare computer and link it to the cloud (dashboard → Sites, with a site key from the operator portal).
2. Start the business day on it.
3. In Task Manager, end the `node.exe` process. Within about 6 seconds it starts again by itself (`start.cmd`); the log `data\server.log` says "BakeWise stopped, starting again in 5 seconds".
4. To test the alert, stop the startup task instead (Task Scheduler → BakeWise → End), or pull the network cable. Within 5 minutes a Telegram message says the shop has not reported. Start it again: a second message says it is back to normal.
5. Restart the computer: BakeWise starts with Windows, before anyone signs in.

## Where things are

- `server/hub-health.js`: the reports, the checks and the Telegram message.
- `server/sync-site.js`: the shop's report every minute, and sending each backup.
- `server/log.js`: the log each computer writes (R130), which counts the errors.
