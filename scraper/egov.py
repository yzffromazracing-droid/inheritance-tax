#!/usr/bin/env python3
"""e-Gov 法令API（v2）から相続税法・相続税法施行令・相続税法施行規則と、
租税特別措置法・同施行令・同施行規則（相続税法の特例の章）を取得し、条ごとの項目にする。

    python3 scraper/egov.py [--merge docs/data/dictionary.json] [--cache .cache/egov]

--merge を付けると、辞書データの法令の項目（kind が hou・rei・ki）を取得した内容で入れ替える。
月次更新（build_dictionary.py）からは laws() を呼んで、ほかの出典と一緒に取得する。

対象は本則（附則を除く）。条ごとに、章・節の見出し（category）、条の見出し（title）、
項・号・表を HTML にした本文（html）を持つ。
"""
import argparse
import json
import sys
import time
from pathlib import Path

API = "https://laws.e-gov.go.jp/api/2/law_data/{law_id}"
PAGE = "https://laws.e-gov.go.jp/law/{law_id}"

# (kind, 法令ID, 名称, 載せる章（見出しに含む語。None なら本則の全部）)
LAWS = [
    ("hou", "325AC0000000073", "相続税法", None),
    ("rei", "325CO0000000071", "相続税法施行令", None),
    ("ki", "325M50000040017", "相続税法施行規則", None),
    # 租税特別措置法・施行令・施行規則は「相続税法の特例」の章だけを載せる
    ("sho", "332AC0000000026", "租税特別措置法", "相続税法の特例"),
    ("shorei", "332CO0000000043", "租税特別措置法施行令", "相続税法の特例"),
    ("shoki", "332M50000040015", "租税特別措置法施行規則", "相続税法の特例"),
]

# 見出しを持つ階層（編・章・節・款・目）と、アンカーに使う略号
LEVELS = {"Part": "Pa", "Chapter": "Ch", "Section": "Se", "Subsection": "Ss", "Division": "Di"}
# 本文に出さない要素（ふりがなの読み）
SKIP = {"Rt"}


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def text(node):
    """要素の文字（ふりがなの読みを除く）。"""
    if isinstance(node, str):
        return node
    if node.get("tag") in SKIP:
        return ""
    return "".join(text(c) for c in node.get("children", []))


def child(node, tag):
    return next((c for c in node.get("children", []) if isinstance(c, dict) and c.get("tag") == tag), None)


def children(node, tag=None):
    return [c for c in node.get("children", []) if isinstance(c, dict) and (tag is None or c.get("tag") == tag)]


def sentence_text(node):
    """ParagraphSentence・ItemSentence などの文。Column（号の見出しと本文の欄）は全角空白でつなぐ。"""
    cols = children(node, "Column")
    if cols:
        return "　".join(text(c) for c in cols)
    return text(node)


def num_label(num):
    """"1_2_3" → "第1条の2の3"。"""
    head, *rest = num.split("_")
    return "第" + head + "条" + "".join("の" + r for r in rest)


def render_table(node):
    rows = []
    for row in node.get("children", []):
        if not isinstance(row, dict) or row.get("tag") != "TableRow":
            continue
        cells = []
        for col in children(row):
            tag = "th" if col.get("tag") == "TableHeaderColumn" else "td"
            attrs = "".join(f' {k}="{esc(str(v))}"' for k, v in col.get("attr", {}).items() if k in ("rowspan", "colspan"))
            cells.append(f"<{tag}{attrs}>" + esc(text(col)).replace("\n", "<br>") + f"</{tag}>")
        rows.append("<tr>" + "".join(cells) + "</tr>")
    return '<div class="article-table-wrap"><table class="article-table">' + "".join(rows) + "</table></div>"


def render_block(node, depth, out):
    """項・号・細分の本文を、字下げの段（depth）つきの <p> にする。表や別記もここで扱う。"""
    tag = node.get("tag")
    if tag == "Paragraph":
        num = text(child(node, "ParagraphNum") or {})
        sent = sentence_text(child(node, "ParagraphSentence") or {})
        out.append(f'<p class="law-para">' + (f'<span class="law-num">{esc(num)}</span>　' if num else "") + esc(sent) + "</p>")
        for c in children(node):
            if c.get("tag") not in ("ParagraphNum", "ParagraphSentence", "ParagraphCaption"):
                render_block(c, depth + 1, out)
        return
    if tag == "Item" or tag.startswith("Subitem") and not tag.endswith(("Title", "Sentence")):
        title = next((text(c) for c in children(node) if c.get("tag", "").endswith("Title")), "")
        sent_node = next((c for c in children(node) if c.get("tag", "").endswith("Sentence")), None)
        sent = sentence_text(sent_node) if sent_node else ""
        out.append(f'<p class="law-item indent{min(depth, 5)}"><span class="law-num">{esc(title)}</span>　{esc(sent)}</p>')
        for c in children(node):
            t = c.get("tag", "")
            if not (t.endswith("Title") or t.endswith("Sentence")):
                render_block(c, depth + 1, out)
        return
    if tag == "TableStruct":
        title = child(node, "TableStructTitle")
        if title:
            out.append(f'<p class="law-item indent{min(depth, 5)}">{esc(text(title))}</p>')
        for t in children(node, "Table"):
            out.append(render_table(t))
        for r in children(node, "Remarks"):
            out.append(f'<p class="law-item indent{min(depth, 5)} law-note">{esc(text(r))}</p>')
        return
    if tag in ("List", "Sublist1", "Sublist2", "Sublist3"):
        out.append(f'<p class="law-item indent{min(depth, 5)}">{esc(text(node))}</p>')
        return
    if tag in ("ParagraphCaption",):
        return
    # 図・様式・算式・注記などは文字だけを載せる（様式や図は e-Gov の原文で確認する）
    s = text(node).strip()
    if s:
        out.append(f'<p class="law-item indent{min(depth, 5)}">{esc(s)}</p>')


