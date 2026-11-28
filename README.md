# english_novel_reader
this code makes you, who wants to learn more English, read the novel in English.
# English Novel Reader

A lightweight browser-based English novel reader with on-click contextual Japanese glosses (`1-6` characters) and `localStorage` caching.

## Structure

- `server.py`: Static file server and `/api/translate` endpoint (OpenAI API / Ollama)
- `index.html`, `style.css`, `app.js`, `translator.js`: Reader UI, pagination, click-to-translate, and caching
- `data/christmas_carol.txt`: Sample novel text

## Run Locally

```powershell
$env:OPENAI_API_KEY="sk-your-api-key"
$env:TRANSLATOR_BACKEND="openai"
# Optional: require a shared passkey for /api/translate
$env:ACCESS_KEY="your-passkey"
python server.py