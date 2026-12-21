-- The dashboard's call line (owner, 2026-12-21): who was in a call, when, and one sentence on what it was
-- about — never the recap itself. The sentence is written once with the call's shared recap and kept here.
-- Only adds: recaps kept before it have none (null).
ALTER TABLE "call_recap" ADD COLUMN IF NOT EXISTS "topic" text;