def articles(law_full_text, kind, law_id, source, chapter=None):
    body = child(law_full_text, "LawBody")
    main = child(body, "MainProvision")
    items = []
    state = {"caption": ""}

    def walk(node, path, anchor):
        for c in children(node):
            tag = c.get("tag")
            if tag in LEVELS:
                title = text(next((x for x in children(c) if x.get("tag", "").endswith("Title")), {})).strip()
                n = c.get("attr", {}).get("Num", "")
                # 章を限るときは、その章だけをたどる
                if chapter and tag == "Chapter" and chapter not in title:
                    continue
                walk(c, path + [title] if title else path, anchor + [LEVELS[tag] + "_" + n])
            elif tag == "Article" and not (chapter and not path):
                items.append(article(c, path, anchor))

    def article(a, path, anchor):
        num = a.get("attr", {}).get("Num", "")
        cap = child(a, "ArticleCaption")
        paras = children(a, "Paragraph")
        body_text = "".join(text(p) for p in paras).strip()
        if cap:
            state["caption"] = text(cap).strip().strip("（）()")
            title = state["caption"]
        elif body_text in ("削除", ""):
            title = "削除"
        else:
            # 見出しのない条は、直前の条の見出し（共通の見出し）を使う
            title = state["caption"]
        out = []
        for p in paras:
            render_block(p, 1, out)
        frag = "-".join(["Mp"] + anchor + ["At_" + num])
        return {
            "id": f"law:{law_id}#{num}",
            "kind": kind,
            "source": source,
            "number": num_label(num),
            "title": title or num_label(num),
            "category": path or [source],
            "url": PAGE.format(law_id=law_id) + "#" + frag,
            "html": "".join(out),
        }

    walk(main, [], [])
    return items


def fetch(law_id, cache=None, retries=3):
    import requests

    if cache:
        f = Path(cache) / f"{law_id}.json"
        if f.exists() and time.time() - f.stat().st_mtime < 6 * 3600:
            return json.loads(f.read_text(encoding="utf-8"))
    last = None
    for i in range(retries):
        try:
            res = requests.get(API.format(law_id=law_id), params={"response_format": "json", "law_full_text_format": "json"},
                               timeout=120, headers={"User-Agent": "inheritance-tax-dictionary"})
            res.raise_for_status()
            data = res.json()
            if cache:
                Path(cache).mkdir(parents=True, exist_ok=True)
                (Path(cache) / f"{law_id}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            return data
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"e-Gov から {law_id} を取得できませんでした: {last}")


def laws(cache=None):
    """法令の条の項目と、法令ごとの情報（施行日など）を返す。"""
    items, info = [], {}
    for kind, law_id, name, chapter in LAWS:
        data = fetch(law_id, cache)
        rev = data.get("revision_info") or {}
        asof = rev.get("amendment_enforcement_date") or ""
        arts = articles(data["law_full_text"], kind, law_id, name, chapter)
        for a in arts:
            a["asof"] = asof
        items.extend(arts)
        info[kind] = {"name": name, "lawId": law_id, "lawNum": (data.get("law_info") or {}).get("law_num", ""),
                      "asof": asof, "count": len(arts), "chapter": chapter or ""}
        print(f"  {name}: {len(arts)} 条（{asof} 施行の内容）", file=sys.stderr)
    return items, info


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=".cache/egov")
    ap.add_argument("--merge", help="法令の項目を入れ替える辞書データ（JSON）")
    args = ap.parse_args()
    items, info = laws(args.cache)
    if not args.merge:
        print(json.dumps(info, ensure_ascii=False, indent=1))
        return
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import bunrui

    p = Path(args.merge)
    data = json.loads(p.read_text(encoding="utf-8"))
    kinds = {law[0] for law in LAWS}
    others = [i for i in data["items"] if i["kind"] not in kinds]
    bunrui.classify_laws(items)
    for it in items:
        it["tags"] = bunrui.classify(it)
    # 法令は辞書の先頭（相続税法→施行令→施行規則→措置法…の順）に置く
    data["items"] = items + others
    data["count"] = len(data["items"])
    data["laws"] = info
    p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{p} の法令 {len(items)} 条を入れ替えました（全 {data['count']} 件）", file=sys.stderr)


if __name__ == "__main__":
    main()
