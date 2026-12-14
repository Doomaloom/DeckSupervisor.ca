# Attendance print review at 2894e6a (D33)

Revision reviewed: `2894e6a` (develop `69061f9` plus docs) on branch `sr/m1-attendance-review`. Reviewer: Sonnet reviewer agent, coordinator-assigned. No application code, tests, fixtures, thresholds or tools were changed. No physical printer was used; all statements about margins and clipping are about the rendered PDF and its 144 dpi rasters (plus 300 dpi crops), not about any printer.

Tools: Chromium 159.0.8154.58; pdftoppm 26.11.0 (the existing record used 26.05.0); pdftotext 26.11.0; ImageMagick 7.1.2-36 Q16-HDRI; node v26.14.0.

## Runs and identity

- `npm run test:attendance-html-visual` was run twice, unchanged, from `frontend/`. Each run exited with status 46 (one per failed historical page) and printed SSIM/RMSE for 46 pages. The SSIM/RMSE output of the two runs is identical. This is the expected historical-comparison failure and is NOT a pass.
- Each run produced 23 PDFs, each exactly 2 pages, each page 792 x 612 pt (11 x 8.5 in letter). The 23 historical PDFs are also 2 pages letter each.
- All 92 PNGs (46 per run set at 144 dpi) are 1584 x 1224. sha256 of the 46 PNGs of run1 equals run2 for every page: **IDENTICAL**.
- All 46 page hashes of the current render equal `reviewed_69061f9_png_sha256` in the CSV, and all 46 historical hashes equal `historical_c315c45_png_sha256`.
- Every one of the 46 pages fails the historical thresholds (SSIM >= 0.98 and RMSE <= 0.05), as the record says. Values match the CSV to the printed precision.

Evidence: `/home/frank/Documents/rec-tec/.swimming-worktrees/evidence/m1-attendance-review/` (`run1/`, `run2/` PDFs, `run1.log`, `run2.log`, `exit.txt`, `png/run1`, `png/run2`, `png/hist`, `hashes.tsv`). `hashes.tsv` sha256 = `109be2627538383780d1674c0372c8ffa53e12acd08d8635f1b59ccd37035873`; it holds per page the current and historical PNG sha256, CSV match flags, token counts and SSIM/RMSE.

## Verification of the 46-row record

Counting method used: `pdftotext -layout` per page, lowercase, tokens = runs of `[a-z0-9]+`, compared as a multiset (order, punctuation and case ignored). This is my reading of "words and numbers ... ignoring order, punctuation and case"; the CSV does not state a method.

- `same_word_number_counts`: my result equals the CSV on all 46 rows (True on the 44 standard pages, False on both Splash Private pages).
- Hashes, SSIM, RMSE, template, page and side: no difference on any row.
- Disposition: all 44 standard pages and both private pages are consistent with the D34 targets in the CSV after my visual review.
- Rows where I disagree with `attendance-review.csv`: **none**.
- Extra observations that the CSV does not contain (not disagreements): see "Measured margins" and "Tight items".

Splash Private token totals: current front 200 and back 2250 (2450); historical front 169 and back 2259 (2428). The current text layer carries the first line of each of three columns on both pages (cut by the page boundary), which accounts for the +22.

## Measured margins (non-white ink bounding box)

- Standard fronts: ink starts 0.31-0.33 in from left/top and ends 0.20 in from the right edge (29 px at 144 dpi; historical 0.19 in). Not clipped.
- Standard backs: first text line starts about 0.19-0.20 in (28-29 px) from the top edge in the current render (historical 0.33-0.37 in). Lowest ink: Splash 8 at 0.90 in above the bottom edge, the next is Splash 7 back and TeenAdult backs at 2.2-3.3 in. Right-hand margins on the standard backs are 0.6 in or more. A 0.19 in top margin may sit inside the unprintable zone of some printers; not verified, no printer used.

## Per-fixture table

All 22 standard templates: both sides viewed at 144 dpi (current and historical); suspect cells re-rendered at 300 dpi. "Day labels" means [Day 1] to [Day 14] present on every roster row (wrapped to a second line in most templates).

