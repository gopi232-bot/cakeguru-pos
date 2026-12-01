# WhatsApp updates

Cake Guru can send customers WhatsApp messages about their retail orders through the **WhatsApp Cloud API** (Meta's official API). Messages go only to customers who agreed: the tick box at online checkout, or **Agreed to order updates on WhatsApp** on their customer record.

| Message | Sent when | Template name |
|---|---|---|
| Order confirmed, with a tracking link | A future or online order is confirmed (deposit reached, or confirmed by a manager) | `cg_order_confirmed` |
| Payment link | Staff create a payment link, or an online order is placed | `cg_payment_link` |
| Payment received | Money is recorded against the order (till, Mark paid, or online) | `cg_payment_received` |
| Ready | Staff mark the order **Ready** | `cg_order_ready` |
| Reminder | The evening before pickup / delivery, at the time set in Settings | `cg_pickup_reminder` |

Each message is sent once and listed on the order (Sent / Failed, with **Retry**). Failed messages are retried automatically up to three times. Wholesale orders and walk-in sales never trigger messages.

## Setting it up

You need a Meta Business account and a phone number that is **not** already used in the WhatsApp app. Charges are set by Meta per conversation; check current India rates in the WhatsApp Manager.

1. Go to **developers.facebook.com → My apps → Create app → Business**, add the **WhatsApp** product, and follow the steps to add and verify your business phone number.
2. In **WhatsApp → API setup**, copy the **Phone number ID**.
3. Create a **permanent access token**: Business settings → Users → System users → Add, give it the WhatsApp app with `whatsapp_business_messaging` permission, and **Generate token**. (The temporary token on the API setup page expires after 24 hours.)
4. In Cake Guru → **Settings → WhatsApp updates**, paste the token and Phone number ID, save, and use **Send test** with your own mobile number. It sends Meta's sample `hello_world` message.
5. Submit the five templates below in **WhatsApp Manager → Message templates → Create template** (category *Utility*, language *English*). Approval usually takes minutes to a day. Until a template is approved, its messages show as *Failed* on the order.
6. If you submit the templates in another language, put its code (for example `en_US` or `hi`) in **Template language code**.

## Templates

Copy each body exactly; the numbered placeholders are filled in by the app. Sample values for the review form are given in brackets.

**cg_order_confirmed**
```
Hi {{1}}, your order {{2}} is confirmed: {{3}}. {{4}}. Track your order: {{5}}
```
Samples: Priya · #128 · 1× Chocolate truffle cake 1 kg · Pickup on Sat, 26 Oct, 10:00-11:00 · https://orders.yourbakery.in/shop#/order/abc123

**cg_payment_link**
```
Hi {{1}}, please pay {{2}} for your order {{3}} here: {{4}}
```
Samples: Priya · ₹500 · #128 · https://orders.yourbakery.in/pay/abc123

**cg_payment_received**
```
Thank you {{1}}! We've received {{2}} for order {{3}}. Balance due: {{4}}.
```
Samples: Priya · ₹500 · #128 · ₹750

**cg_order_ready**
```
Hi {{1}}, your order {{2}} is {{3}}. See you soon!
```
Samples: Priya · #128 · ready for pickup (10:00-11:00)

**cg_pickup_reminder**
```
Hi {{1}}, a reminder that your order {{2}} is due tomorrow. {{3}}.
```
Samples: Priya · #128 · Pickup on Sat, 26 Oct, 10:00-11:00

The tracking link needs **Public web address** in Settings → Payments & links; without it the message shows "-" in its place.

## How many messages were sent

**Reports → Online & wallet → WhatsApp messages** counts the messages WhatsApp accepted, per outlet and calendar month, by kind. The BakeWise plan includes 1,000 per outlet a month (R119); the report shows what is still included and anything above it. Failed messages are not charged and are shown apart.

## Good practice

- Only tick the consent box for customers who said yes, and remove it if they ask to stop.
- Switch individual messages on or off under **Send** in Settings.
- The access token is a password: it is never shown again after saving. If it leaks, delete the system-user token in Meta and create a new one.
