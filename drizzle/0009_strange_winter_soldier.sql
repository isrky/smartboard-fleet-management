CREATE TABLE IF NOT EXISTS "deployment" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"sha" text NOT NULL,
	"previous_sha" text,
	"run_id" text,
	"run_url" text,
	"actor" text,
	"status" text DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"backup_path" text,
	"rolled_back_to" text,
	"ci_steps" jsonb NOT NULL,
	"steps" jsonb NOT NULL,
	"log_excerpt" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_started_idx" ON "deployment" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_sha_idx" ON "deployment" USING btree ("sha");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deployment_run_idx" ON "deployment" USING btree ("run_id");
