# Push notifications: credentials setup (Android and iOS)

How to set up, check, or move the accounts and keys that push notifications depend on. The code is
already written. This guide covers only the parts that live outside the repo: expo.dev, Firebase,
Apple, and the backend's environment.

Related: `docs/backend-push-notifications.md` (backend implementation spec),
`src/services/push.ts` and `src/hooks/use-push-notifications.ts` (app code).

---

## How the pieces fit

```
App (expo-notifications) ──token──▶ GuardGo backend ──push──▶ Expo push service ──▶ FCM (Android) ──▶ phone
                                    (stores tokens)            (holds FCM + APNs keys) └▶ APNs (iOS)  ──▶ phone
```

- The app gets an **Expo push token** after sign-in and sends it to `POST /api/push-tokens`.
- The backend sends to `https://exp.host/--/api/v2/push/send`. It holds **no Firebase or Apple
  keys**; those are uploaded to the Expo project.
- **Android** needs a Firebase project: `google-services.json` inside the app, and an FCM V1 key
  uploaded to Expo.
- **iOS** needs an Apple push key (APNs), uploaded to Expo. No Firebase is needed for iOS.

## Current values

| Item | Value |
|---|---|
| App ID (Android package / iOS bundle ID) | `com.guardgo.app` |
| Expo organization (owner) | `liaqatali9136s-team` |
| Expo project | `guardgo-mobile` (`app.json` → `extra.eas.projectId`) |
| Firebase project | `guardgo-1e450` |
| Android channels (must match the backend) | `job-updates-v1` (high), `general-v1` (default) |

## Secrets: what goes where

| File / value | Secret? | Where it lives |
|---|---|---|
| `google-services.json` | No (public identifiers) | Repo root, committed, referenced from `app.json` |
| EAS project ID | No | `app.json` |
| Firebase **service-account key** (`*-firebase-adminsdk-*.json`) | **Yes** | Uploaded to Expo only. Never in git (`.gitignore` blocks `*firebase-adminsdk*.json`), never in chat |
| Apple push key (`.p8`) | **Yes** | Stored by Expo (EAS creates it). A downloaded copy goes in a password manager |
| `EXPO_ACCESS_TOKEN` | **Yes** | Backend env file / secret manager only |

> **The app ID is permanent once published.** `com.guardgo.app` is tied to the Play Store and App
> Store listings, the Firebase Android app, and the Expo credentials. Changing it means a new app
> everywhere and a reinstall for every user.

---

## 1. Expo (expo.dev)

### 1.1 Account and organization
1. Sign up at <https://expo.dev> (free).
2. Use an **organization** as the project owner, not a personal account. The project can then be
   shared or handed over by changing team members, and the project ID stays the same. The current
   owner is `liaqatali9136s-team`; it can be renamed in the organization settings.

### 1.2 Link the app to an Expo project
Only needed for a fresh setup. `app.json` already has the project ID.

```bash
npx eas-cli@latest login
npx eas-cli@latest init        # choose the organization; answer "yes" to create the project
```

`eas init` writes `extra.eas.projectId` and `owner` into `app.json`.

> **Check the diff after `eas init`.** It saves the *resolved* config, which can add extra keys
> such as `android.permissions` or `extra.router`. An explicit `android.permissions` list
> **removes Expo's default permissions**. Remove anything you didn't intend; keep only
> `extra.eas.projectId` and `owner`.

`eas.json` must exist for `eas credentials` and `eas build`. The repo has a minimal one.

### 1.3 Access token for the backend (recommended before production)
Without it, anyone who learns a user's push token could send that phone a notification.
1. expo.dev → switch to the organization → **Settings → Access tokens**. Create a **robot** token
   if offered, named e.g. `guardgo-backend-push`. Copy it now; it's shown only once.
2. Add it to the backend env (next to the `PUSHER_*` keys) and restart the backend:
   ```dotenv
   EXPO_PUSH_ENABLED='true'
   EXPO_ACCESS_TOKEN='paste-token-here'
   ```
3. **Only after that**, turn on **Enhanced Security for Push Notifications** in the project
   settings on expo.dev. Reversing the order makes every push fail with `UNAUTHORIZED`.

During development both can be left out. With `EXPO_ACCESS_TOKEN` empty, pushes work without
the header.

---

## 2. Android (Firebase + Expo)

