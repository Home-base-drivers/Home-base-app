-- Drivers can add a whole batch of driving screenshots at once, and each picture is one AI
-- reading. A busy day's batch is 30 to 75 pictures, so Pro goes from 30 to 100 readings a day.
-- The monthly message limit (1,200, which every reading counts toward) is unchanged and is what
-- caps the cost: at about 1.5 cents a picture, at most about $18 a month on a $39.99 plan.
update public.ai_plan_limits set daily_images = 100, updated_at = now() where plan = 'pro';
