// The shared command, file, automation, user and notification services bound to the mobile API's
// database and errors.
import { automationRunner } from '../../src/lib/server/core/automation-run';
import { commandService } from '../../src/lib/server/core/command-service';
import { createFileStore, uploadDirFrom } from '../../src/lib/server/core/file-store';
import { channelTester } from '../../src/lib/server/core/notify';
import { userAdmin } from '../../src/lib/server/core/user-admin';
import { control, db, loadScope, secrets } from './context';
import { env } from './env';
import { fail } from './http';

export {
	argsSummary,
	auditTargetOf,
	privilegedKinds,
	retryArgs
} from '../../src/lib/server/core/command-service';

export const files = createFileStore(() => uploadDirFrom(process.env), secrets);

const service = commandService({ db, control, files, httpError: fail });

/** Boards download pushed files and agent binaries from the web console, not from this API. */
export const createCommands: typeof service.createCommands = (scope, opts) =>
	service.createCommands(scope, { ...opts, args: { ...opts.args, origin: env.webOrigin } });

export const { executeAutomation } = automationRunner({
	db,
	createCommands,
	loadScope,
	origin: env.webOrigin
});

export const users = userAdmin(db);
export const notifier = channelTester(() => process.env);
