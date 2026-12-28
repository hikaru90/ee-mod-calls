-- Wish 59c52197: when each person last looked at their missed calls (/calls, calls.mark_missed_seen): the
-- sidebar's Calls number leaves out what they have seen. Only adds.
CREATE TABLE IF NOT EXISTS "call_missed_seen" (
  "user_id" text PRIMARY KEY NOT NULL,
  "seen_at" timestamp with time zone NOT NULL
);
