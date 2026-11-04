ALTER TABLE "script" ADD COLUMN IF NOT EXISTS "school_id" uuid;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'script_school_id_school_id_fk'
	) THEN
		ALTER TABLE "script" ADD CONSTRAINT "script_school_id_school_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."school"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
