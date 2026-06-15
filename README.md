# Private Local Document Reader

A local-first, no-login document reader that turns your documents into a private reading and listening experience.

## Why this project matters

Most reading tools ask for accounts, upload files to cloud services, or lock useful features behind sign-in flows. This project takes the opposite approach.

Core value:

- Privacy-first by default: your document processing happens in your browser.
- No login required: no account creation, no OAuth, no cloud sync requirement.
- Practical reading workflow: import documents, read paragraph-by-paragraph, listen with TTS, add checkpoints, and export your library data.
- Local extensibility: optional localhost adapters for higher-quality local TTS and local OCR.

## No-login and privacy guarantees

This app requires no login of any kind.

- No Google OAuth
- No Google Picker
- No Google Drive API authentication
- No account connection
- No cloud sync

Privacy statement:

Private Local Document Reader does not require login. It does not connect to your Google account. Google Drive links are saved only as personal references in your browser and in your exported library file.

## What the app does

- Imports local documents into a normalized paragraph-based format.
- Reads documents aloud with browser TTS (Web Speech API).
- Optionally uses local TTS and OCR servers via localhost.
- Tracks reading position and progress.
- Lets you create and manage bookmarks/checkpoints.
- Exports and imports your library manifest for portability.
- Saves Google Drive links and paths as references only.

## Feature list

### Document reading

- Import formats:
  - TXT
  - PDF with embedded text
  - DOCX
  - EPUB (basic extraction)
  - Markdown
  - HTML
- Paragraph-by-paragraph rendering.
- Click any paragraph to set reading start position.
- Smooth auto-scroll and current paragraph highlighting.
- Reading progress auto-save to local IndexedDB.

### Text to speech

- Browser TTS mode:
  - Works immediately with Web Speech API (when available).
- Local TTS mode (optional):
  - Health check: GET http://localhost:5050/health
  - Audio generation: POST http://localhost:5050/tts
- Playback controls:
  - Play
  - Pause
  - Resume
  - Stop
  - Previous paragraph
  - Next paragraph
- Speed controls:
  - Required presets: 0.5x, 1.0x, 1.5x, 2.0x
  - Fine speed slider

### OCR

- Browser OCR with Tesseract.js for image input.
- Optional Local OCR server mode:
  - Health check: GET http://localhost:5051/health
  - OCR endpoint: POST http://localhost:5051/ocr
- OCR result can be saved as a local readable document.

### Bookmarks and checkpoints

- Create checkpoint at current reading position.
- Checkpoint metadata includes title, preview, note, speed, and voice info.
- Rename checkpoint.
- Edit checkpoint note.
- Jump to checkpoint.
- Delete checkpoint.
- Checkpoints are exported and imported in the library manifest.

### Library portability

- Export library to JSON manifest.
- Import library from JSON with validation and merge behavior.
- Includes:
  - Library items
  - Reading progress
  - Checkpoints
  - TTS preferences
  - OCR metadata
  - Drive references
- Excludes full book text by default.

### Google Drive references without login

The app supports Add Drive Reference for user-managed links and paths.

Supported inputs:

- Google Drive file URL
- Google Drive folder URL
- Google Docs URL
- Google Sheets URL
- Google Slides URL
- Manually typed path such as /Books/Theology/Book.pdf

Stored metadata includes:

- provider: google_drive
- referenceType: file, folder, doc, sheet, slide, or unknown
- driveFileId when detectable
- driveFolderId when detectable
- originalUrl
- displayPath
- displayName
- tags
- notes

Important:

- The app does not authenticate with Google.
- The app does not download Drive files automatically.
- Saved links can be opened in a new browser tab.

## How it works internally

### 1. Import and normalization pipeline

- A file is selected in the UI.
- The app routes it to a parser based on MIME type and extension.
- Parser output is a normalized document with paragraph blocks.
- Normalized document is stored in IndexedDB (Dexie).

Primary files:

- src/documents/importers.ts
- src/parsers/txtParser.ts
- src/parsers/pdfParser.ts
- src/parsers/docxParser.ts
- src/parsers/epubParser.ts
- src/parsers/textLikeParser.ts

### 2. Reader and playback pipeline

- Reader displays normalized blocks as clickable paragraphs.
- Current block index is tracked in app state.
- Browser TTS uses SpeechSynthesisUtterance.
- Local TTS mode requests audio blobs from localhost and plays with HTMLAudioElement.
- On paragraph completion, next paragraph is queued.
- Progress is persisted after paragraph changes.

