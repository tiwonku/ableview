# AbleView roadmap

Build specification: [`ableview_spec_from_claude.md`](./ableview_spec_from_claude.md).

## Milestone status

| Milestone | Description | Status |
|---|---|---|
| M1 | Skeleton + ingest + simulator | ✅ done |
| M2 | Sheets sync + offline cache | ✅ done |
| M3 | Fuzzy matcher | ✅ done |
| M4 | View server + first view | ✅ done |
| M5 | Remaining views + admin/status | ✅ done |
| M6 | Hardening | ✅ done |
| M7 | Admin settings GUI | ✅ done |
| M8 | Sheet row editor | ✅ done |
| M9 | Waveform + playhead (offline cache + OSC playhead; bestMatch winner when matched, every watched deck when unmatched) | 📋 planned — [`docs/plans/M9-waveform-playhead.md`](./docs/plans/M9-waveform-playhead.md) |
| M10 | Session cue log (JSONL: watched-track clips + sheet matches, Art-Net timestamps, settings UI) | ✅ done |
| M11 | Show-box launchers — Windows + macOS parity (optional Inno; extends M6) | 📋 planned — [`docs/plans/M11-show-box-launchers.md`](./docs/plans/M11-show-box-launchers.md) |
| M12 | Multi-operator edit coordination (presence, revision, conflict warnings) | 📋 planned — [`docs/plans/M12-multi-operator-edit-coordination.md`](./docs/plans/M12-multi-operator-edit-coordination.md) |
| M13 | External deck monitor — Djay Pro multi-Mac program sources, on-air UI + session log | ✅ done — deck-bridge LaunchAgent, program UDP ingest, admin Program Sources, `deck_on_air` JSONL while the session log is on — [`docs/plans/M13-external-deck-monitor.md`](./docs/plans/M13-external-deck-monitor.md) |
| M14 | Moments — crew Stream Deck markers via Companion HTTP → session log JSONL; auto-start with timestamp session name; live title on operator views | ✅ done — [`docs/plans/M14-moments.md`](./docs/plans/M14-moments.md), [`docs/companion-moments.md`](./docs/companion-moments.md) |
| M15 | Setlist editor / viewer — named JSON lists of sheet rows, dedicated view, pin from list | ✅ done — [`docs/plans/M15-setlist.md`](./docs/plans/M15-setlist.md) |
| M16 | Palette view module — droppable 2–3 color look (`type: "palette"`) with linked harmony overlay; sits beside `type: "color"` until cutover | 📋 planned — [`docs/plans/M16-palette-editor.md`](./docs/plans/M16-palette-editor.md) |
| M17 | Set-local cue rows — one-off titles on the active setlist only, same sheet column names, never written to Google | 📋 planned — [`docs/plans/M17-setlist-local-rows.md`](./docs/plans/M17-setlist-local-rows.md) |

v2026 core scope (spec §10, §13) is complete. Items below are deferred, partial, or
post-v2026.

---

## Post-v2026 additions

