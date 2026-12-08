import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installGlobals, restoreGlobals } from "./browser-globals.ts";

installGlobals();
const { PUSH_DEVICE_KEY } = await import("../../shared/prefs.ts");
const { autoRenewPush, dismissPushBanner, isPushBannerDismissed, PUSH_BANNER_QUIET_MS } = await import(
	"../../web/src/lib/push.ts"
);
const { reconcilePushDevice, stopPushPage } = await import("../../web/src/lib/push-presence.ts");
const { resetSwRegistrationForTest } = await import("../../web/src/lib/sw-register.ts");

/**
 * What a page of a browser does to keep its Web Push device as the server has it: a device the person revoked stays off, one
 * the server dropped by itself is subscribed again, one it lists is told the browser's subscription again, and a browser that
 * never turned push on is never subscribed.
 */
describe("keeping this browser's push device", () => {
	const origWindow = globalThis.window;
	const origDocument = globalThis.document;
	const origNavigator = globalThis.navigator;
	const origNotification = globalThis.Notification;
	const origLocalStorage = globalThis.localStorage;
	const origMatchMedia = globalThis.matchMedia;

	const KEY = new Uint8Array([1, 2, 3, 4]);
	type Sub = {
		endpoint: string;
		options: { applicationServerKey: ArrayBuffer };
		toJSON: () => Record<string, unknown>;
		unsubscribe: () => Promise<boolean>;
	};
	const sub = (endpoint: string): Sub => ({
		endpoint,
		options: { applicationServerKey: KEY.slice().buffer },
		toJSON: () => ({ endpoint, keys: { p256dh: "p256", auth: "auth" } }),
		unsubscribe: async () => {
			unsubscribed.push(endpoint);
			if (existingSub?.endpoint === endpoint) existingSub = null;
			return true;
		},
	});

	let storageMap: Map<string, string>;
	let subscribes: number;
	let unsubscribed: string[];
	let posts: { url: string; body: Record<string, unknown> }[];
	let existingSub: Sub | null;
	let serverDevices: { id: string; preview: boolean }[];
	let serverRevoked: string[];
	let subscribeAnswer: () => Response;

	const subscribePosts = () => posts.filter((p) => p.url.endsWith("/api/push/subscribe"));
	const ref = () => JSON.parse(storageMap.get(PUSH_DEVICE_KEY) ?? "null");

	beforeEach(() => {
		resetSwRegistrationForTest();
		storageMap = new Map();
		subscribes = 0;
		unsubscribed = [];
		posts = [];
		serverDevices = [];
		serverRevoked = [];
		existingSub = null;
		subscribeAnswer = () => Response.json({ id: "dev-new" });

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
					existingSub = sub(`https://push.example/sub-${subscribes}`);
					return existingSub;
				},
			},
		};
		const notifyObj = { permission: "granted" };
		Object.defineProperty(globalThis, "Notification", { configurable: true, writable: true, value: notifyObj });
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} },
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				isSecureContext: true,
				PushManager: function PushManager() {},
				Notification: notifyObj,
				// The installed app: the case where the old auto-renewal subscribed a browser that had not turned push on.
				matchMedia: () => ({ matches: true }),
				navigator: { standalone: true },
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
					getRegistration: async () => reg,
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
					posts.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
					if (url.endsWith("/subscribe")) return subscribeAnswer();
					return Response.json({ ok: true });
				}
				return Response.json({
					publicKey: Buffer.from(KEY).toString("base64url"),
					devices: serverDevices,
					revoked: serverRevoked,
				});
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

	test("Not now keeps the banner away for 30 days, not for ever", () => {
		expect(isPushBannerDismissed()).toBe(false);
		dismissPushBanner();
		expect(isPushBannerDismissed()).toBe(true);
		expect(isPushBannerDismissed(Date.now() + PUSH_BANNER_QUIET_MS + 1000)).toBe(false);
	});

	test("a browser that never turned push on is never subscribed, even an installed app with the permission granted", async () => {
		expect(await autoRenewPush()).toBe(false);
		expect(subscribes).toBe(0);
		expect(posts).toHaveLength(0);
		expect(storageMap.has(PUSH_DEVICE_KEY)).toBe(false);
	});

	test("a device revoked elsewhere stays off, whichever of the page's checks runs first (B1)", async () => {
		storageMap.set(PUSH_DEVICE_KEY, JSON.stringify({ device: "d".repeat(24), id: "dev-revoked" }));
		serverRevoked = ["dev-revoked"];
		existingSub = sub("https://push.example/old");
		// The page opens (`startPushPage` reconciles), then the worker says the subscription changed: both run the one routine.
		await reconcilePushDevice();
		expect(await autoRenewPush()).toBe(false);
		expect(subscribes).toBe(0);
		expect(subscribePosts()).toHaveLength(0);
		expect(unsubscribed).toEqual(["https://push.example/old"]);
		expect(storageMap.has(PUSH_DEVICE_KEY)).toBe(false);
	});

	test("a device the server dropped by itself (its push service said gone) is subscribed again with a new subscription (M1)", async () => {
		storageMap.set(PUSH_DEVICE_KEY, JSON.stringify({ device: "d".repeat(24), id: "dev-dropped" }));
		existingSub = sub("https://push.example/dead");
		expect(await autoRenewPush()).toBe(true);
		expect(unsubscribed).toEqual(["https://push.example/dead"]);
		expect(subscribes).toBe(1);
		expect(subscribePosts()).toHaveLength(1);
		expect(subscribePosts()[0].body).toMatchObject({
			device: "d".repeat(24),
			subscription: { endpoint: "https://push.example/sub-1" },
		});
		expect(ref()).toEqual({ device: "d".repeat(24), id: "dev-new" });
	});

	test("a listed device is told the browser's subscription again, with its own preview choice kept (B2)", async () => {
		storageMap.set(PUSH_DEVICE_KEY, JSON.stringify({ device: "d".repeat(24), id: "dev-1" }));
		serverDevices = [{ id: "dev-1", preview: true }];
		// The browser replaced the subscription (`pushsubscriptionchange`): the worker only told the page.
		existingSub = sub("https://push.example/replaced");
		subscribeAnswer = () => Response.json({ id: "dev-1" });
		expect(await autoRenewPush()).toBe(true);
		expect(subscribes).toBe(0);
		expect(subscribePosts()).toHaveLength(1);
		expect(subscribePosts()[0].body).toMatchObject({
			device: "d".repeat(24),
			preview: true,
			subscription: { endpoint: "https://push.example/replaced" },
		});
		expect(ref()).toEqual({ device: "d".repeat(24), id: "dev-1" });
	});

	test("revoked while the page was asking: the server refuses the name, and the device is turned off here", async () => {
		storageMap.set(PUSH_DEVICE_KEY, JSON.stringify({ device: "d".repeat(24), id: "dev-1" }));
		serverDevices = [{ id: "dev-1", preview: false }];
		existingSub = sub("https://push.example/live");
		subscribeAnswer = () => Response.json({ error: "revoked", code: "revoked" }, { status: 410 });
		expect(await autoRenewPush()).toBe(false);
		expect(storageMap.has(PUSH_DEVICE_KEY)).toBe(false);
		expect(unsubscribed).toEqual(["https://push.example/live"]);
	});

	test("with the permission taken away in the browser, a dropped device is forgotten and nothing is subscribed", async () => {
		Object.defineProperty(globalThis, "Notification", { configurable: true, value: { permission: "default" } });
		storageMap.set(PUSH_DEVICE_KEY, JSON.stringify({ device: "d".repeat(24), id: "dev-dropped" }));
		expect(await autoRenewPush()).toBe(false);
		expect(subscribes).toBe(0);
		expect(subscribePosts()).toHaveLength(0);
		expect(storageMap.has(PUSH_DEVICE_KEY)).toBe(false);
	});
});
