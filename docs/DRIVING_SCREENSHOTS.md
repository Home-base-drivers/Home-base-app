# Driving screenshots in the app

A driver picks up to 80 pictures under **Earnings > Add driving screenshots** (or several at once in
the Home Base AI chat, or one with a message like "log this").

1. **Read.** The phone shrinks each picture and sends it to `dispatch` as
   `{operation:'agent', task:'read-screenshot'}`. `screenshots.mjs` reads it with the vision model and
   returns only driving numbers: never rider names, addresses or card digits. The picture is not stored.
   Each read is one claim in the usage ledger (one message, one screenshot). When the day's readings are
   used up, the phone's own free reader takes over where it can.
2. **Plan.** `dist/homebase-shots.js` (`planBatch`, pure and tested) compares the readings with the
   driver's own saved records and decides what is new, already saved, or needs the driver to look.
3. **Check and save.** Nothing is filed until the driver taps Save. Records are loaded again right
   before saving, in case another phone added something.

## Rules
- Records only grow. A saved earnings row is never changed or removed. A higher day total adds the
  difference as its own row; a lower one is an earlier picture and changes nothing.
- Same app, same minute and same pay (or same length and miles) is the same trip.
- A day is counted once. Trips on a day that already has a total are kept as trip detail only.
- Uber's day runs 4 AM to 4 AM and its week starts Monday 4 AM. Empower uses calendar days.
- A week total is filed only after the week ends, and only for what its days do not already hold.
- An odometer photo within 30 minutes of a gas fill-up fills that fill-up's empty odometer. Any other
  one is kept on its own in `odometer_readings` (90 minutes, and nothing on its own, until that table is live).
- Miles driven are the last odometer reading of a working day less the first. A day runs 4 AM to 4 AM.
  One reading gives no miles, and nothing is estimated. A number lower than an earlier one, or more than
  1,200 miles a day above it, is put to the driver.
- A fill-up needs a receipt or the driver's own word. Two receipts with the same total and day but
  different gallons are two fill-ups.
- Times come from the picture file itself. If the file has none, the driver confirms the time first.

## Cost
About 1 to 1.5 cents a picture, so roughly $0.40 for 32 and $1 for 75. The monthly message limit caps it.

# Answers from the driver's own records

`records.mjs` gives Home Base AI a `my_records` lookup (earnings, trips, gas, miles, surge; by day, week, month,
weekday, hour, app or place). Rows are read with the driver's own sign-in, so row security applies, and
the server does the adding. At most three lookups happen inside the one message the driver spent.
