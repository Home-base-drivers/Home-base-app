# Automatic screenshots through Dropbox

An option each driver turns on. The phone copies its screenshots into one folder in the driver's own
Dropbox, Dropbox tells Home Base something changed, Claude reads the new pictures on the server, and
the app shows a list to check. **Nothing is filed until the driver taps Save**, on the same list and
with the same rules as pictures added by hand (`docs/DRIVING_SCREENSHOTS.md`).

    phone -> Dropbox: Apps/<app name>/ -> signed notice -> dropbox function -> Claude -> dropbox_shots
          -> Earnings: "12 pictures read and ready to check" -> Save

## Privacy
- The Dropbox app is an **App folder** app with only `files.metadata.read` and `files.content.read`.
  Home Base cannot see any other file, Dropbox's own "Camera Uploads" folder included, and cannot
  change or delete anything. Never switch it to Full Dropbox.
- Each driver connects their own Dropbox. One Dropbox can belong to one Home Base account.
- Pictures are never stored here. `dropbox_shots` keeps the driving numbers until the driver saves or
  clears them, then only a fingerprint. A picture that is not about driving keeps no reading at all.
- The Dropbox token is encrypted (AES-GCM, key derived from the app secret, bound to the driver) and
  no client role can read it. Disconnecting revokes it at Dropbox and erases the rows.

## Cost
Each picture is one claim in the same usage ledger as a picture added by hand (one message, one
screenshot reading), about 1 to 1.5 cents, so the plan limits cap it: Free 2 a day, Plus 10, Pro 100,
and never more than the plan's monthly messages. Reading stops for the day while a driver still has 15
messages left (4 on Free), so it cannot use up their questions. The same picture is read once.
Dropbox costs nothing on either side; a free account holds 2 GB.

## Parts
| Part | File |
|---|---|
| Card on Earnings and phone setup steps | `dist/homebase-dropbox.js` |
| Check list and Save (shared) | `reviewRead` in `dist/homebase-shots.js` |
| Page Dropbox returns the driver to | `dist/dropbox.html` |
| Sign-in return, notices, app requests | `supabase/functions/dropbox/handler.mjs` |
| Reading a folder | `supabase/functions/dropbox/sync.mjs` |
| App requests are forwarded by | `dispatch`, operation `dropbox` |
| Tables | migration `20261228040000_dropbox_screenshots.sql` |

## Turning it on (owners)
Until both secrets are set the function answers `configured:false` and drivers see nothing.
1. Dropbox App Console > Create app > Scoped access > **App folder** > a name (it becomes the folder
   name drivers see, `Apps/<name>`).
2. Permissions: tick `files.metadata.read` and `files.content.read` only, then Submit.
3. Settings: add the redirect URI `https://nixihmurdtfcbffgvpij.supabase.co/functions/v1/dropbox`.
4. Apply the migration, deploy `dropbox` with **verify_jwt off**, and redeploy `dispatch`.
5. Supabase secrets: `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, `DROPBOX_FOLDER_NAME` (the app name).
6. Dropbox > Webhooks: add the same address. It must turn to Enabled, which proves step 4 and 5.
7. An owner connects first and tries a day of screenshots.
8. Dropbox > Settings > **Enable additional users**. Until then only the owner's own Dropbox can
   connect. Dropbox allows 500 drivers while in development and wants a production review soon after
   the 50th (two weeks, then new connections stop until it is approved).

Changing the app secret makes every driver connect again.

## Not proven yet
The phone steps were written from Apple's and the apps' own pages, not tried on a phone. On iPhone the
step that saves into Dropbox has been greyed out for some people in the past; try it on a real iPhone
before telling drivers. A driver can always drop pictures into the folder any other way.
