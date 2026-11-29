#!/usr/bin/env python3
"""
EPUB ファイルから目次・見出し・段落を抽出し、英語小説リーダー向けデータへ変換するスクリプト。

出力:
  1. <out_prefix>.txt        : 整形済みテキスト（既存の TOKEN_RE と同じルールでトークン化可能）
  2. <out_prefix>_blocks.json: 見出し・段落・章情報・元トークン位置を含む構造化データ
"""

from __future__ import annotations

import argparse
import html
from html.parser import HTMLParser
import json
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Optional
import zipfile


# app.js / build_gloss_json.py と揃えるトークン正規表現
TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+|\s+")

HEADING_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
BLOCK_TAGS = HEADING_TAGS | {"p", "blockquote", "pre", "li", "dt", "dd"}
SKIP_TAGS = {"script", "style", "head", "nav"}

# クラス名や role に含まれる場合に見出し・注釈・前書き等を識別するヒント
HEADING_CLASS_RE = re.compile(r"\b(?:chapter|part|book|stave|title|heading|subhead)\b", re.I)
SKIP_CLASS_RE = re.compile(r"\b(?:footnote|endnote|pagebreak|pagenum|toc|copyright)\b", re.I)


@dataclass
class TocItem:
    title: str
    href: str
    chapter_index: Optional[int] = None


@dataclass
class ContentBlock:
    kind: str  # "heading" | "paragraph"
    level: int  # heading の場合は 1..6、paragraph の場合は 0
    text: str
    source_doc: str
    token_start: int
    token_end: int


def resolve_zip_path(base_dir: str, href: str) -> str:
    clean_href = href.split("#", 1)[0].strip()
    if not clean_href:
        return ""
    joined = posixpath.normpath(posixpath.join(base_dir, clean_href))
    return joined.lstrip("./")


def strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def parse_container_opf(zf: zipfile.ZipFile) -> str:
    container_bytes = zf.read("META-INF/container.xml")
    root = ET.fromstring(container_bytes)
    for elem in root.iter():
        if strip_ns(elem.tag) == "rootfile":
            full_path = elem.attrib.get("full-path", "").strip()
            if full_path:
                return full_path.lstrip("./")
    raise ValueError("META-INF/container.xml から OPF パスが見つかりませんでした。")


def parse_opf(zf: zipfile.ZipFile, opf_path: str) -> dict:
    opf_dir = posixpath.dirname(opf_path)
    root = ET.fromstring(zf.read(opf_path))

    title = ""
    creator = ""
    manifest: dict[str, dict[str, str]] = {}
    spine_ids: list[str] = []
    ncx_id: Optional[str] = None
    nav_href: Optional[str] = None

    for elem in root.iter():
        name = strip_ns(elem.tag)
        if name == "title" and not title and (elem.text or "").strip():
            title = " ".join((elem.text or "").split())
        elif name in {"creator", "author"} and not creator and (elem.text or "").strip():
            creator = " ".join((elem.text or "").split())
        elif name == "item":
            item_id = elem.attrib.get("id", "")
            href = elem.attrib.get("href", "")
            media_type = elem.attrib.get("media-type", "")
            props = elem.attrib.get("properties", "")
            if item_id and href:
                manifest[item_id] = {
                    "href": resolve_zip_path(opf_dir, href),
                    "media_type": media_type,
                    "properties": props,
                }
                if "nav" in props.split():
                    nav_href = resolve_zip_path(opf_dir, href)
        elif name == "spine":
            ncx_id = elem.attrib.get("toc")
            for child in elem:
                if strip_ns(child.tag) == "itemref":
                    idref = child.attrib.get("idref", "")
                    linear = child.attrib.get("linear", "yes")
                    if idref and linear != "no":
                        spine_ids.append(idref)

    spine_docs = []
    for idref in spine_ids:
        item = manifest.get(idref)
        if item and item["href"]:
            spine_docs.append(item["href"])

    toc_items: list[TocItem] = []
    if nav_href and nav_href in zf.namelist():
        toc_items = parse_nav_xhtml(zf.read(nav_href).decode("utf-8", errors="replace"), posixpath.dirname(nav_href))
    elif ncx_id and ncx_id in manifest and manifest[ncx_id]["href"] in zf.namelist():
        ncx_path = manifest[ncx_id]["href"]
        toc_items = parse_ncx(zf.read(ncx_path).decode("utf-8", errors="replace"), posixpath.dirname(ncx_path))

    return {
        "title": title,
        "author": creator,
        "spine_docs": spine_docs,
        "toc": toc_items,
    }


