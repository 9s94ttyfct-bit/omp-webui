import { describe, expect, test } from "bun:test";
import "./browser-globals.ts";

const { endFailure } = await import("../../web/src/store/history.ts");
const { ApiError } = await import("../../web/src/lib/api.ts");

/**
 * What a conversation's page does when asking for its end fails, with the offline cache on and off: the copy kept on this device
 * may stay on screen only while the server cannot be reached, and says it is one; every other failure is the error with Retry.
 */
describe("a failed question for the end of a conversation", () => {
	const network = new TypeError("Failed to fetch");

	test("with nothing kept on screen (the cache is off, or the view came from the server), every failure is the error", () => {
		for (const e of [network, new ApiError("Server error", 500), new ApiError("Unauthorized", 401)]) {
			expect(endFailure(e, { missingOk: false, hydrated: false })).toBe("error");
		}
	});

	test("a kept copy stays, marked as one, only when the server could not be reached", () => {
		expect(endFailure(network, { missingOk: false, hydrated: true })).toBe("cached");
		expect(endFailure(new ApiError("Server error", 500), { missingOk: false, hydrated: true })).toBe("error");
	});

	test("a 401 drops the kept copy: the server no longer lets this page in", () => {
		expect(endFailure(new ApiError("Unauthorized", 401), { missingOk: false, hydrated: true })).toBe("drop");
	});

	test("a live conversation's file the server no longer finds is an empty history, kept copy or not", () => {
		for (const hydrated of [false, true]) {
			expect(endFailure(new ApiError("Not found", 404), { missingOk: true, hydrated })).toBe("empty");
		}
	});
});