Primary files:

- src/App.tsx
- src/components/ReaderParagraphs.tsx
- src/tts/localTts.ts

### 3. Checkpoint pipeline

- User creates checkpoint at current paragraph.
- Checkpoint record includes reading context and playback settings.
- Stored locally in Dexie and linked to a specific library item.
- Checkpoints panel provides jump/edit/delete actions.

Primary files:

- src/core/types.ts
- src/storage/libraryStore.ts

### 4. OCR pipeline

- Browser OCR mode runs Tesseract.js in-browser.
- Local OCR mode posts image data to localhost OCR server.
- OCR text is split to paragraph blocks and saved as a new local document item.

Primary files:

- src/ocr/browserOcr.ts
- src/ocr/localOcr.ts

### 5. Manifest export and import pipeline

- Export builds a manifest from IndexedDB entities.
- Import validates schema and merges items by id.
- Checkpoints are included by default.

Primary files:

- src/storage/libraryStore.ts
- src/core/types.ts

## Project structure

- src/app
- src/components
- src/core
- src/documents
- src/parsers
- src/tts
- src/ocr
- src/library
- src/storage
- src/hooks
- src/workers
- src/utils

Optional local services:

- local-services/tts-server
- local-services/ocr-server

## Requirements for installation

Minimum:

- Node.js 20+ recommended
- npm 10+ recommended
- Modern browser (Chrome, Edge, Safari, or Firefox)

Optional for local services:

- Python 3.10+
- Tesseract OCR (for local OCR server)

## Step-by-step installation for beginners

### Step 1: Install Node.js

Download and install Node.js LTS from the official website.

### Step 2: Open Terminal

Use Terminal on macOS/Linux or PowerShell on Windows.

### Step 3: Move into the project folder

Example:

```bash
cd path/to/lorereader
```

### Step 4: Install dependencies

```bash
npm install
```

### Step 5: Start development server

```bash
npm run dev
```

Open the local URL printed in terminal.

### Step 6: Build for production (optional check)

```bash
npm run build
```

### Step 7: Preview production build (optional)

```bash
npm run preview
```

## Commands reference

- Install dependencies:

```bash
npm install
```

- Start local development:

```bash
npm run dev
```

- Build production bundle:

```bash
npm run build
```

- Preview production bundle:

```bash
npm run preview
```

- Run lint checks:

```bash
npm run lint
```

## Optional local TTS setup

Detailed guide:

- local-services/tts-server/README.md

Recommended local TTS models:

- Kokoro (recommended default): lightweight, fast startup, good quality for local reading workflows.
- Piper voices (recommended fallback): very fast CPU inference and stable offline usage.
- Coqui XTTS v2 (optional advanced): higher quality and cloning support, but much heavier GPU/CPU needs.

Platform tabs:

### Mac

1. Open Terminal and go to the TTS server folder.

```bash
cd local-services/tts-server
```

2. Create and activate a virtual environment.

```bash
python3 -m venv .venv
source .venv/bin/activate
```

3. Install Python dependencies.

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

4. Optional: install model runtimes.

```bash
pip install kokoro piper-tts
```

5. Start the local TTS server.

```bash
python server.py
```

### Windows

1. Open PowerShell and go to the TTS server folder.

```powershell
cd local-services/tts-server
```

2. Create and activate a virtual environment.

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

3. Install Python dependencies.

```powershell
python -m pip install --upgrade pip
pip install -r requirements.txt
```

4. Optional: install model runtimes.

```powershell
pip install kokoro piper-tts
```

5. Start the local TTS server.

```powershell
python server.py
```

### Android

Use Termux for local server execution.

1. Install and prepare packages.

```bash
pkg update -y && pkg upgrade -y
pkg install -y python git
```

2. Clone and open your project.

```bash
git clone <your-repo-url> lorereader
cd lorereader/local-services/tts-server
```

3. Create and activate virtual environment.

```bash
python -m venv .venv
source .venv/bin/activate
```

4. Install dependencies and optional runtimes.

```bash
pip install --upgrade pip
pip install -r requirements.txt
pip install kokoro piper-tts
```

5. Start server and keep Termux running.

```bash
python server.py
```

### iOS

Use iSH (Alpine shell) for local-only experimentation. For most iOS users, Browser TTS is the recommended mode.

1. Open iSH and install base packages.

```sh
apk update
apk add python3 py3-pip git
```

2. Clone project and enter TTS server folder.

