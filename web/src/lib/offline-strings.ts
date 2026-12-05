import { lazyStrings } from "../i18n/index.ts";
import { en } from "../i18n/offline.ts";

export const useOfflineStrings = lazyStrings("offline", en, {
	"zh-CN": () => import("../i18n/zh-CN/offline.ts").then((m) => m.zh),
});
