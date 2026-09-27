-- device_metric becomes a TimescaleDB hypertable with 30-day retention when the
-- extension is available (timescale/timescaledb image). Plain Postgres skips this;
-- the gateway then prunes old metrics itself.
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
		CREATE EXTENSION IF NOT EXISTS timescaledb;
		PERFORM create_hypertable('device_metric', 'ts', if_not_exists => true, migrate_data => true);
		PERFORM add_retention_policy('device_metric', INTERVAL '30 days', if_not_exists => true);
	END IF;
END $$;
