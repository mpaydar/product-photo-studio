# Text on labels and screens

The server reads the text on a photo (RapidOCR, on this server only, never a cloud service), for two things:
- the **brand and model** printed on a label or shown on an About screen, offered as "Is this right?";
- **what to cover**: serial numbers, IMEIs, device and account names, Wi-Fi and Bluetooth addresses, emails and
  phone numbers, barcodes, and with "Hide screen" every line on a screen.

It's on when the server has `STUDIO_OCR_DIR` (rapidocr 3.10.1's three model files, each checked by its SHA-256;
nothing is downloaded at run time). Without it, every answer has `"status": "unavailable"`.
`STUDIO_OCR_TURNS=0` (a slow computer) makes a read the seller asked for upright only too: about a third of the
time (the iMac's i3: 25-28 s for a 1920 px photo instead of about 72 s), but sideways labels may be missed.

An idle read (one nobody asked for) stops as soon as the seller does anything, a request or a tap, and is read
again later from the start. Their cutout then waits only for the model process to restart: on the i3 it took
32.8 s instead of 29.3 s warm, where waiting out the read would have added up to 28 s. A read the seller asked
for is never stopped.

**Privacy:** the text of a covered line is never stored or returned, only its box and kind. A keyed hash
(HMAC-SHA256, per-install key) of each covered value is kept on the server, so the same serial can be recognised
if it's typed into a listing later. Brand and model text are kept.

## When it runs

- **The seller asks** (`POST`): first in line, after photos waiting for their cutout, with two extra reads of the
  photo turned a quarter each way (sideways labels). About 3 times as long.
- **Otherwise, when the server is idle:** every photo, newest first, upright only. Never while a photo waits for
  its cutout, and never while a seller is active (any request in the last 60 s, not counting the app's own
  polling). A retaken photo is read again.

| Call | Answer |
|---|---|
| `GET /api/images/{id}/text` | `text` |
| `POST /api/images/{id}/text` `{"screen"?: true}` | 202 `text` (queued). 503 `text_unavailable` |
| `DELETE /api/images/{id}/text` | The seller's Cancel: 200 `text`, status `none`. A read in line is taken out; a running one stops within a moment. Nothing of it is kept; doing nothing when nothing is queued or running |
| `GET`, `POST`, `DELETE /api/batches/{b}/photos/{p}/text` | The same, for a photo in a batch |

```jsonc
text = {
  "status": "none" | "queued" | "running" | "done" | "failed" | "unavailable",  // none: not read yet
  "estimate_seconds": 28,  // queued or running only: seconds left from this answer ("Reading the text… about 30 s").
                           // Reads here are timed (a running average); cutouts asked for meanwhile go first, so a
                           // countdown past 0 means "Taking longer than expected"
  "brand": {"value": "Dell", "conf": 0.98} | null,
  "model": {"value": "P26S", "conf": 0.97, "source": "label" | "screen", "keyed": true,
            "corrected": false,   // a letter was read as a digit (AGB-OO1 → AGB-001): "check the 0s and Os"
            "turned": false,      // read from sideways text
            "suggest": true,      // "Is this right? Dell · P26S": conf ≥ 0.90, keyed, not corrected or turned
            "box": [x0, y0, x1, y1]} | null,
  "cover": [{"id": "c1",     // the picture's own: c1, c2… on a photo never retaken; after a retake "c1-p7"
                            // (each picture its own, so a note of handled finds never fits a retake's; Undo
                            // gives the earlier picture its ids back)
             "kind": "serial" | "imei" | "name" | "address" | "contact" | "barcode" | "serial-like",
             // serial: after S/N, Serial, IMEI… or "No." / "№" / "Nr." / "N" with 5+ digits (No. 004732);
             // serial-like (medium, not applied): letters and digits shaped like one (Y 0274519)
             "conf": "high" | "medium",
             "apply": true,        // cover by default (high, and barcodes); false: offer "Also hide 3 more?"
             "why": "serial on a label",
             "box": [x0, y0, x1, y1],   // padded by 15% of the text height
             "line_height": 20.0}],     // text height in px, for the mosaic's "line"; null for barcodes
  "screen": [{"box": [...], "conf": 0.93, "line_height": 21.4}],  // only after POST {"screen": true}
  "summary": {"lines": 7,          // lines read well (conf >= 0.5): 3 or more, "Buyers can read what's on the screen"
              "personal": true,          // an applied cover is a name, contact or address
              "check_serials": true} | null,  // say "check for serial numbers", never "clear": a serial-like
                                              // line was offered, not applied; a serial key had no readable value
                                              // (or part of it wasn't read); or a barcode was found
  "unread": [{"box": [...], "lines": 3}],  // text found but read badly (blurry, angled), largest first: "Label photo:
                                           // we couldn't check it for serials. Look before you post."
  "error": null | "processing_failed" | "model_unavailable"
}
```

- **A key's value** (S/N, Serial No., IMEI, Device name, Password, SSID, Order No.…) is every piece in the key's row,
  left to right while close, up to another field (P/N, Model, REV…), or else the row under it. The first piece may be
  far right (a settings screen) if it looks like a value by itself and, on a label, the label goes on up to it.
  On a label the cover holds the key too and runs on over print the reader left out, never off the label; a
  value in its own column (nothing printed between) and a name's value are covered without the key's words.
  Turned labels are followed along their text. A serial's or IMEI's value has at least 5 letters and digits; a
  name, account, password or address any text. The padding stops at a readable line above or below.
- **check_serials** is true for every serial cover whose print wasn't followed to its end (turned labels,
  without the photo), as well as the cases above.
