# Full-time workflow limitations

Follow-up work is tracked in [DEC-109](https://linear.app/frankkocun/issue/DEC-109).

Use a disposable test session and fictional rosters for these checks.

## Instructor Requests (DEC-107)

**Save for confirmation** keeps choices in page memory. Only confirmation writes a shared assignment and locks the class.

1. Use two unlocked group classes, 101 and 102, at the same centre, time and weekday in the same term. Have one booked swimmer in each class request Alex.
2. Upload the requests and roster CSVs and select **Build Summary**. Both classes should show **Tie · choose** in **Requests**.
3. Select **View class** for 101, open its card in **Schematics**, choose Alex for 101 and select **Save for confirmation**. In **Requests**, check that 101 shows **Waiting confirmation**.
4. Reload, upload both CSVs again and select **Build Summary**. Both classes show **Tie · choose** again.

After the reload, repeat step 3. Keep the page open, reopen the class card and select **Confirm and lock**. Before handing off, verify that class 101 shows **Confirmed · Alex**. The confirmation message can report zero or only some of the selected assignments.

**Open question** — Should pending choices survive reloads for the reviewer alone or also be visible to other full-time reviewers?

## Private lesson family members (DEC-93 and DEC-102)

Shared roster counts and report card totals can omit a family member or count them twice.

### Older additions stored only on one device

Use an existing legacy test roster on device A with Jan King booked and Pat King added only on A. In full-time **Rosters**, compare the two local names with **1 enrolled**. Pat has no shared booking link. Using **Add student** while signed in today creates that link, so it cannot reproduce this case.

### A linked swimmer appears in a later CSV

1. In a fresh private class with only Jan booked, have the responsible supervisor sign in on A and use **Add student** to add Pat to Jan’s booking.
2. On device B, with no prior local roster, have the responsible supervisor import the complete session CSV through **Rosters**. Keep Jan’s booking unchanged and include Pat as a booked swimmer in the same class.
3. Refresh full-time **Rosters**, open the class and use **Preview names from a roster CSV** with that file. This preview is read-only. Expect **3 enrolled** alongside two CSV names. Without A’s prior roster, the importer cannot match Pat’s name to the manual entry, so both entries count.

### Checking totals before handoff

Keep the original device copy. Where possible, import the complete CSV on the device holding the prior roster. Compare the class count in **Rosters** and **Report Cards** with the booking list before adding or removing anyone. A CSV refresh alone cannot establish a missing legacy link.

**Open questions** — How should staff verify legacy additions before linking them? How should an import on another device reconcile a manual entry when names are ambiguous?
