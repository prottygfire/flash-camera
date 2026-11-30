# 第三方檔案（未修改）

授權：Apache License 2.0（全文見 LICENSE），來源 Google MediaPipe。

| 檔案 | 來源 | 驗證 |
|---|---|---|
| `vision_bundle.mjs`、`wasm/vision_wasm_internal.*`、`wasm/vision_wasm_nosimd_internal.*` | npm `@mediapipe/tasks-vision` 0.10.35 | tgz sha512 `HOvadwVR…JCStJw/egg==` 與 registry 相符 |
| `selfie_segmenter.tflite` | `storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/` | sha256 `191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b` |

模型授權依據：Google 文件連到的模型卡頁 `huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Square`
標示 apache-2.0（社群轉載頁，引述 Google 原始模型卡）；其列出的 sha256 與本檔相同。

2026-11-30 以文字搜尋 `vision_bundle.mjs` 與 `vision_wasm_internal.*`：只有 protobuf 型別名稱，
沒有 `odml.pa.googleapis.com` 或其他上傳端點。文字搜尋不能保證完全沒有，另有 CSP 阻擋外連並以實測網路請求確認。
