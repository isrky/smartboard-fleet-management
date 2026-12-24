// The web console's file store: `core/file-store.ts` bound to this process's env and secrets.
import { env } from '$env/dynamic/private';
import { createFileStore, uploadDirFrom } from './core/file-store';
import { secrets } from './secrets';

export {
	contentTypeFor,
	isFileId,
	MAX_FILE_BYTES,
	safeFileName,
	type StoredFile
} from './core/file-store';

export const uploadDir = () => uploadDirFrom(env);

export const fileStore = createFileStore(uploadDir, secrets);
export const { blobPath, saveFile, readFileMeta, fileToken, verifyFileToken, fileUrl } = fileStore;
