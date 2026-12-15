# UX ideas for pidrassil

What to build next, ranked by value for effort. Sources: pi's RPC reference
(`docs/rpc-commands.md` in the pi-coding-agent package), the feature list of pi-web
(`@agegr/pi-web` README, another browser UI for pi), and the gaps listed in this repo's README.

## Cheap, high value (pi already has the RPC command)

| Idea | Why | How |
|---|---|---|
| `/` menu in the composer | Skills and prompt templates are pi's main power tools; today you must remember their names. | `get_commands` returns name, description and source; send the choice as a `/name` prompt. |
| Context meter and cost in the header | "9.5k tok" says nothing about how full the context is or what the chat cost. | `get_session_stats` gives `contextUsage.percent` and `cost`. Show a small ring, turn it gold near 80 %. |
| Compact button | Pairs with the meter: act when it fills up. | `compact`, optional instructions. |
| Steer vs queue while the agent works | Enter always steers today. Often you want "do this after you finish". | `follow_up`; e.g. Enter steers, Alt+Enter queues, and show the queue with `clear_queue`. |
| Rename a chat | Titles are the first message, cut at 90 characters. | `set_session_name`; double-click the title. |
| Thinking display | Listed as a gap. Seeing reasoning helps decide when to stop or steer. | Thinking blocks arrive in `message_update`; render collapsed like tool groups. |
| Esc stops the agent | Matches pi in the terminal. | `abort`; only when no popover or full view is open. |

## Medium effort

- **Branch from a message** ("edit and resend"). pi-web offers both a new session from an earlier message and an
  in-session branch. pi has `fork`, `get_fork_messages`, `clone` and `get_tree`.
- **Diff view for edits.** `edit` and `write` calls carry the old and new text in their arguments; the inspector
  could show a side-by-side or inline diff instead of raw JSON.
- **Quick switcher (Ctrl+K).** Jump to any chat on any machine by title; the sidebar is getting long.
- **Attention signals.** Put the count of chats that need you in the tab title and favicon. In the desktop app,
  Tauri can set a taskbar overlay icon and flash the taskbar button (`setOverlayIcon`, `requestUserAttention`).
- **Copy buttons** on code blocks and replies. The Clipboard API needs a secure context, so it works over
  `tailscale serve` (https) but not over plain http to a tailnet IP; fall back to `document.execCommand('copy')`.
- **Persist drafts** (text only) in `localStorage`; today they survive switching chats but not a reload.

## Bigger

- **Narrow screens and phones.** The point of a remote-first UI is checking agents from anywhere. Below ~900 px:
  sidebar as a drawer, panel as a full-screen sheet, larger touch targets, and a PWA manifest so it installs
  on a phone's home screen.
- **Dark theme** following `prefers-color-scheme`; most Windows users run dark mode.
- **File browser and upload** to the chat's folder (pi-web has this); attaching non-image files would then work too.
- **Desktop window state.** Remember size, position and maximized state between launches
  (`tauri-plugin-window-state`).

## Trade-off taken in this round

The frameless Windows window loses the Windows 11 snap-layout flyout on the maximize button. Getting it back
needs native hit-testing (`WM_NCHITTEST` returning `HTMAXBUTTON`), which a webview-drawn button cannot do
without platform code. Win+Z and edge snapping still work.
