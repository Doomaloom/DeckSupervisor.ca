# DeckSupervisor UI and UX overhaul

## Home and navigation — agreed direction

Use the [grouped sidebar](docs/ux-lab/navigation/grouped.html). Rename Dashboard to **Home** in the product. Home is the landing page and session library for both roles.

- Show a gallery of all active sessions the signed-in user can access. Give users three clear actions on Home — **Upload CSV**, **Watch tutorials** and **View past sessions**.
- Move a session to **Past sessions** automatically after its final lesson ends, even if it has never been archived. This move leaves its archive status and permissions unchanged. Staff can finish marks, reports and printing wherever their existing access allows.
- On opening an existing session, check whether its data is already loaded and available in the current private workspace. If so, continue directly. Otherwise prompt for the CSV for that session before continuing. Having loaded another session’s CSV is insufficient. Apply this to both roles and to session switches.
- The user who creates a session is its supervisor. Instructors join through instructor linking. Each user has exactly one of these roles in any given session. A user can supervise one session and teach in another.
- Show only the grouped tools for the selected session’s role. Derive the role from the session relationship and update the sidebar on session changes. Do not offer a manual role switch for the same session. Keep Home accessible from each session.

## Appearance

Use Pool blue as the default light palette with Rubik, 4px control corners and 6px card corners. Offer Night swim as dark mode. Give the sidebar a distinct blue surface against the dark workspace and keep the selected page and keyboard focus visible in both modes. See the [grouped demo](docs/ux-lab/navigation/grouped.html) and [palette tokens](docs/ux-lab/navigation/palettes.css).

## Mobile experience across the entire app

Every screen, workflow and UI state must work well on mobile as well as desktop. Cover navigation, setup, forms, lists, dialogs, menus, editing, empty states, errors and confirmations in both Pool blue and Night swim. Design for touch, small screens and the on-screen keyboard. Keep the current session and primary action easy to find. Avoid horizontal page scrolling, clipped controls, hover-only actions and focus hidden behind fixed controls.

Preserve the existing mobile layouts the owner has already optimized. In particular, keep the shape, information order, controls and marking interactions of the instructor attendance page as they are. Check the existing mobile behavior before changing a page. Verify that shared navigation and theme changes do not disrupt those layouts.

For other pages, use design judgment within the agreed workflows and access rules. When the best mobile layout is unclear, use the previous brainstorm approach. Research relevant usability practices, have ten agents suggest alternatives, shortlist the strongest ideas and prototype the ones worth comparing. Test realistic start-to-finish tasks, then choose the clearest usable option independently. Respect decisions reserved for manual review.

Verify at narrow and typical phone widths, in portrait and landscape, with long content, touch input, keyboard focus, scrolling and theme changes. Check that users can recover from mistakes and resume interrupted work without losing context.

### Mobile Rosters — approved design

Use the [class-grouped mobile masterlist demo](docs/ux-lab/navigation/masterlist.html) as the reference. Preserve existing roster features, permissions and private workspace boundaries.

- Keep the session context, search field and filter button pinned above the scrolling results. Update results as the user types. Support partial and combined searches by swimmer, instructor, level, course code, time, meeting area and, where authorized, the last four digits of a contact number.
- Keep swimmers grouped by class even while searching. Follow the desktop order of start time, then service name. Keep simultaneous classes separate. Each card shows the class level, time range, instructor, meeting area when available, course code, swimmer count and a Print action.
- Show the number of matching classes and swimmers. Within each matching card, show the matching swimmers and their count out of the full class total. Allow filtering by instructor, start time and swimmer level. Sort names within each class by surname by default, with a first-name option.
- Expand a swimmer inline to see authorized details and edit their working level where permitted. Show individual overrides on the row. A level edit must leave the swimmer in their registered class and searchable by both registered and working level.
- Let users open the full class from filtered results and return to the same query, filters, expanded swimmer and scroll position. Typing a new query from a full class searches the session again. **Print always prints the entire selected class**, even when the search shows only one swimmer.

Verify with a surname shared across several classes, two classes starting at the same time, and a swimmer whose working level differs from their registered class. Check the return position and printed roster in both themes.

## Session creation — agreed direction

