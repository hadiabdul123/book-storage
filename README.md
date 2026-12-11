# Leafmark

A personal React + TypeScript reading PWA for Windows and Android. EPUB, PDF, and DOCX import; a cover bookshelf and collections; linked highlights and notes; offline downloads; and Supabase synchronization. Original interface inspired by BookFusion’s organization and reading workflow.

## Notebook workspace

Run `npm run dev` to open Leafmark with the checksum-verified AFFiNE 0.27.4 editor. **Notebooks** resumes your last regular page. Each page opens first in Document view. Use the Document and Canvas buttons in the editor header to switch views of that same page. Leafmark remembers the view for each page on this device.

Open **Sidebar** to create and rename pages or nested folders. Drag a page or folder onto a folder to move it. **Back to Library** returns to Leafmark. **Page links** in the sidebar shows links to and from the current page.

Use **Insert media**, drop a file, or paste an image or video. In Document view, click the media and open its three-dot menu to choose **Normal** or **Move freely · Wrap text**. With wrapping enabled, drag the image or the video picture to move it. The playback controls stay active. Drag a corner to resize or press Escape to cancel a drag. Ctrl+Z undoes a completed move or resize, including from the notebook sidebar. On the canvas you can move and resize media individually. Double-click a canvas note to write, press Enter to add a paragraph, and drag the paragraph's side handle to change its order. Use the canvas pen to draw, then select a stroke to move, resize, or delete it. Drag an arrow or template from the canvas picker to place it.

Existing notebooks, sections, and pages appear in **Sidebar**. Opening a plain page imports its paragraphs once. Pages with handwriting, media, formatting, or citations open directly in the original Leafmark paper editor. **Manage saved notebooks** opens the original notebook tools, including backups. Existing independent copies are listed under their own names.

Both development and production builds prepare the pinned editor. It loads when you open Notebooks. Document and Canvas sync uses the signed-in Leafmark account and the private bucket defined in `20261211190458_affine_trial_storage.sql`. Open the workspace online before reopening it offline.

## Current verification status

Dependency installation has been repaired after the move to the C drive. The reader now includes formatted PDF page notebooks, one/two-page reading modes, and a bundled offline English dictionary. See [verification notes](docs/VERIFICATION.md) for test results and remaining release gates. The live private Supabase schema and owner allowlist are configured; database access controls and anonymous API rejection have passed. Owner sign-in and a real book upload are verified, and the user confirmed the same book appears and opens on the phone. Physical Android offline restart, touch selection, and two-device annotation/conflict behavior still need verification.

## Open the hosted reader

