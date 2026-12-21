# Trimline

Cut long local recordings into short clips, caption them and export them. Everything runs on your own computer: no account, no upload.

## How it is built

A TanStack Start web app whose media work runs entirely in the browser engine:

| Job | How |
| --- | --- |
| Reading files, cutting, compositing, encoding | WebCodecs through [mediabunny](https://mediabunny.dev) (MPL-2.0). Exports are re-encoded frame by frame from the original files, so cuts are exact. |
| Speech to text | Whisper (MIT) through [transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0) and ONNX Runtime Web (MIT), in a web worker |
| Highlight suggestions | Rule-based scoring of loudness, pauses and transcript (`src/editor/highlights.ts`). No language model. |
| Projects, caches | IndexedDB in the app's own storage. Media files are referenced, never copied. |
| Desktop app | Electron shell in `electron/` that serves the built app locally |

This replaces the Rust/Tauri + FFmpeg + whisper.cpp + llama.cpp + SQLite stack of the original brief, which cannot be built in this environment. OpenCut (MIT) and AI-Youtube-Shorts-Generator were named as references in the brief; neither repository was inspected and no code from them is used.

## Develop

```
bun install
bun run dev        # http://localhost:8080
bun run test       # cutting, caption and highlight rules
```

## Speech models

Home → Speech models. Download one (Tiny ≈ 45 MB, Base ≈ 80 MB, Small ≈ 250 MB) from huggingface.co; the speech engine is fetched once from cdn.jsdelivr.net. Both are kept in the app's storage. For a computer without internet, download the model repository elsewhere (`onnx-community/whisper-<size>_timestamped`: `config.json`, `generation_config.json`, `preprocessor_config.json`, tokenizer files and the `onnx/` folder) and use the folder button next to the model to import it.

## Desktop package (Windows x64)

```
npx vite build
rm -rf /tmp/desktop-app && mkdir -p /tmp/desktop-app
cp electron/main.cjs electron/package.json /tmp/desktop-app/ && cp -r dist /tmp/desktop-app/dist
npx -y @electron/packager /tmp/desktop-app Trimline --platform=win32 --arch=x64 \
  --electron-version="$(npm view electron version)" --out=/tmp/desktop-release --overwrite
```

The result is an unsigned folder; Windows shows an unknown-publisher warning (More info → Run anyway). An installer needs electron-builder or WiX on a Windows machine.

## Known limits

See `roadmap.md`.