Use the task list interaction from [the setup demo](docs/ux-lab/checklist.html) for supervisors. Keep the existing workflows and make it clear where to start, what to do next and how to return to unfinished work. The decisions below supersede the demo’s example tasks.

### Entry and navigation

To start from a file, choose Upload CSV on Home and select one of the sessions found in it. Automatically open guided setup for a new or unconfigured session. Resume an unfinished session at the point the supervisor left it. Configured sessions should open without forcing another setup.

Keep the application header and replace normal sidebar navigation with the task list during setup. Highlight the next available action. Allow users to open any task whose prerequisites are met and revisit previous work.

Keep a visible exit to manual mode throughout. A supervisor who only needs to print one class should be able to go directly to Rosters and do that. Reflect work completed manually in the checklist automatically.

### Required tasks

1. **Add instructors.** Use the imported session details. Skip a separate details form and roster confirmation step.
2. **Build the schematic.** Preserve the existing controls for placing classes and assigning instructors to columns. If the saved schematic has missing assignments, warn the supervisor about what is missing and let them either fix it or mark the task complete anyway.

### Progress and imports

Preserve incomplete work across visits and devices for the signed-in account. Restore it when the supervisor uploads the same CSV or chooses the same session. Ask for a fresh CSV if private roster data is needed on that device. Respect the existing private workspace boundaries.

Only supervisors can update the shared roster. The newest CSV uploaded by a supervisor is the source of truth for shared registrations and setup progress. Do not let saved progress override newer registrations.

A linked instructor’s CSV upload loads data only into that instructor’s private workspace. It must leave the shared roster, setup progress and other users’ data unchanged.

### Printing

Once setup is complete, take the supervisor directly to the print centre with a visible option to leave. The session is configured even if the supervisor leaves without printing.

Keep **Day 1 printing** outstanding until the supervisor chooses **Mark printed** or **No printing needed**. Leaving the print centre or closing the print dialog keeps the task open. Neither choice clears items from the separate **Print updates** queue.

### Future compatibility

- Keep the Home gallery when API integration replaces the CSV step. Selecting an unconfigured session should start the same guided setup without a CSV upload.
- Instructors will eventually use tablets running deck-tab from `../rec-tablet/`. Keep printing independent so opening-day and ongoing paper sheets can be phased out.

## Print centre — approved design

Use [Pack preview](docs/ux-lab/print/library/index.html?pack), the Quiet shelf variation with illustrated pack contents. Keep the layout compact and use the existing print templates for realistic document previews. Omit the demo comparison tabs, sample data and simulation controls.

### Supervisor document library

1. **Day 1 pack** comes first. Show the total page count, three labelled thumbnails in print order and an **Open Day 1 pack** button. The thumbnails show the **Schematic**, **Masterlist** and **Instructor sheets**. Selecting one jumps to that section within the full pack. Keep the pack intact and update the page count as options change. Default to one combined print job and offer three separate jobs, one per section in the same order.
2. **Print updates** gets a dedicated row immediately below the pack, above individual documents. Show the number of changed classes in plain language, a visible accent when work is pending and a **Review changes** button. Show a quieter “All caught up” state when the queue is empty.
3. **Individual documents** offers separate preview cards for Instructor sheets, Masterlist and Schematic. Opening a card lets the supervisor customize and print just that document.

Keep the preview, page navigation, enlargement, customization, print action and return to the library easy to find. On phones, keep the three pack thumbnails and labels together, give the main actions full-width buttons and stack the individual documents as compact rows. Keep paper previews readable in both themes.

### Existing workflows and checks

Preserve the existing print options, output formats, permissions and private workspace boundaries. Keep per-class and selected-class reprints and dismissals. A missing local roster must be explained before printing. After a reprint, offer **Mark printed** and **Keep queued**. Only clear the confirmed revisions. Cancelling or failing to print must leave changes queued.

Instructors go directly to weekly plans for their linked classes. Preserve week navigation and the Combined, Together and Marking formats. Keep supervisor tools exclusive to supervisors.

Verify on desktop and mobile in both themes. Open the pack from each thumbnail and check the page count with covers enabled in both combined and separate printing. Verify that both ways of clearing the Day 1 task leave pending reprints intact. Print one instructor’s sheets and confirm that a cancelled reprint stays queued. Check the empty queue and a week without saved plans.
