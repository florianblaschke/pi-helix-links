# Pi Helix Links

Cmd-click local file links in [Pi](https://pi.dev) to open them in a focused Helix split to the right of the originating [Rex](https://rex.sh) pane. Web links are unchanged.

## Install

Requires macOS 14 or newer, Rex, Helix (`hx`), a Pi version with `registerMarkdownTransformer` (tested with 1.6.1), and Apple's command-line tools (`xcode-select --install`).

```sh
./install.sh
```

The installer copies the Pi extension to `~/.pi/agent/extensions/helix-links/index.ts` (or under `$PI_CODING_AGENT_DIR`) and registers `~/Applications/Pi Helix Links.app` as the handler for `pi-helix://`. It doesn't edit Pi settings. If you previously disabled hyperlinks, set `"terminal": { "hyperlinks": "auto" }` in Pi's `settings.json`, preserving any other terminal settings. Restart Pi in Rex.

## Use

- Cmd-click a Markdown link like `[source](src/main.rs#L42)` or a backticked path like `` `src/main.rs:42:3` ``. The file must exist locally. A plain click does not open Helix. If Rex asks you to approve the helper, allow it and Cmd-click again.
- Run `/hx src/main.rs:42` to open a file without clicking.
- If `hx` isn't found, set `PI_HELIX_BIN` to the absolute path to your Helix binary before starting Pi. The extension forwards `XDG_CONFIG_HOME` (default `~/.config`) and `HELIX_RUNTIME` when set. If no runtime is set and `~/helix/runtime` exists, it uses that directory.

Only supported local file references in transcript Markdown are rewritten, not arbitrary plain text or tool output. A rendered link expires when the Pi session that made it exits or reloads.

## How it works

`index.ts` creates short-lived link tokens and listens on a private Unix socket. Rex sends URLs without mouse modifiers. Pi starts the macOS helper in the background so it can observe mouse presses before the URL arrives. `URLHandler.swift` forwards one validated token only if the most recent press was a Cmd-left-click with Rex in front less than a second ago. It does not record keystrokes or mouse positions. The Pi session looks up the file and launches `rex run` with fixed arguments and no shell. The URL handler does not accept file paths or commands in URLs.

To uninstall, quit Pi, then remove the extension and the app from the install locations above. If upgrading from the prototype, you can also remove `Info.plist`, `URLHandler.swift`, and `README.md` from the installed extension directory; they are only needed in this repository.