| Feature | Description | Status |
|---|---|---|
| **Launch anticipation** | Ingest listens to `fired_slot_index` on the cue track; authoritative clip switches on scene fire before the quantization downbeat. OSC sim models the gap via `sim.quantDelaySeconds`. | ✅ done |
| **Sheet row editor** | Edit matched cue rows from admin; typed widgets for BPM, Cue/Pillar icons, RGB colors; `PATCH /api/sheets/rows/:rowId`; edit session locks row while clip changes. Service account needs Editor + `spreadsheets` scope. | ✅ done |
| **View-scoped row editor** | Operator views edit their configured fields by default; set `editable: false` to hide the button. Same widgets and edit-session locking as admin. | ✅ done |
| **Sheet row append** | Add cue rows on no-match from admin (full sheet) or operator views (view fields only; match column injected from clip); `POST /api/sheets/rows`; appends to Google Sheet, updates cache, rematches. | ✅ done |
| **Responsive operator views** | Viewport-fitted Band/Lighting/Visuals for ultrawide and short displays (e.g. Xeneon Edge 2560×720); multi-column fields, line-clamp + expand for long text. | ✅ done |
| **Session cue log** | Append-only JSONL (`track_clip` + `match` events in one file); watched-track clip changes + sheet match changes; Art-Net timestamp when live; admin toggle, session name → rotate file; sim auto-start optional. | ✅ done |
| **OSC clock rebroadcast** | UDP fan-out of Live transport: tempo, 1-based beat-in-bar, bar, `is_playing`, signature. Multiple destinations from admin settings. Clip/cue triggers still not sent. | ✅ done |
| **OSC breath envelope** | One global breath on the same OSC destinations as clock. Clock modes: Ableton song beat (freeze when Live stops) or Free BPM from wall clock. 30/60 Hz `/ableview/breath/*` (value, phase, cycle, inhale/exhale/hold). Phase offset in beats. Live shape editor + waveform at `/views/breath`. | ✅ done |
| **OSC color rebroadcast** | GrandMA colors (sACN) on the same OSC destinations as clock: `/ableview/color/fx/*` and `/ableview/color/look/*` (`main`, `secondary`, `accent`; three floats 0–1) plus `/ableview/color/live` (1/0). Changes only, capped at `oscOut.colors.rateHz` (default 30). Off by default; admin checkbox. | ✅ done |
| **bestMatch over watched tracks** | Match all playing watched clips; bpm-stem normalize (no key regex); optional ALS Folder soft key; Session per-deck match/confidence/winner. Cue track optional. `match.includeArrangement` (default off) keeps leftover Arrangement clips visible on the board without letting them win the cue. | ✅ done |
| **Setlist editor / viewer** | Named JSON setlists of cue-sheet rows; dedicated `/views/setlist` glance + editor; pin uses existing override. Auto-saves; switch/save-as for other nights. | ✅ done |
| **In-app moments** | Dope button on every view (`who` = view id) + typed note row on Set (below Log). Same `POST /api/moments` as Companion; green/red flash feedback. | ✅ done |
| **GrandMA live colors (sACN)** | Receive 8-bit RGB over sACN. Two independently mapped fixture triples: live FX (default U191, 500–508) and static look (default U191, 491–499), each with its own universe. Color cards split NOW into Look (left) and FX (right); admin labels SHEET / NOW. Flash and the session log use the static look plus `live_color` `hold`/`move` spans while FX is chasing. Settings dual preview + per-bus universe and start channels. | ✅ done |
| **Flash look** | Lighting/Visuals clip-head **Flash** copies live GrandMA RGB onto the matched cue row (`RGB_1`/`RGB_2`/`RGB_3`). Confirm overlay (sheet vs GrandMA); write all 3 or tap one slot. Short/wide layout for Xeneon Edge. | ✅ done |
| **Admin dashboard** | 16:9 board mode on Admin (`Dashboard` / `Detail` toggle). One palette, art, keys, role notes, session decks — not a collage of operator views. `?mode=dashboard` or kiosk defaults to the board; preference in `localStorage`. | ✅ done |
| **Show capture** | Optional live copy of the session JSONL to the show website. `seq` / `lineId` are per log title. Disk write stays on the log path; HTTP drains a queue. Set-view **Site** checkbox. `SHOW_CAPTURE_URL` and `SHOW_CAPTURE_SECRET` in `.env`. | ✅ done |
| **Logged sets + EDL** | `/views/sets` lists session logs (link from the Set log bar, not a nav tab). One set exports a Resolve timeline-marker EDL: songs from collapsed `match` rows, dopes, optional notes, session-clock stamps. | ✅ done |
| **Show timer** | Milestones on the set (show start, set break, curfew). Countdown module (`type: "timer"`) on any operator view. Clock matches the session log: live Art-Net, otherwise the show-box clock. | ✅ done |
| **Breath visualizers** | Example shader pages at `/views/breath-viz` for OBS browser sources and TouchDesigner Web Render TOP. White mask-style orb/rings/wash: full mode is white on black, overlay is white with alpha. Follow the breath-engine clock only. Linked from `/views/breath` only; hidden from operator nav. | ✅ done |

---

## Partially implemented (spec gaps)

These are mentioned in the spec but not fully built. The app works without them using the
default `bestMatch` strategy and the other sim drivers.

| Item | Spec ref | Current state |
|---|---|---|
| **`scene` / `mostRecent` cue strategies** | §6 | Config-valid; `bestMatch` and `track` are implemented. `scene` / `mostRecent` fall back to first fired-or-playing watched clip for ingest hint. |
| **Manual sim driver from admin** | §7 | Admin sim panel (internal mode): fire/clear, pause/resume, prev/next, clip picker from scenario or sheet. OSC sim mode still has no manual controls. |
| **View field maps in admin** | M7 scope note | Still edited in local `config/config.json` (or SSH). Admin covers ingest, sim, sheets, and match — not per-view layouts. |
| **`.env` secrets in admin** | M7 scope note | `SHEET_ID`, service account key path, and `HTTP_PORT` remain in `.env` only. |

---

## Future work (explicitly out of scope for v2026)

From spec §11 — design leaves extension points; no code ships for these yet:

- **OSC clip/cue rebroadcast** — emit matched clip triggers to lighting consoles (GrandMA3, etc.)
  from the internal event bus. Clock (tempo / beat / bar / transport) already ships as `oscOut`.
- **Waveform + playhead** — planned as **M9**: offline PNG/manifest from `.als` + project
  audio; read-only `playing_position` per watched deck. Matched views show the winning
  clip only; unmatched views show a wave on each playing-clip chip. Build plan:
  [`docs/plans/M9-waveform-playhead.md`](./docs/plans/M9-waveform-playhead.md).
- **Write-back to Ableton** — will not be built; NFR-1 is permanent.

---

## Future ingest hardening (post-v2026)

From spec §6:

- **Send-only Max for Live device** — observe playing clips and **broadcast/multicast** OSC
  one-way (no inbound write surface, IP-independent fan-out). Would plug into the same ingest
  interface as AbletonOSC; swapping sources should not require an app rewrite.

---

## Open decisions

From spec §12 — confirm with the maintainer before hardcoding show-specific assumptions:

| ID | Topic | Status |
|---|---|---|
| OD-1 | Authoritative cue source | **Updated** — default `bestMatch` over watched tracks; optional `track` strategy still available. |
| OD-2 | Implementation language | Node.js in use; Python + FastAPI remains a valid alternative with the same architecture. |
| OD-3 | View names + sheet columns | Example field maps in `config/config.example.json`; confirm real operator views and columns per show. |
| OD-4 | Match column + aliases | Confirm which sheet column clip names match against and whether aliases are maintained. |
| OD-5 | Hardware / OS | Linux/Pi + systemd and Windows NUC + NSSM both supported; pick per deployment. |
