import { env } from '$env/dynamic/private';
import { resolve } from 'node:path';

/** Directory holding uploaded agent release files (.deb / binaries). */
export function releaseDir() {
	return resolve(env.AGENT_RELEASE_DIR || 'data/releases');
}