### 2.1 Create the Firebase project
1. <https://console.firebase.google.com> → **Create a project**, e.g. `guardgo`. **Turn Google
   Analytics off**; push doesn't need it.
2. To reuse an existing project instead, skip to 2.2.

### 2.2 Register the Android app → `google-services.json`
1. Project overview → **Add app** → **Android**.
2. **Package name: `com.guardgo.app`**, exactly. If it doesn't match, the app builds fine but never
   receives a push, and nothing reports an error.
3. Leave the SHA-1 field empty; push doesn't need it. Click **Register app** → **Download
   `google-services.json`**, then skip the "Add Firebase SDK" steps.
4. Put the file in the repo root: `./google-services.json`. `app.json` already points to it:
   ```json
   "android": { "package": "com.guardgo.app", "googleServicesFile": "./google-services.json" }
   ```
5. Check it's for the right app:
   ```bash
   node -e "const g=require('./google-services.json');console.log(g.project_info.project_id, g.client.map(c=>c.client_info.android_client_info.package_name))"
   ```

### 2.3 Create the FCM V1 service-account key (secret)
1. Firebase → ⚙ **Project settings → Service accounts** → **Generate new private key** →
   **Generate key**. A JSON file containing `"type": "service_account"` and a `private_key`
   downloads.
2. Firebase can't show the same key again; you can only generate a new one. Keep the file
   outside the project folder (a password manager or a private folder).
3. Optional hardening: in <https://console.cloud.google.com/iam-admin/iam> (same project), edit
   the `firebase-adminsdk-…` service account and give it only **Firebase Cloud Messaging API
   Admin**.

### 2.4 Upload the key to Expo
**CLI (recommended):**
```bash
npx eas-cli@latest credentials -p android
```
1. Build profile: `production`.
2. **Google Service Account** → **Manage your Google Service Account Key for Push Notifications
   (FCM V1)**.
3. Choose **Set up / Upload a new service account key**. *Not* "Select an existing…", which only
   lists keys already uploaded and is empty the first time.
4. Enter the path to the secret JSON. You can drag the file into the terminal.
5. Success looks like: `Google Service Account Key assigned to com.guardgo.app for FCM V1`.

**Dashboard alternative:** expo.dev → project → **Credentials → Android → `com.guardgo.app` →
FCM V1 service account key**. The dashboard wizard may ask for an **Android upload keystore**
first. **Don't upload the release keystore.** It's only for building in Expo's cloud, which we
don't do for Android (`plugins/with-release-signing` signs locally). Skip that step, or use the
CLI instead.

"FCM Legacy: none assigned" can be ignored; Google has shut that API down.

After uploading, delete the local copy of the secret key, as long as you've stored it safely.

### 2.5 Rebuild the Android app
`google-services.json`, the package name and the notification icon are native config. Changing
any of them needs a fresh native project:
```bash
npx expo prebuild --clean --platform android
npm run android
```
`npm run android` alone does **not** regenerate an existing `android/` folder. On Windows, if
`--clean` fails with "Filename too long", delete `android/` in Explorer and run `prebuild` without
`--clean`.

Expo Go can't receive pushes; use the development build.

---

## 3. iOS (Apple + Expo)

The app and backend code already cover iOS. What's needed is the Apple setup and an iOS build.

### 3.1 Apple Developer account
Paid membership ($99 a year) at <https://developer.apple.com>, required for iOS push. An
*Organization* account needs a D-U-N-S number and takes longer to approve.

### 3.2 Push key (APNs)
```bash
npx eas-cli@latest credentials -p ios
```
Choose **Push Notifications** → **set up a push key**, and sign in with the Apple ID. EAS creates
the key in Apple's portal and stores it in the Expo project. One key covers every app on the Apple
team, and it doesn't expire.

Alternative: create the key yourself in the Apple Developer portal (**Keys → +**, tick **Apple
Push Notifications service**), download the `.p8` (once only), and upload it through
`eas credentials`. Keep the `.p8`, its **Key ID** and your **Team ID** in a password manager.

No Firebase iOS app or `GoogleService-Info.plist` is needed: Expo sends to APNs directly.

### 3.3 Build
Building for iOS locally needs a Mac with Xcode, so from Windows use **EAS Build**. EAS registers
the bundle ID `com.guardgo.app` and creates the certificates and profiles.
- **Your own iPhone (internal):** register the device, then build with an internal-distribution
  profile (add `"preview": { "distribution": "internal" }` to `eas.json`):
  ```bash
  npx eas-cli@latest device:create
  npx eas-cli@latest build -p ios --profile preview
  ```
