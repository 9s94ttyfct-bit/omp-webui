import {
	cleanLabel,
	deviceLabel,
	PUSH_API,
	type PushList,
	type PushSubscribeBody,
	type PushSubscribed,
	type PushTested,
} from "@shared/push.ts";
import { t, useLang } from "../i18n/index.ts";
import { ApiError } from "./api.ts";
import { setNotifications } from "./attention.ts";
import { httpText } from "./http-text.ts";
import { isStandalone, pageStorage } from "./offline-settings.ts";
import { pushDevice, rememberPushDevice } from "./push-presence.ts";
import { inShell } from "./shell-notify.ts";
import { registerServiceWorker } from "./sw-register.ts";

/**
 * Turning Web Push on and off for this browser, and the devices the server notifies (Settings › Notifications when this page is
 * closed, and the banner that offers it). Loaded by that card's and that banner's chunks, and by a page of a browser that has
 * push on (`reconcilePushDevice`); what runs on every such page is `push-presence.ts`.
 *
 * Push is on for this browser while it keeps the server's id for it (`pushDevice()`): only turning it on (a click) makes one, and
 * nothing else turns it on (`autoRenewPush` maintains a device that is on and never makes one).
 */

/** When the person last said "Not now" to the banner (milliseconds since the epoch). */
export const PUSH_BANNER_DISMISSED_KEY = "ompw.pushBannerDismissed";
/** How long "Not now" keeps the banner away: a later visit may be a better moment, a daily nag is not. */
export const PUSH_BANNER_QUIET_MS = 30 * 24 * 60 * 60 * 1000;

/** What changes whether the banner is wanted: push turned on or off here, the banner put away. */
const stateListeners = new Set<() => void>();

function pushStateChanged(): void {
	for (const fn of stateListeners) fn();
}

/** Hear every change of push on this page (turned on, off, revoked, the banner put away). Returns the way to stop. */
export function onPushStateChange(fn: () => void): () => void {
	stateListeners.add(fn);
	return () => stateListeners.delete(fn);
}

export function isPushBannerDismissed(now = Date.now()): boolean {
	const at = Number(pageStorage()?.getItem(PUSH_BANNER_DISMISSED_KEY));
	return Number.isFinite(at) && at > 0 && now - at < PUSH_BANNER_QUIET_MS;
}

export function dismissPushBanner(): void {
	try {
		pageStorage()?.setItem(PUSH_BANNER_DISMISSED_KEY, String(Date.now()));
	} catch {
		// Storage that refuses: the banner comes back with the next page.
	}
	pushStateChanged();
}

/** Why this browser cannot be notified when no page is open, or that it can. */
export type PushSupport = "ok" | "macApp" | "needsHttps" | "needsApp" | "unsupported";

/** An iPhone or iPad, one that asks for desktop sites (an iPad says it is a Mac) included. */
const onApple = (): boolean =>
	/iPhone|iPad|iPod/.test(navigator.userAgent) ||
	(/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function pushSupport(): PushSupport {
	// The macOS app's web view has no service workers; the app shows notifications itself.
	if (inShell()) return "macApp";
	if (!window.isSecureContext) return "needsHttps";
	if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "ok";
	// Safari on an iPhone or iPad offers push to a Home Screen app only: in a tab the objects are not there.
	return onApple() && !isStandalone() ? "needsApp" : "unsupported";
}

/** The server refused or failed: its sentence, for the page to show. */
async function request<T>(path: string, body?: unknown): Promise<T> {
	const res = await fetch(path, {
		method: body === undefined ? "GET" : "POST",
		headers: body === undefined ? undefined : { "content-type": "application/json", "x-omp-webui": "1" },
		body: body === undefined ? undefined : JSON.stringify(body),
		cache: "no-store",
	});
	const answer: { error?: unknown; code?: string } = await res.json().catch(() => ({}));
	if (res.ok) return answer as T;
	throw new ApiError(typeof answer.error === "string" ? answer.error : httpText(res), res.status, answer.code);
}

export const pushApi = {
	list: () => request<PushList>(PUSH_API),
	subscribe: (body: PushSubscribeBody) => request<PushSubscribed>(`${PUSH_API}/subscribe`, body),
	unsubscribe: (device: string) => request<{ removed: boolean }>(`${PUSH_API}/unsubscribe`, { device }),
	revoke: (id: string) => request<{ removed: boolean }>(`${PUSH_API}/revoke`, { id }),
	revokeAll: () => request<{ removed: number }>(`${PUSH_API}/revoke-all`, {}),
	preview: (id: string, preview: boolean) => request<{ ok: boolean }>(`${PUSH_API}/preview`, { id, preview }),
	test: (id: string) => request<PushTested>(`${PUSH_API}/test`, { id }),
};

/** The notifications of this site were refused by the person (or by the system). */
export class PushBlocked extends Error {}

/** The bytes of a base64url string. */
function bytesOf(text: string): Uint8Array {
	const padded = text
		.replaceAll("-", "+")
		.replaceAll("_", "/")
		.padEnd(Math.ceil(text.length / 4) * 4, "=");
	return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

const sameBytes = (a: ArrayBuffer | null, b: Uint8Array): boolean =>
	a !== null && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

/** A name this browser gives itself: 24 random hex digits, kept in the browser, and what presence says (`PUSH_DEVICE_ID`). */
const newDeviceName = (): string =>
	Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Subscribe this browser against the server's key and tell the server, under the device name `device`. The browser's
 * subscription is used as it is unless it was made against another key (the server's key was made again) or `fresh` asks for a
 * new one (the server dropped the device because its push service said the subscription is gone). The server takes the same
 * device again as the same one (`upsert`), so this is also how a device that is on is kept up to date.
 */
async function syncPushSubscription(opts: {
	registration: ServiceWorkerRegistration;
	list: PushList;
	device: string;
	preview: boolean;
	fresh: boolean;
}): Promise<void> {
	const key = bytesOf(opts.list.publicKey);
	let subscription = await opts.registration.pushManager.getSubscription();
	// A subscription made against another key is no use: no push service takes its messages.
	if (subscription && (opts.fresh || !sameBytes(subscription.options.applicationServerKey, key))) {
		await subscription.unsubscribe().catch(() => false);
		subscription = null;
	}
	subscription ??= await opts.registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: key as BufferSource,
	});
	const json = subscription.toJSON();
	if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error(t("push.noSubscription"));
	const made = await pushApi.subscribe({
		subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
		device: opts.device,
		label: cleanLabel(deviceLabel(navigator.userAgent, navigator.maxTouchPoints, isStandalone())),
		lang: useLang.getState().lang,
		preview: opts.preview,
	});
	rememberPushDevice({ device: opts.device, id: made.id });
}

/** The worker, registered and active: push needs it. */
async function activeWorker(): Promise<ServiceWorkerRegistration> {
	const registration =
		(await registerServiceWorker()) ??
		(await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }));
	await navigator.serviceWorker.ready;
	return registration;
}

