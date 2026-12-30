# StoreFlow Gmail mail relay (free-tier option)

A dedicated authorized Gmail account sends StoreFlow's registration and recovery OTPs through Google's Apps Script MailApp service over HTTPS. The relay does not read the Gmail inbox and is not a general-purpose mail endpoint. It accepts only signed requests for the two fixed templates, rejects stale requests and replays, and has conservative limits (90 deliveries per UTC day and eight per recipient per UTC day, plus Google's per-account quota).

## Set up the sender

1. Sign into your dedicated Gmail account at https://script.google.com/. Ensure you are authorized to use the account and its Apps Script service. Create a new **standalone** project named StoreFlow Mailer.
2. Replace the project's Code.gs with the complete Code.gs from this directory. The project uses only MailApp, the effective account email, script properties, utilities and locks. In Project Settings, optionally enable viewing appsscript.json and replace it with the bundled manifest to make the two OAuth scopes explicit.
3. In Project Settings → Script Properties, add these two entries:
   - MAIL_FROM: the exact dedicated Gmail address currently signed in.
   - MAIL_SCRIPT_SECRET: a random 64-hex-character secret (32 random bytes). Keep the secret private; the same value must be entered in Render. Use a secure password generator. Never put it in the source, email, screenshots or chat.
4. Deploy → New deployment → Web app. Choose **Execute as: Me** (dedicated Gmail owner) and **Who has access: Anyone** if this option is permitted for your account. HTTPS access without Google sign-in is needed for the Render server. The relay itself authenticates all POST requests using HMAC; its GET endpoint does not send mail. If the account administrator does not permit the setting, stop and choose an approved alternative instead of bypassing restrictions.
5. Review the OAuth permissions and authorize the script only if they match this project. It must send email and confirm the sender's account email, not read the mailbox. Copy the deployed Web app URL ending in /exec. Do not use the /dev test URL.
6. In the Render Blueprint setup, privately enter:
   - MAIL_SCRIPT_URL: the Web app URL ending in /exec.
   - MAIL_SCRIPT_SECRET: same random secret from Script Properties.
   - MAIL_FROM: exact sender Gmail address.
   - MAIL_MODE defaults to google-script via the Blueprint.
   The DB_URL, DB_USER and DB_PASSWORD must be the new StoreFlow database settings.
7. Check the free plan before applying the Blueprint. After deploying, register a synthetic test account with an email address you control to verify delivery and password recovery. Do not use genuine customer data until the live system passes its checks. If email delivery fails, inspect the Apps Script deployment status and the Render application logs without publishing any secrets or OTPs.

Google's MailApp consumer-account quota is currently 100 recipients/day and can change. StoreFlow's relay deliberately limits its own usage to 90/day. A successful local mock test is not evidence that a particular Google account, deployment or recipient was configured.

Reference: https://developers.google.com/apps-script/guides/web
Reference: https://developers.google.com/apps-script/guides/services/quotas
Reference: https://developers.google.com/apps-script/reference/mail/mail-app