class _NavParser(HTMLParser):
    def __init__(self, base_dir: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_dir = base_dir
        self.in_toc_nav = False
        self.nav_depth = 0
        self.current_href: Optional[str] = None
        self.text_parts: list[str] = []
        self.items: list[TocItem] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        attr_map = dict(attrs)
        t = tag.lower()
        if t == "nav":
            epub_type = (attr_map.get("epub:type") or attr_map.get("type") or "").lower()
            role = (attr_map.get("role") or "").lower()
            if "toc" in epub_type or "doc-toc" in role or not self.items:
                self.in_toc_nav = True
                self.nav_depth += 1
        elif self.in_toc_nav and t == "a":
            href = (attr_map.get("href") or "").strip()
            if href:
                self.current_href = resolve_zip_path(self.base_dir, href)
                self.text_parts = []

    def handle_data(self, data: str) -> None:
        if self.current_href is not None:
            self.text_parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "a" and self.current_href is not None:
            label = " ".join("".join(self.text_parts).split()).strip()
            if label:
                self.items.append(TocItem(title=label, href=self.current_href))
            self.current_href = None
            self.text_parts = []
        elif t == "nav" and self.in_toc_nav:
            self.nav_depth -= 1
            if self.nav_depth <= 0:
                self.in_toc_nav = False
                self.nav_depth = 0


def parse_nav_xhtml(xhtml_text: str, base_dir: str) -> list[TocItem]:
    parser = _NavParser(base_dir)
    parser.feed(xhtml_text)
    return parser.items


def parse_ncx(ncx_text: str, base_dir: str) -> list[TocItem]:
    root = ET.fromstring(ncx_text)
    items: list[TocItem] = []
    for nav_point in root.iter():
        if strip_ns(nav_point.tag) == "navPoint":
            label_text = ""
            src_href = ""
            for child in nav_point:
                cname = strip_ns(child.tag)
                if cname == "navLabel":
                    for sub in child.iter():
                        if strip_ns(sub.tag) == "text" and sub.text:
                            label_text = " ".join(sub.text.split()).strip()
                            break
                elif cname == "content":
                    src_href = resolve_zip_path(base_dir, child.attrib.get("src", ""))
            if label_text and src_href:
                items.append(TocItem(title=label_text, href=src_href))
    return items


def normalize_inline_text(raw: str) -> str:
    # 改行や連続空白を単一スペースに整える
    cleaned = re.sub(r"\s+", " ", raw)
    return cleaned.strip()


class _DocumentBlockParser(HTMLParser):
    def __init__(self, source_doc: str) -> None:
        super().__init__(convert_charrefs=True)
        self.source_doc = source_doc
        self.tag_stack: list[tuple[str, bool]] = []  # (tag, is_skipped)
        self.active_kind: Optional[str] = None  # "heading" | "paragraph"
        self.active_level: int = 0
        self.buf: list[str] = []
        self.blocks: list[tuple[str, int, str, str]] = []  # (kind, level, text, source_doc)

    def _is_currently_skipped(self) -> bool:
        return any(skipped for _, skipped in self.tag_stack)

    def _flush_active(self) -> None:
        if self.active_kind is None:
            self.buf = []
            return
        text = normalize_inline_text("".join(self.buf))
        if text:
            self.blocks.append((self.active_kind, self.active_level, text, self.source_doc))
        self.active_kind = None
        self.active_level = 0
        self.buf = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        attr_map = dict(attrs)
        cls_or_role = f"{attr_map.get('class', '')} {attr_map.get('role', '')} {attr_map.get('epub:type', '')}"

        skip_here = (
            t in SKIP_TAGS
            or attr_map.get("hidden") is not None
            or bool(SKIP_CLASS_RE.search(cls_or_role))
        )
        self.tag_stack.append((t, skip_here))

        if self._is_currently_skipped():
            return

        if t == "br":
            if self.active_kind is not None:
                self.buf.append(" ")
            return

        if t in BLOCK_TAGS:
            self._flush_active()
            if t in HEADING_TAGS:
                self.active_kind = "heading"
                self.active_level = int(t[1])
            else:
                self.active_kind = "paragraph"
                self.active_level = 0
                if HEADING_CLASS_RE.search(cls_or_role):
                    self.active_kind = "heading"
                    self.active_level = 2

    def handle_data(self, data: str) -> None:
        if self._is_currently_skipped():
            return
        if self.active_kind is not None:
            self.buf.append(data)
        else:
            # p / h1-h6 などの外側に直接置かれたテキストも段落として拾う
            stripped = data.strip()
            if stripped:
                self.active_kind = "paragraph"
                self.active_level = 0
                self.buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in BLOCK_TAGS and self.active_kind is not None:
            self._flush_active()

        for i in range(len(self.tag_stack) - 1, -1, -1):
            if self.tag_stack[i][0] == t:
                del self.tag_stack[i]
                break

    def close(self) -> None:
        super().close()
        self._flush_active()


def extract_epub(epub_path: Path) -> tuple[dict, str, list[ContentBlock]]:
    with zipfile.ZipFile(epub_path, "r") as zf:
        names_set = set(zf.namelist())
        opf_path = parse_container_opf(zf)
        meta = parse_opf(zf, opf_path)

        spine_docs = [doc for doc in meta["spine_docs"] if doc in names_set]
        if not spine_docs:
            # フォールバック：HTML/XHTML ファイルを名前順に取得
            spine_docs = sorted(
                n for n in zf.namelist() if n.lower().endswith((".xhtml", ".html", ".htm"))
            )

        raw_blocks: list[tuple[str, int, str, str]] = []
        for doc_path in spine_docs:
            xhtml_bytes = zf.read(doc_path)
            xhtml_str = html.unescape(xhtml_bytes.decode("utf-8", errors="replace"))
            parser = _DocumentBlockParser(doc_path)
            parser.feed(xhtml_str)
            parser.close()
            raw_blocks.extend(parser.blocks)

    # テキスト組み立てとトークンインデックス算出（既存の TOKEN_RE と完全一致させる）
    text_parts: list[str] = []
    blocks_with_offsets: list[ContentBlock] = []
    current_token_idx = 0

    for i, (kind, level, block_text, source_doc) in enumerate(raw_blocks):
        if i > 0:
            # 見出しの前後や段落間は空行（\n\n）で区切る
            sep = "\n\n"
            text_parts.append(sep)
            current_token_idx += len(TOKEN_RE.findall(sep))

        start_tok = current_token_idx
        tok_count = len(TOKEN_RE.findall(block_text))
        text_parts.append(block_text)
        current_token_idx += tok_count

        blocks_with_offsets.append(
            ContentBlock(
                kind=kind,
                level=level,
                text=block_text,
                source_doc=source_doc,
                token_start=start_tok,
                token_end=current_token_idx,
            )
        )

    full_text = "".join(text_parts)
    doc_to_first_block_idx: dict[str, int] = {}
    for idx, blk in enumerate(blocks_with_offsets):
        if blk.source_doc not in doc_to_first_block_idx:
            doc_to_first_block_idx[blk.source_doc] = idx

    toc_out: list[dict] = []
    for item in meta["toc"]:
        target_doc = item.href.split("#", 1)[0]
        toc_out.append(
            {
                "title": item.title,
                "href": item.href,
                "block_index": doc_to_first_block_idx.get(target_doc),
            }
        )

    info = {
        "title": meta["title"] or epub_path.stem,
        "author": meta["author"],
        "total_tokens": current_token_idx,
        "total_blocks": len(blocks_with_offsets),
        "toc": toc_out,
    }
    return info, full_text, blocks_with_offsets


def main() -> int:
    parser = argparse.ArgumentParser(description="EPUB から見出し・段落・テキストを抽出します。")
    parser.add_argument("epub_path", type=Path, help="入力 .epub ファイルのパス")
    parser.add_argument(
        "-o",
        "--out-prefix",
        type=Path,
        default=None,
        help="出力ファイル接頭辞（例: data/calamity_jane -> data/calamity_jane.txt と data/calamity_jane_blocks.json）",
    )
    args = parser.parse_args()

    if not args.epub_path.exists():
        print(f"Error: ファイルが見つかりません: {args.epub_path}", file=sys.stderr)
        return 1

    out_prefix = args.out_prefix or (Path("data") / args.epub_path.stem)
    out_prefix.parent.mkdir(parents=True, exist_ok=True)

    info, full_text, blocks = extract_epub(args.epub_path)

    txt_path = Path(f"{out_prefix}.txt")
    json_path = Path(f"{out_prefix}_blocks.json")

    txt_path.write_text(full_text, encoding="utf-8")
    json_path.write_text(
        json.dumps(
            {
                **info,
                "blocks": [asdict(b) for b in blocks],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    print(f"完了: {args.epub_path.name}")
    print(f"  タイトル : {info['title']} ({info['author'] or 'Author unknown'})")
    print(f"  ブロック数: {info['total_blocks']} / トークン数: {info['total_tokens']}")
    print(f"  出力     : {txt_path}, {json_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())