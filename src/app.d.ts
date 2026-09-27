import type { User, Session } from 'better-auth';
import type { Scope } from '$lib/server/rbac';

// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Locals {
			user?: User & { role?: string; locale?: string | null };
			session?: Session;
			scope?: Scope;
		}
	}
}

export {};