- **Barcode covers** reach 25% of the found box's shorter side past it all round (the bars' ends), clipped to the
  photo.
- **Barcode finder B13** (off unless the server runs with `STUDIO_BARCODE_FINDER=b13`, until it has been run on
  real barcode photos): tells bars from print, vents and fins, at any angle. A barcode it is sure of is covered
  (`"conf": "high"`, the upright box around the turned bars and their margin) and needs no check; one it isn't sure
  of sets check_serials, and stays covered as today if today's rule found it too (the app doesn't show check yet),
  else is offered (`"apply": false`, "may be a barcode"). Finding none says nothing. It looks
  at the photo at 1920 px at most, one photo at a time; past 6 s (about 0.3 s usually, 1.9 s for a sheet of 12
  labels on the iMac), or if it fails, today's covers stand and check_serials is true.
- **Boxes** are padded already (screen boxes and unread regions by half a line, covers by 15% of the text
  height): use them as they are.
- **Boxes** are in the photo's own pixels, upright (after EXIF rotation), the same space as the editor's boxes.
- **Covering:** the app turns the boxes it applies into the edit's `covers` with `"style": "mosaic"` and
  `"line": line_height / photo height` (edit version 3, images-api.md "Covers"), so every saved file has them, and
  the seller can undo them. The app says "We hid 2 things that look like serial numbers. Show · Undo".
- **Never applied silently:** a model or brand is a suggestion the seller confirms. A covered value is never
  offered as the model.
- **Collages:** a collage layer's edit is its own copy, so the server merges in what the read covers by default
  (`apply`) for the photo's current picture: when a read finishes, into every layer of that photo, with the
  collage's `revision` bumped; and again into the state a collage file is drawn from. mergeCovers' rules: a cover
  already there, or inside one, isn't added; nothing is taken away. A collage file waits for the read: 409
  `text_pending` (the read is put first in line), so no file shows a serial the read is still to find.
- **Shown:** `POST /api/images/{id}/text/shown` (or `/api/batches/{b}/photos/{p}/text/shown`)
  `{"ids": ["c1-p1"], "shown"?: true}` → `{"shown": [ids]}`. When the seller taps Show (on the photo or in a
  collage), the app sends the find's id, so the server never covers it again in collage layers; `"shown": false`
  when it's hidden again. Ids are the picture's own, so a retake's finds are never treated as shown.
