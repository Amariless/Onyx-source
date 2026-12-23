<p align="center">
  <img src="docs/banner.png" alt="Onyx" width="100%">
</p>

> **Looking for the app?** Download it from **[Amariless/Onyx](https://github.com/Amariless/Onyx/releases/latest)**. This repository holds the source code.

<p>
  <img src="https://img.shields.io/badge/license-MIT-6d5ce8" alt="MIT license">
  <img src="https://img.shields.io/badge/Tauri-2-3d444d" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-core-3d444d" alt="Rust">
  <img src="https://img.shields.io/badge/React-UI-3d444d" alt="React">
</p>

Onyx is a local-first notes app: a block editor like Notion over a folder of plain Markdown files like Obsidian. It is built with Tauri 2, a Rust core and a React interface, and runs on Linux, Windows and Android from the same code.

## How it works

The Rust crates own the files; the interface only edits a document of blocks and asks the core to write back the smallest possible change.

```mermaid
flowchart LR
  UI["apps/desktop/src<br/>React interface"]
  F["packages/format<br/>Markdown ↔ blocks<br/>(round-trip tested)"]
  T["apps/desktop/src-tauri<br/>Tauri commands"]
  C["onyx-core<br/>files, frontmatter,<br/>links, history"]
  A["onyx-assets<br/>attachments"]
  S["onyx-search<br/>SQLite FTS5 index"]
  G["onyx-sync<br/>Git and GitHub"]
  I["onyx-import<br/>Notion import"]
  UI <--> F
  UI -- "invoke" --> T
  T --> C & A & S & G & I
```

- **Files are sacred.** Opening and saving changes nothing; editing a block rewrites only that block on disk, and anything Onyx does not understand is kept as it is.
- **The file name is the title.** Renaming a page rewrites every link to it across the project.
- **Sync** uses Git without a Git install: an in-memory three-way merge, GitHub sign-in through the browser, and a visual conflict resolver, so notes never end up with conflict markers.
- **Android** is the same app: below 760 px the sidebar becomes a drawer and the interface switches to bottom sheets.

## Build it

You need Node.js 20 or newer, pnpm, a stable Rust toolchain and, on Linux, `webkit2gtk-4.1`.

```bash
pnpm install            # JavaScript dependencies
pnpm dev                # desktop app in development (tauri dev)
cargo test --workspace  # Rust tests (also exports the shared TypeScript types)
pnpm test               # TypeScript tests (vitest)
pnpm e2e                # interface end-to-end tests (Playwright, simulated backend)
pnpm check              # tests, formatting and clippy
pnpm build              # release packages
```

`pnpm web:dev` runs the interface in a browser with a simulated backend (open `/dev/mock.html`).

For GitHub sign-in with the browser, build with the `client_id` of a GitHub OAuth App: `ONYX_GITHUB_CLIENT_ID=… scripts/build-local.sh`. Without it, the app asks for a personal token with `repo` scope.

Android needs JDK 17, the Android SDK (platform 35, NDK 27) and the `aarch64-linux-android` Rust target; see [`docs/MOVIL.md`](docs/MOVIL.md).

## Project layout

```
apps/desktop          Tauri 2 app (Linux, Windows, Android): React UI + Rust shell
packages/format       Markdown ↔ block document
packages/i18n         typed dictionaries (Spanish, English)
crates/onyx-core      project files, frontmatter, links, history
crates/onyx-assets    attachments: import with deduplication, rename in place
crates/onyx-search    full-text index (SQLite FTS5)
crates/onyx-sync      Git sync (in-memory merge, diff3), GitHub and keyring
crates/onyx-import    Notion import (zip, rar or folder; Markdown or HTML)
vendor/wry            wry 0.57.0 with one patch for Android
docs/                 decisions, plugin API, mobile notes (in Spanish)
```

## Plugins

Onyx loads plugins with an API close to Obsidian's, isolated and with permissions. [`docs/plugins.md`](docs/plugins.md) describes the API and [`docs/ejemplo-plugin`](docs/ejemplo-plugin) is a small example.

## License

MIT, see [LICENSE](LICENSE). You can use, change and share the code as long as the copyright notice stays.

`vendor/wry` is a copy of [wry](https://github.com/tauri-apps/wry) (MIT or Apache 2.0) with one change described in `vendor/README.md`. The icon sets (Lucide, Tabler, Phosphor and Simple Icons), KaTeX, Mermaid and the other dependencies keep their own licenses, listed in `Cargo.lock` and `pnpm-lock.yaml`. The app icon was designed by [Magnific](https://www.magnific.com/).
