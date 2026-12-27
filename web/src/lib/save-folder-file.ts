import { en } from "../i18n/files.ts";
import { registerStrings, t } from "../i18n/index.ts";
import type { FolderScope } from "./folder-api.ts";
import { downloadFile, TransferError } from "./transfer-api.ts";
import { baseName } from "./transfer-plan.ts";
import { describeFailure } from "./transfer-words.ts";

// A message can start a download before the Files tab has been opened.
registerStrings("files", en);

/** Loaded on demand by both the file toolbar and links to archives. Refusals are shown in the page's language. */
export async function saveFolderFile(scope: FolderScope, path: string): Promise<void> {
	try {
		await downloadFile(scope, path);
	} catch (e) {
		const reason =
			e instanceof TransferError ? describeFailure(e, baseName(path)) : e instanceof Error ? e.message : String(e);
		throw new Error(t("files.transferDownloadFailed", { reason }), { cause: e });
	}
}