```sh
git clone <your-repo-url> lorereader
cd lorereader/local-services/tts-server
```

3. Create and activate virtual environment.

```sh
python3 -m venv .venv
source .venv/bin/activate
```

4. Install dependencies.

```sh
pip install --upgrade pip
pip install -r requirements.txt
```

5. Start server.

```sh
python server.py
```

In the web app:

- Set TTS mode to Local TTS Server.
- Click Test Local TTS.

Fallback behavior:

- If local service is down, app shows a friendly message and browser TTS remains available.

## Optional local OCR setup

Detailed guide:

- local-services/ocr-server/README.md

Recommended local OCR models and engines:

- Tesseract LSTM (recommended default): best balance for printed documents and scanned books.
- PaddleOCR (recommended for receipts/mixed layouts): stronger layout handling and multilingual options.
- EasyOCR (simple fallback): easy setup and good for quick experiments.

Platform tabs:

### Mac

1. Install OCR engines.

```bash
brew install tesseract
python3 -m pip install paddleocr easyocr
```

2. Move into OCR server directory and prepare venv.

```bash
cd local-services/ocr-server
python3 -m venv .venv
source .venv/bin/activate
```

3. Install server dependencies.

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

4. Start OCR server.

```bash
python server.py
```

### Windows

1. Install Tesseract OCR and add it to PATH.

```powershell
winget install UB-Mannheim.TesseractOCR
```

2. Open PowerShell and prepare OCR server environment.

```powershell
cd local-services/ocr-server
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

3. Install dependencies and optional OCR frameworks.

```powershell
python -m pip install --upgrade pip
pip install -r requirements.txt
pip install paddleocr easyocr
```

4. Start OCR server.

```powershell
python server.py
```

### Android

Use Termux for local OCR experimentation.

1. Install base tools.

```bash
pkg update -y && pkg upgrade -y
pkg install -y python git tesseract
```

2. Clone project and enter OCR server folder.

```bash
git clone <your-repo-url> lorereader
cd lorereader/local-services/ocr-server
```

3. Create venv and install dependencies.

```bash
python -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

4. Start OCR server.

```bash
python server.py
```

### iOS

Use iSH for local OCR experimentation. If setup is unstable, use Browser OCR mode in the app.

1. Install base tools.

```sh
apk update
apk add python3 py3-pip git tesseract-ocr
```

2. Clone project and enter OCR server folder.

```sh
git clone <your-repo-url> lorereader
cd lorereader/local-services/ocr-server
```

3. Create venv and install dependencies.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

4. Start OCR server.

```sh
python server.py
```

In the web app:

- Click Test Local OCR.

Fallback behavior:

- If local OCR service is down, browser OCR still works for supported image input.

## Usage guide

### Import and read a document

1. Click Import Document.
2. Pick a supported file.
3. Click a paragraph to set reading position.
4. Press Play.

### Create and use checkpoints

1. Navigate to a paragraph.
2. Click Add Checkpoint.
3. Enter title and optional note.
4. Use Jump, Rename, Edit Note, or Delete in the checkpoints panel.

### Save a Google Drive reference

1. Enter Drive URL or manual path.
2. Add display path, display name, tags, and notes.
3. Click Save Reference.

### Export and import your library

1. Click Export Library JSON.
2. Move JSON file to another device if needed.
3. On target device, click Import Library JSON.

## Known limitations

- Google Drive links are saved as references only.
- The app does not log into Google Drive.
- The app does not automatically download private Drive files.
- Browser TTS quality depends on the browser and operating system.
- Local TTS requires the optional local server to be running.
- Browser OCR may be slower for large scanned books.
- Local OCR requires optional setup.
- DRM-protected ebooks are not supported.
- Very large documents may take time to process.

## Troubleshooting

- Browser TTS does not speak:
  - Confirm your browser supports Web Speech API.
  - Confirm system audio output is working.
  - Try another browser.
- Local TTS test fails:
  - Confirm server is running.
  - Open http://localhost:5050/health in browser.
- Local OCR test fails:
  - Confirm server is running.
  - Open http://localhost:5051/health in browser.
  - Confirm Tesseract is installed and available in PATH.
- Import fails:
  - Confirm the file format is supported.
  - Retry with a smaller sample file.
- Build issues:
  - Delete node_modules and reinstall:

```bash
rm -rf node_modules package-lock.json
npm install
```

## Security and data note

- This project is designed to process user content locally.
- Do not add remote upload features unless users can clearly opt in.
- Do not add DRM circumvention behavior.
