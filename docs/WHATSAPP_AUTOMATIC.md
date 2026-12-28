# Automatic WhatsApp bills

Goal: the customer's bill reaches their WhatsApp the moment the shopkeeper says
the phone number, with nobody pressing Send.

## How it works

The app already does its half: after the phone number is heard it counts down,
calls `/finalize`, and the server sends the bill. When the server reports
`delivery_status: "sent"` the app shows DONE; on `simulated` or `failed` it falls
back to the manual share sheet. Nothing about the app changes.

What was missing is a real sender. `WHATSAPP_PROVIDER=meta` (the official WhatsApp
Cloud API) is now implemented in `backend/src/services/whatsapp.js`.

The bill is sent as a **template message**. WhatsApp only allows free-form
messages within 24 hours of the customer's last message to us; a customer who has
never messaged us can only receive a pre-approved template. So the bill image goes
in the template's header and the shop name and total fill its body.

"sent" means Meta **accepted** the message. It does not mean delivered or read
(that needs the status webhook, not built).

## Premium: who gets automatic sending

Automatic sending costs money per bill, so it is a per-shop switch, off by
default (`shops.auto_whatsapp`).

| Plan | What happens at the end of a bill | Cost |
|---|---|---|
| Free (default) | The server sends nothing. The app opens the owner's **own** WhatsApp on the customer's chat with the bill attached; one tap on Send. | None |
| Premium | The server sends the bill through the WhatsApp API from the brand number. | Per message, paid by us |

A free shop's bill never reaches the paid sender, even when
`WHATSAPP_PROVIDER` is set. The owner cannot change the switch (their own shop-edit
route ignores it); only the founder can, with the admin token:

```
curl -X PATCH https://<server>/api/admin/shops/<shop_id> \
     -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
     -d '{"auto_whatsapp": true}'
```
`true` or `false` only. Use `GET /api/admin/shops` to see which shops are on.

If a premium shop's send fails (template not approved, no balance, network), the
sale is still saved, the bill is marked failed, and the app shows the manual
share button, so a billing day is never blocked by WhatsApp.

## What the team has to do (the code cannot)

1. **Meta Business account** at business.facebook.com, then **Business verification**
   (Security centre). Meta asks for legal-entity proof (for example Udyam/GST
   registration, a utility bill, incorporation papers). Check Meta's current list.
   This is the longest wait (days to weeks). Start it first.
2. **A phone number for the bills** that is not already registered on WhatsApp or
   WhatsApp Business (a new SIM is simplest). This is the number customers see.
3. **WhatsApp Business Account + app** in developers.facebook.com, add the number,
   and get its **Phone number ID**.
4. **Display name** approval (use "Vyas Voice" or the brand customers should see).
5. **Permanent token**: Business settings, Users, System users, add a system user,
   give it the WhatsApp app, generate a token with `whatsapp_business_messaging`
   and `whatsapp_business_management`. A normal user token expires in hours.
6. **Submit the template** below, category **Utility**, and wait for approval.
7. **Payment method** on the WhatsApp Business Account (Meta bills per message).
   Check Meta's current India rate card; `PRODUCTION_ROADMAP.md` estimates
   about 0.30 to 0.80 rupee per bill with a provider's markup.

You can try the sending code before verification with Meta's free test number,
which can message up to five numbers you add as recipients. Check Meta's current
docs for what the test number allows.

## Template to submit

Name: `bill_receipt`  |  Category: **Utility**  |  Language: Hindi (`hi`)

Header: **Image** (sample: any bill image)

Body:
```
{{1}} se aapka bill. Kul rakam: ₹{{2}}. Bill upar image mein hai, QR scan karke bhugtan kar sakte hain. Dhanyavaad!
```
Samples: `{{1}}` = Pankhudi Saree Center, `{{2}}` = 1250

If you also want English, submit the same template as `en` and set
`META_WA_LANG` to match whichever one you use. The name and language code must
match exactly what Meta approved.

Keep the template plain and about the bill. Wording that reads like an offer gets
reclassified as Marketing, which costs more per message.

## Turning it on (Render environment)

```
WHATSAPP_PROVIDER=meta
META_WA_TOKEN=<system user token>
META_WA_PHONE_ID=<phone number id>
META_WA_TEMPLATE=bill_receipt
META_WA_LANG=hi
PUBLIC_BASE_URL=https://<your render service>.onrender.com
```
`PUBLIC_BASE_URL` must be https and public: Meta fetches the bill image from
`<PUBLIC_BASE_URL>/bills/<file>.png`. The server logs a warning at start-up if
any of these are missing.

Keep the token out of chat, commits and screenshots.

**Rollback:** clear `WHATSAPP_PROVIDER`. Sending goes back to simulated and the app
uses the manual share sheet again. No redeploy of the app is needed.

## Consent

Business-initiated messages need the customer's opt-in. The shopkeeper asking
"bill WhatsApp par bhej dun?" and taking the number is that opt-in in practice.
Say so on the landing page and privacy policy, and keep a note of it.

## Known limits

- All bills come from one number (the brand's), with the shop name in the text.
  Bills from each shop's own number need one WhatsApp Business Account per shop.
- No delivery or read receipts yet.
- A failed send never undoes the sale; it is marked failed and the shopkeeper can
  share the bill by hand.
- Do not use unofficial WhatsApp libraries that link a personal number by QR code:
  they break WhatsApp's terms and numbers get banned.
