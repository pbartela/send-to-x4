# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Send to X4 is a Chrome extension (Manifest V3) that converts long-form web articles into EPUB files and uploads them to a Xteink X4 e-ink reader device. The extension operates offline-first with no cloud services—communication with the device happens locally over WiFi hotspot.

## Architecture

### Multi-Firmware Support

The extension supports two firmware variants with different API endpoints:

**Standard X4 Firmware:**
- Base URL: `http://192.168.3.3`
- Endpoints: `/list`, `/edit` (GET/PUT/POST/DELETE)
- File API uses FormData with `data` field for uploads
- Directory structure: `{ type: "dir"|"file", name: string }`

**CrossPoint Firmware:**
- Base URL: `http://192.168.4.1`
- Endpoints: `/api/files`, `/upload`, `/mkdir`, `/delete`
- File API uses FormData with `file` field for uploads
- Directory structure: `{ isDirectory: boolean, name: string }`

Firmware selection is controlled via `chrome.storage.sync` setting `useCrosspointFirmware` (popup checkbox).

### Core Components

**Service Worker** (`src/background/service_worker.js`)
- Entry point: Handles messages from popup/content scripts
- Orchestrates EPUB generation and upload/download
- Message types: `X4_SEND_ARTICLE`, `X4_DOWNLOAD_ARTICLE`, `X4_DOWNLOAD_EPUB`
- Strategy: Attempt direct device upload first, fall back to local download on failure
- Uses `importScripts()` to load all dependencies (JSZip, utilities, upload modules)

**Popup** (`src/popup/popup.js`)
- Dual-panel UI: Article detection (top) and device status (bottom)
- Uses `chrome.scripting.executeScript()` to inject Readability and extract articles
- Checks device reachability via fetch with 3-second timeout
- Lists recent EPUBs from `/send-to-x4/` folder on device (max 5 displayed)
- Manages firmware setting via checkbox that persists to chrome.storage.sync

**Article Extraction** (`extractArticle()` function in popup.js)
- Runs in page context via executeScript
- Primary: Mozilla Readability.js (injected as content script)
- Fallback: Basic DOM extraction from `<article>`, `[role="main"]`, or `<main>`
- Minimum content threshold: 400 characters
- Returns: `{ title, author, date, body (HTML), rawText, sourceUrl, wordCount }`

**EPUB Builder** (`src/epub/epub_builder.js`)
- Uses JSZip to generate EPUB 2.0 compliant files
- Structure: `mimetype`, `META-INF/container.xml`, `OEBPS/{content.opf, toc.ncx, content.xhtml, images/}`
- Templates in `src/epub/epub_templates.js` provide XML/XHTML skeletons
- Filename format: `@author - YYYY-MM-DD - title.epub` (sanitized, 40 char title limit)
- Images are embedded for offline reading (see EPUB Image Processor below)

**EPUB Image Processor** (`src/epub/epub_image_processor.js`)
- Scans HTML for `<img>` tags and downloads remote images
- Converts remote URLs to local EPUB paths (`OEBPS/images/image_N.ext`)
- Features:
  - Resolves relative URLs using article source URL
  - 10-second timeout per image download
  - 5MB size limit per image
  - Filters out tracking pixels and analytics images
  - Removes failed/invalid images from HTML
  - Supports JPEG, PNG, GIF, WebP, SVG formats
- Images are added to EPUB manifest and stored as binary in zip

**Upload Modules**
- `src/upload/x4_upload_tab.js`: Standard firmware uploader
- `src/upload/crosspoint_upload.js`: CrossPoint firmware uploader
- Both implement: `uploadEpub(arrayBuffer, filename)` → `{success, error?}`
- Both ensure `/send-to-x4/` folder exists before upload (creates if missing)
- Service worker selects uploader based on `settings.useCrosspointFirmware`

**Utilities**
- `src/utils/sanitize.js`: Filename sanitization (strips unsafe chars, truncates)
- `src/utils/logger.js`: Consistent console logging
- `src/utils/settings.js`: Chrome storage helpers
- `src/utils/timeout.js`: Timeout utilities for async operations

### Message Flow

1. User clicks "Send to X4" button in popup
2. Popup sends `X4_SEND_ARTICLE` message to service worker with article data + settings
3. Service worker:
   - Calls `EpubBuilder.build(article)` → generates EPUB blob
   - Converts blob → ArrayBuffer for upload
   - Selects uploader (X4UploadTab or CrossPointUpload) based on firmware setting
   - Calls `uploader.uploadEpub(arrayBuffer, filename)`
   - On upload failure: Falls back to `downloadEpubFallback()` (base64 data URL)
4. Service worker responds with success/error to popup
5. Popup updates button state and refreshes device file list (1.5s delay)

### Key Design Patterns

**Workflow Constraint**: Articles must be loaded while on internet WiFi, then user switches to X4 hotspot WiFi to upload. The extension cannot refresh pages while on X4 WiFi (no internet access).

**Content Script Limitation**: Readability.js is loaded as content script on all HTTP(S) pages except device IPs (192.168.3.3, 192.168.4.1) to prevent conflicts.

