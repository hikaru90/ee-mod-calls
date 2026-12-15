-- Calls' first own migration (its tables were made by core migrations 0122 … 0272 and adopted into
-- mod_calls by the host before this runs). A planned meeting its organiser calls off (calls.cancel,
-- wish 20c4a0ab) is stored as state 'cancelled', with ended_at = when it was called off (call_ended_check already
-- asks that of every state that is not live). The state check is widened (drop + add the wider one): the previous release only writes the old states, and reads
-- a cancelled call as one that is over (its isLive is false), so it leaves every upcoming list there too.
ALTER TABLE "call" DROP CONSTRAINT IF EXISTS "call_state_check";
--> statement-breakpoint
ALTER TABLE "call" ADD CONSTRAINT "call_state_check" CHECK ("state" IN ('scheduled', 'ringing', 'active', 'ended', 'missed', 'declined', 'cancelled'));
