ALTER TABLE "audit_log" ADD COLUMN "school_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_school_id_school_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."school"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_school_idx" ON "audit_log" USING btree ("school_id","ts");--> statement-breakpoint
-- Backfill: an entry belongs to the school of what it targets. School admins are now filtered by
-- this column alone, so guessing from the actor (a technician shared by two schools) would leak
-- entries between schools.
UPDATE "audit_log" a SET "school_id" = d."school_id"
FROM "device" d
WHERE a."school_id" IS NULL AND a."target_type" = 'device' AND a."target_id" = d."id"::text;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = s."id"
FROM "school" s
WHERE a."school_id" IS NULL AND a."target_type" = 'school' AND a."target_id" = s."id"::text;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = g."school_id"
FROM "device_group" g
WHERE a."school_id" IS NULL AND a."target_type" = 'group' AND a."target_id" = g."id"::text AND g."school_id" IS NOT NULL;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = r."school_id"
FROM "room" r
WHERE a."school_id" IS NULL AND a."target_type" = 'room' AND a."target_id" = r."id"::text;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = d."school_id"
FROM "alert" al JOIN "device" d ON d."id" = al."device_id"
WHERE a."school_id" IS NULL AND a."target_type" = 'alert' AND a."target_id" = al."id"::text;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = t."school_id"
FROM "enrollment_token" t
WHERE a."school_id" IS NULL AND a."target_type" = 'enrollment_token' AND a."target_id" = t."id"::text;--> statement-breakpoint
-- Jobs and automations carry their own target list: use it when it names a single school.
UPDATE "audit_log" a SET "school_id" = s."id"
FROM "job" j JOIN "school" s ON s."id"::text = (j."target"->'schoolIds'->>0)
WHERE a."school_id" IS NULL AND a."target_type" = 'job' AND a."target_id" = j."id"::text
	AND jsonb_typeof(j."target"->'schoolIds') = 'array' AND jsonb_array_length(j."target"->'schoolIds') = 1;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = r."school_id"
FROM "job" j JOIN "room" r ON r."id"::text = (j."target"->'roomIds'->>0)
WHERE a."school_id" IS NULL AND a."target_type" = 'job' AND a."target_id" = j."id"::text
	AND jsonb_typeof(j."target"->'roomIds') = 'array' AND jsonb_array_length(j."target"->'roomIds') = 1;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = d."school_id"
FROM "job" j JOIN "device" d ON d."id"::text = (j."target"->'deviceIds'->>0)
WHERE a."school_id" IS NULL AND a."target_type" = 'job' AND a."target_id" = j."id"::text
	AND jsonb_typeof(j."target"->'deviceIds') = 'array' AND jsonb_array_length(j."target"->'deviceIds') = 1;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = s."id"
FROM "automation" m JOIN "school" s ON s."id"::text = (m."target"->'schoolIds'->>0)
WHERE a."school_id" IS NULL AND a."target_type" = 'automation' AND a."target_id" = m."id"::text
	AND jsonb_typeof(m."target"->'schoolIds') = 'array' AND jsonb_array_length(m."target"->'schoolIds') = 1;--> statement-breakpoint
UPDATE "audit_log" a SET "school_id" = m."school_id"
FROM "automation" m
WHERE a."school_id" IS NULL AND a."target_type" = 'automation' AND a."target_id" = m."id"::text
	AND m."school_id" IS NOT NULL;--> statement-breakpoint
-- Anything still without a school (logins, user management, settings) is organisation-wide and
-- stays superadmin-only, except when the actor belongs to exactly one school.
UPDATE "audit_log" a SET "school_id" = us."school_id"
FROM "user_school" us
WHERE a."school_id" IS NULL AND a."user_id" = us."user_id"
	AND (SELECT count(*) FROM "user_school" x WHERE x."user_id" = a."user_id") = 1;
