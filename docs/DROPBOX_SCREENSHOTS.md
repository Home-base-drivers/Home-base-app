# Automatic screenshots through Dropbox

The usual way for drivers to track earnings, gas and miles. The lesson for drivers is `dist/tracking.html`,
linked from the card on Earnings; the card and the lesson show the same steps from `homebase-dropbox.js`.

An option each driver turns on. The phone copies its screenshots into one folder in the driver's own
Dropbox, Dropbox tells Home Base something changed, Claude reads the new pictures on the server, and
the app adds them to the driver's records when it opens. The rules are the ones for pictures added by
hand (`docs/DRIVING_SCREENSHOTS.md`). **Only pictures the rules are sure about are saved by themselves.**
A hard-to-read number, a missing time or a total that does not fit waits for the driver to check and
Save. A driver can switch on "Show me every picture before saving".

    phone -> Dropbox: Apps/<app name>/ -> signed notice -> dropbox function -> Claude -> dropbox_shots
          -> Earnings: "Saved: $186.42 in earnings, 1 gas fill-up. 1 picture to check."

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

## Which drivers need what
| | Home Base reads the pictures (built, the default) | The driver's own Claude or other AI reads them |
|---|---|---|
| Driver needs | Home Base account, free Dropbox, one phone setup | Their own Claude plan, its Dropbox connection, Full Dropbox read access for it |
| Driver pays | $0 on Free (2 pictures a day), Plus and Pro for more | Their own Claude plan |
| Pictures it can see | One folder, screenshots only | Whatever they let it see, Camera Uploads (all photos) included |
| Files into Home Base | Yes, clear ones by themselves, unclear ones after the driver taps Save | No way in yet: Home Base has no connection for a driver's own AI |

ArcHive is where people connect their own AI, so it could be the way in for those drivers later. It and
Home Base keep separate databases and sign-ins, so that is its own project and nothing here depends on it.

## Why screenshots only
The phone copies its Screenshots album, never the camera roll. For gas and miles the driver opens the
photo they took and takes a screenshot of it. That keeps other photos on the phone, avoids iPhone HEIC
files (Dropbox makes no picture the reader can use from those), and the screenshot carries its own time.

## Parts
| Part | File |
|---|---|
| Card on Earnings and phone setup steps | `dist/homebase-dropbox.js` |
| Save what is clear; check list for the rest | `fileSure` and `reviewRead` in `dist/homebase-shots.js` |
| Page Dropbox returns the driver to | `dist/dropbox.html` |
| Sign-in return, notices, app requests | `supabase/functions/dropbox/handler.mjs` |
| Reading a folder | `supabase/functions/dropbox/sync.mjs` |
| App requests are forwarded by | `dispatch`, operation `dropbox` |
| Miles log on Earnings | `dist/homebase-miles.js` |
| Miles log on the server | `supabase/functions/dispatch/miles.mjs`, operation `miles` (free) |
| Lesson for drivers | `dist/tracking.html` |
| Tables | migrations `20261228040000_dropbox_screenshots.sql`, `20261229070000_odometer_readings.sql` |

## Turning it on (owners)
Until both secrets are set the function answers `configured:false` and drivers see nothing.
1. Dropbox App Console > Create app > Scoped access > **App folder** > a name (it becomes the folder
   name drivers see, `Apps/<name>`).
2. Permissions: tick `files.metadata.read` and `files.content.read` only, then Submit.
3. Settings: add the redirect URI `https://nixihmurdtfcbffgvpij.supabase.co/functions/v1/dropbox`.
4. Apply both migrations, deploy `dropbox` with **verify_jwt off**, and redeploy `dispatch`.
5. Supabase secrets: `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, `DROPBOX_FOLDER_NAME` (the app name).
6. Dropbox > Webhooks: add the same address. It must turn to Enabled, which proves step 4 and 5.
7. An owner connects first and tries a day of screenshots: earnings, a gas receipt and two odometer readings.
   Optional: once the iPhone shortcut works, share it (Shortcuts > Share > Copy iCloud Link) and save the
   link as `DROPBOX_IPHONE_SHORTCUT`. Drivers then add it in one tap instead of building it.
8. Dropbox > Settings > **Enable additional users**. Until then only the owner's own Dropbox can
   connect. Dropbox allows 500 drivers while in development and wants a production review soon after
   the 50th (two weeks, then new connections stop until it is approved).

Changing the app secret makes every driver connect again.

## Not proven yet
The phone steps were written from Apple's and the apps' own pages, not tried on a phone. On iPhone the
step that saves into Dropbox has been greyed out for some people in the past; try it on a real iPhone
before telling drivers. The card and the miles log have not been seen on a phone either. A driver can always drop pictures into the folder any other way.