/**
 * Turn Web Push on for this browser: ask permission (from the click that called this: iOS refuses to ask otherwise), register the
 * service worker, subscribe against the server's key, tell the server, and turn the notification setting on (the server pushes only
 * while Settings has notifications on). Throws `PushBlocked` when the person says no.
 */
export async function enablePush(preview = false): Promise<void> {
	try {
		const permission =
			Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
		if (permission !== "granted") throw new PushBlocked(permission);
		const registration = await activeWorker();
		const list = await pushApi.list();
		const ref = pushDevice();
		// A name the person revoked cannot subscribe again: turning push on again is a new device.
		const device = ref && !list.revoked.includes(ref.id) ? ref.device : newDeviceName();
		await syncPushSubscription({ registration, list, device, preview, fresh: false });
		await setNotifications(true);
	} finally {
		pushStateChanged();
	}
}

/** This browser's push is over, from here or from the server: what it keeps of it goes, and so does its subscription. */
async function forgetDevice(): Promise<void> {
	rememberPushDevice(null);
	pushStateChanged();
	await dropSubscription().catch(() => {});
}

let renewInFlight: Promise<boolean> | null = null;

async function runAutoRenewPush(): Promise<boolean> {
	const ref = pushDevice();
	if (ref === null || pushSupport() !== "ok") return false;
	if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
	try {
		const list = await pushApi.list();
		if (list.revoked.includes(ref.id)) {
			await forgetDevice();
			return false;
		}
		const known = list.devices.find((d) => d.id === ref.id);
		// The person took this site's notifications away in the browser: its subscription went with them, and nothing here can make
		// another. A device the server still lists is left to the server, which drops it at its next push.
		if (Notification.permission !== "granted") {
			if (!known) await forgetDevice();
			return false;
		}
		const registration = await registerServiceWorker();
		if (!registration) return false;
		await navigator.serviceWorker.ready;
		// Missing without a revocation: the server dropped it because its push service said the subscription is gone, so a new
		// one is made. Listed: the subscription the browser has now is said again (it may have replaced it, `pushsubscriptionchange`).
		await syncPushSubscription({
			registration,
			list,
			device: ref.device,
			preview: known?.preview ?? false,
			fresh: known === undefined,
		});
		return true;
	} catch (e) {
		// Revoked while this page was asking: the server refused the device's name.
		if (e instanceof ApiError && e.code === "revoked") await forgetDevice();
		return false;
	}
}

/**
 * Keep this browser's push as the server has it, for a browser that turned it on: a device the person revoked (on any page) is
 * turned off here; one the server dropped by itself is subscribed again; one it lists is told the browser's subscription again,
 * keeping its preview choice (a browser may replace its subscription at any time). Runs when a page of such a browser opens and
 * when the worker says the browser replaced the subscription. Never turns push on: a browser without a device has nothing to keep.
 */
export function autoRenewPush(): Promise<boolean> {
	if (renewInFlight) return renewInFlight;
	const pending = runAutoRenewPush().finally(() => {
		if (renewInFlight === pending) renewInFlight = null;
	});
	renewInFlight = pending;
	return pending;
}

/** The browser's own subscription, ended. */
async function dropSubscription(): Promise<void> {
	if (!("serviceWorker" in navigator)) return;
	const registration = await navigator.serviceWorker.getRegistration("/");
	await (await registration?.pushManager.getSubscription())?.unsubscribe();
}

/** Turn Web Push off for this browser: the server forgets the device and the browser its subscription. */
export async function disablePush(): Promise<void> {
	const ref = pushDevice();
	if (ref) await pushApi.unsubscribe(ref.device);
	await forgetDevice();
}

/** Take one device off the server's list; this browser's own subscription goes with it when it is this browser's. */
export async function revokeDevice(id: string): Promise<void> {
	await pushApi.revoke(id);
	if (pushDevice()?.id === id) await forgetDevice();
}

/** Take every device off the list, this browser's included. */
export async function revokeAllDevices(): Promise<void> {
	await pushApi.revokeAll();
	await forgetDevice();
}
