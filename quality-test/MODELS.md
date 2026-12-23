# Model files used in the cutout quality test

Both run through the app's own code at main 959778b: `bg_removal.predict` + `bg_removal.finish` (stretch levels,
clean_edges), then `library._edges` ("Check the edges"). Runner: `quality-test/run_cut.py`; scoring sheets: `quality-test/sheet.py`.

| Model | File | Bytes | sha256 | md5 | Source | Licence |
|---|---|---|---|---|---|---|
| birefnet-general-lite (live, pinned) | lite_opset22_1024.onnx | 186,628,990 | 80427554304ad7ff373b9efa69a97ed2d78106332a0ef82d812d75681cdbb954 | — | our opset-22 re-export of rembg's birefnet-general-lite (see photo-studio-models/birefnet-lite-1024/README-for-Backend.md) | MIT (BiRefNet), MIT (rembg) |
| birefnet-general (full) | BiRefNet-general-epoch_244.onnx | 972,666,916 | 58f621f00f5d756097615970a88a791584600dcf7c45b18a0a6267535a1ebd3c | 7a35a0141cbbc80de11d9c9a28f52697 (matches rembg 2.0.94's own check) | https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-epoch_244.onnx | MIT (BiRefNet, github.com/ZhengPeng7/BiRefNet), MIT (rembg) |

The full model is loaded the way the app loads any non-pinned model: STUDIO_MODEL_FILE unset for it, U2NET_HOME
pointing at a folder with the file named `birefnet-general.onnx`, and `predict(path, "birefnet-general")`.