- **TestFlight / App Store:**
  ```bash
  npx eas-cli@latest build -p ios --profile production
  npx eas-cli@latest submit -p ios
  ```

**For TestFlight and App Store builds**, set the plugin's `mode` to `production` in `app.json`.
The default is `development`, and Apple doesn't deliver pushes to a release build marked
development:
```json
["expo-notifications", { "icon": "./assets/images/notification-icon.png", "color": "#2563EB",
  "defaultChannel": "general-v1", "mode": "production" }]
```

Test on a **real iPhone**; the simulator can't receive pushes without a Mac.

> **iOS blocks plain `http`.** iOS refuses plain-`http` requests by default. If the API URL is
> `http://…` (Android allows it through `usesCleartextTraffic`), the iOS app can't reach the
> server at all. Use an `https` API URL for iOS.

---

## 4. Verify

1. Open the app on a real device, sign in, and allow notifications. Metro (development builds)
   should show:
   ```
   [push] token ExponentPushToken[…]
   [push] registered with the server
   ```
2. **Test without the backend:** <https://expo.dev/notifications>. Paste the token, set Android
   channel `general-v1`, data `{"v":"1","notification_id":"test"}`, and send with the app closed.
3. **End to end:** close the app, then trigger a real notification from another account (for
   example an offer to the guard). It should appear in the tray; tapping it opens the job or
   request.
4. **Accounts:** each token belongs to exactly one user:
   ```js
   db.push_tokens.find({ token: "ExponentPushToken[…]" })   // expect one row, the signed-in user
   ```

---

## 5. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Default FirebaseApp is not initialized in this process com.anonymous…` | The phone runs an old native build (old package, no `google-services.json`) | `npx expo prebuild --clean --platform android`, rebuild, uninstall the old app |
| `No EAS project id in app.json` (dev warning) | `extra.eas.projectId` missing | `npx eas-cli@latest init` |
| `eas.json could not be found` | No `eas.json` | Add a minimal one: `{ "build": { "production": {} } }` |
| `[push] registration failed` with 404 | The server the app points to has no push endpoints | Deploy the backend push changes / check the server URL (IP Config) |
| `[push] registration failed` with 403 | The user's status isn't `ACTIVE` (push routes require it) | Activate the account |
| One phone gets another account's alerts | The phone's token is still stored under the previous account | Sign in again and confirm `registered with the server`; check the token's row in `push_tokens` |
| Push accepted but never shown on Android | `channelId` not on the phone, or a package mismatch in Firebase | Channels must be `job-updates-v1` / `general-v1`; Firebase package must be `com.guardgo.app` |
| Backend log `UNAUTHORIZED` | Enhanced security on, `EXPO_ACCESS_TOKEN` missing or wrong | Set the token in the backend env and restart |
| Backend log `InvalidCredentials` / `MismatchSenderId` | Wrong FCM key (Android) or push key (iOS) on Expo | Upload the key from the **same** Firebase project as `google-services.json` / redo `eas credentials -p ios` |
| Backend log `DeviceNotRegistered` | App uninstalled or token revoked | Nothing to do: the backend deletes the token automatically |
| `expo-doctor` fails to parse JSON | A config plugin printing to stdout | Config plugins must log to stderr (see `plugins/with-brand-assets.js`) |

---

## 6. Handing over to production / a new owner

- **Expo:** transfer the project to the company's organization, or add their account to the
  existing one. The project ID doesn't change, so existing tokens and builds keep working. Creating
  a *new* project means a new project ID, a new app release, and every user re-registering.
- **Firebase:** add the company's Google account as **Owner** of the existing project, then remove
  yourself. Nothing in the app changes. A *new* Firebase project means a new
  `google-services.json`, a new FCM key upload, and a new app release.
- **Apple:** the push key belongs to the Apple team that publishes the app. If the company
  publishes under its own Apple account, generate the key there (`eas credentials -p ios`).
- **Backend:** set `EXPO_ACCESS_TOKEN` and turn on Enhanced Push Security (section 1.3).
- **Separate dev and production Firebase projects** (optional, later): keeps test pushes away from
  real users. It needs `app.config` to choose `google-services.json` per build.
