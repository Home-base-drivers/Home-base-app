-- NOT DEPLOYED. Run only after the owner's yes in the homebase-engineering channel.
-- Monday weekly driver reports: saves every driver's report for last week and emails
-- drivers who turned on the weekly email. Steps, in order, each needing that yes:
--   1. Apply migration 20261225000000_weekly_reports.sql.
--   2. Deploy the weekly-report edge function (supabase functions deploy weekly-report --no-verify-jwt).
--   3. Set function secrets WEEKLY_REPORT_SECRET (a long random value) and RESEND_API_KEY
--      (a Resend key allowed to send from mail.homebasedrivers.com). Never commit either.
--   4. Store the same WEEKLY_REPORT_SECRET in Vault as 'weekly_report_secret'.
--   5. Run a dry run: POST {"dry_run": true} with the secret header, and read the counts.
--   6. Run this file to schedule it: 11:00 UTC Monday = 6 AM Eastern in winter, 7 AM in summer.
-- Do not execute as part of ordinary migration replay or automatic deployment.
create extension if not exists pg_net;
select cron.schedule('home-base-weekly-reports', '0 11 * * 1', $$
  select net.http_post(
    url := 'https://nixihmurdtfcbffgvpij.supabase.co/functions/v1/weekly-report',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-weekly-report-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'weekly_report_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000);
$$);
