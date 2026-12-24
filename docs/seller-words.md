# Seller words

The names sellers see. The test for each: a first-time seller can say what it does before tapping it. The user said yes to the list on 2026-12-23 (UX, "Names and collage cutouts"). `frontend/src/sellerWords.test.ts` fails when a retired word shows in a seller-visible string. When a word here changes, update that test's list with it.

## Retired, with their new words

| Was | Now | Where |
|---|---|---|
| Keep covered / Show it | **Keep hidden** / **Show it anyway** | Editor: the question after Show on a covered serial (PrivacyNotes CoveredChip) |
| Richer darks | **Deeper blacks**. Hint: "Brings back dark parts that came out grey." | Editor: the Light tool's chip, the editor's chip, the Home tag (ToolPanel, EditorScreen, StartScreen, tile.ts) |
| Look now | **Show the text** | Editor: the screen note and the label note (PrivacyNotes) |
| Make an eBay-safe copy | **Fix for eBay and save**, with a line naming the problem ("Not allowed on eBay: added text.") | Editor: the Save sheet (SaveSheet, saving.ts ebayFixLine) |
| Cover / Cover (2) / Undo cover | **Hide part** / Hide part (2) / Undo hide. Line: "Drag over what to hide, like a serial number." | Collage (Arshia's branch) |
| Screenshot chip | **Removed.** Screenshots are still detected automatically: never cut out, saved sharp | Collage (Arshia's branch) |
| Whole / Cut out chip | **Remove background** switch (on/off) | Collage (Arshia's branch) |
| Make main / Label | **Make main photo** / **Add label** | Collage (Arshia's branch) |

## Given since, for the "hide" sweep (supervisor, 2026-12-23)

| Was | Now | Where |
|---|---|---|
| Serial numbers covered on 1 | **Serial numbers hidden on 1** | Save all, and the collage Save sheet |
| A serial number cover was undone. [Cover it again] | **A hidden serial number was shown again by Undo.** [Hide it again] | Editor and Save all (keep-covers) |

## Covered becomes hidden (UX, 2026-12-23)

| Was | Now | Where |
|---|---|---|
| Background removed (the switch) | **Remove background**, matching the collage. A status line saying what happened ("Background removed · Check it ›") is fine | Editor's Background tool (ToolPanel) |
| Serial covered · Show | **Serial hidden · Show** (and "Serial and device name hidden"…) | Editor's chip (textRead coveredLine) |
| Show what's covered? | **Show what's hidden?** | The question's name for screen readers (PrivacyNotes) |
| Covers there were removed too; check them before saving | **Parts you hid aren't hidden on the new photo. Check them before saving.** | After a retake, for collages (retake.ts) |
| Serial numbers and your name are covered automatically | **We'll try to hide serial numbers and your name. Check before you post.** Never "automatically" | The how-to sheet (items/howTo.ts) |
| We'll cover the serial number for you / We'll cover the serial number. | **We'll try to hide the serial number for you.** / We'll try to hide the serial number. | The walk's sensitive shots (ShotWalk), the label shot's hint (shotLists.json) |
| Make an eBay-safe copy | **Fix for eBay and save** | The collage Save sheet and rule note (Arshia's branch) |
