import { FolderOpen } from "lucide-react";
import { useState } from "react";
import "../i18n/later.ts";
import { useT } from "../i18n/index.ts";
import { DirBrowser } from "./DirBrowser.tsx";
import { ShellScreen } from "./ShellTab.tsx";
import { Button, PathTail } from "./ui.tsx";

// Not a session file or a `live:<id>`: the page has its own shell, including when Run in Background holds it.
const SHELL_KEY = "terminal:standalone";

export default function TerminalPage() {
	const t = useT();
	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="terminal-page">
			<h1 className="border-b border-border px-4 py-2 text-lg font-semibold">{t("shell.sidebarNavTerminal")}</h1>
			<ShellScreen shellKey={SHELL_KEY} FolderControl={WorkingFolder} />
		</div>
	);
}

function WorkingFolder({
	cwd,
	disabled,
	onPick,
}: {
	cwd?: string;
	disabled: boolean;
	onPick: (folder: string) => void;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const title = t("pages.termChangeFolder");
	return (
		<>
			<Button
				size="sm"
				variant="outline"
				className="min-w-0 flex-1 basis-24"
				aria-label={title}
				title={cwd ?? title}
				disabled={disabled}
				onClick={() => setOpen(true)}
			>
				<FolderOpen size={14} className="shrink-0" aria-hidden />
				<PathTail path={cwd ?? "~"} className="flex-1" />
			</Button>
			{open ? (
				<DirBrowser
					open
					onOpenChange={setOpen}
					start={cwd ?? "~"}
					onPick={onPick}
					title={title}
					description={t("pages.termChangeFolderDesc")}
				/>
			) : null}
		</>
	);
}