**Service Worker Data URLs**: Service workers cannot use `URL.createObjectURL`, so downloads use base64-encoded data URLs via `chrome.downloads.download()`.

**No Reachability Check**: Upload attempts are made directly without pre-checking device reachability—failures trigger download fallback automatically.

## Development Commands

### Installation
```bash
# Load unpacked extension
# 1. Navigate to chrome://extensions/
# 2. Enable "Developer mode"
# 3. Click "Load unpacked"
# 4. Select this repository folder
```

### Testing
No automated tests exist. Manual testing workflow:
1. Load extension in Chrome
2. Navigate to a long-form article (e.g., Medium, blog post)
3. Open extension popup while on internet WiFi
4. Verify article is detected and displayed
5. Switch WiFi to X4 hotspot (192.168.3.3 or 192.168.4.1)
6. Click "Send to X4" and verify upload or download fallback
7. Check X4 device at `http://192.168.3.3/` or `http://192.168.4.1/` to confirm file exists

### Debugging
- Open Chrome DevTools for extension popup: Right-click popup → "Inspect"
- View service worker logs: chrome://extensions/ → "Service worker" inspector link
- Check content script logs: Regular page DevTools console (filter "[X4]")
- Monitor network: DevTools Network tab while on X4 WiFi to see upload requests

### File Structure
```
src/
├── background/
│   └── service_worker.js        # Background service worker, message handler
├── content/
│   └── readability.min.js       # Mozilla Readability (article extraction)
├── epub/
│   ├── epub_builder.js          # EPUB generation with JSZip
│   ├── epub_templates.js        # EPUB XML/XHTML templates
│   ├── epub_image_processor.js  # Image download and embedding
│   └── jszip.min.js             # JSZip library (3.10.1)
├── popup/
│   ├── popup.html               # Extension popup UI
│   ├── popup.js                 # Popup logic and article detection
│   └── popup.css                # Popup styles
├── upload/
│   ├── x4_upload_tab.js         # Standard firmware uploader
│   ├── crosspoint_upload.js     # CrossPoint firmware uploader
│   └── x4_reachability.js       # Device reachability utilities
└── utils/
    ├── logger.js                # Logging utilities
    ├── sanitize.js              # Filename sanitization
    ├── settings.js              # Chrome storage helpers
    └── timeout.js               # Timeout utilities
```

## Important Notes

- **No Build Step**: This is a vanilla JavaScript project. Edit files directly and reload extension.
- **Reload Extension**: After code changes, go to chrome://extensions/ and click reload button on "Send to X4" card.
- **Service Worker Caching**: Service worker may cache old code. If changes don't appear, try: Developer tools → Application → Service Workers → "Unregister" → Reload extension.
- **Firmware Testing**: Test both firmware variants by toggling the "CrossPoint firmware" checkbox in popup and verifying uploads work with appropriate device.
- **EPUB Validation**: Generated EPUBs can be validated at https://validator.idpf.org/ or opened in Calibre for testing.
- **Cross-Origin Restrictions**: Extension requires `host_permissions` for device IPs. Without these, fetch requests to device will fail with CORS errors.
- **Image Downloads**: Images are downloaded during EPUB generation. Some images may fail due to CORS policies, authentication requirements, or timeouts. Failed images are removed from the EPUB content. The extension requires `<all_urls>` permission to download images from any domain.

## Common Modification Patterns

### Adding New Device Firmware Support
1. Create new uploader module in `src/upload/` (e.g., `newfirmware_upload.js`)
2. Implement `uploadEpub(arrayBuffer, filename)` interface
3. Update `service_worker.js` to conditionally load and use new uploader
4. Add firmware selection UI in popup (checkbox or dropdown)
5. Store setting in chrome.storage.sync
6. Update manifest.json host_permissions if using different IP

### Changing EPUB Format
- Edit `src/epub/epub_templates.js` to modify XML structure or styling
- Adjust `src/epub/epub_builder.js` if changing file structure or metadata
- Update `EpubBuilder.generateFilename()` to change filename format

### Modifying Article Extraction
- Edit `extractArticle()` function in `src/popup/popup.js`
- Adjust minimum content threshold (currently 400 chars)
- Add custom metadata extraction (e.g., publish date, tags)
- Consider Readability options: https://github.com/mozilla/readability

### Adding File Management Features
- API endpoints are already exposed in popup.js (`X4_EDIT_URL`, `CROSSPOINT_*`)
- File deletion is implemented (see `handleDelete()` method)
- To add download-from-device: Fetch file via GET, convert to blob, trigger download

### Customizing Image Handling
- Adjust timeouts and size limits in `src/epub/epub_image_processor.js`
- Modify `isValidImageUrl()` to add/remove filtering rules for tracking pixels
- Change image naming: Edit `filename` generation in `processImages()` method
- Add image compression: Process blobs before adding to zip (requires image manipulation library)
- Disable images entirely: Skip calling `EpubImageProcessor.processImages()` in epub_builder.js
