# App shell

What surrounds every signed-in page: the sidebar, header, providers and response headers. The rules to follow are in `AGENTS.md`.

`app/(app)/layout.tsx` holds the providers, sidebar, header and capture window. `app/(app)/error.tsx` sits inside it, so a page that crashes keeps all of them, and a recording keeps its controls.

## Where a page starts

Pages scroll in `.app-scroll-root`, not the window, and start `--page-top` down, clear of the header. Next brings a new page to the top by itself, but it reads `scroll-padding-top` from `<html>` to decide whether it needs to, so `globals.css` sets it on both. `/people` draws nothing of its own (its list is in the layout), so `PeopleShell` does this for itself on arriving. Browser Back is different: Next leaves scrolling to the browser, which doesn't remember an inner area's place, so the page keeps the scroll of the one just left (People starts at its top).

## Sidebar

The rows are `NAV_ITEMS` and then `PROJECTS`, in `components/Sidebar.tsx`. The prerendered placeholder and the real sidebar draw them from there with the same pieces (`SidebarRow.tsx`), so they can't drift apart. The placeholder is only a picture: no links, and hidden from screen readers. An item says where the reader is with `at`: on its own page, or on one beneath it (Unfiled is beneath Projects). Unfiled has its own address, `/unfiled`: under `/projects/` it would be read as a project's id.

**The project tree** (`SidebarProjects.tsx`) sits under Projects, with Unfiled first. Where there is only room for icons it opens from the Projects icon instead: beside a collapsed sidebar, or in a drawer on a phone, whose sidebar is always icons. Both have a link to `/projects`, which the icon no longer is.

- Whether the list is open is kept in the browser, like the sidebar's width. Which folders are open is not; the ones above the page being read open by themselves.
- One row says where the reader is: the project's own, or Projects while the tree doesn't show that row.
- The numbers count everything inside a project (`branchTotals` in `core/projects/tree.ts`), as on `/projects`, and leave out projects being deleted. The delete dialog asks the server instead, because it must count those too.
- On a touch screen rows are taller, search text is 16px (an iPhone zooms in on a field with smaller text), and opening the tree doesn't put the cursor in the search, which would bring up the keyboard over the list.

**The frame is `h-dvh`, never `h-screen`.** On an iPhone `100vh` is the height with Safari's toolbar shrunk, 40px more than what shows, so the toolbar covered the account button. No extra spacing is needed. Playwright's phones have no toolbar and can't show this; the iPhone simulator can.

The header's search box is a button that opens search (`search.md`). On narrow screens it is only its icon. The editor's header has it on narrow screens only, on purpose: elsewhere ⌘K / Ctrl+K opens it there. Find & Replace shrinks to an icon there too, so the buttons fit a phone.

## Security headers

`next.config.mjs` sends them on every route. The content security policy only blocks plugins, a changed base address and framing. Don't add `form-action`: sign-in with Google or Microsoft, and sign-out, start as forms that redirect off-site, and Chrome blocks those. Script and connection rules need a report-only trial first (#195).

## Colours

`text-foreground` is ink in the light theme and paper in the dark one, so it replaces `text-ink dark:text-paper` exactly. Many older components still use the pair: change them when you are editing them anyway. Where the two themes use different strengths, the pair is a choice, not a leftover. Status colours have no roles yet (#197).

## Chosen, not missing

- **On an iPhone held sideways with Safari's tab bar showing**, the Projects icon is reached by scrolling the sidebar's icons.
- **The capture window loads with the shell.** Loading it on demand saved about 22 KB of 459 KB, measured in December 2026.
- **Fonts are not preloaded.** Nobody has reported a visible effect. Measure one before changing it.
- **Each tooltip has its own page listeners.** They dismiss it and decide when it may open again. The editor draws only the cards near the screen, which keeps their number down.
