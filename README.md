# English Novel Reader

A lightweight browser-based English novel reader designed for reading English novels and short stories smoothly, with tap-to-pronounce audio, contextual Japanese glosses, and per-book reading progress persistence.

## Features

- **Short-story friendly `.txt` workflow:** Split anthologies or long works into compact `.txt` files so memory usage stays low and individual stories are easy to manage.
- **Title / emphasis formatting:** Wrap titles or emphasized words in `**...**` inside `.txt` files to render bold text cleanly without breaking token indices.
- **Tap-to-gloss & speech:** Tap a word to hear English pronunciation (`speechSynthesis`) and toggle a concise contextual Japanese gloss.
- **Progress & catalog navigation:** Switch between the catalog (`#catalog`) and reader views, and persist per-book page progress in `localStorage`.
- **Pre-generated glosses + live fallback:** Load pre-built `*_ja.json` gloss files for fast offline/low-latency reading, with `/api/translate` available when running `server.py`.

## Structure

- `server.py`: Static file server and `/api/translate` endpoint (OpenAI API / Ollama)
- `index.html`, `style.css`, `app.js`, `translator.js`: Reader UI, catalog view, pagination, click-to-translate, and caching
- `scripts/build_gloss_json.py`: CLI script to pre-generate chunked Japanese gloss JSON (`*_ja.json`) from `.txt` files
- `scripts/extract_epub.py`: Utility script for extracting text/blocks from EPUB files
- `data/books.json`: Book catalog and metadata configuration
- `data/`: Novel/short-story `.txt` files and pre-generated `*_ja.json` gloss files

## Run Locally

```bash
python server.py
$env:OPENAI_API_KEY="sk-your-api-key"
$env:TRANSLATOR_BACKEND="openai"
# Optional: require a shared passkey for /api/translate
$env:ACCESS_KEY="your-passkey"
python server.py
export OPENAI_API_KEY="sk-your-api-key"
python scripts/build_gloss_json.py \
  --input data/Bartleby.txt \
  --output data/bartleby_ja.json