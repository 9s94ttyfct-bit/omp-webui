---
title: Conversations, sidebar and history
summary: The sidebar list of conversations (grouping, filter, message search, semantic search, sort, pins, archive), ⌘K search, rename, delete, branches, export, automatic titles and how a transcript is shown.
settings: auto-title, keep-thinking, tool-timer, semantic-search, offline-cache
---

# Conversations, sidebar and history

## What it does

### The list

- Every omp session is listed, grouped by date (Today, Yesterday, Previous 7 days, Previous 30 days, …) and filterable by folder. The heading of the date group at the top stays pinned while its rows scroll under it (the next heading pushes it away). Above the list by date is the **Projects** section: named groups of conversations (see `projects-and-git`); a conversation in a project is listed under it and not by date. Conversations started with `--profile` or `--session-dir` are listed too; subagent and advisor transcripts are counted in their conversation, not listed on their own.
- **Sidebar footer**: the pages at the foot of the sidebar (Agent graph, Usage & cost, Plugins, Settings, Guard, as arranged) fold into one row of icons with the arrow on the version line, and unfold with the arrow at the end of that row (the fold is remembered per device: `ompw.navFolded`).
- **Sort** (button at the right of the list's first line): *Last activity* (default; date groups), *Created* (date groups by start time) or *Name A–Z* (one list under *By name*). In every order pinned conversations come first (in pin order), then conversations working now (running, waiting for the user's answer, or held by the quota floor).
- **Pinned** group: its heading folds/unfolds the pinned rows (the fold is remembered). Pins are omp's own (`session-pins.json` in omp's folder): `/pin` typed in a conversation or a terminal shows here, and a sidebar pin is what `omp --resume` lists first. A sidebar pin is made by a short-lived omp on a new session (`/pin <id>`), never by resuming the conversation, so it never forks it.
- **Row marks**: Pinned, Branch, and the live state: *Running*, *Open*, *Needs your input*, *Waiting for the quota to reset*, *Paused*, Light mode's feather.
- **Row menu** (⋯ on a row): Pin / Unpin, Archive / Unarchive, Export HTML, Open in terminal, Change folder…, Delete….
- **Archive**: hides conversations from the main list without deleting them. *Archived · N* at the right of the list's first line opens the archived list (*All conversations* goes back); command palette *Go to › Archived conversations* opens it too. The archive is kept by omp-webui (`archived.json` in its data folder), not by omp.
- **Select**: pick several rows (*Select all*) to Archive / Unarchive or Delete at once, after a dialog listing them.
- **Filter**: the field at the top is a fuzzy match on conversation names (and project names), with a time range (Today, 7 days, 30 days, All time). Names that hold the query as typed come first; names that hold its letters only spread out, and conversations matched by their project's name, follow under **Also matching**. From two characters on, an **In messages** group also lists conversations whose messages contain every word typed (any order, in one message), each with the matching line; a click opens the conversation at that message. 30 conversations at a time (*More results* adds 30, up to 199). The search waits for a 250 ms pause in typing. Tool calls, tool output, thinking and subagent transcripts are not searched.
- **Short words, case and letters in message search** (#229, #354, #400): a word of one or two characters (`测试`, `CI`) cannot use the full-text (trigram) index, so it is a substring scan of the messages the longer words leave (of every message when all are short), folded for every script (`ärger` finds `ÄRGER`, `пр` finds `Привет`; each case of a short word is asked for, since SQLite's `lower()` folds A–Z only), and with nothing to rank by the newest conversation comes first. The filters of the sidebar, Settings and the model picker (`shared/fuzzy.ts`) fold case, accents of Latin, Greek, Cyrillic, Arabic and Hebrew letters, full-width forms and ligatures (`ａｂｃ`, `ﬁ`), but keep kana with a voiced mark (`が` is not `か`) and Hangul syllables (`하` is not found in `한국어`) as the letters they are.
- **Semantic search** (off by default): Settings › Conversations & files › Conversations › *Semantic search*. Turned on, it downloads llama.cpp's official `llama-server` build for this computer (Metal on Apple silicon, Vulkan on Windows and Linux, CPU fallback) and the EmbeddingGemma 2 model (Q8_0 GGUF, about 310 MB; both pinned by size and SHA-256) into `<data dir>/semantic/`, embeds every message the full-text index holds (passages of about 1000 characters, 512-dimension vectors), and the sidebar filter then also lists, under **Related** after **In messages**, the conversations closest in meaning to what was typed (not those already listed above), each with its closest passage; a click opens the conversation at that message. No conversation or query is sent anywhere; the only network traffic is that download (repeated when it is turned on again after *Turn off and delete*). The model server is a child process on `127.0.0.1` with a random key, started when needed and stopped 1 minute after its last use (about 170–260 MB while loaded on an Apple M4 Pro). No batch is embedded while a conversation of this server is working (a turn in progress; omp run in a terminal is not seen; a batch already sent finishes): indexing, the first one included, waits and then takes up what was written meanwhile, so the newest messages are found only under **In messages** until then. A search typed meanwhile is still answered from what is indexed (it loads the model for its query). The card shows download progress, indexing progress, the device it runs on and the disk it takes; *Turn off and delete* stops the model server and deletes `<data dir>/semantic/` (the build, the model and the index).
- **⌘K search** (Ctrl+K elsewhere; command palette): full-text search across every message of every conversation, plus *Go to* entries (pages, Questions, Archived conversations). While the server is still indexing (first start, after an update) it says so and results may be partial.
- **Rename**: the pencil in a conversation's header (*Rename conversation*). Done through omp (`set_session_name`).
- **Delete**: row menu *Delete…* or Select › Delete. omp deletes the transcript and its subagent transcripts (omp's `/session delete`); it cannot be undone.
- **Automatic titles**: after the first reply omp names a new conversation with its title models (one small model call). The server does it, so it happens even with no page open.

### Branches

Edit a prompt or regenerate a reply to create a branch and flip between versions with ‹ 1/2 ›; *Branch from here (new conversation)* under a reply forks a new conversation. Branches are omp session files linked by `parentSession`, shown as one tree; the side panel's Branches tab lists every file of the family with its last prompt and size.

### The transcript

- A conversation opens on its latest part (the last 200 entries or 1 MiB, cut at a prompt); *Show earlier messages* and *Go to the first message* load more.
- **Thinking** is shown while the model thinks and folds away once it answers, unless *Keep thinking expanded* is on.
- **Tool-call timers**: a running call shows a ticking clock on its card and a finished one how long it took (also when reopened later): for all tool calls, shell commands only (`bash` and the user's own `!commands`), or off.
- **Start times**: each reply and tool call shows the clock time it started (`14:32:07`; with the date when not today), 24-hour, in the page's language and time zone; the full date is the tooltip.
- **Paused conversations** (frozen with Pause in the composer) stay paused across quitting the app or restarting the server; their tool cards say *Paused*. See session-controls.
- **Folder**: a conversation runs in its folder and follows omp's `/move` and `/wt`. **Change folder…** (v0.17.0; the row menu, or the folder on the status line under the message box) opens the folder picker on its folder and has omp `/move` it to the one picked: omp works there from then on and files the transcript under that folder's group of its sessions directory; nothing in the old folder or the new one is moved or changed. A conversation with no process gets one for the move, ended after; the one on screen follows to its new file. Refused while it works, waits for an answer or is paused, and while a terminal's omp has it open. In the home folder the server starts omp with `--allow-home` so omp works in `~` (not a temp dir). If the recorded folder no longer exists (or none is recorded), the server refuses to open it, names the folder, and the page asks the user to choose a folder to start omp in; **Change folder…** also works on such a conversation (v0.18.5): it is moved to the folder picked and opens there.

## Where it is

- Sidebar (left): New chat, the filter row (with the **Folder** funnel button: a flat list of folders), the **Projects** section, then *Select*, the sort button and *Archived* on the list's first line, then the list. A conversation's ⋯ menu has *Move to project ›*; *Select* has *Move to project*.
- ⌘K / Ctrl+K anywhere: search palette.
- Conversation header: rename pencil, download button (export).
- Settings › Conversations & files › Conversations: *Name new conversations automatically*, *Keep thinking expanded*, *Show how long tool calls run* (All tool calls / Shell commands only / Off).
- Settings › Conversations & files › Offline cache: per-browser toggle (`ompw.offlineCache`; on by default in the installed app, which saves that default so tabs of a browser sharing its storage follow it, off in browser tabs). While on, the sidebar list and the latest part of up to 20 conversations (opened ones and the 5 most recent) are kept in IndexedDB (`ompw-offline-v1`) and the app itself in the service worker's `ompw-` caches, for opening at once and read-only browsing without a connection. Switching it off, *Clear offline cache* and a `401` delete all of it; while off the service worker keeps nothing (and is unregistered unless push needs it).

## Settings

| Key | Values | Default | Effect |
|---|---|---|---|
| `ompw.autoTitle` | `on`, `off` | unset (= on) | Synced preference. Whether the server names new conversations after the first reply. |
| `ompw.keepThinking` | `on`, `off` | unset (= off) | Synced preference. Keep thinking blocks expanded after the answer arrives. |
| `ompw.toolTimer` | `all`, `shell`, `off` | unset (= `all`) | Synced preference. Which tool cards show how long they ran. |
| `ompw.sessionSort` | `activity`, `created`, `title` | unset (= `activity`) | Synced preference. Order of the sidebar list (Last activity / Created / Name A–Z). |
| `ompw.pinnedFolded` | `on`, `off` | unset (= `off`) | Synced preference. Whether the sidebar's Pinned group is folded. |
| `ompw.navFolded` | `on`, `off` | unset (= `off`) | Device preference (kept per device, shared only by the pages of this computer). Whether the sidebar's footer pages are folded into a row of icons. |
| `ompw.cwd` | a folder path (free text) | unset | Synced preference. The folder of the last new conversation (Settings › Model config reads it as the project). It no longer picks New chat's folder: New chat makes a new project, and an entry point with a folder opens `#/new?cwd=<folder>`. |

| Variable | Values | Effect |
|---|---|---|
| `OMP_WEBUI_AUTO_TITLE` | `off` | Environment variable read by the server: turns automatic titles off whatever `ompw.autoTitle` says. |

## API routes

| Route | Methods | Access | Purpose |
|---|---|---|---|
| `/api/sessions` | GET | token | The conversation list. With request header `x-sessions-since: <cursor>` only what changed (`{ changed, removed }`); otherwise the whole list. Answer header `x-sessions-cursor`. |
| `/api/session` | GET | token | One transcript, by `?file=<session file>`. |
| `/api/family` | GET | token | A window of a conversation's history: `?file=` and `view=tail\|before\|after\|around\|stats`, with `at` (entry id; required except for `tail`/`stats`), `leaf`, `limit` (max 200 entries). Without `view`: the whole lineage (all branch files). |
| `/api/search` | GET | token | Full-text search: `q`, `limit` (default 50), `file` (one conversation, uncapped), `conversations=N` (best hit per conversation, up to N), `all=1` (every word in one message). Header `x-search-index: indexed/total` while indexing. |
| `/api/session/rename` | POST | token | `{ file, title }`. Refused (409) while another omp process (e.g. a terminal) holds the conversation for writing. |
| `/api/session/delete` | POST | token | `{ file, trash? }`. Deletes through omp's `/session delete` and unarchives it; then moves `trash` (picks from the preview: `{ path, real, git }`), if any, to the Trash and answers `{ ok, trashed: { moved, notMoved } }`. Refused (409) while it is working, waiting for an answer or paused, or open for writing in another omp. |
| `/api/session/delete-preview` | POST | token | `{ files: [...] }`: what the delete dialogs offer to move to the Trash, nothing moved: `{ trash, previews: [{ file, folder, deps }] }` (`trash` false: this server has no Trash command, and offers nothing). Each path with its size, git work at risk, and why it is refused, if it is (`server/sessions/cleanup.ts`). |
| `/api/session/move` | POST | token | `{ file, liveId?, folder }` (`liveId` for a new chat that has no file yet): omp's `/move` to `folder`, an existing directory (400 otherwise). Answers `{ file, cwd }`, where the conversation is now; an archived one stays archived. Refused (409) while it is working, waiting for an answer or paused, or open for writing in another omp. |
| `/api/sessions/delete` | POST | token | `{ files: [...], trash? }` (`trash`: `{ [file]: picks }`): bulk delete, one at a time; answers `{ deleted, failed: [{ file, error }], trashed: { [file]: { moved, notMoved } } }`. |
| `/api/pins` | GET, POST | token | GET: the pinned session files (omp's pins). POST `{ file, pinned }`. |
| `/api/archive` | GET, POST | token | GET: archived session files. POST `{ files: [...], archived }`. |
| `/api/export` | POST | token | `?file=`: the conversation as a self-contained HTML download (`omp --export`, hardened by the server so opening it runs no unexpected script and loads nothing but omp's pinned viewer scripts). |
| `/api/blob/<sha256>` | GET | token | An image or file omp stored in its blob store (`~/.omp/agent/blobs`), by its 64-hex SHA-256; cached as immutable. |
| `/api/semantic` | GET | token | Semantic search's state: `{ state: off\|installing\|on\|failed, supported, downloadBytes, canChange, download?, index?: { indexed, total }, device?, diskBytes?, failure? }` (`canChange`: this page may turn it on or off). |
| `/api/semantic/search` | GET | token | `q`, `conversations=N` (default 30): the conversations closest in meaning, best first, one passage each (`{ file, entryId, role, snippet, timestamp, score, title, cwd }`); `[]` while it is off. May start the model server first. 503 when the model server cannot answer. |
| `/api/semantic/on` | POST | token (the person's own page; 403 to any other) | Turn it on: download and verify what is not there yet, then index. 409 on a computer with no build. Answers the state. |
| `/api/semantic/off` | POST | token (the person's own page; 403 to any other) | Turn it off and delete everything it downloaded and made. Answers the state. |

## Limits and caveats

- Message search needs at least two characters; it skips tool calls, tool output, thinking and subagent transcripts. Results may be partial while the index is built.
- Semantic search is off until the person turns it on (a download of about 330 MB). The first indexing takes minutes (about 40 messages a second on an Apple M4 Pro); results are partial meanwhile. It finds conversations related in meaning, not exact words: use the filter's **In messages** for those.
- Delete is permanent and removes subagent transcripts; it is refused while the conversation works, waits for input or is paused (stop it first) and while a terminal's omp holds it.
- Archive and pins are different stores: archive is omp-webui's; pins are omp's and shared with the terminal.
- `/api/family` without `view` returns the whole lineage and can be large.

## Security notes

- All these routes are open to any page holding the access token, including a remote (tunnel) page: such a page can read, search, rename, archive, export and delete conversations.
- Exported HTML is made inert (content policy, raw HTML shown as text, unsafe links refused).
- An agent must not delete or rename conversations unless the user asks; deletion cannot be undone.
