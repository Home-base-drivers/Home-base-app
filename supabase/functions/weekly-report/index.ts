import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { weeklyReportHandler } from './handler.mjs';
import W from './report.mjs';
Deno.serve(weeklyReportHandler(createClient, (name: string) => Deno.env.get(name), W, fetch));
