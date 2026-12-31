# Delivery apps

Drivers can track Uber Eats, DoorDash, Grubhub, Amazon Flex and Spark beside Uber, Lyft and Empower.
The catalog, each driver's choice and the comparison live in `dist/homebase-platforms.js`.

- **Choice.** Kept in the synced driver profile as `trackedPlatforms`, one time-stamped entry per app; the newest tap wins.
  A driver who never chose keeps the ride apps they had, and delivery stays off. At least one app stays on.
- **No made-up pay.** A delivery app shows only the driver's own logged pay. It never gets a forecast.
- **Two hourly measures, never mixed.** `online` hours include the waiting, `active` hours are time on a job.
  Rank apps only within one of them.
- **Typed entries are only added to.** A late tip is a `-tip-` row and a removal is a `-void` row with the opposite
  amount, so an older phone can't bring a wrong number back. `foldEntries` shows the finished entry; the server has the
  same rule in `records.mjs`.
- **Uber and Uber Eats share the Uber Driver app**, and its totals can hold both. Screens are filed under Uber unless the
  driver turned Uber off and Uber Eats on, and the two are matched as one app so pay is not counted twice.
- **Not covered.** The heat map, surges and routes describe ride demand. No delivery app sends its data by itself.

How each app pays, read December 31, 2026:
[DoorDash](https://dasher.doordash.com/en-us/about/pay),
[Spark](https://sparkdriverapp-walmart.helpdocs.io/l/en/article/6nh9fhz51l-about-your-earnings),
[Amazon Flex](https://flex.amazon.com/blog/your-guide-to-amazon-flex-earnings),
[Grubhub](https://driver.grubhub.com/?p=1036),
[Uber Eats](https://www.uber.com/drive/delivery/basics/tracking-your-earnings/).
