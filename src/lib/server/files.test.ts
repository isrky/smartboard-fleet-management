import { describe, expect, it, vi } from 'vitest';

// `$env/dynamic/private` is a virtual module; give the file store a temp directory and a
// secret before it is imported.
const env = vi.hoisted(() => ({
	BETTER_AUTH_SECRET: 'files-test-secret-files-test-secret',
	UPLOAD_DIR: 'test-results/uploads-files-test'
}));
vi.mock('$env/dynamic/private', () => ({ env }));

const files = await import('./files');

describe('pushed file store', () => {
	it('round-trips bytes and signs the sha256', async () => {
		const bytes = new TextEncoder().encode('merhaba tahta');
		const meta = await files.saveFile({ name: 'ödev 1.pdf', bytes });
		expect(meta.fileName).toBe('ödev 1.pdf');
		expect(meta.size).toBe(bytes.byteLength);
		expect(meta.signature).not.toBe('');
		const again = await files.readFileMeta(meta.id);
		expect(again).toMatchObject({ id: meta.id, sha256: meta.sha256, size: meta.size });
	});

	it('rejects missing or malformed ids', async () => {
		expect(await files.readFileMeta('not-a-uuid')).toBeNull();
		expect(await files.readFileMeta(crypto.randomUUID())).toBeNull();
	});

	it('verifies its own download token and rejects tampering', async () => {
		const meta = await files.saveFile({ name: 'video.mp4', bytes: new Uint8Array([1, 2, 3]) });
		const token = files.fileToken(meta.id);
		expect(files.verifyFileToken(meta.id, token)).toBe(true);
		expect(
			files.verifyFileToken(meta.id, token.slice(0, -1) + (token.endsWith('0') ? '1' : '0'))
		).toBe(false);
		expect(files.verifyFileToken(crypto.randomUUID(), token)).toBe(false);
		expect(files.verifyFileToken(meta.id, '')).toBe(false);
	});

	it('builds a URL the agent can fetch without a session', async () => {
		const meta = await files.saveFile({ name: 'a b.pdf', bytes: new Uint8Array([9]) });
		const url = new URL(files.fileUrl('https://tebesir.isrky.dev/', meta.id, meta.fileName));
		expect(url.pathname).toBe(`/api/agent/files/${meta.id}/a%20b.pdf`);
		expect(files.verifyFileToken(meta.id, url.searchParams.get('token') ?? '')).toBe(true);
	});

	it('keeps original names but strips path traversal', () => {
		expect(files.safeFileName('../../etc/passwd')).toBe('-..-etc-passwd');
		expect(files.safeFileName('..\\..\\x')).toBe('-..-x');
		expect(files.safeFileName('   ')).toBe('dosya');
	});

	it('knows a few content types', () => {
		expect(files.contentTypeFor('ders.mp4')).toBe('video/mp4');
		expect(files.contentTypeFor('sunum.pdf')).toBe('application/pdf');
		expect(files.contentTypeFor('bilinmeyen.xyz')).toBe('application/octet-stream');
	});
});
