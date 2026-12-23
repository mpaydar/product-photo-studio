# Shot lists

- `shotLists.json`: Market research's shot lists, 2026-12-22, copied on 2026-12-22 with only
  the research tags (such as "[U]") taken out of the texts (checked_on 2026-12-22, 72 shots). The seller sees only `title`, `chip`, `hint` (and `why` for label S shots),
  never `name`. Replace the whole file when Market research updates it, and take the tags out again (shots.test.ts checks); ids never change once shipped.
- `generalShots.json`: the unknown-category list, from the `general` block of UX's shot copy, 2026-12-22.
