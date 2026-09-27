CREATE TABLE "agent_release_file" (
	"version" text NOT NULL,
	"kind" text NOT NULL,
	"file_name" text NOT NULL,
	"sha256" text NOT NULL,
	"signature" text NOT NULL,
	"size" integer NOT NULL,
	CONSTRAINT "agent_release_file_version_kind_pk" PRIMARY KEY("version","kind")
);
--> statement-breakpoint
ALTER TABLE "agent_release" ADD COLUMN "channel" text DEFAULT 'stable' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_release" ADD COLUMN "source" text DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_release" ADD COLUMN "commit_sha" text;--> statement-breakpoint
ALTER TABLE "agent_release" ADD COLUMN "repo_url" text;--> statement-breakpoint
ALTER TABLE "agent_release" ADD COLUMN "run_url" text;--> statement-breakpoint
ALTER TABLE "agent_release_file" ADD CONSTRAINT "agent_release_file_version_agent_release_version_fk" FOREIGN KEY ("version") REFERENCES "public"."agent_release"("version") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Move each pre-existing single-file release into agent_release_file (size is re-read from disk).
INSERT INTO "agent_release_file" ("version", "kind", "file_name", "sha256", "signature", "size")
SELECT "version", CASE WHEN "file_name" LIKE '%.deb' THEN 'deb' ELSE 'binary' END, "file_name", "sha256", "signature", 0
FROM "agent_release";
