# DEC-89 · Roster navigation

This study uses the existing RosterCard, MobileRosterCard, RosterFiltersBar, and CustomRostersPanel with 24 fictional classes and three custom groups. It adds family members on regular private lessons inside the study only. Nothing is written to a session. CSV imports, handoffs and other unrelated destinations are illustrative.

Build from the frontend directory with `node_modules/.bin/vite build --config design/roster-navigation/vite.config.mjs`. This produces a standalone demo under `dist-phone/design/roster-navigation/`. Serve alongside the app’s public fonts. It has no production route.

Try adding a family member to #3041, creating a custom roster, and returning to the same class. Switching designs keeps the data and filters. Each design retains its current editor draft while switching between classes and custom groups. Switching designs closes the editor. Reloading resets all sample data.

| Design | How to switch | Main tradeoff |
| --- | --- | --- |
| Tabs | Select either tab above the cards, or at the bottom on phones. | Always visible, takes vertical space. |
| Sidebar | Choose a dedicated destination under Session. | Full-width pages, one extra tap on mobile. |
| Drawer | Open Custom Rosters from the header and close to return. | Keeps the current class in place, covers part of it. |
| Split | Keep both panes visible or expand one to full width. | Independent scrolling, narrower cards. |
| Linked | Follow a group link above a source class and jump back via the source code. | Fast for related work, more links in the list. |

The ten brainstorm proposals covered tabs, a grouped sidebar, a side sheet, class links, time-based groups, a combined list, a title picker, split panes, separate sidebar pages and a phone switcher. The selected variants compare five ways to navigate while preserving the existing cards. The phone switcher is included in Tabs. Time grouping, mixed lists, extra pickers and a class tree would also change how supervisors find individual classes.
