import type { en } from "../offline.ts";

export const zh: { [K in keyof typeof en]: string } = {
	indexTitle: "离线缓存",
	title: "离线缓存",
	hint: "在这个浏览器里保存对话列表、至多 {limit} 个对话（你打开过的和最近的 5 个）的最新部分，以及应用本身，让应用秒开，没有网络时也能阅读这些对话。能使用这个浏览器配置文件的人都能读到保存的内容。",
	toggle: "在这台设备上保存对话",
	toggleStandaloneHint:
		"安装后的应用里默认开启。关掉它会删除保存的全部内容；“清空”以及服务器拒绝这台设备（它的访问令牌不再有效）时也会删除。",
	toggleBrowserHint:
		"浏览器标签页里默认关闭，关闭时什么都不保存。从这个浏览器安装的应用与它共用这个设置。关掉它会删除保存的全部内容；“清空”以及服务器拒绝这个浏览器（它的访问令牌不再有效）时也会删除。",
	cachedCount: "已保存 {n} / {limit} 个对话",
	nothingKept: "这台设备上没有保存任何内容。",
	clear: "清空离线缓存",
	cleared: "已清空离线缓存。",
};
