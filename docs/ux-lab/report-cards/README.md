# DEC-85 Report Cards study

Serve this folder at `/design/report-cards/` beside the sign-in study at `/design/sign-in/` and the app's public fonts at `/fonts/`. Open `index.html` and switch layouts using the top bar. The hash links open a particular concept directly.

| Layout | Try this | Tradeoff |
| --- | --- | --- |
| Ledger | Sort payroll high to low or show changed instructors first. | Saved counts and changes are easy to compare. Long level lists can wrap. |
| Matrix | Select Splash 3 to see who receives the 23 cards. | Columns show the whole team at once. Phones use a list with a level selector. |
| By instructor | Start with Maya and use Next to assemble each person's cards. | The selected person gets a large handout list. Comparing levels across people takes more clicks. |
| By level | Select a physical stack such as Splash 1 and distribute it across the team. | Payroll stays visible. Select All levels to restore complete breakdowns. |
| Cards | Toggle Compact and compare the six individual handouts. | This resembles the existing guest page. Payroll totals are spread across the grid. |

The roster is fictional. Maya's mixed group has four Splash 1 and three Splash 3 bookings. Two waitlisted swimmers are excluded. One private booking has a recorded level and the other uses the Private Lesson fallback. The expanded session has 198 cards, up from 195 saved. Saving changes the demo in memory across layouts. The reset arrow restores the starting counts.

Use Guest for a read-only view or Programmer to see saved centre and term totals. These are visual examples of access levels. This study makes no API calls and does not implement authentication or production count calculations. The sidebar shows the surrounding app for context.

## Instructor card refinements

Open [the card comparison](./index.html?study=cards). Original restores the first-round Cards layout. The five alternatives move saved totals into **Review and save** and remove the density toggle, tinted headers and row rules.

- **Plain** keeps the original scan order and uses whitespace to separate levels.
- **Inline** groups quantities and level names in a short line beneath each total.
- **Side** puts payroll numbers on the left so they align vertically.
- **Columns** gives each level a separate column with its quantity underneath.
- **Fold** starts with payroll totals only. Expand any combination of instructors to see their quantities.

Try comparing Maya and Noah, then reviewing the two changes. The simulated save updates just the comparison in this tab.

## Following a level across Plain

Open [the row comparison](./index.html?study=rows). All six options use the same Plain component with identical level order and sample bookings. Maya and Sofia have eight distinct levels each. Noah has ten, with two Little Splash 2 groups contributing six and five cards to the same row. Liam has six levels, Zoe has four and Evan has none.

- **Dots** connects each name to its quantity with dotted leaders.
- **Bands** gives alternating rows a pale background.
- **Lines** separates adjacent rows with fine rules.
- **Close** aligns quantities just beyond the longest label in each card.
- **Qty first** puts the quantity directly before the level.
- **Plain** retains the original spacing for comparison.

Try finding Noah's Splash 4 count and Sofia's Splash 6 count in each view. The answers are seven and ten. Switching views keeps the scroll position so you can compare the same instructor on a phone.
