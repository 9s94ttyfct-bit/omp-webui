/** The only approved path is the origin that served this page. No credentials, candidate addresses or user-supplied host. */
export function remotePath(page: Pick<Location, "protocol" | "host"> = location) {
	const { protocol, host } = page;
	if (protocol !== "http:" && protocol !== "https:") throw new Error("Invalid page origin");
	const origin = `${protocol}//${host}`;
	return {
		kind: "origin" as const,
		control: `${protocol === "https:" ? "wss" : "ws"}://${host}/ws`,
		data(path: string): string {
			const url = new URL(path, origin);
			if (!path.startsWith("/api/") || url.origin !== origin || !url.pathname.startsWith("/api/"))
				throw new Error("Invalid transfer path");
			return url.href;
		},
	};
}
