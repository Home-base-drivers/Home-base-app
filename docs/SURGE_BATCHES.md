# Adding a batch of surge readings

A new batch of Uber map and Empower alert screenshots reaches the demand map without an
app release. The app reads one small public file while it is open (at start, when it comes
back to the front, and every two minutes) and merges what is new.

1. Type the readings into a text file, one line per screenshot, New York time. The format
   is at the top of `scripts/surge-batch.mjs`. Put `~` before a time that was inferred.
   Only the app, place, time and amount go in. No riders, addresses, trips, miles or earnings.
2. Get the current file and add the batch:

   ```
   gh api "repos/Home-base-drivers/Home-base-app/contents/surge-readings.json?ref=surge-readings" -H "Accept: application/vnd.github.raw" > surge-readings.json
   node scripts/surge-batch.mjs batch.txt --shared surge-readings.json
   ```

   Readings the map already holds are skipped: same app, amount and place at the same
   minute (within 20 minutes when either time was inferred). A place the map does not know
   stops the script; add its point to `config/surge-places.json`.
3. Commit the file to the `surge-readings` branch. That branch holds only this file, no
   workflow runs on it, and nothing else writes there. It is append-only like the history.

At the next app release, the same rows can move into `SURGE_READINGS` in
`dist/homebase-demand-history.js` (`node scripts/surge-batch.mjs batch.txt --bundle`). Row ids
match, so a reading in both places counts once. Then run `npm run history:manifest`.

## What the map says about a reading

| Age | Shown as |
| --- | --- |
| Up to 1 hour | Live: purple zone, `+$24 · 14 min ago` |
| 1 to 3 hours | Recent: label only, no purple |
| Older | Usual: green to red by day and hour, `~$11 usual`, only where 2+ dates agree |

Nights run to 4 AM, so 1 AM Saturday counts as Friday night. Friday and Saturday nights stand
for each other from 9 PM; Sunday to Thursday nights do too. Uber dollars per active hour are
kept apart from per-trip surge and only count as activity. Strength fades with the age of a
reading, counted from the newest reading, with 30 days of waiting allowed between batches.