The deployed app is [Leafmark](https://hadiabdul123.github.io/book-storage/). Sign in with the configured reader account; the public source and app shell do not expose the private library. On Android Chrome, open the link and use the menu to install the app. Open a book while online to download its offline copy. On first use, leave the app open until it reports that the reader and dictionary are ready offline; the initial asset download can take a few minutes.

If normal Chrome gets stuck signing in while Incognito works, first refresh the hosted page with **Ctrl+Shift+R**. The sign-in screen now offers **Repair sign-in on this device**: it removes only this project's saved login tokens and reloads, preserving downloaded books, account binding, notes, drafts, and queued changes. Sign in again with the same account. Repeated or stalled sign-in attempts show an error instead of silently resetting or spinning forever.

If the error specifically says **UnknownError / Internal error**, the browser's local database may be unavailable. Save unfinished browser work, completely exit Chrome (including Incognito windows), then reopen it and Leafmark. Check available disk space, and avoid deleting site data while recovering unsynced notes. The owner's normal-Chrome failure was resolved by a complete browser restart after disk space was freed.

When an update is ready, return from the reader to the library and choose **Update**. Pending cloud changes no longer block installation: they remain in IndexedDB and resume syncing after reload. App updates are also available from the sign-in screen. Switching PDF **Navigation** preserves the selected fit/zoom and existing rendered pages; change **Fit** separately when desired.

## Reading and writing tools

Open a book and tap the page to reveal the header. **Reading settings** contains **Warm paper**, **Dark**, two-page PDF layout, fit, zoom, and **Trim blank margins**. These choices apply automatically to every book on that browser/device; changing your tablet does not change your phone. Rotation and Original PDF colors remain specific to the document. In paginated PDFs, tap either visible edge to turn at any zoom; drag to pan while zoomed in, or curl from an edge at normal zoom.

Hold a passage to select it. The compact action row stays hidden while you adjust the handles, then appears above the passage. Selecting or adjusting a passage blocks swipes and edge turns. When saved-highlight tools are open, an outside edge tap dismisses them; tap again to turn. Its highlighter opens a color row; Bookmark, Explain, Add note, and More provide the passage actions.

Select a word or short phrase and tap **Explain** for a Groq explanation: an easy definition, meaning in context, three example sentences, and a usage note. **Dictionary** remains available in that popup and appears automatically if AI is offline, unavailable, over its allowance, or takes more than eight seconds. The header's Dictionary lookup also tries AI first. Explanations are cached on this device for 30 days; **Add to page note** saves one to a synced notebook. Only the term and a short nearby excerpt go to the existing private backend/Groq, after you ask. Tap outside the popup to dismiss both the explanation and passage icons. Full **Research** remains under **More**. Wikipedia reference lookup is an explicit secondary action.

For PDFs, use the header's **Draw** button. Pen, highlighter, stroke eraser, colors, thickness, and undo/redo work with a finger or stylus; two fingers pan/zoom, and Pen only is optional. **Export marked PDF** downloads a separate copy with ink. The original stays unchanged. Pen input takes priority over resting palm contacts. Zoom and layout changes preserve an active stroke before redrawing; wait for sharpening to finish before starting the next stroke. Handwriting follows your recorded curves without centreline smoothing; ink and thickness scale with document zoom and canvas resizing. Drawings save locally and sync through the existing private library account.

**Notebooks & research** organizes notebooks into sections and pages. Right-click an item or use its More button for actions such as Rename and Move to Trash. **Pen** opens the drawing toolbar and lets you draw over text. Ink follows its paragraph. Use **Select drawing** to move or resize it. On smaller screens, **Pages** opens navigation. The expand button focuses the writing page. Search research by question, answer, or title and filter by book or notebook.

Use **Attach media** or drop an image, audio, or video file up to 50 MB onto the writing surface. Media starts inline at that position. Right-click or long-press an attachment for **Move freely**, **Keep offline**, **Download original**, and **Move to Trash**. Use the drag handle to move a freely positioned attachment around the sheet. With **Select media**, tap attachments or drag a box around them, then move or copy the selection. **Paste attachments** can place the copied group on another notebook page. Use **Insert timestamp** from a clip’s menu to link to the current playback position. Attachments sync through the private library account. Notebook JSON backups include drawings and attachment details. Use **Download original** for a portable media copy. Markdown exports with drawings download a ZIP with SVG assets.

In **Highlights & notes**, add follow-up notes under the quote. Right-click a highlight or open its More menu to set its priority or edit tags. **Show PDF page** opens the original page alongside the quote when there is room.

In **Research**, start with your chosen books, notebook pages, or saved highlights. **Review chapters** queues separate cited reviews of sections in batches of up to six. Longer sections use excerpts sampled across the section. **Compare books** prepares a question that draws from each selected book, and **Find passages** searches their text locally. Use **Save answer** or select an excerpt to save it in a notebook with its citations.

## Run on your PC

Use Node.js 22.18 or newer. In PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the localhost URL printed by Vite. Without Supabase configuration the app runs in clearly labeled **local-device mode**. Imports and annotations are real and persist in IndexedDB. This is useful for reader testing; cross-device synchronization and authenticated access require the configuration below. Keep original files and export annotations before clearing browser data.

This PC now uses the private Supabase settings in ignored `.env.local` for development. The temporary empty cloud overrides were removed after configuring the owner account. Sign in using the owner email and the password created in Supabase; refresh the existing browser origin to retain its local library.

`predev` and `prebuild` prepare local PDF fonts, character maps, WebAssembly assets, app icons, and dictionary chunks. No rendering dependency or dictionary lookup is loaded from a CDN. Keep `package-lock.json` with the source and use `npm ci` for repeatable installs. The project-local npm cache lives in the ignored `.local/npm-cache` directory.

### Moving or recovering this project

Keep the source, `package.json`, `package-lock.json`, hidden `.git` folder, and your private `.env.local` when moving the project. Recreate `node_modules` with `npm.cmd ci`; `dist` and the generated PDF assets are rebuilt by `npm.cmd run build`. No drive-specific source paths are required.

The C-drive copy's `.env.local` survived the move and uses `VITE_BASE_PATH=/`. Do not overwrite it with the example. If it is lost later, copy `.env.example` to `.env.local` and retrieve the URL and publishable key from your existing Supabase project. Keep this file private and out of Git.

At recovery, the local Git repository had no commits or remote and the old drive's project folder was empty. Earlier history could not be restored from that copy. The repaired source is now committed and pushed to [book-storage](https://github.com/hadiabdul123/book-storage); this preserves the current project, not the lost history.

If a future dependency update crashes npm 10 with `Cannot read properties of null (reading 'edgesOut')`, use `npx.cmd --yes npm@11.21.2 install`. This runs npm 11 for that command without replacing the system npm. The repaired lockfile supports ordinary `npm.cmd ci`.

## Configure your private Supabase project

1. Create a free Supabase project dedicated to Leafmark.
2. Run [001_library.sql](supabase/migrations/001_library.sql) in the SQL editor. It creates private-owner access, versioned records, synchronization RPCs, and a private `library` storage bucket.
3. In **Authentication → Users**, create your single email/password user. Do not put the password in any source file.
4. Copy that user’s UUID and run:

   ```sql
   insert into private.owners(user_id) values ('YOUR_AUTH_USER_UUID');
   ```

5. Disable **Allow new users to sign up** in Authentication settings. Use the Supabase dashboard to manage or reset this personal account. No extra email provider is required for normal password sign-in.
6. Copy `.env.example` to `.env.local`; enter your project URL and **publishable key** (legacy anon key also works). For localhost, use `VITE_BASE_PATH=/`.
7. Restart Vite, sign in, and allow the existing local library to synchronize.

```dotenv
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
VITE_BASE_PATH=/
```

Publishable/anon keys are designed for frontend use. **Never use a secret/service-role key, database password, or personal access token in `VITE_*`, source code, or public repository files.** Privacy is enforced by the owner allowlist, RLS, restricted RPCs, and private Storage policies, not by hiding the URL or frontend key.

The shipped CSP supports standard `*.supabase.co` project URLs. A custom Supabase domain requires an explicit CSP update in `index.html`.

Run [security.sql](supabase/tests/security.sql) in the SQL editor to check owner access, rejection of another user, anonymous access, idempotency, and legacy revision checks. Run [latest_change.sql](supabase/tests/latest_change.sql) after the latest migration to verify offline edit/deletion ordering. It creates temporary test users within a transaction and rolls back everything. Separately test Storage with real owner/anonymous sessions; SQL tests do not replace HTTP storage-policy verification.

## GitHub Pages

The repository can be public; private books, notes, and account credentials must never be committed. The Pages app and source are public, while Supabase protects the library.

1. Create a public repository, for example `leafmark-reader`, and push this directory to `main`.
2. In **Settings → Secrets and variables → Actions → Variables**, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. In **Settings → Pages**, choose **GitHub Actions** as the source.
4. Verify owner login and cloud privacy first, then manually run **Check and deploy Leafmark** with **deploy** enabled. Pushes to `main` run checks only. Deployment also requires passing tests and nonempty Supabase repository variables.

The workflow sets the repository base path automatically. Hash routing preserves deep links on static Pages hosting. For a root `username.github.io` repository, change `VITE_BASE_PATH` in the workflow to `/`.

**Check library availability** calls the read-only `library_health` database function every eight hours using the same repository variables. You can run it manually from Actions after restoring a paused Supabase project. Phone edits sync when Leafmark is open and connected. GitHub can disable a public repository's schedule after 60 days of repository inactivity. To resume it, open the workflow in Actions and choose **Enable workflow**.

The public source repository does not contain the personal library. Environment files, browser profiles, private test output, book files, and note exports are ignored. Only explicitly named, credited interoperability fixtures are tracked. The initial deployment followed successful live owner sign-in/upload and anonymous API/object denial checks; subsequent deployments remain gated by the test workflow.

## Install and use

### Research and topic notebooks

Select a passage and choose **Research** for a contextual explanation, questions across chosen books and notes, or live web research. Select part of an answer and use **Save selected excerpt…** to collect it with its citations into a passage note, PDF page notebook, or topic notebook. **Notebooks & research** adds free-form formatted notes, connected sources, recovery versions, and Markdown/JSON export. Offline questions wait until the app is open and connected. See [research setup and usage](docs/RESEARCH.md), including free Groq/Tavily backend secrets and the authenticated production offline test.

### Tablet layouts and comfortable reading

Leafmark adapts to iPad and Android tablets in portrait, landscape, and split screen. Medium-width screens use a compact navigation rail; narrow windows use bottom navigation. The reader keeps Contents, Bookmark, and Reading settings close at hand, with secondary tools under **Reading tools**. Panels sit beside the book on wide screens and overlay it on narrower ones. Touch controls support tapping without hovering.

Books initially open on **Warm paper**, including the actual pages of text and scanned PDFs. Existing dark preferences are preserved, and later choices of **Original**, **Warm paper**, or **Dark** are remembered across books. PDF themes also change illustration colors: **Reading settings > Original PDF colors** preserves those colors for that book on this device while keeping the surrounding theme. Original files and annotation coordinates are unchanged.

Controls normally start hidden. Tap the page to show or hide them, or choose **Reading tools > Reading mode** to close tools and read quietly. **Keep controls visible on this device** pins them when needed. The **Enter fullscreen reading** enlarge button additionally requests hidden browser/device navigation and temporarily ignores the pin. Tap to reveal controls; use the exit button, Escape, or Android Back to leave fullscreen and restore the prior pin. Unsupported or denied fullscreen retains quiet reading and explains that device bars may remain. Actual system-bar hiding is controlled by the browser and Android; no OS update, manifest change, or reinstall is required.

Open a book, tap to reveal controls, and choose **Reading settings > Page theme > Warm paper / Dark**. On narrower screens settings may also be reached through **Reading tools**. These enhancements are published in the web app. Existing tabs may need a refresh followed by **Update** in the library when ready.

Ordinary app-update notices wait until you return to the library, so a queued update does not cover reading controls when you cannot update. A tool-loading failure still offers its recovery action.

If a browser rejects Blob/File storage, new imports and downloads fall back to storing the original bytes as ArrayBuffers. Existing Blob downloads remain readable, without clearing the library or changing the database schema.

EPUB selection and touch controls work in WebKit while chapter scripts remain blocked by a chapter-specific content policy.

Run the tablet browser checks with `npm run test:tablet` after `npx playwright install chromium webkit`. They cover Chromium Android-tablet and WebKit iPad layouts; physical-device installation, keyboard, memory pressure, and native selection still need real-device verification.

After adding a PDF, Leafmark prepares and saves its native text and scanned-page recognition in the library, one page at a time. The book card shows **Preparing text**, then **Text ready ? saved**. Completed pages survive closing/reopening; unfinished work resumes when you return to the library. You can start reading before it finishes. Background preparation yields to input, open tools and page motion.

Prepared PDF text is compressed and synchronized as a private companion to the original book. Once both **Text ready ? saved** and **Synced** appear, another signed-in device can download the result instead of recognizing the same pages again. Existing downloaded books also pick up a newly synced companion. The original PDF remains readable if that optional download is unavailable. Originals are not uploaded again just to add prepared text. Shared appearance preferences continue syncing; zoom, fit and layout remain saved per book on each device and are applied before its first render. EPUB text locations are reused after their first calculation; DOCX conversion remains saved at import.

### Page notebooks, reading modes, and vocabulary

In paginated PDF and EPUB reading, **Reading settings > Page-turn effect** offers **Paper curl** (default) and **Instant**, saved for the book on this device. Grab within 44 pixels of an outer paper edge/corner, hold a fold as long as needed, continue across the page to finish, or return to the edge to cancel. Buttons and arrow keys also turn with a short curl. Completed turns update the live reader once; cancelled folds retain the same place. The middle stays available for selection. New paginated views enable gestures by default while an explicit saved opt-out is preserved; **Swipe to turn pages** can also switch a scrolling view into pagination. Vertical scrolling, long-press selection, open editing tools, pinches, and zoomed PDF panning take priority. Reduced motion makes turns instant. Continuous scrolling and DOCX retain their normal behavior.

Two-page views share a narrow crease and restrained shadows. PDF spreads retain 1–2, 3–4 pairing; a final odd page receives a visual blank mate that is excluded from progress. Pages retain their original proportions and selectable layers. The curl renderer is bundled locally and works offline; it displays temporary read-only copies only while turning. EPUB copies preserve sanitized book styles and script restrictions.

Image-only PDF pages are recognized automatically when they come into view, on phone and desktop. English recognition runs locally, one visible page at a time after scrolling settles, and shows progress; results are cached on this device. No enable button is required. A failed or blank scan leaves reading available and offers a retry. Once ready, hold a word to highlight, look up its meaning, or add a note. Across PDFs, EPUBs and converted DOCX, touch reading uses app-owned selection shading and two draggable handles, with Copy, highlighting, notes, meanings, and research in the app toolbar. Book text does not create a native browser selection on touch, so the browser text-selection action bar is not invoked; system-wide Android/Gemini gestures remain device-controlled. Desktop mouse/keyboard selection and menus in notes/search fields remain native. Recognition may misread words; region selection remains available for diagrams or unreadable scans. Original PDF pages are preserved, and saved highlights/notes sync normally. The engine and English model are bundled for offline use after the offline-ready message.

Selecting text opens a compact toolbar above the passage (below it when there is more room). Click a color to save a highlight immediately. Click a saved highlight, or select any part of it, to change its color; clicking its current color or **Remove highlight** removes the whole annotation. If several highlights overlap, choose which one to change. **Add/Edit note** opens the passage-note editor. Unfinished writing is kept in a private local recovery draft; use **Unfinished notes** to reopen it, or explicitly discard it.

**Meaning** expands the dictionary inside the same popup. **Change word** lets you edit the lookup without changing the selected passage. The header Dictionary button still offers a separate manual search. The popup follows scrolling, PDF zoom/rotation, and EPUB/DOCX reflow, and hides while its passage is offscreen.

The header bookmark icon fills when the active PDF page is bookmarked; click it again to remove that page bookmark. EPUB/DOCX use saved reading places, with the visible place nearest the top controlling the icon. **Bookmark passage** in the selection toolbar saves the exact text separately and adds a small clickable bookmark marker. Both kinds appear in Contents. Legacy duplicate bookmarks for a PDF page are removed together when that page is unbookmarked.

Use the reader's **Undo/Redo** buttons or Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, and Ctrl+Y for highlights, attached-note edits, and bookmarks. Text fields and page notebooks keep their normal editing undo. Reader history holds the last 50 actions for the open book and resets when the reader is reopened. Removal also offers a clickable **Undo**, and deleted annotations remain in Trash. Undo refuses to overwrite newer edits from another tab/device.

In a PDF, choose **Page notes** or the note button above a page. Each physical PDF page has one formatted notebook with headings, bold/italic text, lists, and checklists. Notes save automatically on this device; the status reports failures. The notebook follows the current page unless you are writing or have unsaved changes. Use **Follow current page** to resume following. Close and reopen the panel without losing saved writing. Search the book's page notes in this panel, or use **Notes → Note type** to search page notes and highlights across books. Tags, trash/restore, Markdown/CSV/JSON export, and existing synchronization also apply to page notes. If the same page notebook is edited on two devices, the latest edit automatically becomes the saved version.

Under **Reading settings**, choose **Pages across** (one or two) independently of **Navigation** (continuous scrolling or paginated). **Fit** controls width or whole-page fit; zoom adjusts that fitted size. Settings persist per PDF. Two-page spreads pair pages 1–2, 3–4, and so on; the last odd page appears alone. A narrow reading area temporarily uses one page without changing your saved preference. In paginated mode, focus the reading area and use Page Up/Down or arrow keys. Region selection exits after a drag; Escape also exits it so normal reading can resume.

Select a word or a short phrase (up to four words and 100 characters) and choose **Meaning**, or open **Dictionary** to type a query. Line-end splits such as `differ- ence`, missing-break `differ-ence`, and soft hyphens are repaired for lookup when a dictionary recognizes the joined word. Recognized hyphenated spellings take priority; original quotations and highlight anchors stay intact. **Change word** remains available for ambiguous spellings.

The bundled Leafmark glossary gives plain-English explanations and original examples for **psychic energy** and **psychic entropy**, labelled with their Flow/attention context. **More meanings** also shows the psychoanalytic sense of psychic energy. Simple English Wiktionary definitions appear before broader Open English Wordnet 2025 coverage. Each entry links its source; specialist definitions may still be technical.

When neither the glossary nor Simple English Wiktionary has an entry, the reader automatically checks Simple English Wikipedia, then English Wikipedia. **Find another explanation** also checks online for a word with an offline meaning. Exact articles provide labelled reference summaries; ambiguous or related articles appear as choices, rather than definitions of the selected phrase. Only the lookup term is sent, without the passage, book title, account credentials, or referring page. Turn off **Use online references** to stop these requests; this preference applies on this device. No API key, paid AI service, or server setup is needed.

Offline definitions appear while online references load. Lookup stops after eight seconds and offers retry on failure. Up to 100 successful reference lookups are saved on this device, refreshed after 30 days when online, and remain available offline. In a PDF, **Add to page note** appends the chosen definition or reference summary with its source and attribution (and retrieval date for an online summary). Sources do not cover every specialist phrase, and the reader does not infer a book-specific sense automatically.

The combined dictionaries add about 65 MiB of uncompressed static assets (the offline reader also includes PDF rendering and English text-recognition assets). On a production deployment, stay online until **Reader and dictionary are ready offline** appears before relying on offline lookup, including words never searched before. The committed source archive is checksum-verified and converted locally during preparation; see [Simple English Wiktionary provenance and license](vendor/simple-wiktionary/README.md) and [WordNet provenance and licenses](vendor/wordnet/README.md). The source and generated chunks are redistributable under their included attribution/license terms.

### Library and offline use

On Android, open the deployed HTTPS URL in Chrome and choose **Install app** or **Add to Home screen**. On Windows, use Chrome/Edge’s install control. Installation and offline cold launch require a successful production build; Vite development mode is not an offline deployment test.

- Add books from the file picker or drag them into the library. Edit metadata, covers, tags, and collection membership through the book’s details menu.
- Open a book to retain a local copy. Book details also offers explicit Download and Remove download actions. The only unsynchronized local copy cannot be removed.
- Select text and click a color to highlight immediately; use **Add note** and **Save note** for an attached note. On scans, enable PDF **Select a region** in reading settings. Selecting text uses native browser handles.
- Open any saved note’s **Go to passage** link to return to the source. EPUB anchors contain CFIs and quoted context; PDF annotations use document coordinates; DOCX anchors use stable offsets into the stored conversion.
- The note archive searches quotes, notes, book titles, and tags and exports Markdown, CSV, and JSON. JSON restore matches the original file hash, preventing anchors from attaching to another edition.
- Trash retains books for recovery. **Delete files** permanently removes original/derived blobs after a synchronized tombstone prevents resurrection. If interrupted, **Retry file cleanup** completes removal. Notes can still be exported.

## Synchronization and offline behavior

Each save commits the entity and its ordered outbox operation in one IndexedDB transaction. Automatic sync runs after edits, reconnect, return to the app, and every 15 seconds while open. For changes to the same item, the latest edit time wins automatically, including removals; delayed upload order does not change the winner. Exact timestamp ties prefer deletion, then a stable operation ID. Device clocks should use automatic time. Explicit local edits advance beyond the last observed edit of that item. Unchanged saves and idle reading-position flushes do not create newer edits.

The server stores edit time separately from upload time, serializes each owner's writes for pull-cursor ordering, and retains idempotent receipts for both applied and superseded operations. Existing records use their last server update time as the migration fallback because original edit times were not previously stored separately. The app automatically clears conflicts left by older versions. Page notebooks use the latest whole saved note; independent annotations remain separate. Apply all files in `supabase/migrations` in order for a new backend.

Positions are exact document locators, with percentage stored only for display. An uncontested cloud position is used when opening a book. Incoming positions never move an actively reading viewport. Concurrent offline positions are preserved for explicit resolution. Synchronization runs while the app is open, on reconnect/focus, and periodically; a closed PWA is not promised background execution.

The service worker caches the application, bundled rendering assets, and public dictionary data. Private books are stored as account-bound IndexedDB blobs. Signed downloads are not placed into a shared service-worker cache. Explicit sign-out removes local private data and is blocked while edits are pending. Offline access assumes a trusted OS/browser profile; this is not encrypted local storage or end-to-end encryption.

There are no application book-count or monthly upload limits. Supabase’s actual storage, database, bandwidth, availability, and per-file limits still apply. Free projects currently cap individual uploads at 50 MB. Failed uploads remain local with a visible sync error; they do not prevent independent annotations from synchronizing. Local space is managed by the browser and can be evicted despite persistence requests.

## Checks

### Private cloud and Android reading

Each book reports local saving, queued upload, upload percentage, upload failure with retry, or confirmed sync. Offline availability is shown separately. Files are retained locally when uploads fail or exceed `VITE_UPLOAD_LIMIT_MB` (50 by default; match your actual Supabase project/bucket limit). Removing a download requires both an uploaded original and acknowledged book metadata, with no pending book change or conflict.

Open a cloud book once to download and retain it for offline reading. Sync runs while the app is open, on reconnection, and when returning to the app; closing Android suspends ongoing work until reopening. Signing out removes the account's local library. Browser storage can still be evicted, so wait for confirmed cloud sync before relying on another device.

The reader starts with its toolbars hidden. On a phone, briefly tap the reading area to show or hide them; scrolling, long presses, and active selections do not toggle them. On desktop, move the pointer to the top edge to reveal controls; they hide after a short grace period when the pointer leaves. Selection popups stay clear of the toolbar. Keyboard users can Tab to **Show reading controls**; Escape dismisses unpinned controls. Open panels and focused controls remain available. Choose **Keep controls visible on this device** in Reading settings to pin them. Toolbars overlay the document without resizing or shifting its pages. PDF zoom is available below the page. PDF layout, fit, zoom, appearance, and controls apply across books on this browser/device; rotation and Original PDF colors stay specific to each book; phone defaults are one page, fit width, and continuous scrolling. Notes, bookmarks, and reading position continue to sync. A newly received reading position is offered rather than jumping an active reader automatically.

Before moving an existing local library to GitHub Pages, configure and authenticate the app at its **original PC URL and browser profile** first. Confirm every book has synced, then open the hosted URL on the phone and sign in with the same owner account. IndexedDB is isolated by origin: `localhost`, `127.0.0.1`, and the hosted site have separate libraries. Do not clear the original browser data during migration. GitHub Pages serves only the application; Supabase keeps the private books.

The Pages workflow's deployment gate must stay closed until owner login and database/storage isolation have been verified. A publishable key alone does not initialize the backend: apply `supabase/migrations/001_library.sql` once to the dedicated project, configure the owner account, run `supabase/tests/security.sql`, and verify two authenticated sessions before deployment.

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.local\playwright'
npx.cmd playwright install chromium
npm.cmd run test:e2e
npm.cmd run test:cloud
npm.cmd run test:pwa
```

The browser suite imports actual upstream EPUB/PDF fixtures and a generated DOCX. It covers saved notes, reloads, typography changes, PDF zoom/rotation, and passage navigation in desktop and Android-sized Chromium contexts. Programmatically constructed browser selections do **not** prove native touch-handle reliability. Follow the physical Android and two-device test matrix in [verification notes](docs/VERIFICATION.md).

`test:cloud` uses two isolated browser contexts and an intercepted Supabase-compatible HTTP/TUS service. It verifies original-byte transfer and hash matching, notes, bookmarks, position restoration, and cached-owner access without an online session. Every external request is intercepted; this checks the client protocol, not the live database's security policies. Run the SQL security checks and authenticated live-device verification separately before enabling deployment.

To check a private PDF without adding it to the repository, set `LEAFMARK_TEST_PDF` to its absolute local path and run `npm.cmd run test:private`. The test blocks external requests, uses an isolated browser, and keeps screenshots under ignored `.local/private-test-results`. Never copy private books into `tests/fixtures`.

`test:pwa` builds a separate local-device application in `.local/pwa-test-dist` and serves it on port 4174. It saves a PDF highlight and note, clears the ordinary HTTP cache, closes Chromium, and restarts it offline with the same profile. It checks the saved passage, a formatted page notebook, a previously unseen dictionary word, and cached PDF worker, fonts, character maps, and WebAssembly assets. The test uses a short temporary profile path under `.local` to avoid Windows path-length limits. This verifies desktop browser offline restart; installation on an actual phone and authenticated offline recovery still need device testing.

## Project structure

- `src/reader/`: format adapters; shared reader interface; no cloud concerns.
- `src/db.ts`, `src/sync.ts`, `src/model.ts`: durable local state, ordered sync, shared versioned types.
- `src/Library.tsx`, `src/Reader.tsx`, `src/Notes.tsx`, `src/Settings.tsx`: product workflows.
- `supabase/`: schema, authorization, synchronization, and SQL security checks.
- `tests/`: anchor/persistence checks and real-document browser regressions.

## Boundaries

DOCX is a semantic reading conversion, not a Word layout renderer. PDFs retain fixed typography. Scans support local English text recognition and region annotations. DRM-protected ebooks, encrypted PDFs, scripted EPUB content, TTS, social reading, and third-party integrations are outside this version. Very large files remain subject to device memory and provider constraints. Fixed-layout/RTL EPUBs and complex multi-column PDF selections need further fixture coverage before broad compatibility can be claimed.

## References and credits

Page curling: [StPageFlip](https://github.com/Nodlik/StPageFlip), pinned to `page-flip@2.0.7`, MIT licensed. Its copyright and license are included in `public/licenses/page-flip.txt` and the built application.

Product research: [BookFusion](https://www.bookfusion.com), [Android listing](https://play.google.com/store/apps/details?id=com.bookfusion.android.reader), [features](https://www.bookfusion.com/features), [highlights](https://www.bookfusion.com/reading/highlights), [apps and sync](https://www.bookfusion.com/reading/apps), [documentation](https://docs.bookfusion.com/docs/). Text references were reviewed; screenshot inspection was blocked in the development environment. No BookFusion branding, artwork, or proprietary code is included.

Rendering: [EPUB.js](https://github.com/futurepress/epub.js), [Mozilla PDF.js](https://github.com/mozilla/pdf.js), [Mammoth](https://github.com/mwilliamson/mammoth.js), and [DOMPurify](https://github.com/cure53/DOMPurify). Fonts: Literata and Source Sans 3. Icons: Lucide. Preserve their licenses in distributions. Test document sources are listed in [fixture credits](tests/fixtures/SOURCES.md).


In **Reading settings**, enable **Hide bottom page controls** to remove the footer independently of the top toolbar. The choice applies to all books on that browser/device. PDF pages support pinch zoom, Ctrl/Meta + wheel over the page, and Ctrl/Cmd + plus/minus/0 while reading, without scaling the reader toolbars or panels. Page zoom is retained on this device; single-finger scrolling and panning stay native. Pinch, buttons, and keyboard controls share a latest-request-wins controller; a bounded bitmap preview stays visible until sharper pages are ready. Rendering prioritizes the current spread, caps each page at six million pixels, and pauses background OCR updates during motion. Paper turns reuse an isolated renderer with a paused animation clock between turns, and cache at most three adjacent spreads. Browser-level zoom remains available through the browser's controls.

PDF **Reading settings > Reading pointer** offers an optional larger arrow, dot, hollow ring, or short underline and an independently switchable fading cursor trail. Adjust size, color, trail length/thickness/opacity/fade and try them in the preview. These preferences apply to every PDF on this device, work offline, and do not create cloud changes. Guides stay screen-sized when zooming and pause during selection and region drawing. They are off by default and only respond to mouse/trackpad movement; touch gestures are unchanged.
