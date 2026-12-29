# Mobile commands and drawer gestures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Single implementer; no subagents.

**Goal:** Let a phone user select a command above the keyboard and pull out either chat drawer without going back a page.

**Architecture:** Separate suggestions from sending. Keep the command list anchored to the composer but outside its clipping scroll container. Reuse the existing click-to-start conversation control and command hydration. Keep one swipe recognizer; reserve the browser's navigation edges before the direction lock where needed.

**Tech Stack:** React portals, TypeScript, Tailwind, Bun, Playwright Chromium and WebKit.

**Spec:** Confirmed in the conversation: both `/` and `／` suggest, only a pick converts; stopped chats start for “加载全部指令” only on request; swiping right opens conversations and left opens tools, including from the edge. Keep panel tabs and nested scrolling.

## Global Constraints

- No new dependency, model call, live user profile, desktop app restart or local CI run. Use a dedicated fixture server and output folder.
- Preserve the existing palette, keyboard navigation, explicit Back, path text, `@file` and the held-command notice. Do not intercept editing or selection gestures.

## Review Focus

- Repeating a dismissed `/` after erasing it reopens the menu.
- A keyboard or short scroll container cannot hide all the options.
- Sending unpicked `／status` does not open a dialog or rewrite the text.
- Loading a filtered catalog keeps the draft and never sends it, even if the catalog read fails.
- A short swipe, text field, link or horizontally scrolling code block must not accidentally navigate.

---

### Task 1: Mobile conversation input and gestures

**Files:** `web/src/lib/{slash,swipe-nav}.ts`, `web/src/components/{Completion,CompletionMenu,Composer,ChatView,NewChat}.tsx`, `web/src/store/{app,live}.ts`, `web/src/i18n/{chat-later,zh-CN/chat}.ts`, `web/src/index.css`, `docs/TECHNICAL{,.zh-CN}.md`. Tests: `tests/unit/slash.test.ts`, `tests/e2e/{phone-commands,swipe-nav}.spec.ts`.

**Interfaces:** `slashAt(text, caret)` recognizes the extra delimiter only for suggestions. `useCompletion` exposes whether a command name is being completed even with no matches. `ChatView.startLive` resumes once and hydrates; the load action is not a selectable command. `mountSwipeNav` keeps the existing axis, target and tab rules.

- [ ] Cover full-width tokens and unconverted sends (`expect(isCommand("／context", false, catalog)).toBe(false)`), a clipped phone list, retyping, manual cold load, retry and a real tap inserting the chosen chip. Cover both edges, own-gesture targets and the existing drawer and tab paths.
- [ ] Accept the new delimiter at command boundaries without normalizing drafts. Scope dismissals to the current edit. Preserve phone Return for a newline.
- [ ] Render the main menu outside clipping ancestors, sized to the visible viewport with touch-sized rows. Keep focus in the composer. Keep the explicit action separate from the listbox and show pending/error states without starting on input.
- [ ] Block horizontal overscroll on touch layouts and reserve eligible iOS edge starts with a cancelable listener. Do not modify the history stack or steal nested horizontal scrolls. Document the gestures and command behavior in both languages.
- [ ] Run `bun test tests/unit/{slash,swipe-nav,i18n-first-load}.test.ts` and targeted Playwright cases for phone commands, swipes, Return, slash accessibility and editing against an isolated web build. Expect all selected cases to pass. Check the actual UI in the built-in browser. Report the limit of simulated system gestures.
