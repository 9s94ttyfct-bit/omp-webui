/** Strings for the Offline cache settings card, loaded lazily with it. */
export const en = {
	indexTitle: "Offline cache",
	title: "Offline cache (PWA)",
	hint: "Keep recent conversations and the sidebar list in this browser for instant startup and offline viewing. Enabled by default when installed as a Home Screen / desktop app.",
	toggle: "Cache recent conversations on this device",
	toggleStandaloneHint: "Default is on in installed PWA mode (clears automatically when signed out).",
	toggleBrowserHint: "Default is off in regular browser tabs to leave no local trace unless you opt in.",
	cachedCount: "{n} of {limit} recent conversations cached",
	clear: "Clear offline cache",
	cleared: "Offline cache cleared.",
} as const;
