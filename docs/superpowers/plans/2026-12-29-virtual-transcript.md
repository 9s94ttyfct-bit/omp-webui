# Virtual conversation history implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the newest message reachable and the line being read steady as very long sessions grow, locally and remotely.

**Architecture:** Keep the server’s branch-aware history windows. Separate the latest snapshot from the window being read. A single measured list of prompt, work, answer and notice blocks owns layout; reading intent decides whether to follow, restore or wait for the latest window. Preserve short conversations without extra unmounts.

**Tech Stack:** Bun, TypeScript, React, the existing TanStack Virtual, Playwright. No new runtime dependency.

**Spec:** Option C: replace incremental DOM accumulation and independently moving step windows. Retain caching, branch, search, attachment and keyboard behavior. Tuning page size cannot repair stale replies; merely coordinating the old windows would still retain off-screen DOM.

## Global Constraints

- Changes in the web client must respect remote identity and explicit branches. Do not fetch the whole conversation, log conversation contents, or resend a prompt to reconcile a read.
- Keep visible messages and open controls stable. Test the viewport, not just whether text exists somewhere in the DOM.
- Keep CI and release signing on GitHub-hosted runners. No new jobs or self-hosted agents.

## Review Focus

- An older page arrives after a newer tail or a session switch.
- The first read after a stream ends has no saved answer; two roles share a timestamp.
- A user scrolls up in an active turn that finishes or is extended at its head.
- An expanded card leaves the viewport and returns, or a search hit is outside the rendered rows.
- A return to latest is interrupted by manual scroll, failure, or a second navigation.

---

### Task 1: Branch-aware page and tail coherence

**Files:** `web/src/store/history.ts`, `web/src/lib/history.ts`, `web/src/store/remote-history.ts`, related history unit tests. Keep `History` compatible except `showLatest(signal?: AbortSignal): Promise<boolean>` (true when the latest data was committed). Add `readingHistory?: boolean` to `HistoryOptions` to prevent replacing a reader on non-overlapping background refresh. Do not edit ChatView/Transcript.

- [ ] Cover late after-page to 100 following a refresh to 101: the newer leaf, head, counts and later status must survive. Test trimmed, non-overlapping, and explicit-branch reads.
- [ ] Guard edge requests against obsolete destinations/generations, gate replacements and failure cleanup, and invalidate them on session changes. Reuse a bounded latest snapshot when returning from trimmed history, with server reconciliation and no cross-identity reuse. A cancelled return must not replace the window. Maintain continuity and existing branch/search/remote cache semantics; bound data growth in both paging directions, never discard the reader on an ordinary append.
- [ ] Run the history unit files with `bun test` and report the contract for integration.

### Task 2: Live-to-saved handoff

**Files:** `web/src/store/app.ts`, `web/src/store/live.ts`, `web/src/lib/live-keys.ts`, `web/src/lib/messages.ts`, relevant unit tests and `tests/e2e/stream-handoff.spec.ts`. Keep `LiveKeys.note/entry/overlay` compatible. Expose `pendingMessages(overlay: OverlayMessage[], path: SessionEntry[]): OverlayMessage[]` from `web/src/lib/live-keys.ts` for the renderer (or a pre-indexed equivalent agreed with integration). Do not edit ChatView/Transcript.

- [ ] Exercise a delayed saved reply after message_end, and a timestamp collision with another role. An unchanged read must not erase a real answer or cause duplicate rows.
- [ ] Match persisted assistant entries by suitable scoped identity, retain missing persistable replies through an empty read and reconcile via bounded reads. Respect non-persisted events, abort/detach and reconnect. Preserve DOM identity at handoff. No polling forever, no prompt retry.
- [ ] Run the affected unit files and report evidence; the shared browser checks run at integration.

### Task 3: Preserve interaction state across virtual row recycling

