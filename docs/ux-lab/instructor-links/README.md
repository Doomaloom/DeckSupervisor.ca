# DEC-92 · Instructor search

Open `/design/instructor-links/index.html` alongside the Report Cards and Sign In studies and the app fonts. Choose the Alex Chen who taught Splash 3 at Cedar Pool. Each tab resets the fictional search. Try selecting the other Alex Chen, changing your choice, or keeping a name without an account. Save only checks the example in memory.

| Concept | How to recognize Alex | Tradeoff |
| --- | --- | --- |
| Shared sessions | Expand shared classes at Cedar Pool. | Familiar for returning instructors. Requires visible shared history and a fallback for new staff. |
| Masked email | Match the visible parts of alex.c@example.org. | Quick to scan. Reveals a partial address and can still produce lookalikes. |
| Exact email | Enter alex.c@example.org under the duplicate name. | Keeps addresses out of the list. Supervisors need the full address. |
| Staff code | Filter using 4826. | Easy to read aloud. Needs assigned codes and a way to resolve collisions. |
| Handles | Search @alexswims and check the full name. | Supports everyday names. Instructors need to choose unique handles. |

These are alternative designs. The live name search currently suppresses ambiguous accounts. The extra identity fields in these mockups are fictional. Production authorization and account lookup remain unchanged.

## Round two · One instructor field

Open [the unified field comparison](./index.html?study=fields). Each tab starts with Alex. Choose the account at Cedar Pool, then tap the selected name to edit it. Try a different spelling or keep an unlinked name. Saving checks only the example in this tab.

- **Rows** puts the pool beside each matching name. The whole row is selectable.
- **Chips** wraps suggested contacts inside the input, like an email recipient field.
- **Grouped** expands the two Alex Chen accounts only when you choose that name.
- **Tiles** shows two identities side by side when there’s room.
- **Inline** shows a single suggestion. Use the counter to cycle between matches.

Use the up and down arrow keys to navigate, Enter to choose, and Escape to collapse suggestions. Backspace on the selected identity returns to editing. The original comparison remains available without the query parameter.
