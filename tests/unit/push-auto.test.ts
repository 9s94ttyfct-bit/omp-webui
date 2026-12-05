import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installGlobals, restoreGlobals } from "./browser-globals.ts";

installGlobals();
const { PUSH_DEVICE_KEY } = await import("../../shared/prefs.ts");
const { autoRenewPush, dismissPushBanner, isPushBannerDismissed, isPushOptedOut, PUSH_OPT_OUT_KEY } = await import(
	"../../web/src/lib/push.ts"
);
const { stopPushPage } = await import("../../web/src/lib/push-presence.ts");
const { resetSwRegistrationForTest } = await import("../../web/src/lib/sw-register.ts");

describe("PWA push auto-renewal & banner flags", () => {
	const origWindow = globalThis.window;
	const origDocument = globalThis.document;
	const origNavigator = globalThis.navigator;
	const origNotification = globalThis.Notification;
	const origLocalStorage = globalThis.localStorage;
	const origMatchMedia = globalThis.matchMedia;

	let storageMap: Map<string, string>;
	let subscribes: number;
	let fetchPosts: { url: string; body: string }[];
	let existingSub: {
		options: { applicationServerKey: ArrayBuffer };
		toJSON: () => Record<string, unknown>;
		unsubscribe: () => Promise<boolean>;
	} | null;
	let serverDevices: { id: string }[];
	let serverKeyB64: string;

	beforeEach(() => {
		resetSwRegistrationForTest();
		storageMap = new Map();
		subscribes = 0;
		fetchPosts = [];
		serverKeyB64 = Buffer.from([1, 2, 3, 4]).toString("base64url");
		serverDevices = [];
		existingSub = null;

		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: {
				getItem: (k: string) => storageMap.get(k) ?? null,
				setItem: (k: string, v: string) => void storageMap.set(k, v),
				removeItem: (k: string) => void storageMap.delete(k),
			},
		});
		const reg = {
			pushManager: {
				getSubscription: async () => existingSub,
				subscribe: async () => {
					subscribes++;
					return {
						options: { applicationServerKey: new Uint8Array([1, 2, 3, 4]).buffer },
						toJSON: () => ({
							endpoint: "https://push.example/sub",
							keys: { p256dh: "p256", auth: "auth" },
						}),
					};
				},
			},
		};
		const notifyObj = { permission: "granted" };
		Object.defineProperty(globalThis, "Notification", {
			configurable: true,
			writable: true,
			value: notifyObj,
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				visibilityState: "visible",
				addEventListener: () => {},
				removeEventListener: () => {},
			},
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				isSecureContext: true,
				PushManager: function PushManager() {},
				Notification: notifyObj,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
		});
		Object.defineProperty(globalThis, "matchMedia", {
			configurable: true,
			writable: true,
			value: () => ({ matches: true }),
		});
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			writable: true,
			value: {
				onLine: true,
				userAgent: "TestMobile/1.0",
				maxTouchPoints: 5,
				serviceWorker: {
					register: async () => reg,
					ready: Promise.resolve(reg),
					addEventListener: () => {},
					removeEventListener: () => {},
				},
			},
		});
		Object.defineProperty(globalThis, "fetch", {
			configurable: true,
			writable: true,
			value: async (url: string, init?: RequestInit) => {
				if (init?.method === "POST") {
					fetchPosts.push({ url, body: String(init.body ?? "") });
					if (url.includes("/subscribe")) {
						serverDevices.push({ id: "dev-1" });
						return new Response(JSON.stringify({ id: "dev-1" }), { status: 200 });
					}
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				}
				return new Response(JSON.stringify({ publicKey: serverKeyB64, devices: serverDevices }), { status: 200 });
			},
		});
	});

	afterEach(() => {
		stopPushPage();
		resetSwRegistrationForTest();
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: origWindow });
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: origDocument });
		Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: origNavigator });
		Object.defineProperty(globalThis, "Notification", { configurable: true, writable: true, value: origNotification });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: origLocalStorage });
		Object.defineProperty(globalThis, "matchMedia", { configurable: true, writable: true, value: origMatchMedia });
	});

	afterAll(() => {
		restoreGlobals();
	});

	test("tracks banner dismissal and opt-out localStorage flags", () => {
		expect(isPushBannerDismissed()).toBe(false);
		dismissPushBanner();
		expect(isPushBannerDismissed()).toBe(true);

		expect(isPushOptedOut()).toBe(false);
		storageMap.set(PUSH_OPT_OUT_KEY, "1");
		expect(isPushOptedOut()).toBe(true);
	});

	test("skips renewal when permission is default or user opted out", async () => {
		Object.defineProperty(globalThis, "Notification", { configurable: true, value: { permission: "default" } });
		expect(await autoRenewPush()).toBe(false);
		expect(subscribes).toBe(0);

		Object.defineProperty(globalThis, "Notification", { configurable: true, value: { permission: "granted" } });
		storageMap.set(PUSH_OPT_OUT_KEY, "1");
		expect(await autoRenewPush()).toBe(false);
		expect(subscribes).toBe(0);
	});

	test("automatically subscribes when granted in standalone mode, not opted out, and missing local ref", async () => {
		expect(await autoRenewPush()).toBe(true);
		expect(subscribes).toBe(1);
		expect(fetchPosts.some((p) => p.url.includes("/api/push/subscribe"))).toBe(true);
		expect(storageMap.get(PUSH_DEVICE_KEY)).toContain("dev-1");
	});

	test("honors remote revocation when local ref is missing on server", async () => {
		storageMap.set(PUSH_DEVICE_KEY, JSON.stringify({ device: "d1", id: "dev-revoked" }));
		serverDevices = [];
		let unsubscribed = false;
		existingSub = {
			options: { applicationServerKey: new Uint8Array([1, 2, 3, 4]).buffer },
			toJSON: () => ({ endpoint: "https://push.example/sub", keys: { p256dh: "a", auth: "b" } }),
			unsubscribe: async () => {
				unsubscribed = true;
				return true;
			},
		};
		expect(await autoRenewPush()).toBe(false);
		expect(subscribes).toBe(0);
		expect(unsubscribed).toBe(true);
		expect(storageMap.get(PUSH_DEVICE_KEY)).toBeUndefined();
		expect(isPushOptedOut()).toBe(true);
	});

	test("does not re-subscribe when device and VAPID key already match", async () => {
		storageMap.set(PUSH_DEVICE_KEY, JSON.stringify({ device: "d1", id: "dev-1" }));
		serverDevices = [{ id: "dev-1" }];
		existingSub = {
			options: { applicationServerKey: new Uint8Array([1, 2, 3, 4]).buffer },
			toJSON: () => ({ endpoint: "https://push.example/sub", keys: { p256dh: "a", auth: "b" } }),
			unsubscribe: async () => true,
		};
		expect(await autoRenewPush()).toBe(true);
		expect(subscribes).toBe(0);
		expect(fetchPosts).toHaveLength(0);
	});
});
