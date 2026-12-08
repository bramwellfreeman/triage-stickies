<img src="build/icon.png" width="128" alt="Triage Stickies logo">

# Triage Stickies

Post-it style desktop notes for macOS and Linux, in the **Block** design.
Every note is its own small always-on-top window, coloured by priority:
**high = red, medium = yellow, low = green**.

![Three notes: high, medium and low priority](build/screenshot.jpg)

## Download

**[Download for Mac (.dmg)](https://github.com/bramwellfreeman/triage-stickies/releases/latest/download/Triage-Stickies.dmg)**:
one universal app for Apple Silicon and Intel. More at
[yelloworange.fun](https://yelloworange.fun/app.html?id=triage-stickies).

It's signed by me but not notarized, so macOS warns the first time:

1. Open the .dmg and drag Triage Stickies into Applications.
2. Right-click the app, choose **Open**, then **Open** again.
3. Still blocked? System Settings → Privacy & Security → **Open Anyway**. Once only.

**Linux** (tested on Ubuntu 24.04, x64 and ARM64):

| | x64 (Intel/AMD) | ARM64 |
|---|---|---|
| Ubuntu / Debian | [.deb](https://github.com/bramwellfreeman/triage-stickies/releases/latest/download/Triage-Stickies-linux-amd64.deb) | [.deb](https://github.com/bramwellfreeman/triage-stickies/releases/latest/download/Triage-Stickies-linux-arm64.deb) |
| Any distro | [AppImage](https://github.com/bramwellfreeman/triage-stickies/releases/latest/download/Triage-Stickies-linux-x86_64.AppImage) | [AppImage](https://github.com/bramwellfreeman/triage-stickies/releases/latest/download/Triage-Stickies-linux-arm64.AppImage) |

- `.deb`: `sudo apt install ./Triage-Stickies-linux-amd64.deb`
- AppImage: `chmod +x Triage-Stickies-linux-*.AppImage`, then run it. On Ubuntu 22.04 and later it needs
  `libfuse2` (`sudo apt install libfuse2t64` on 24.04).

## Run from source

```sh
npm install
npm start
```

## Use

| Do this | How |
|---|---|
| Open the menu | **Right-click** anywhere on the note. Nothing else is on screen. |
| Move a note | Drag the black header bar |
| Resize | Drag the bottom-right corner |
| Priority | Right-click → Priority |
| Headings | Type `# `, `## `, `### ` at the start of a line, or `⌘1` `⌘2` `⌘3`, `⌘0` for body text |
| Checklist | Type `[] ` (or `- [ ] `). Click the box to tick it |
| Bullets / numbers | Type `- ` or `1. ` |
| Quote | Type `> ` |
| Bold, italic, code, strike | `**bold**`, `*italic*`, `` `code` ``, `~~strike~~`, or `⌘B` `⌘I` `⌘U` `⌘E` `⇧⌘X` |
| Reorder | Hover a list row and drag the ⋮⋮ grip on its left |
| Links | Paste a URL (paste it over selected text to link that text), or `⌘K`. **⌘-click** opens a link |
| Paste markdown | Multi-line text is pasted as markdown: headings, checklists and lists come through |
| Copy out | Copying keeps markdown. Right-click → Copy Note as Markdown copies the whole note |
| Export | Right-click → Export → Text (.txt), Markdown (.md) or PDF. You choose where to save |
| Font | Right-click → Font: Grotesk, Mono, Serif or System, in Small, Medium or Large |
| New note | `⌘N`, right-click → New Note, or the tray icon |
| Close a note | `⌘W` or right-click → Close Note. The note is kept |
| Recall a note | Tray icon, or right-click → All Notes. Closed notes are listed there |
| Delete forever | Right-click → Delete Note… |

On Linux use `Ctrl` wherever this says `⌘`.

Notes autosave as you type. Closing every note leaves Triage Stickies running in the
tray; notes that were on screen when you quit come back on the next launch.

## Where notes are stored

One JSON file, written atomically:

- macOS: `~/Library/Application Support/Triage Stickies/notes.json`
- Linux: `~/.config/Triage Stickies/notes.json`

Tray → Open Data Folder takes you there. If the file is ever unreadable, it's
moved aside as `notes.corrupt-<time>.json` rather than overwritten.

Notes from before the rename (when the app was called Sticky) are copied over
automatically on first launch; the old `Sticky` folder is left as a backup.

## Build an installable app

```sh
npm run dist:mac     # "dist/Triage Stickies-1.0.0-arm64.dmg" (+ zip)
npm run dist:linux   # "dist/Triage Stickies-1.0.0.AppImage" and .deb
```

Linux builds are made and tested on Ubuntu by `.github/workflows/linux.yml`. macOS builds are unsigned unless you have
a Developer ID, so the first launch needs right-click → Open.

## Platform notes

- **macOS:** the note has the transparent window with the hard offset shadow.
- **Linux:** windows are opaque, because transparency depends on the compositor,
  so the offset shadow is dropped. The tray icon needs an AppIndicator
  extension on GNOME. Without one, relaunching Triage Stickies brings your notes back.

## Develop

```sh
npm run smoke   # end-to-end test: real typing, clicks, drag, paste, save, close, recall
npm run icon    # regenerate build/icon.png
```

```
src/main.js              windows, storage, tray, native right-click menu
src/preload.js           the small IPC bridge exposed to the note
src/renderer/note.js     editor: markdown, lists, drag reorder, paste, links
src/renderer/markdown.js markdown <-> note conversion
src/renderer/note.css    the Block design
```

## Credits

Bundled fonts: [Space Grotesk](https://github.com/floriankarsten/space-grotesk) and
[JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), both under the SIL Open Font License 1.1.
