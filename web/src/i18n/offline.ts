/** Strings for the Offline cache settings card, loaded lazily with it. */
export const en = {
	indexTitle: "Offline cache",
	title: "Offline cache",
	hint: "Keeps the conversation list, the latest part of up to {limit} conversations (the ones you open and the 5 most recent), and the app itself in this browser, so that the app opens at once and they can be read without a connection. Anyone who can use this browser profile can read what is kept.",
	toggle: "Keep conversations on this device",
	toggleStandaloneHint:
		"On by default in the installed app. Switching it off deletes everything kept; so does Clear, and so does the server refusing this device (its access token no longer works).",
	toggleBrowserHint:
		"Off by default in a browser tab, where then nothing is kept. An app installed from this browser shares this setting. Switching it off deletes everything kept; so does Clear, and so does the server refusing this browser (its access token no longer works).",
	cachedCount: "{n} of {limit} conversations kept",
	nothingKept: "Nothing is kept on this device.",
	clear: "Clear offline cache",
	cleared: "Offline cache cleared.",
} as const;
