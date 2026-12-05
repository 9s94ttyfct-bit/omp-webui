import type { en } from "../offline.ts";

export const zh: { [K in keyof typeof en]: string } = {
	indexTitle: "离线缓存",
	title: "离线缓存（PWA）",
	hint: "在此设备本地缓存最近的对话与侧边栏列表，实现秒开与断网只读查看；以 PWA 独立应用模式安装后默认开启。",
	toggle: "在此设备上缓存最近的对话",
	toggleStandaloneHint: "PWA 独立应用默认开启（退出或 401 鉴权失效时会自动清空）。",
	toggleBrowserHint: "普通浏览器标签页默认关闭，如需离线查看可手动开启。",
	cachedCount: "已缓存最近 {n} / {limit} 条对话",
	clear: "清空离线缓存",
	cleared: "已清空离线缓存。",
};
