import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8000"))

TRANSLATOR_BACKEND = os.environ.get("TRANSLATOR_BACKEND", "openai").lower()
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "gpt-6-luna")

# 空文字なら認証なし、文字列を設定すると /api/translate 呼び出し時に合言葉をチェック
ACCESS_KEY = os.environ.get("ACCESS_KEY", "").strip()

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434/api/chat")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen3.5:4b")


def normalize_gloss(raw_text: str) -> str:
    text = (raw_text or "").strip().splitlines()[0].strip()
    text = text.strip("「」『』\"'。．・ ")
    return text[:12]


def call_openai_gloss(word: str, sentence: str) -> str:
    if not OPENAI_API_KEY:
        raise RuntimeError("環境変数 OPENAI_API_KEY が設定されていません。")

    payload = {
        "model": OPENAI_MODEL,
        "instructions": "英文の文脈に合う短い日本語訳（1〜6文字）のみを出力してください。説明・記号・英語は不要です。",
        "input": f"文: {sentence}\n語: {word}",
        "reasoning": {"effort": "none"},
        "max_output_tokens": 24,
    }

    req = Request(
        "https://api.openai.com/v1/responses",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    with urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    if isinstance(data.get("output_text"), str) and data["output_text"].strip():
        return normalize_gloss(data["output_text"])

    for item in data.get("output", []):
        if item.get("type") == "message":
            for content in item.get("content", []):
                if content.get("type") == "output_text" and content.get("text"):
                    return normalize_gloss(content["text"])

    return ""


def call_ollama_gloss(word: str, sentence: str) -> str:
    payload = {
        "model": OLLAMA_MODEL,
        "messages": [
            {"role": "system", "content": "1〜6文字の日本語訳のみ出力。説明不要。"},
            {"role": "user", "content": f"文: {sentence}\n語: {word}\n文脈に合う短い日本語訳を1つだけ:"},
        ],
        "stream": False,
        "think": False,
        "keep_alive": "30m",
        "options": {
            "temperature": 0.0,
            "num_predict": 24,
        },
    }

    req = Request(
        OLLAMA_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    content = (data.get("message") or {}).get("content", "")
    return normalize_gloss(content)


def translate_word_in_context(word: str, sentence: str) -> str:
    if TRANSLATOR_BACKEND == "ollama":
        return call_ollama_gloss(word, sentence)
    return call_openai_gloss(word, sentence)


class ReaderHandler(SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/api/translate":
            self.send_error(404, "Not Found")
            return

        if ACCESS_KEY:
            provided_key = (self.headers.get("X-Access-Key") or "").strip()
            if provided_key != ACCESS_KEY:
                self._send_json(401, {"error": "Unauthorized"})
                return

        content_length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(content_length)

        try:
            body = json.loads(raw_body.decode("utf-8"))
            word = str(body.get("word", "")).strip()
            sentence = str(body.get("sentence", "")).strip()
            if not word:
                self._send_json(400, {"error": "word is required"})
                return

            gloss = translate_word_in_context(word, sentence)
            self._send_json(200, {"gloss": gloss})
        except (HTTPError, URLError, TimeoutError, RuntimeError, json.JSONDecodeError) as exc:
            print(f"[translate error] {type(exc).__name__}: {exc}", flush=True)
            self._send_json(502, {"error": str(exc)})

    def _send_json(self, status_code: int, payload: dict):
        encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


def main():
    server = ThreadingHTTPServer((HOST, PORT), ReaderHandler)
    print(
        f"Serving at http://{HOST}:{PORT} "
        f"(backend={TRANSLATOR_BACKEND}, model={OPENAI_MODEL if TRANSLATOR_BACKEND == 'openai' else OLLAMA_MODEL}, "
        f"auth={'on' if ACCESS_KEY else 'off'})"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()