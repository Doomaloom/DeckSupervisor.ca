# DEC-90 · Attendance and Results

From `frontend`, run `node_modules/.bin/vite build --config design/attendance-results/vite.config.mjs`. Serve the resulting `dist-phone/design/attendance-results/index.html` alongside the app’s public fonts. The demo has no production route or API calls.

Compare the five workflows using the top bar. Each starts from a separate copy of the same twelve fictional classes, with February 7 as the current lesson. Changes stay in memory for the current page. Reset restores the active example. Changing role clears undo history and limits the instructor to Jordan Lee’s four classes. The sidebar provides visual context only.

| Design | Try it | Main tradeoff |
| --- | --- | --- |
| Cards | Mark the remaining swimmers present, then switch to Submitted results. | Familiar roster with a longer scroll through many classes. |
| Register | Change a cell, then select a different date. | Dates stay visible together, with fewer columns on a phone. |
| Roll call | Mark one swimmer, skip the next, and choose Review class. | Large touch targets, one swimmer in focus. |
| Coverage | Select a gap, fill it, then jump to the next gap. | Gives supervisors a session overview with an extra step to reach a swimmer. |
| Skills | Select a drill and filter to swimmers who need practice. | Compares one skill across the group, with a separate detail view for the others. |

Open Clara Scott’s conflicting marks in Splash 1, class 3041. Compare the submitted values as a supervisor and an instructor. The demo uses four representative skills per class from the app curriculum. Times and outcomes are sample values. It simulates review and corrections without persisting or printing official results.
