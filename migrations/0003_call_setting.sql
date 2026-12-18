-- Wish 94e80c70 (admins): the company's call settings, one row per key. noise_suppression: false
-- switches the microphone's noise suppression off for everyone in the company's calls (echo
-- cancellation and auto gain stay on). Only adds.
CREATE TABLE IF NOT EXISTS "call_setting" (
  "key" text PRIMARY KEY NOT NULL,
  "value" jsonb NOT NULL,
  "updated_by" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
