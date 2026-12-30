# Vyas Voice

Voice billing for Indian shops. The shopkeeper says the items and the customer's
number, and the app makes a bill with a UPI payment QR, ready to send on WhatsApp.

The app works in Hindi and English, on Android.

**New here?** Follow [Set up the project](#set-up-the-project),
[Try the app](#try-the-app) and [Contribute](#contribute), in that order.

## What it does

- **Voice billing:** add, correct or remove items by speaking.
- **Bills:** a bill image with a UPI QR code, shared on WhatsApp.
- **Products:** prices, stock and low-stock alerts.
- **Customers:** purchase history and credit (udhaar) for each phone number.
- **Reports:** daily sales, estimated profit and best sellers.
- **Voice Lock (optional):** only the shop owner's voice can add items to a bill.

## How it works

```
Phone (mobile-app)  -->  Server (backend)  -->  Speech to text (Sarvam)
                                           -->  Understands the sentence (Gemini)
                                           -->  Saves the sale and makes the bill
```

| Folder | What it contains | Work here to change |
|---|---|---|
| `mobile-app/` | Android app (React Native, Expo SDK 54) | Screens, buttons, app text |
| `backend/` | API server (Node.js, Express, PostgreSQL) | Billing, prices, stock, reports |
| `voice-service/` | Voice Lock service (Python, FastAPI) | Speaker checking (optional) |
| `landing/` | Website | The public web page |
| `docs/` | Team guides | |

## Set up the project

The commands are for Windows PowerShell. On macOS or Linux, use `cp` instead of
`Copy-Item`, and `export NAME=value` instead of `$env:NAME="value"`.

### 1. Install the tools

- [Git](https://git-scm.com/downloads)
- [Node.js](https://nodejs.org) 22 or newer
- **Expo Go** on an Android phone, from the Play Store

You don't need PostgreSQL, Python or Android Studio to start.

### 2. Get the code

If you are not a member of the team, click **Fork** on GitHub first and use the address
of your fork below.

```powershell
git clone https://github.com/Quadrelix/quadrelix-voice.git
cd quadrelix-voice
```

### 3. Start the backend

Open a PowerShell window in the `quadrelix-voice` folder.

```powershell
cd backend
npm ci
Copy-Item .env.example .env
npm start
```

Keep this window open. Next time, you only need `cd backend` and `npm start`.

**Check it:** open <http://localhost:3000/health> in a browser. You should see `"ok":true`.

**To use your voice,** you also need a free key from [Sarvam](https://www.sarvam.ai).
Add your keys to `backend/.env`, then stop the backend with Ctrl+C and start it again.

| Key | Needed for |
|---|---|
| `SARVAM_API_KEY` | Turning speech into text. The mic does not work without it. |
| `GEMINI_API_KEY` | Better understanding of sentences and corrections. Optional. |

### 4. Create a test shop

Open a second PowerShell window and run:

```powershell
$shop = Invoke-RestMethod http://localhost:3000/api/admin/shops -Method Post -Headers @{Authorization="Bearer dev-admin"} -ContentType "application/json" -Body '{"shop_name":"Test Shop"}'
$shop.shop.shop_code
```

This prints a 6-character **shop code**. You need it to log in.

### 5. Start the app

Connect the phone and the laptop to the same Wi-Fi. Run `ipconfig` and note the Wi-Fi
**IPv4 Address**.

Open a third PowerShell window in the `quadrelix-voice` folder. Replace `192.168.1.5`
with your address:

```powershell
cd mobile-app
npm ci
$env:EXPO_PUBLIC_API_URL="http://192.168.1.5:3000"
npx expo start --go --clear
```

Scan the QR code with Expo Go.

> **Important:** set `EXPO_PUBLIC_API_URL` every time you open a new window. Without it,
> the app uses the live server with real shop data.

## Try the app

1. **Log in** with your shop code, any shop name, and a 10-digit mobile number that
   starts with 6, 7, 8 or 9.
2. **Add a product:** open Products, tap Add Product, and enter a name, price and stock.
3. **Make a bill:** tap the mic and say "2 soaps 10 rupees".
4. **Say the customer's number:** "number 98765 43210".
5. **Send it:** after the countdown, the bill is ready to share on WhatsApp.
6. **See the results** in Customers and Reports.

To change the language, tap the round button at the top right of Home.

**No Sarvam key?** Test billing with text instead, in the window from step 4:

```powershell
$headers = @{"X-Shop-Code"=$shop.shop.shop_code}
Invoke-RestMethod http://localhost:3000/api/utterance -Method Post -Headers $headers -ContentType "application/json" -Body '{"text":"2 soap 10 rupees"}'
```

## Common problems

| Problem | What to do |
|---|---|
| The phone can't connect | Open `http://<your-ip>:3000/health` in the phone's browser. If it doesn't load, use the same Wi-Fi on both devices and allow Node.js in Windows Firewall. Some college and office networks block this; use a mobile hotspot. |
| "Code not found" | The app is using another server, or the shop doesn't exist there. Set `EXPO_PUBLIC_API_URL`, restart Expo, and use the code from step 4. |
| It stopped working after changing Wi-Fi | Your IP address changed. Run `ipconfig` and set the new address. |
| Expo Go says the project is not compatible | Install the Expo Go version for SDK 54 from [expo.dev/go](https://expo.dev/go). |
| The mic records, but no item is added | Add `SARVAM_API_KEY` to `backend/.env` and restart the backend. |
| You want to start with empty data | Stop the backend, delete `backend/dev-db.json`, and start it again. |

## Contribute

### 1. Choose something to work on

Look at the [open issues](https://github.com/Quadrelix/quadrelix-voice/issues). Comment on
the one you want so nobody else starts it. If you found a new problem, open an issue first.

### 2. Create a branch

Always start from the latest `main`:

```powershell
git switch main
git pull
git switch -c fix/short-name
```

Start the name with `fix/` for a bug, `feat/` for a feature, or `docs/` for documentation.

### 3. Make the change and test it

- Make one change per branch.
- App text goes in `mobile-app/i18n/strings/`, in both Hindi and English.
- For a bug in the backend, add a test in `backend/test/`.

Run the checks for the part you changed, from the `quadrelix-voice` folder:

```powershell
cd backend
npm test
```

```powershell
cd mobile-app
node scripts/check-i18n.js
```

If you changed the app, also try it on a phone in both languages.

### 4. Push it and open a pull request

Run `git status` first and add only the files you meant to change.

```powershell
git add path/to/changed-file
git commit -m "Short description of the change"
git push -u origin fix/short-name
```

On GitHub, open a pull request into `main`. Include:

- what you changed and why
- `Fixes #123`, with your issue number
- how you tested it, with a screenshot if a screen changed

Wait for the checks to pass and for a teammate to review it.

### Rules

- **Never commit** `.env` files, API keys, shop codes or customer data.
- **Test only with your own test shop,** never a real one.
- **Ask before adding a package to the app.** Some packages need a new APK.
- **Take care when merging.** App changes in `main` are sent to users' phones automatically.

## Backend API

Every shop request needs the shop code in the `X-Shop-Code` header, as in the text
example above. The routes are in `backend/src/routes/`, and all settings are explained in
`backend/.env.example`.

## More guides

- [Voice Lock service](voice-service/README.md)
- [Automatic WhatsApp bills](docs/WHATSAPP_AUTOMATIC.md)
- [Android builds](docs/ANDROID_DISTRIBUTION.md)
