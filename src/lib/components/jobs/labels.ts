import { m } from '$lib/paraglide/messages';
import type { Bucket, JobStatus } from './status';

export const jobStatusLabel: Record<JobStatus, () => string> = {
	running: m.jobs_status_running,
	completed: m.jobs_status_completed,
	failures: m.jobs_status_failures,
	cancelled: m.jobs_status_cancelled
};

export const bucketLabel: Record<Bucket, () => string> = {
	succeeded: m.jobs_bucket_succeeded,
	failed: m.jobs_bucket_failed,
	expired: m.jobs_bucket_expired,
	running: m.jobs_bucket_running,
	pending: m.jobs_bucket_pending,
	cancelled: m.jobs_bucket_cancelled
};
