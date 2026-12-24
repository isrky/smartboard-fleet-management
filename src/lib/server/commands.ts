// The web console's command factory: `core/command-service.ts` bound to this process's database,
// file store and SvelteKit errors.
import { error } from '@sveltejs/kit';
import { commandService } from './core/command-service';
import { sha256Hex } from './core/crypto';
import { db } from './db';
import { fileStore } from './files';
import { control } from './realtime';
import { secrets } from './secrets';

export { commandTtl, privilegedKinds } from './core/command-service';

export const { createCommands } = commandService({
	db,
	control,
	files: fileStore,
	httpError: (status, message) => error(status, message)
});

/** Hash + sign content (script body, release binary) the way the agent verifies it. */
export function signContent(content: string | Uint8Array) {
	const sha256 = sha256Hex(content);
	return { sha256, signature: secrets.signer.signDigest(sha256) };
}
