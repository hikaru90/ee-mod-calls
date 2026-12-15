-- "Todos übernehmen" (owner, 2026-12-15): a call's shared recap has its to-dos read out of it once and kept
-- here, in order; a person takes one and it becomes their own task (task_id: Memory's task id). Only adds:
-- call_recap.todos_read_at says when they were read (null: not yet, or the recap was rewritten since).
ALTER TABLE "call_recap" ADD COLUMN IF NOT EXISTS "todos_read_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "call_recap_todo" (
  "id" uuid PRIMARY KEY NOT NULL,
  "call_id" uuid NOT NULL REFERENCES "call"("id") ON DELETE CASCADE,
  "position" integer NOT NULL,
  "text" text NOT NULL,
  "taken_by" text,
  "taken_at" timestamp with time zone,
  "task_id" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "call_recap_todo_call_idx" ON "call_recap_todo" ("call_id", "position");