| Fixture | Front | Back | Disposition |
| --- | --- | --- | --- |
| LittleSplash1 | Full grid, 14 day labels (wrap to a 2nd line), all rotated headers readable, nothing clipped. Right grid edge 0.2 in from page edge. | 3 columns, all 8 skills, last lines (Water Smart) visible; back text begins 0.19 in from top edge. | keep current layout |
| LittleSplash2 | Long 5a/5b/6/7a/7b headers wrap to 2 lines and fit fully; header 6 no longer touches the cell top (historical touched it). | Long skill 5, 6, 7 headings fit in full; all 9 skills present. | keep current layout |
| LittleSplash3 | Long labels (1, 5, 8, 12a/b) fit in full, readable; day labels wrap to 2 lines. | 12 skills in 3 columns; long Water Smart item right edge clear (right margin 1.7 in). | keep current layout |
| LittleSplash4 | Header 6 (longest) wraps to 2 lines, fits; all 15 columns' headers readable. | Heading 6 wraps leaving the lone word 'm' on a 2nd line (same in historical); all 11 skills present. | keep current layout |
| LittleSplash5 | Headers 5, 6, 9 wrap and fit; all readable. | Heading 5 wraps with '10 m' on the 2nd line (same in historical); all 10 skills present. | keep current layout |
| ParentandTot1 | Own headings (Previous Level, 1-10c incl. Swim to Survive), 14 day labels; headers 8 and 9 reach within about 0.02 in of the cell top at 300 dpi but are complete and legible (tight). | Own PT1 skill list (10 skills, Within Arms' Reach / Wear a Lifejacket / Swim to Survive); all lines visible. | keep current layout |
| ParentandTot2 | Own headings (Entry from Sitting Position, Exit the Water ... 11c); all day labels; headers complete. | Own PT2 list, 11 skills incl. 'Stay tub-side'; all visible. | keep current layout |
| ParentandTot3 | Own headings (Jump Entry, Starfish/Pencil floats ... 13c); all 21 columns readable; day labels on one line. | Own PT3 list, 13 skills; last item wraps to 'fall into deep water' and is complete. | keep current layout |
| Splash1 | Day labels wrap; headers (3, 7, 10a/b, 11a-d) readable. | 11 skills incl. Swim with a Buddy / Check the Ice; all visible. | keep current layout |
| Splash2A | 2A-specific headers (single 'Jump into deep water wearing PFD', 7. Front kick 3 sec...) readable; header 5 and 7 near cell top but complete. | 2A list: 10 skills, item 7 has the *Note line; clearly different from 2B. | keep current layout |
| Splash2B | 2B-specific headers (2a Sideways entry, 2b Forward roll entry, 7. Whip kick in vertical position, 8c Alternating front kick to side kick) readable. | 2B list: 10 skills; distinct from 2A; Forward roll entry sub-heading present. | keep current layout |
| Splash3 | Headers 6, 7, 8, 11 wrap to 2 lines and fit; 11 is close to the top of its cell (tight, complete). | 12 skills; the widest line 'Is everyone in my family ... Others?' ends 0.85 in from the right edge, not clipped. | keep current layout |
| Splash4 | Headers 4 and 8 wrap and fit; taller header block; day labels wrap. | 10 skills, last line 'Stay calm, take a breath, look for safety' visible. | keep current layout |
| Splash5 | Headers 6 (longest) and 11 sit close to the cell top but are complete (tight). | 13 skills; last line 'Swim, rest, swim, get there.' visible; bottom margin 4.1 in. | keep current layout |
| Splash6 | Header 10 and 12 (two-line) complete; readable. | 13 skills incl. long item 12 Workout; last line visible. | keep current layout |
| Splash7 | All 16-column headers readable; 15a/15b long headers complete. | 16 skills in 3 columns, last item 16 'At least 3 hits within time limit' visible; bottom margin 2.2 in. | keep current layout |
| Splash8 | Headers 13a/13b wrap to 2 lines and fit; all readable. | Dense back: lowest ink at y=1094 of 1224 px, i.e. 0.90 in above the bottom edge (historical 3.3 in); last line of column 1 'Continuous propulsion' and column 2 'the obstruction or treatment' and column 3 'Victim reassured until rescuer relieved of responsibility' all fully visible. | keep current layout |
| Splash9 | Header 13 and 2 long headers complete; readable. | 15 skills; last line of every column visible; bottom margin 4.2 in. | keep current layout |
| SplashFitness | 8 own headings (Pace Clocks ... Sprint Swim), complete. | 8 skills, last item 'Measure personal pulse rate after each swim' visible; bottom margin 6.7 in. | keep current layout |
| SplashPrivate | DEFECT: roster grid correct, but headings Splash 1, Splash 7, Teen/Adult 2 and the top half of their first lines appear below the roster at the very bottom (see section below). | DEFECT: back starts with the bottom halves of the same 3 first lines; 17 skill groups packed into 3 columns; right-hand column clipped at 10.8 in. | correct before accepting |
| TeenAdult1 | Headers 9, 14, 16 (long rotated) complete; readable. | 17 skills; column 3 last item 'Toddlers and seniors are the most likely to drown in bathtubs' visible; last lines of columns 1 and 2 visible. | keep current layout |
| TeenAdult2 | Long rotated headers 8, 9, 10, 15, 16 complete; 15 and 16 are within about 0.02 in of the cell top (tight, legible). | 18 skills; last item of columns 1, 2, 3 (9. 'Minimum distance completed (in both positions)', 14. '- Relaxed breathing', 18. '- Use a back yard pool gate that self-closes and latches') visible. | keep current layout |
| TeenAdult3 | Long rotated headers 11, 12, 13 (3 lines) complete. | 14 skills; last item of columns 1, 2, 3 ('Object recovered and returned to surface', 'Relaxed breathing', 'Drain standing water') visible. | keep current layout |

Disposition counts: keep current layout 22; correct before accepting 1; needs investigation 0.

## Tight items on standard templates (all complete and legible, none clipped)

- ParentandTot1 front, headers 8 and 9: text within about 0.02 in of the top of its cell at 300 dpi.
- TeenAdult2 front, headers 15 and 16: within about 0.02 in of the cell top.
- Splash5 front header 6 and Splash3 front header 11, Splash2A headers 5 and 7: close to the top of the cell, complete.
- All standard backs: first line 0.19-0.20 in from the page top (see margins).
- The same tight header cells also touch or approach the cell top in the historical renders; LittleSplash2 header 6 was worse historically (touched the cell top).

## Splash Private

Current front (page 1): the roster grid is correct (3 students). Below it, near the bottom edge only, appear the headings **Splash 1**, **Splash 7** and **Teen/Adult 2** in three columns, each followed by the top half of its first line (`- 1. Enter and Exit Shallow Water`, `- 1. Swim 25 m or yd Head-up Front Crawl or Breaststroke`, `- 1. Standing Dive into Deep Water`); these lines are sliced horizontally at the page break (content ends 0.2 in above the bottom edge).

Current back (page 2): starts mid-line. The first visible row is the lower half of the same three first lines (glyph tops cut off), then `- 2. ...` onward; Splash 1 continues in column 1 through Splash 6, Splash 7 to Teen/Adult 1 in column 2 and Teen/Adult 2 to Little Splash 5 in column 3. All other headings appear once, on the back, in the template order. Each first line is therefore split across two pages (text layer holds it on both) and neither half is a complete line. Nothing else is missing compared with the template.

Right edge (current and historical): the third column is clipped at about 10.8 in (0.2 in from the page edge). Current clipped lines: Teen/Adult 2 item 8 ends `... Tread 1 min, and` (rest cut), Teen/Adult 3 item 13 ends mid-text at `15 se`, Little Splash 4 item 6 ends `Swim/Kick 5` (the `m` is lost), Little Splash 5 item 5 ends `Swim/Kick 1`. The historical back clips the same lines marginally later (`and S`, `15 sec`, `5 m` partly, `Swim/Kick 10`). So the historical private back is not just tight but clipped at the right edge; this was confirmed in 300 dpi crops of both. Historical front: roster only; back starts at the top with full headings (no mid-line split).

Expected content (for checking the later fix), in template order, taken from `SplashPrivate.html` (the template skips some numbers, for example Splash 7 has no 15 and Splash 8 jumps from 11 to 14; keep as is):


**Splash 1**

- 1. Enter and Exit Shallow Water
- 2. Jump into Chest-deep Water
- 3. Tread water (30 sec.) wearing PFD
- 4. Hold breath underwater 5 sec.
- 5. Submerge and exhale 5 times
- 6. Float on front and back (5 sec. each)
- 7. Roll laterally front to back and back to front
- 8. Glide on front, back and side (3 m each)
- 9. Flutter kick on front and back (5 m each)
- 10. Front Crawl and Back Crawl wearing PFD (5 m)
- 11. Water Smart Messages:

**Splash 2**

- 1. Jump into deep water wearing PFD
- 2. Tread water 10 sec
- 3. Open eyes underwater
- 4. Recover object from bottom in chest-deep water
- 5. Wearing PFD, jump into deep water, tread 20 sec, and swim/kick 10 m
- 6. Flutter kick on Front, Back and Side (7 m each)
- 7. Front kick 3 sec. to side kick 3 sec. to front kick 3 sec. – assisted
- 8. Front Crawl and Back Crawl (5 m)
- 9. Interval training: 4x5 m flutter kick with 20 sec rests
- 10. Water Smart Messages :

**Splash 3**

- 1. Kneeling Dive into Deep Water
- 2. Forward Roll Entry into Deep Water
- 3. Tread Water 30 Seconds
- 4. Handstand in Shallow Water
- 5. Front Somersault (in Water)
- 6. Jump into Deep Water, Tread 30 sec., and Swim/Kick 25 m
- 7. Flutter Kick on Back 5 m; Reverse Direction and Flutter Kick on Front 5 m
- 8. Flutter Kick on Front 5 m; Reverse Direction and Flutter Kick on Back 5 m
- 9. Whip Kick on Back 10 m
- 10. Front Crawl and Back Crawl 15 m each
- 11. Interval training: 4 x 15 m flutter kick with 20 sec. rests
- 12. Water Smart Messages

**Splash 4**

- 1. Standing Dive into Deep Water
- 2. Tread Water 1 minute
- 3. Swim Underwater 5 m
- 4. Canadian Swim to Survive Standard: Roll Entry into Deep Water, Tread 1 minute and Swim 50 m
- 5. Whip Kick on Front 15 m
- 6. Breaststroke Arms Drill 15 m
- 7. Front Crawl and Back Crawl 25 m each
- 8. Interval Training: 4x25 m Front or Back Crawl with 20 Second Rests
- 9. Sprint Front Crawl 25 m
- 10. Water Smart Messages

**Splash 5**

- 1. Shallow Dive into Deep Water
- 2. Tuck Jump (Cannonball) into Deep Water
- 3. Jump Entry into Deep Water and Tread 2 minutes
- 4. Stationary Eggbeater Kick 30 Seconds
- 5. Back Somersault (in Water)
- 6. Roll Entry into Deep Water, Tread 90 Seconds and Swim 75 m
- 7. Breaststroke 25 m
- 8. Front Crawl and Back Crawl 50 m each
- 9. Head-up Front Crawl 10 m
- 10. Interval Training:4x50 m Front or Back Crawl with 30 sec Rests
- 11. Interval Training: 4x15 m Breaststroke with 30 sec Rests
- 12. Sprint Front Crawl and Back Crawl 25 m each
- 13. Water Smart Messages

**Splash 6**

- 1. Stride Entry into Deep Water
- 2. Compact Jump into Deep Water
- 3. Legs-only Surface Support 45 Seconds
- 4. Swim Underwater 10 m to Recover Object
- 5. Eggbeater Kick on Back 15 m
- 6. Scissor Kick 15 m
- 7. Breaststroke 50 m
- 8. Front Crawl and Back Crawl 100 m each
- 9. Head-up Swim 25 m
- 10. Interval Training: 4x25 m Breaststroke with 30 second Rests
- 11. Sprint Breaststroke 25 m each
- 12. Workout 300 m; 50 m Warm-up (Choice of Strokes); 4x25 m Front Crawl with 15 Sec Rests; 4x25 m Back Crawl with 15 Sec Rests; 50 m Cool-Down (Choice of Strokes)
- 13. Water Smart Messages

**Splash 7**

- 1. Swim 25 m or yd Head-up Front Crawl or Breaststroke
- 2. Demonstrate Ready Position with a Stationary Scull for 30 Sec.
- 3. Carry a 2.3 kg(5 lb) Object 15 m or yd Using Swimmer's Choice of Lifesaving Kick
- 4. Demonstrate a Foot-First and a Head-First Surface Dive to a Maximum Depth of 2 m
- 5. Demonstrate 25 m or yd Legs-Only Using Swimmer's Choice of Lifesaving Kick
- 6. Demonstrate the Ability to Inflate 2 Items of Clothing and Use as a Buoyant Assist
- 7. Swim 25 m or yd Using Any Stroke. Demonstrate the Ability to Swim Under an Obstacle Located at the Halfway Point
- 8. Swim Each of the Following Strokes 50 m or yd Front Crawl, Back Crawl, Breaststroke
- 9. Complete a 350 m or yd workout on 3 different Occasions Throughout the Training Course
- 10. Swim 100 m in 3 min. or Better (100 yd in 2:40 min) Using any Stroke or Combination of Strokes of the Swimmer's Choice
- 11. Demonstrate primary assessment of a conscious and cooperative victim who describes his or her chief complaint and how injury occurred
- 12. Demonstrate the Ability to Recognize When to Call EMS and How To Do It
- 13. Demonstrate Primary Assessment and Appropriate Care for External Bleeding
- 14. Look at the Aquatic Facility for 10-15 Sec. Turn and Describe What You Saw
- 16. From a standing Position on Land, Throw a Buoyant Aid With Line to Hit a Target on

**Splash 8**

- 1. Demonstrate 1 Forward And 1 Backward Somersault in the Water as a Continuous Sequence
- 2. Stride Entry and Swim 25 m or yd Head-up Front Crawl or Breaststroke. Assume Ready Position
- 3. Demonstrate 25 m or yd Eggbeater Kick on Back
- 4. Support a 2.3 kg (5 lb) Object for at Least 1 min. in Deep Water
- 5. Head-up Approach into Surface Dive to a Maximum Depth 2 m Swim Underwater for At Least 2-3 m or yd to Recover a Small Object. Surface and Carry Object to Starting Point
- 6. Demonstrate an Assisted Removal of a Conscious Victim
- 7. Swim Each of the Following Strokes 75 m or yd: Front Crawl, Back Crawl, Breaststroke
- 8. Swim 100 m or yd Individual Medley as Follows: 25 m or yd Each of Lifesaving Kick, Back Crawl, Breaststroke, Front Crawl
- 9. Swim 200 m in 6 min. or Better (200 yd in 5:20 min) Using Any Stroke or Combination of Strokes of the Swimmer's Choice
- 10. Demonstrate a Primary Assessment Including Hazards and ABCs on an Unconscious, Breathing Victim
- 11. Demonstrate Emergency Care for a Victim in Shock
- 14. Perform a Non-Contact Rescue Using a Buoyant Aid. Approach 20 m or yd and Encourage Victim to Safety While Maintaining a Safe Distance and Calling for Assistance. Rescuer Performs Appropriate Follow up Procedures, Including Treatment for Shock

**Splash 9**

- 1. Demonstrate At Least 2 Different Entries with Different Aids
- 2. Entry With Aid and Swim 25 m or yd Head-up Front Crawl or Breaststroke. Assume Ready Position and Demonstrate Ability to Scull Forward, Backward and Turn
- 3. Demonstrate Defence Methods from the Front, Side and Rear
- 4. Demonstrate Eggbeater Kick Showing Ability to Travel, Change Direction and Height Levels
- 5.Carry a 4.5 kg (10 lb) Object 25 m or yd Using Swimmer's Choice of Lifesaving Kick
- 6. Demonstrate the Removal of an Unconscious Victim with the Assistance of an Untrained Bystander
- 7. Head-up Approach into Head-first Surface Dive to a Maximum Depth of 2 m Swim Underwater for 5-10 m or yd and Surface. Foot-first Surface Dive (max depth 2m) Recover an Object and Return It to the Starting Point
- 8. Demonstrate in Shallow Water, the Ability to Turn a Victim Face-up and Support the Face Above the Surface
- 9. Swim Each of the Following Strokes 100 m or yd: Front Crawl, Back Crawl, Breaststroke
- 10. Complete a 600 m or yd Workout At Least 3 Times During the Training Course.
- 11. Swim 300 m in 9 min. or Better (300 yd in 8:00 min) Using Any Stroke or Combination of Strokes of the Swimmer's Choice
- 12. Demonstrate the Recognition and Care of a Bone or Joint Injury
- 13. Demonstrate the Recognition and Care of a Victim Suffering Respiratory Distress from Asthma or Severe Allergic Reaction
- 14. From 3 Different Heights or Positions, Locate and Describe an Object Located on the Bottom or Below the Surface
- 15. Perform a Rescue of a Weak or Non-Swimmer with a Towing Aid. Swim Approach 20 m or yd and Tow Victim to Safety Showing Ability to Avoid Contact. Rescuer Performs Appropriate Follow Up Procedures, Including Treatment for Shock

**Teen/Adult 1**

- 1. Enter and Exit Shallow Water
- 2. Jump into Deep Water, Return and Exit
- 3. Sideways Entry Wearing PFD
- 4. Tread Water (30 sec) Wearing PFD
- 5. Hold Breath Underwater 5-10 sec
- 6. Submerge and Exhale 5-10 Times
- 7. Open Eyes Underwater
- 8. Recover Object from Bottom in Chest-Deep Water
- 9. Wearing PFD, Jump into Deep Water, Tread 30 sec and Swim/Kick on Back 5-10 m
- 10. Float on Front and Back
- 11. Roll Laterally Front to Back and Back to Front
- 12. Glide on Front, Back and Side (3-5 m each)
- 13. Flutter Kick on Front, Back and Side (10-15 m each)
- 14. Whip Kick in Vertical Position (15-30 sec) with Aid
- 15. Front Crawl or Back Crawl 10-15 m
- 16. Interval Training: 4 x 9-12 m Flutter Kick with 10-15 sec Rests
- 17. Water Smart Messages

**Teen/Adult 2**

- 1. Standing Dive into Deep Water
- 2. Forward Roll Entry into Deep Water With and Without PFD
- 3. Tuck Jump (Cannonball) into Deep Water
- 4. Tread Water 1-2 min
- 5. Handstand in Shallow Water
- 6. Front Somersault (in water)
- 7. Swim Underwater 5-10 m
- 8. Canadian Swim to Survive Standard: Roll Entry into Deep Water, Tread 1 min, and Swim 50 m
- 9. Flutter Kick on Back 5 m; Reverse Direction and Flutter Kick on Front 5 m
- 10. Flutter Kick on Front 5 m; Reverse Direction and Flutter Kick on Back 5 m
- 11. Whip Kick on Back 10-15 m
- 12. Whip Kick on Front 10-15 m
- 13. Breastroke Arms Drill 10-15 m
- 14. Front Crawl and Back Crawl (25-50 m each)
- 15. Interval Training: 4 x 25 m Flutter Kick with 15-20 sec Rests
- 16. Interval Training: 4 x 25 m Front or Back Crawl 10-15 sec Rests
- 17. Sprint Front Crawl 25 m
- 18. Water Smart Messages

**Teen/Adult 3**

- 1. Shallow Dive into Deep Water
- 2. Stride Entry into Deep Water
- 3. Compact Jump into Deep Water
- 4. Legs-only Surface Support (30-60 sec
- 5. Back Somersault (in water)
- 6. Swim Underwater 5-10 m to Recover Object
- 7. Eggbeater Kick on Back or Scissor Kick on Side 10-15 m
- 8.Breaststroke 25-50 m
- 9. Front Crawl and Back Crawl (50-100 m. each)
- 10. Head up Front Crawl 10-15 m
- 11. Interval Training: 4 x 50 m Front or Back Crawl or Breaststroke with 30 sec Rests
- 12. Sprint Front Crawl, Back Crawl or Breaststroke 25-50 m
- 13. Workout 300 m: 50 m Warm-up (choice of strokes); 4 x 25 Front Crawl with 15 sec Rests; 4 x 25 m Back Crawl with 15 sec Rests; 50 m Cool-down (choice of strokes)
- 14. Water Smart Messages

**Little Splash 1**

- 1. Enter and Exit Shallow Water (Assisted)
- 2. Jump into Chest-deep Water (Assisted)
- 3. Face in water
- 4. Blow Bubbles in Water
- 5. Float on Front and Back (3 seconds each)
- 6. Safe Movement in Shallow Water Wearing PFD
- 7. Glide on Front and Back (3 m each)
- 8. Water Smart Messages

**Little Splash 2**

- 1. Enter and Exit Shallow Water Wearing PFD
- 2. Jump into Chest-deep Water
- 3. Submerge
- 4. Submerge and Exhale 3 times
- 5. Float on Front and Back (3 sec. each) Wearing PFD or with other Buoyant Aid
- 6. Roll Laterally Front and Back and Back to Front, Wearing PFD
- 7.Glide on Front and Back (3 m each) Wearing PFD or with other Buoyant Aid
- 8. Flutter Kick on Back 5 m with Buoyant Aid
- 9. Water Smart Messages

**Little Splash 3**

- 1. Jump into Deep Water Wearing PFD, Return and Exit
- 2. Sideways Entry Wearing PFD
- 3. Hold Breath Underwater 3 Seconds
- 4. Submerge and Exhale 5 times
- 5. Recover Object from Bottom in Waist-Deep Water
- 6. Back Float; Roll to Front; Swim 3 m
- 7. Float on Front and Back (5 Second each)
- 8. Roll Laterally Front to Back and Back to Front
- 9. Glide on Front and Back (3 m each)
- 10. Flutter Kick on Back 5 m
- 11. Flutter Kick on Front 5 m
- 12. Water Smart Messages

**Little Splash 4**

- 1. Jump into Deep Water, Return and Exit
- 2. Sideways Entry
- 3. Tread Water 10 Seconds Wearing PFD
- 4. Open Eyes Underwater
- 5. Recover Object from Bottom in Chest-Deep Water
- 6. Wearing a PFD, Sideways Entry into Deep Water; Tread 15 Seconds; Swim/Kick 5 m
- 7. Front Float; Roll to Back; Swim 5 m
- 8. Glide on side 3 m
- 9. Flutter Kick: on front 7m; on back 7m; on side 5 m
- 10. Front Crawl 5 m Wearing PFD
- 11. Water Smart Messages

**Little Splash 5**

- 1. Forward Roll Entry Wearing PFD
- 2. Tread Water 10 Seconds
- 3. Submerge and Hold Breath 5 Seconds
- 4. Recover Object from Bottom in Chest-deep Water
- 5. Wearing a PFD, Sideways Entry into Deep Water; Tread 20 Seconds; Swim/Kick 10 m
- 6. Whip kick in vertical position (20 sec) with a PFD or buoyant aid
- 7. Front crawl 5 m
- 8. Back Crawl 5 m
- 9. Interval Training: 4x5 m Flutter Kick on Back with 30 Seconds Rests
- 10. Water Smart Messages

## Conclusion

New unexplained discrepancy versus the existing record: **no**. Every hash, metric and count in `attendance-review.csv` was reproduced; the Splash Private defect matches the record. Additional measured facts (0.19 in top margin on standard backs; right-edge clipping present also in the historical private back and affecting four specific lines) refine, and do not contradict, the record. Not verified: behaviour on a physical printer or any other Chromium/Poppler version; the 300 dpi checks were done only on the cells named above.
