# Cutout quality test (public photos only)

- `manifest.json`: the 48 photos (CC0 / public domain / CC BY), chosen by eye before any cutout was run: type,
  intended item, Commons source page, licence, author, sha256 of the file used. No photo files are kept in git:
  download them from the source pages (we used Commons' 1024/1280 px thumbnails).
- `candidates.tsv`: every candidate looked at (FROZEN = in the set), for anyone picking separate examples.
- `MODELS.md`: the exact model files (bytes, sha256, md5, source, licence).
- `SCORING.md` + `scores-template.csv`: the grades and problem codes both blind scorers use.
- `run_cut.py`: runs each photo through the app's own predict + finish + edge check; `CUT_MODEL=birefnet-general`
  with `U2NET_HOME` for the full model. `sheet.py`: original | on white | on grey sheets for scoring.
