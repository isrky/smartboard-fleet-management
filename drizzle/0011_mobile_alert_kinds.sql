-- The first mobile clients offered alert kinds that the rule engine never evaluates, and saved the
-- "offline" minutes only as the duration. Turn those rules into ones that work.
UPDATE "alert_rule" SET "kind" = 'disk_high' WHERE "kind" = 'disk_usage';--> statement-breakpoint
UPDATE "alert_rule" SET "kind" = 'cpu_high' WHERE "kind" = 'cpu_usage';--> statement-breakpoint
UPDATE "alert_rule" SET "kind" = 'mem_high' WHERE "kind" = 'mem_usage';--> statement-breakpoint
-- No kind watches versions. The closest one is saved switched off, for an administrator to decide.
UPDATE "alert_rule" SET "kind" = 'updates_pending', "threshold" = 50, "enabled" = false WHERE "kind" IN ('agent_version', 'etap_version');--> statement-breakpoint
UPDATE "alert_rule" SET "threshold" = GREATEST("duration_min", 1) WHERE "kind" = 'offline' AND "threshold" <= 0;
