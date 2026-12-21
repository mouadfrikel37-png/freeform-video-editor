<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Trimline architecture

- **Browser-only media pipeline.** All media work runs in the browser (WebCodecs via `mediabunny`, Whisper via `@huggingface/transformers` in a web worker). No server function, API route or Lovable Cloud table may touch media or project data. Why: the product must work offline with no account.
- **One composition model.** A clip is a frozen `Composition` (`src/editor/types.ts`): layers with source in-point, timeline start, crop and destination rects. Source cuts, timeline cuts, Gaming Mode and Podcast Mode all produce one (the two modes share `StackedModePage` and `compositionFromGaming`). Preview (`CompositionView`) and export (`render.ts`) both place layers with `placeLayer` and paint captions with `drawCaptions`. Why: preview and export cannot drift apart. Never add a second placement or caption painter.
- **Files stay on disk.** Media is read through `File` objects and object URLs (`src/editor/media.ts`); never read a whole media file into memory or store it in IndexedDB. IndexedDB (`src/editor/db.ts`) holds projects, file handles and small caches only.
- **Pure rules are tested.** Time parsing, range validation, batch split, layer placement, caption operations and highlight scoring live in pure modules under `src/editor/` with tests in `src/test/editor-rules.test.ts`. Change the rule and its test together.
- **State.** `src/editor/store.ts` (Zustand) owns the open project, autosave and undo history; timeline edits pass `{ history: true }`, results that must survive a crash pass `{ now: true }`.
- **Project routes use `ssr: false`** (`/project/$projectId` and children). Why: they depend on IndexedDB, file handles and WebCodecs at first render.
- **Desktop wrap.** `electron/` holds the Electron shell that serves the built app from 127.0.0.1; package with `@electron/packager` from a staging folder in `/tmp`, never install Electron into the project.