**Files:** `web/src/components/Message.tsx`, `web/src/components/ToolCard.tsx`, new `web/src/components/RowState.tsx`, related interaction components as needed, and `tests/e2e/virtual-interaction.spec.ts`. Do not edit Transcript, AgentTurn, ChatView, stores or i18n. Export `RowStateProvider` (one per transcript, takes children) and `RowScope` (takes `id: string` stable unique row key and children) from RowState.tsx. Neither may add DOM. Used by the renderer around messages. Outside provider retain ordinary local behavior.

- [ ] Exercise a manually expanded tool or thinking block through offscreen recycling on a long conversation, and ensure no state leaks to other rows or conversations.
- [ ] Preserve manual choices by stable row and subcontrol identity, not array position or timestamp alone, within a bounded per-transcript lifetime. Respect automatic behavior on stream completion and explicit user preference. Notify integration about modal/editor pinning needs. Do not retain message bodies, image data or component trees in the state store.
- [ ] Run affected unit files with `bun test`; browser checks at integration.

### Task 4: Browser coverage of continuous paging and virtual navigation

**Files:** `tests/e2e/history-*.spec.ts`, `tests/e2e/long-chat.spec.ts`, `tests/e2e/long-turn.spec.ts`, `tests/e2e/turn-hit.spec.ts`, `tests/e2e/chat-back.spec.ts`, `tests/support/long-history.ts` as needed. No product or CI edits. The renderer keeps `[data-testid=transcript]`, `[data-segment]`, `[data-entry-id]`, user/assistant and work-summary test ids. Segment wrappers may represent one step. `[data-page]` and show-earlier/later-steps are removed; step navigation is continuous. Show-earlier/show-later, show-first and Scroll to bottom still exist at history boundaries. Only a bounded range (plus focused or selected content) is mounted. Header buttons stay in the document even away from the viewport.

- [ ] Replace tests of accumulated DOM, old page geometry and step paging with real scrolling, mounted row bounds and in-viewport assertions. Keep behavioral coverage including search, branch, viewport placement, focus and request direction. A disappearing visible anchor must fail, not become zero drift. Measure real visible entries before and after delayed prepend, including long turns; ≤4 CSS px drift at rest. Distinguish a legitimate offscreen unmount from anchor loss.
- [ ] Cover one-click return to a delayed latest tail and continued following, and long-history browsing without mounting all traversed messages. Avoid sleeps, preserve failure sensitivity, and provide names of the cases.
- [ ] Integration runs the scoped Playwright files on both engines. Do not run local browser suites.

### Task 5: Single measured renderer and reader intent

**Files:** `web/src/components/{AgentTurn,Transcript,ChatView}.tsx`, `web/src/lib/{reading,entry-anchor,hand-scroll}.ts`, transcript CSS and localized strings; affected turn and navigation unit tests.

- [ ] Test stable row keys through a head join and step growth, folded answers, interrupted navigation and selected rows. Keep normal short-chat rendering and existing long-answer streaming optimizations.
- [ ] Build a flat, measured list of blocks including individual steps within long turns, with spacing, stable keys, fold state, search targeting, overscan, hand-directed prefetch and focus/selection retention. Avoid rebuilding all React rows on a token. Scroll the virtual range, not detached DOM. Remove obsolete competing compensation and timer-based holds.
- [ ] Coordinate following, reading and returning. Do not pin the old bottom during an async return. Abort on reader input, keep a retry path and visible new-output indicator. Restore by row and offset; keep sending independent of fetching.
- [ ] Exercise mobile and desktop navigation, delayed heights, 119→120 steps, 1,200-entry trim, long sessions and live handoff with unit, UI and browser checks.

### Task 6: Ship v0.34.0

**Files:** `package.json`, `release-notes/v0.34.0.md`, `docs/TECHNICAL{,.zh-CN}.md`, `.github/workflows/ci.yml`.

- [ ] Document user-facing behavior and add focused history checks to the existing hosted smoke step. Inspect the UI and compare scroll stability and mounted work on small and large inputs. Use the existing release gate for type, lint, build and platform validation.
- [ ] Integrate the verified feature branch on main. Dispatch `ci.yml` with `release=v0.34.0`; verify the published tag, checked commit and five nonempty release assets.
