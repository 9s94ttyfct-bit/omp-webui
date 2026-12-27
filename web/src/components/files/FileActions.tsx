import { Download, ExternalLink, FolderSearch } from "lucide-react";
import { useT } from "../../i18n/index.ts";
import { type FolderScope, folder } from "../../lib/folder-api.ts";
import { useApp } from "../../store/app.ts";
import { IconButton } from "../ui.tsx";

/** The same actions and permissions whether the preview came from a conversation link or the Files tab. */
export function FileActions({
	scope,
	path,
	local,
	prefix,
}: {
	scope: FolderScope;
	path: string;
	local?: boolean;
	prefix: "file" | "big";
}) {
	const t = useT();
	const toast = useApp((s) => s.toast);
	const transfer = useApp((s) => s.meta?.fileTransfer);
	const open = (reveal: boolean) =>
		folder.open(scope, path, reveal).catch((e: unknown) => {
			toast("error", t("files.openFailed", { error: e instanceof Error ? e.message : String(e) }));
		});
	const save = async () => {
		try {
			const { saveFolderFile } = await import("../../lib/save-folder-file.ts");
			await saveFolderFile(scope, path);
		} catch (e) {
			toast("error", e instanceof Error ? e.message : String(e));
		}
	};
	return (
		<>
			{local ? (
				<>
					<IconButton
						label={t("files.openDefault")}
						size="sm"
						data-testid={`${prefix}-open`}
						onClick={() => void open(false)}
					>
						<ExternalLink size={14} />
					</IconButton>
					<IconButton
						label={t("files.revealFinder")}
						size="sm"
						data-testid={`${prefix}-reveal`}
						onClick={() => void open(true)}
					>
						<FolderSearch size={14} />
					</IconButton>
				</>
			) : null}
			{transfer && transfer !== "off" ? (
				<IconButton
					label={t("files.transferDownloadFile")}
					size="sm"
					data-testid={`${prefix}-download`}
					onClick={() => void save()}
				>
					<Download size={14} />
				</IconButton>
			) : null}
		</>
	);
}
