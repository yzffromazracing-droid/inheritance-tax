(function () {
  "use strict";

  var PAGE_SIZE = 50;
  // 種別コード → 表示名
  var TYPES = {
    kihon: { label: "相続税法基本通達", short: "基本通達" },
    hyoka: { label: "財産評価基本通達", short: "評価通達" },
    so: { label: "措置法通達", short: "措置法通達" },
    kobetsu: { label: "個別通達", short: "個別通達" },
    ta: { label: "タックスアンサー", short: "タックスアンサー" },
    qa: { label: "質疑応答事例", short: "質疑応答事例" },
    bk: { label: "文書回答事例", short: "文書回答事例" },
    hou: { label: "相続税法", short: "相続税法" },
    rei: { label: "相続税法施行令", short: "施行令" },
    ki: { label: "相続税法施行規則", short: "施行規則" },
    sho: { label: "租税特別措置法", short: "措置法" },
    shorei: { label: "租税特別措置法施行令", short: "措置法施行令" },
    shoki: { label: "租税特別措置法施行規則", short: "措置法施行規則" },
  };
  var TSUTATSU = { kihon: true, hyoka: true, so: true, kobetsu: true };
  var LAW = { hou: true, rei: true, ki: true, sho: true, shorei: true, shoki: true };
  // 法令の系統（相続税法系・措置法系）。「法」「令」「規則」の略は、表示中の項目の系統の法令を指す
  var FAMILY = { hou: "so_", rei: "so_", ki: "so_", kihon: "so_", sho: "sho", shorei: "sho", shoki: "sho", so: "sho" };
  var FAMILY_KIND = { so_: { 法: "hou", 令: "rei", 規則: "ki", 施行令: "rei", 施行規則: "ki" }, sho: { 法: "sho", 令: "shorei", 規則: "shoki", 施行令: "shorei", 施行規則: "shoki" } };
  var TABS = ["dict", "kaisei", "law", "tsu", "nta"];
  var DICT_TABS = ["shoukei", "sozoku", "zoyo", "zaisan"];
  // サブタブのあるタブ（先頭が既定）
  var SUBS = { dict: ["all", "shoukei", "sozoku", "zoyo", "zaisan"], law: ["hou", "rei", "ki", "sho", "shorei", "shoki"], tsu: ["kihon", "hyoka", "so", "kobetsu"], nta: ["ta", "qa", "bk"] };
  // 種別ごとの掲載先（タブ・サブタブ）
  var HOME = {
    kihon: { tab: "tsu", sub: "kihon" },
    hyoka: { tab: "tsu", sub: "hyoka" },
    so: { tab: "tsu", sub: "so" },
    kobetsu: { tab: "tsu", sub: "kobetsu" },
    ta: { tab: "nta", sub: "ta" },
    qa: { tab: "nta", sub: "qa" },
    bk: { tab: "nta", sub: "bk" },
    hou: { tab: "law", sub: "hou" },
    rei: { tab: "law", sub: "rei" },
    ki: { tab: "law", sub: "ki" },
    sho: { tab: "law", sub: "sho" },
    shorei: { tab: "law", sub: "shorei" },
    shoki: { tab: "law", sub: "shoki" },
  };
  var REF_PREVIEW = 8; // テーマで出典ごとに最初に表示する件数
  var INSTANCES = {};

  var ARTICLES = [];
  var ARTICLES_BY_ID = {};
  var BY_URL = {};
  var BY_NUM = {};
  var BY_LAW = {}; // { "hou|15_2": 相続税法第15条の2 }
  var LAW_SEQ = { hou: [], rei: [], ki: [], sho: [], shorei: [], shoki: [] }; // 法令ごとの条の並び（前条・次条を引くため）
  var BUNRUI = {}; // { タブ: { 区分key: 区分 } }
  var TAB_LABEL = {}; // { タブ: 表示名 }
  var CLASS_ORDER = {}; // { タブ: [区分key, …] }
  var YOMI_R = []; // 読み（ひらがな、読みの順）
  var YOMI_S = []; // 同じ位置の読みを持つ表記の配列

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "html") node.innerHTML = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- 検索 ---------- */

  // 全角英数・全角ハイフン等を半角に寄せ、大文字小文字を同一視する
  function norm(s) {
    return (s || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[‐‑‒–—―−]/g, "-");
  }

  /* 検索語がひらがな・カタカナだけのときは、読み表（data/yomi.json）で読みがその語で始まる表記にも一致させる。
   * inc は「どれかに一致すればよい語の組」の配列、terms は強調表示に使う語の一覧 */
  function parseQuery(q) {
    var inc = [];
    var exc = [];
    norm(q)
      .split(/\s+/)
      .filter(Boolean)
      .forEach(function (t) {
        if (t.length > 1 && t.charAt(0) === "-" && !/^-\d/.test(t)) {
          yomiGroups(t.slice(1)).forEach(function (g) {
            exc.push.apply(exc, g);
          });
        } else {
          inc.push.apply(inc, yomiGroups(t));
        }
      });
    var terms = [];
    inc.forEach(function (g) {
      terms.push.apply(terms, g);
    });
    return { inc: inc, exc: exc, terms: terms };
  }

  function toHiragana(s) {
    return s.replace(/[ァ-ヶ]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0x60);
    });
  }

  // 読みが r で始まる表記（ほかの表記を含む長い表記は、短い表記で一致するので除く）
  function yomiPrefix(r, exact) {
    var lo = 0;
    var hi = YOMI_R.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (YOMI_R[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    var found = [];
    for (var i = lo; i < YOMI_R.length && YOMI_R[i].indexOf(r) === 0; i++) {
      if (exact && YOMI_R[i] !== r) break;
      found.push.apply(found, YOMI_S[i]);
    }
    found.sort(function (x, y) {
      return x.length - y.length;
    });
    var kept = [];
    found.forEach(function (w) {
      if (kept.length >= 60) return;
      for (var k = 0; k < kept.length; k++) if (w.indexOf(kept[k]) !== -1) return;
      kept.push(norm(w));
    });
    return kept;
  }

  // 検索語 t を語の組の配列にする。読みに合う表記がなければ、読みを前後に分けてそれぞれの表記を探す
  function yomiGroups(t) {
    if (!YOMI_R.length || t.length < 2 || !/^[ぁ-ゖァ-ヺー]+$/.test(t)) return [[t]];
    var h = toHiragana(t);
    var hit = yomiPrefix(h, false);
    if (hit.length) return [[t].concat(hit)];
    for (var k = h.length - 1; k >= 2; k--) {
      if (h.length - k < 2) continue;
      var left = yomiPrefix(h.slice(0, k), true);
      if (!left.length) continue;
      var rest = yomiGroups(h.slice(k));
      if (rest.length === 1 && rest[0].length === 1) continue;
      return [left].concat(rest);
    }
    return [[t]];
  }

  // 本文の HTML から検索・抜粋用の文字列を作る
  function htmlText(html) {
    var box = document.createElement("div");
    box.innerHTML = html.replace(/<(br|\/p|\/h\d|\/tr|\/li|\/div)\b[^>]*>/gi, "$&\n");
    return box.textContent;
  }

  function hasTag(a, tab, cls, topic) {
    var t = a.tags[tab];
    if (!t) return false;
    if (cls && !t[cls]) return false;
    if (topic && t[cls] !== topic) return false;
    return true;
  }

  function searchArticles(list, q, filter) {
    var query = parseQuery(q);
    var out = [];
    list.forEach(function (a) {
      if (filter.type && a.type !== filter.type) return;
      if (filter.category && a.category !== filter.category) return;
      if (filter.cls && !hasTag(a, filter.tab, filter.cls, filter.topic)) return;
      var score = 0;
      for (var i = 0; i < query.exc.length; i++) if (a.norm.indexOf(query.exc[i]) !== -1) return;
      for (var j = 0; j < query.inc.length; j++) {
        // 組のうち一致する語のうち、いちばん高い点を採る
        var best = -1;
        query.inc[j].forEach(function (t) {
          if (a.norm.indexOf(t) === -1) return;
          var sc = 0;
          if (a.noNorm === t) sc += 1000;
          else if (a.noNorm && a.noNorm.indexOf(t) === 0) sc += 200;
          if (a.titleNorm.indexOf(t) !== -1) sc += 50;
          if (a.pathNorm.indexOf(t) !== -1) sc += 10;
          var p = -1;
          var c = 0;
          while ((p = a.bodyNorm.indexOf(t, p + 1)) !== -1 && c < 20) c++;
          if (sc + c > best) best = sc + c;
        });
        if (best < 0) return;
        score += best;
      }
      out.push({ a: a, score: score });
    });
    if (query.inc.length) {
      out.sort(function (x, y) {
        return y.score - x.score || x.a.order - y.a.order;
      });
    }
    return out.map(function (x) {
      return x.a;
    });
  }

  // 正規化前後の文字位置を対応付け、検索語に当たる範囲の [開始, 終了) を返す
  function markRanges(text, terms) {
    var map = [];
    var normed = "";
    for (var i = 0; i < text.length; i++) {
      var ch = norm(text.charAt(i));
      for (var k = 0; k < ch.length; k++) map.push(i);
      normed += ch;
    }
    var marks = new Array(text.length + 1).fill(0);
    terms.forEach(function (t) {
      if (!t) return;
      var p = -1;
      while ((p = normed.indexOf(t, p + 1)) !== -1) {
        marks[map[p]] += 1;
        marks[map[p + t.length - 1] + 1] -= 1;
      }
    });
    var ranges = [];
    var depth = 0;
    var start = -1;
    for (var j = 0; j <= text.length; j++) {
      depth += marks[j];
      if (depth > 0 && start < 0) start = j;
      if (depth <= 0 && start >= 0) {
        ranges.push([start, j]);
        start = -1;
      }
    }
    return ranges;
  }

  // 検索語を <mark> で強調した HTML を返す
  function highlight(text, terms) {
    if (!terms.length) return esc(text);
    var html = "";
    var last = 0;
    markRanges(text, terms).forEach(function (r) {
      html += esc(text.slice(last, r[0])) + "<mark>" + esc(text.slice(r[0], r[1])) + "</mark>";
      last = r[1];
    });
    return html + esc(text.slice(last));
  }

  // 描画済みの本文の文字に <mark> を付ける
  function highlightNode(root, terms) {
    if (!terms.length) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var ranges = markRanges(node.nodeValue, terms);
      if (!ranges.length) return;
      var frag = document.createDocumentFragment();
      var s = node.nodeValue;
      var last = 0;
      ranges.forEach(function (r) {
        frag.appendChild(document.createTextNode(s.slice(last, r[0])));
        frag.appendChild(el("mark", { text: s.slice(r[0], r[1]) }));
        last = r[1];
      });
      frag.appendChild(document.createTextNode(s.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  // 検索語が本文にだけ一致したとき、一致箇所の前後を見出しの下に出す
  function snippet(a, terms) {
    var flat = a.bodyText.replace(/\s+/g, " ");
    var nf = norm(flat);
    var pos = -1;
    terms.forEach(function (t) {
      var p = nf.indexOf(t);
      if (p !== -1 && (pos === -1 || p < pos)) pos = p;
    });
    if (pos === -1) return "";
    var start = Math.max(0, pos - 40);
    return (start > 0 ? "…" : "") + flat.slice(start, start + 120) + (start + 120 < flat.length ? "…" : "");
  }

  /* ---------- 全文の表示 ---------- */

  var REF_SOURCES = [
    [/^(相基通|相続税法基本通達)$/, "kihon"],
    [/^(評基通|財産評価基本通達)$/, "hyoka"],
    [/^(措通|措置法通達)$/, "so"],
  ];
  var REF_RE = /(相基通|相続税法基本通達|評基通|財産評価基本通達|措通|措置法通達)\s*([0-9０-９][0-9０-９のー－\-・共]*[0-9０-９])/g;

  // 本文中の条文番号（「法第15条」「相続税法第19条の2」「第十五条」など）。前置きの法令名でどの法令の条かを決める
  var LAW_REF_RE = /(租税特別措置法施行規則|租税特別措置法施行令|租税特別措置法|措置法施行規則|措置法施行令|措置法|相続税法施行規則|相続税法施行令|相続税法|施行規則|施行令|規則|法|令)?第([0-9０-９]+|[〇一二三四五六七八九十百千]+)条((?:の(?:[0-9０-９]+|[〇一二三四五六七八九十百千]+))*)/g;
  var LAW_PREFIX = {
    租税特別措置法施行規則: "shoki", 租税特別措置法施行令: "shorei", 租税特別措置法: "sho",
    措置法施行規則: "shoki", 措置法施行令: "shorei", 措置法: "sho",
    相続税法施行規則: "ki", 相続税法施行令: "rei", 相続税法: "hou",
  };
  var KANJI_DIGIT = { "〇": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

  // 「十五」→15、「百二十一」→121、「１５」→15
  function toNumber(s) {
    s = s.replace(/[０-９]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
    });
    if (/^[0-9]+$/.test(s)) return parseInt(s, 10);
    var total = 0;
    var cur = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      var unit = { 十: 10, 百: 100, 千: 1000 }[c];
      if (unit) {
        total += (cur || 1) * unit;
        cur = 0;
      } else {
        cur = cur * 10 + KANJI_DIGIT[c];
      }
    }
    return total + cur;
  }

  // 他の法令名の一部（「民法第」「所得税法第」「附則第」「政令第」など）なら前の文字は漢字・カタカナ
  function partOfOtherName(ch) {
    return !!ch && /[\u4e00-\u9fff々ァ-ヶー]/.test(ch);
  }

  // 国税庁の記事の略記（「相法15、16」「相法11～20の2」「相令5の7」「相規1の2」）
  var ABBR_RE = /(相法|相令|相規|措法|措令|措規)\s*([0-9０-９]+(?:の[0-9０-９]+)*)([①-⑳]*)((?:\s*[、,～~]\s*[0-9０-９]+(?:の[0-9０-９]+)*[①-⑳]*)*)/g;
  var ABBR_KIND = { 相法: "hou", 相令: "rei", 相規: "ki", 措法: "sho", 措令: "shorei", 措規: "shoki" };
  var NAME_END_RE = /(租税特別措置法施行規則|租税特別措置法施行令|租税特別措置法|相続税法施行規則|相続税法施行令|相続税法|施行規則|施行令|規則|法|令)$/;

  // 「19の2」→"19_2"
  function abbrNum(s) {
    return s.split("の").map(toNumber).join("_");
  }

  function lawNum(no, rest) {
    return [toNumber(no)].concat(rest ? rest.split("の").slice(1).map(toNumber) : []).join("_");
  }

  // 条文番号の前の法令名からどの法令の条かを決める（決められなければ ""）
  //   name   : 番号の直前の法令名（「法」「相続税法」など。なければ ""）
  //   before : 法令名（なければ番号）の直前の文字列
  function lawKindOf(name, before, a) {
    var ch = before.slice(-1);
    // 「相続税法（昭和二十五年法律第七十三号。以下「法」という。）第一条の二」のように、名前と番号の間に括弧書きがある
    if (!name && (ch === "）" || ch === ")")) {
      var depth = 0;
      for (var i = before.length - 1; i >= 0; i--) {
        var c = before[i];
        if (c === "）" || c === ")") depth++;
        else if (c === "（" || c === "(") depth--;
        if (depth === 0) {
          var m = before.slice(0, i).match(NAME_END_RE);
          return m ? lawKindOf(m[1], before.slice(0, i - m[1].length), a) : "";
        }
      }
      return "";
    }
    if (LAW_PREFIX[name]) {
      // 「租税特別措置法」は他の法令名の一部にならないが、「措置法」は前の文字を確かめる（「租税特別措置法」の一部は上で読む）
      return /^(租税特別|相続税法)/.test(name) || !partOfOtherName(ch) ? LAW_PREFIX[name] : "";
    }
    // 「法」「令」「規則」は、表示中の項目の系統の法令の略（相続税法基本通達・措置法通達は前文でそう定めている）
    if (name) return FAMILY[a.type] && !partOfOtherName(ch) ? FAMILY_KIND[FAMILY[a.type]][name] || "" : "";
    // 法令の本文の「第十五条」「以下第六十四条まで」は同じ法令の条
    return LAW[a.type] && (!partOfOtherName(ch) || /以[下上]$/.test(before)) ? a.type : "";
  }

  // 本文の条文番号を、法令タブの条へのリンクにする（a は表示中の項目）
  function linkLawRefs(box, a) {
    var walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) {
      var n = walker.currentNode;
      if (/第[0-9０-９〇一二三四五六七八九十百千]+条|相法|相令|相規|措法|措令|措規|前条|次条/.test(n.nodeValue) && !n.parentNode.closest("a")) nodes.push(n);
    }
    nodes.forEach(function (node) {
      var s = node.nodeValue;
      var refs = []; // { start, end, target }
      var m;
      LAW_REF_RE.lastIndex = 0;
      while ((m = LAW_REF_RE.exec(s))) {
        var name = m[1] || "";
        var kind = lawKindOf(name, s.slice(0, m.index), a);
        var target = kind && BY_LAW[kind + "|" + lawNum(m[2], m[3])];
        if (target && target !== a) refs.push({ start: m.index, end: m.index + m[0].length, target: target });
      }
      ABBR_RE.lastIndex = 0;
      while ((m = ABBR_RE.exec(s))) {
        var abbrKind = ABBR_KIND[m[1]];
        var first = BY_LAW[abbrKind + "|" + abbrNum(m[2])];
        var head = m[0].match(/^(相法|相令|相規|措法|措令|措規)\s*/)[0].length;
        if (first && first !== a) refs.push({ start: m.index, end: m.index + head + m[2].length, target: first });
        // 「、16」「～20の2」のように続く番号も同じ法令の条
        var pos = m.index + head + m[2].length + m[3].length;
        var re = /(\s*[、,～~]\s*)([0-9０-９]+(?:の[0-9０-９]+)*)([①-⑳]*)/y;
        re.lastIndex = pos;
        var c;
        while ((c = re.exec(s)) && c.index < m.index + m[0].length) {
          var t = BY_LAW[abbrKind + "|" + abbrNum(c[2])];
          var st = c.index + c[1].length;
          if (t && t !== a) refs.push({ start: st, end: st + c[2].length, target: t });
        }
      }
      // 法令の本文の「前条」「次条」は、同じ法令の前後の条
      if (LAW[a.type]) {
        var RE_REL = /前条|次条/g;
        var seq = LAW_SEQ[a.type];
        var idx = seq.indexOf(a);
        while ((m = RE_REL.exec(s))) {
          var rel = seq[idx + (m[0] === "前条" ? -1 : 1)];
          if (idx !== -1 && rel) refs.push({ start: m.index, end: m.index + 2, target: rel });
        }
      }
      if (!refs.length) return;
      refs.sort(function (x, y) {
        return x.start - y.start;
      });
      var frag = document.createDocumentFragment();
      var last = 0;
      refs.forEach(function (r) {
        if (r.start < last) return; // 重なりは先のものを使う
        frag.appendChild(document.createTextNode(s.slice(last, r.start)));
        var link = el("a", { href: r.target.url, text: s.slice(r.start, r.end) });
        internalLink(link, r.target);
        frag.appendChild(link);
        last = r.end;
      });
      frag.appendChild(document.createTextNode(s.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  function normNum(s) {
    return norm(s).replace(/[ー－]/g, "-").replace(/\s+/g, "");
  }

  function renderBody(a, terms) {
    var box = el("div", { class: "article-body", html: a.html });
    Array.prototype.forEach.call(box.querySelectorAll("table"), function (t) {
      var w = el("div", { class: "article-table-wrap" });
      t.parentNode.replaceChild(w, t);
      w.appendChild(t);
    });
    // 収録済みのページへのリンクは、辞書の中の掲載先で開く
    Array.prototype.forEach.call(box.querySelectorAll("a[href]"), function (link) {
      var target = BY_URL[link.href] || BY_URL[link.href.split("#")[0]];
      if (target && target !== a) internalLink(link, target);
    });
    // 本文中の「相基通○-○」「評基通○」「措通○-○」を辞書の中の通達へのリンクにする
    var walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) {
      var n = walker.currentNode;
      if (/相基通|相続税法基本通達|評基通|財産評価基本通達|措通|措置法通達/.test(n.nodeValue) && !n.parentNode.closest("a")) nodes.push(n);
    }
    nodes.forEach(function (node) {
      var s = node.nodeValue;
      var frag = document.createDocumentFragment();
      var last = 0;
      var changed = false;
      var m;
      REF_RE.lastIndex = 0;
      while ((m = REF_RE.exec(s))) {
        var kind = REF_SOURCES.filter(function (r) {
          return r[0].test(m[1]);
        })[0][1];
        var target = BY_NUM[kind + "|" + normNum(m[2])];
        if (!target || target === a) continue;
        frag.appendChild(document.createTextNode(s.slice(last, m.index)));
        var link = el("a", { href: target.url, text: m[0] });
        internalLink(link, target);
        frag.appendChild(link);
        last = m.index + m[0].length;
        changed = true;
      }
      if (!changed) return;
      frag.appendChild(document.createTextNode(s.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
    linkLawRefs(box, a);
    highlightNode(box, terms);
    return box;
  }

  function internalLink(link, target) {
    link.classList.add("xref");
    link.removeAttribute("target");
    link.title = TYPES[target.type].label + "「" + target.title + "」を開く";
    link.addEventListener("click", function (e) {
      e.preventDefault();
      openArticle(target);
    });
  }

  function noLabel(a) {
    if (a.type === "bk") return [a.date, a.dept].filter(Boolean).join("　");
    if (a.type === "kobetsu") return a.date;
    return a.number;
  }

  // 一覧の分類（目次の見出し）。通達は章・条、記事は国税庁の分類
  function categoryOf(type, cat) {
    if (TSUTATSU[type] || LAW[type]) return cat[0] || "";
    return cat.join(" › ");
  }

  function renderOne(a, terms, opts) {
    var titleParts = [];
    var no = noLabel(a);
    var path = (TSUTATSU[a.type] && a.type !== "kobetsu") || LAW[a.type] ? a.path.slice(1).join(" › ") : opts.showType ? a.category : "";
    if (no || path) {
      titleParts.push(
        el("span", { class: "article-no" }, [
          no ? el("span", { html: highlight(no, terms) }) : null,
          path ? el("span", { class: "article-path", text: (no ? "　" : "") + path }) : null,
        ])
      );
    }
    titleParts.push(el("span", { class: "item-name", html: highlight(a.title, terms) }));
    var snip = terms.length && a.titleNorm.indexOf(terms[0]) === -1 ? snippet(a, terms) : "";
    if (snip) titleParts.push(el("span", { class: "article-snippet", html: highlight(snip, terms) }));

    var head = [];
    if (opts.showType) head.push(el("span", { class: "badge article-type badge-" + a.type, text: TYPES[a.type].short }));
    head.push(el("span", { class: "article-title" }, titleParts));
    var summary = el("summary", { class: "item-head article-head" }, head);

    var body = el("div", { class: "item-body" });
    var details = el("details", {}, [summary, body]);
    // 全文は開いたときに描画する
    details.addEventListener("toggle", function () {
      if (!details.open || body.childNodes.length) return;
      if (a.asof) body.appendChild(el("p", { class: "article-asof", text: asofLabel(a) }));
      body.appendChild(renderTags(a));
      body.appendChild(renderBody(a, terms));
      body.appendChild(
        el("p", {}, [el("a", { class: "article-link", href: a.url, target: "_blank", rel: "noopener", text: LAW[a.type] ? "e-Gov法令検索で原文を開く ↗" : "国税庁の原文を開く ↗" })])
      );
    });
    return el("li", { class: "item article item-" + a.type }, [details]);
  }

  function asofLabel(a) {
    if (a.type === "kobetsu") return a.asof;
    if (LAW[a.type]) return a.asof.replace(/^(\d{4})-(\d{2})-(\d{2})$/, function (_, y, m, d) {
      return y + "年" + Number(m) + "月" + Number(d) + "日";
    }) + "施行の内容（e-Gov法令検索）";
    if (/現在法令等$/.test(a.asof)) return a.asof.replace(/法令等$/, "の法令・通達等に基づく内容");
    return a.asof + "の法令・通達等に基づく内容";
  }

  // 項目が属する相続税・贈与税・財産評価の区分（押すとそのテーマを開く）
  function renderTags(a) {
    var box = el("div", { class: "article-tags" });
    DICT_TABS.forEach(function (tab) {
      var t = a.tags[tab];
      if (!t) return;
      CLASS_ORDER[tab].forEach(function (cls) {
        if (!t[cls]) return;
        var btn = el("button", { class: "chip", type: "button", text: TAB_LABEL[tab] + "：" + t[cls] });
        btn.addEventListener("click", function () {
          openTopic(tab, cls, t[cls]);
        });
        box.appendChild(btn);
      });
    });
    return box;
  }

  /*
   * 検索・絞り込み・一覧の 1 セットを作る。
   * prefix : 要素IDの接頭辞（例：kihon → #kihon-q, #kihon-results …）
   * opts.tab      : 相続税・贈与税・財産評価タブ。区分（data.bunrui）のボタンとテーマの一覧を出す
   * opts.types    : 辞書タブ。「すべて」の右に資料の種類のボタンを出す
   * opts.only     : この種別の記事だけを扱う
   * opts.showType : 各項目に種別バッジを出す
   * opts.allLabel : 分類の選択肢の「すべて」の表記
   */
  function setupDocTab(prefix, opts) {
    var st = { q: "", type: "", category: "", limit: PAGE_SIZE, focus: "" };
    var tab = opts.tab;
    var list = ARTICLES.filter(function (a) {
      if (opts.only) return a.type === opts.only;
      if (tab) return !!a.tags[tab];
      return true;
    });
    var chips = $(prefix + "-type-filters");
    var select = $(prefix + "-category-filter");
    var topicChips = $(prefix + "-topic-filters");
    var topicType = null;

    function setActive(box, code) {
      Array.prototype.forEach.call(box.children, function (b) {
        var active = b.getAttribute("data-type") === code;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
    }

    // 区分のテーマのタイトルをボタンで並べ、押すとそのテーマだけを表示する
    function syncTopicChips() {
      if (!topicChips) return;
      var cls = tab && BUNRUI[tab][st.type];
      topicChips.hidden = !cls;
      select.hidden = !!cls;
      if (!cls) {
        topicType = null;
        return;
      }
      if (topicType !== st.type) {
        topicType = st.type;
        topicChips.textContent = "";
        [{ key: "", name: "すべてのテーマ" }]
          .concat(
            cls.topics.map(function (t) {
              return { key: "topic|" + t.name, name: t.name };
            })
          )
          .forEach(function (t) {
            var btn = el("button", { class: "chip", type: "button", "data-type": t.key, "aria-pressed": "false", title: t.name, text: t.name });
            btn.addEventListener("click", function () {
              st.category = t.key;
              if (st.focus) clearFocus();
              renderList(true);
              if (btn.scrollIntoView) btn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
            });
            topicChips.appendChild(btn);
          });
        topicChips.scrollLeft = 0;
      }
      setActive(topicChips, st.category);
    }

    function choose(code, topic) {
      st.type = code;
      setActive(chips, code);
      var b = chips.querySelector('.is-active[data-type="' + code + '"]');
      if (b && b.scrollIntoView) b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      fillCategories();
      if (topic) st.category = "topic|" + topic;
      renderList(true);
    }

    if ((tab || opts.types) && chips) {
      [""].concat(tab ? CLASS_ORDER[tab] : opts.types).forEach(function (code) {
        var btn = el("button", {
          class: "chip" + (!tab && code ? " chip-" + code : ""),
          type: "button",
          "data-type": code,
          "aria-pressed": "false",
          text: !code ? "すべて" : tab ? BUNRUI[tab][code].label : TYPES[code].label,
        });
        btn.addEventListener("click", function () {
          if (st.focus) clearFocus();
          choose(code);
        });
        chips.appendChild(btn);
      });
      setActive(chips, "");
    }

    select.addEventListener("change", function (e) {
      st.category = e.target.value;
      if (st.focus) clearFocus();
      renderList(true);
    });
    $(prefix + "-q").addEventListener("input", function (e) {
      st.q = e.target.value;
      if (st.focus) clearFocus();
      renderList(true);
    });

    // 区分の一覧や本文中のリンクから移動してきた項目だけを開いて表示する
    function clearFocus() {
      st.focus = "";
      if (view.id) {
        view.id = "";
        writeHash();
      }
    }
    INSTANCES[prefix] = {
      focus: function (id) {
        if (st.focus === id) return;
        st.focus = id;
        if (id) {
          st.q = "";
          $(prefix + "-q").value = "";
          $("global-q").value = "";
          st.category = "";
          select.value = "";
        }
        renderList(true);
      },
      topic: function (cls, topic) {
        st.q = "";
        $("global-q").value = "";
        $(prefix + "-q").value = "";
        st.focus = "";
        choose(cls, topic);
      },
    };

    // 分類の選択肢を作り直す（国税庁の目次順）
    function fillCategories() {
      var seen = {};
      select.textContent = "";
      var found = false;
      select.appendChild(el("option", { value: "", text: opts.allLabel || "すべての分類" }));
      list.forEach(function (a) {
        if (!tab && st.type && a.type !== st.type) return;
        var key = a.type + "|" + a.category;
        if (seen[key]) return;
        seen[key] = true;
        if (key === st.category) found = true;
        var label = opts.showType && !(!tab && st.type) ? TYPES[a.type].short + "：" + a.category : a.category;
        select.appendChild(el("option", { value: key, text: label }));
      });
      if (!found) st.category = "";
      select.value = st.category;
    }

    function renderList(resetLimit) {
      if (resetLimit) st.limit = PAGE_SIZE;
      // 分類の値は「種別|分類」（種別をまたいで同名の分類があるため）、テーマは「topic|テーマ」
      var cls = tab && BUNRUI[tab][st.type] ? st.type : "";
      syncTopicChips();
      if (st.focus) return renderFocus();
      var sep = st.category.indexOf("|");
      var isTopic = st.category.indexOf("topic|") === 0;
      var results = searchArticles(list, st.q, {
        type: cls ? "" : sep >= 0 && !isTopic ? st.category.slice(0, sep) : !tab ? st.type : "",
        category: !isTopic && sep >= 0 ? st.category.slice(sep + 1) : "",
        tab: tab,
        cls: cls,
        topic: isTopic ? st.category.slice(6) : "",
      });
      var terms = parseQuery(st.q).terms;
      var ul = $(prefix + "-results");
      ul.textContent = "";
      $(prefix + "-count").textContent =
        cls && !results.length && !st.q.trim() ? BUNRUI[tab][cls].topics.length + " テーマ"
          : st.q.trim() || st.category || st.type ? results.length + " 件" : "全 " + results.length + " 件";
      if (cls) return renderTopics(ul, cls, results, terms);
      results.slice(0, st.limit).forEach(function (a) {
        ul.appendChild(renderOne(a, terms, opts));
      });
      if (!results.length) {
        ul.appendChild(el("li", { class: "empty" }, [el("p", { text: "該当する項目が見つかりませんでした。" })]));
      }
      if (results.length > st.limit) {
        var more = el("button", {
          class: "btn btn-ghost more",
          type: "button",
          text: "さらに表示（残り " + (results.length - st.limit) + " 件）",
        });
        more.addEventListener("click", function () {
          st.limit += PAGE_SIZE;
          renderList(false);
        });
        ul.appendChild(el("li", { class: "empty" }, [more]));
      }
      if (results.length === 1) ul.querySelector("details").open = true;
    }

    function renderFocus() {
      var ul = $(prefix + "-results");
      ul.textContent = "";
      var hit = list.filter(function (a) {
        return a.id === st.focus;
      });
      var fromLink = history.state && history.state.fromLink;
      var back = el("button", { class: "btn btn-ghost", type: "button", text: fromLink ? "← 前の画面に戻る" : "← 辞書へ" });
      back.addEventListener("click", function () {
        if (fromLink) history.back();
        else location.hash = "";
      });
      var all = el("button", { class: "btn btn-ghost", type: "button", text: "この一覧をすべて表示" });
      all.addEventListener("click", function () {
        clearFocus();
        renderList(true);
      });
      ul.appendChild(el("li", { class: "focus-bar" }, [back, all]));
      hit.forEach(function (a) {
        ul.appendChild(renderOne(a, [], opts));
      });
      if (hit.length) ul.querySelector("details").open = true;
      $(prefix + "-count").textContent = hit.length ? "選択した項目を表示しています" : "該当する項目が見つかりませんでした。";
    }

    // 区分：テーマごとにタイトル・説明文と、関係する通達・記事のタイトル（番号）の一覧を出す。
    // 項目を押すと、その項目が掲載されているタブに移動して全文を開く
    function renderTopics(ul, cls, results, terms) {
      var c = BUNRUI[tab][cls];
      ul.appendChild(
        el("li", { class: "class-intro" }, [
          el("h2", { class: "class-title", text: c.label }),
          el("p", { class: "class-desc", text: c.desc }),
          el("p", { class: "class-note", text: tab === "shoukei"
            ? "中小企業庁ホームページ「事業承継」の内容を本辞書で整理した概要です。リンク先は中小企業庁などの原文です。国税庁の通達・記事を押すと、掲載先のタブで全文を表示します。"
            : "説明は本辞書による概要です。項目を押すと、掲載先のタブで全文と国税庁の原文リンクを表示します。" }),
        ])
      );
      var topicFilter = st.category.indexOf("topic|") === 0 ? st.category.slice(6) : "";
      var query = parseQuery(st.q);
      var shown = 0;
      c.topics.forEach(function (t) {
        if (topicFilter && t.name !== topicFilter) return;
        var items = results.filter(function (a) {
          return a.tags[tab][cls] === t.name;
        });
        // 検索中は、関係する項目が当たったテーマか、説明・表・リンクに検索語を含むテーマだけを出す
        if (!items.length && st.q.trim() && !topicMatches(t, query)) return;
        shown++;
        var groups = [];
        Object.keys(TYPES).forEach(function (code) {
          var g = items.filter(function (a) {
            return a.type === code;
          });
          if (g.length) groups.push(renderRefGroup(code, g, terms));
        });
        ul.appendChild(
          el("li", { class: "topic-card" }, [
            el("h3", { class: "topic-title" }, [el("span", { text: t.name }), items.length || !t.links ? el("span", { class: "topic-count", text: items.length + " 件" }) : null]),
            el("p", { class: "topic-desc", html: highlight(t.desc, terms) }),
            t.figure ? renderFigure(t.figure, tab) : null,
            t.table ? renderRateTable(t.table) : null,
          ].concat((t.tables || []).map(renderRateTable), [
            t.note ? el("p", { class: "rate-note", text: t.note }) : null,
            t.links ? renderLinks(t.links, terms) : null,
          ], groups))
        );
      });
      if (!results.length && shown) $(prefix + "-count").textContent = shown + " テーマ";
      if (!shown) {
        ul.appendChild(el("li", { class: "empty" }, [el("p", { text: "該当する項目が見つかりませんでした。" })]));
      }
    }

    // テーマの説明・表・リンクの文字に、検索語（の組）がすべて含まれるか
    function topicMatches(t, query) {
      var text = [t.name, t.desc, t.note || "", figureText(t.figure)];
      [t.table].concat(t.tables || []).forEach(function (tb) {
        if (tb) text.push(tb.head.join(" "), tb.rows.map(function (r) { return r.join(" "); }).join(" "));
      });
      (t.links || []).forEach(function (l) {
        text.push(l.title, l.note || "");
      });
      var n = norm(text.join("\n"));
      if (query.exc.some(function (x) { return n.indexOf(x) !== -1; })) return false;
      return query.inc.every(function (g) {
        return g.some(function (x) { return n.indexOf(x) !== -1; });
      });
    }

    // 中小企業庁などの関連ページへのリンク（対象の類型つき）
    function renderLinks(links, terms) {
      return el("div", { class: "ref-group" }, [
        el("h4", { class: "ref-head" }, [el("span", { class: "badge badge-ext", text: "関連ページ" }), el("span", { class: "topic-count", text: links.length + " 件" })]),
        el("ul", { class: "ref-list ext-list" }, links.map(function (l) {
          return el("li", {}, [
            el("a", { class: "ref-link ext-link", href: l.url, target: "_blank", rel: "noopener" }, [
              el("span", { class: "ext-main" }, [
                el("span", { class: "ref-title", html: highlight(l.title, terms) }),
                l.note ? el("span", { class: "ext-note", html: highlight(l.note, terms) }) : null,
              ]),
              l.for ? el("span", { class: "ext-for" }, l.for.map(function (f) {
                return el("span", { class: "for-tag", text: f });
              })) : null,
            ]),
          ]);
        })),
      ]);
    }

    // 計算の仕方などの図解（data.bunrui のテーマの figure）
    //   flow  : 番号付きの手順を矢印でつなぐ
    //   calc  : 「＋」「－」「×」「＝」で項目をつなぐ計算式
    //   split : 全体を割合どおりの帯に分け、それぞれの金額と結果を示す
    function renderFigure(fg, tab) {
      var box;
      if (fg.type === "flow") {
        box = el("div", { class: "fig fig-flow-box" }, [
          el("ol", { class: "fig-flow" }, fg.steps.map(function (s, i) {
            return el("li", { class: "fig-step" }, [
              el("span", { class: "fig-no", text: String(i + 1) }),
              el("div", { class: "fig-step-body" }, [
                el("strong", { class: "fig-label", text: s.label }),
                s.sub ? el("span", { class: "fig-sub", text: s.sub }) : null,
              ]),
            ]);
          })),
          fg.after ? el("p", { class: "fig-after", text: fg.after }) : null,
        ]);
      } else if (fg.type === "calc") {
        // 演算子は項目の箱の左上に付ける（狭い画面で折り返しても、どの項目に掛かるかがわかるように）
        var parts = fg.terms.map(function (x) {
          return el("div", { class: "fig-term" + (x.op === "＝" ? " fig-result" : "") + (x.op ? " has-op" : "") }, [
            x.op ? el("span", { class: "fig-op", text: x.op }) : null,
            el("strong", { class: "fig-label", text: x.label }),
            x.sub ? el("span", { class: "fig-sub", text: x.sub }) : null,
          ]);
        });
        box = el("div", { class: "fig fig-calc", role: "img", "aria-label": fg.terms.map(function (x) {
          return (x.op || "") + x.label;
        }).join(" ") }, parts);
      } else if (fg.type === "split") {
        function bar(cls, f) {
          return el("div", { class: "fig-bar " + cls }, fg.parts.map(function (x) {
            return el("div", { class: "fig-part", style: "flex-grow:" + (x.w || 1) }, f(x));
          }));
        }
        box = el("div", { class: "fig fig-split" }, [
          el("div", { class: "fig-total", text: fg.total }),
          bar("fig-bar-share", function (x) {
            return [el("strong", { class: "fig-label", text: x.label }), el("span", { class: "fig-sub", text: x.share }),
              el("span", { class: "fig-amount", text: x.value })];
          }),
          el("div", { class: "fig-arrow", text: "↓ " + fg.step }),
          bar("fig-bar-tax", function (x) {
            return [el("span", { class: "fig-amount", text: x.tax })];
          }),
          el("div", { class: "fig-total fig-result", text: fg.result }),
        ]);
      } else {
        return null;
      }
      // タブの色で描く（相続税はオレンジ、贈与税は緑など）
      if (tab) box.classList.add("fig-" + tab);
      return box;
    }

    // 図解の文字（検索用）
    function figureText(fg) {
      if (!fg) return "";
      var list = fg.steps || fg.terms || fg.parts || [];
      return [fg.total || "", fg.step || "", fg.result || "", fg.after || ""].concat(list.map(function (x) {
        return [x.label, x.sub || "", x.share || "", x.value || "", x.tax || ""].join(" ");
      })).join(" ");
    }

    // 速算表などの表（data.bunrui のテーマの table）
    function renderRateTable(tb) {
      var table = el("table", { class: "article-table rate-table" }, [
        el("thead", {}, [el("tr", {}, tb.head.map(function (h) {
          return el("th", h.length <= 8 ? { scope: "col", class: "nw", text: h } : { scope: "col", text: h });
        }))]),
        el("tbody", {}, tb.rows.map(function (row) {
          return el("tr", {}, row.map(function (c) {
            // 税率・控除額などの短い値は折り返さない
            return el("td", c.length <= 8 ? { class: "nw", text: c } : { text: c });
          }));
        })),
      ]);
      return el("div", { class: "rate-box" }, [
        tb.caption ? el("h4", { class: "rate-caption", text: tb.caption }) : null,
        el("div", { class: "article-table-wrap" }, [table]),
        tb.note ? el("p", { class: "rate-note", text: tb.note }) : null,
      ]);
    }

    function renderRefGroup(code, items, terms) {
      var box = el("div", { class: "ref-group" });
      box.appendChild(
        el("h4", { class: "ref-head" }, [
          el("span", { class: "badge badge-" + code, text: TYPES[code].label }),
          el("span", { class: "topic-count", text: items.length + " 件" }),
        ])
      );
      var listEl = el("ul", { class: "ref-list" });
      function fill(n) {
        listEl.textContent = "";
        items.slice(0, n).forEach(function (a) {
          var no = code === "bk" || code === "kobetsu" ? "" : noLabel(a);
          var btn = el("button", { class: "ref-link", type: "button" }, [
            no ? el("span", { class: "ref-no", html: highlight(no, terms) }) : null,
            el("span", { class: "ref-title", html: highlight(a.title, terms) }),
          ]);
          btn.addEventListener("click", function () {
            openArticle(a);
          });
          listEl.appendChild(el("li", {}, [btn]));
        });
      }
      fill(REF_PREVIEW);
      box.appendChild(listEl);
      if (items.length > REF_PREVIEW) {
        var more = el("button", { class: "ref-more", type: "button", text: "すべて表示（" + items.length + " 件）" });
        more.addEventListener("click", function () {
          fill(items.length);
          more.remove();
        });
        box.appendChild(more);
      }
      return box;
    }

    fillCategories();
    renderList(true);
  }

  /* ---------- タブ ---------- */

  var view = { tab: "dict", sub: { dict: "all", law: "hou", tsu: "kihon", nta: "ta" }, id: "" };

  function showView() {
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) {
      var active = b.getAttribute("data-tab") === view.tab;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    TABS.forEach(function (t) {
      $("tab-" + t).hidden = t !== view.tab;
    });
    Object.keys(SUBS).forEach(function (t) {
      SUBS[t].forEach(function (s) {
        var active = s === view.sub[t];
        var b = document.querySelector('.subtab[data-sub="' + s + '"]');
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
        $("sub-" + s).hidden = !active;
      });
    });
    syncSearch();
  }

  /* ---------- タイトルの下の検索欄 ----------
   * 検索欄は 1 つで、表示中のタブ（サブタブ）の一覧を検索する。
   * 各一覧の検索欄（非表示）に語を渡して検索させ、タブを切り替えたときも同じ語で検索する。 */

  var searchReady = false;

  function activeSearchInput() {
    var sub = SUBS[view.tab] ? view.sub[view.tab] : view.tab;
    return $((sub === "all" ? "dict" : sub) + "-q");
  }

  function syncSearch() {
    var g = $("global-q");
    var inp = activeSearchInput();
    if (!inp) return;
    g.placeholder = inp.placeholder;
    g.setAttribute("aria-label", inp.getAttribute("aria-label"));
    if (searchReady && inp.value !== g.value) {
      inp.value = g.value;
      inp.dispatchEvent(new Event("input"));
    }
  }

  $("global-q").addEventListener("input", function () {
    var inp = activeSearchInput();
    if (!inp || !searchReady) return;
    inp.value = $("global-q").value;
    inp.dispatchEvent(new Event("input"));
  });

  // タブは URL（#tab=tsu&sub=so、#tab=nta&sub=qa）でも開ける
  function readHash() {
    var p = new URLSearchParams(location.hash.slice(1));
    if (DICT_TABS.indexOf(p.get("tab")) !== -1) {
      p.set("sub", p.get("tab"));
      p.set("tab", "dict");
    }
    view.tab = TABS.indexOf(p.get("tab")) !== -1 ? p.get("tab") : "dict";
    Object.keys(SUBS).forEach(function (t) {
      view.sub[t] = view.tab === t && SUBS[t].indexOf(p.get("sub")) !== -1 ? p.get("sub") : SUBS[t][0];
    });
    view.id = p.get("id") || "";
  }

  // URL のテーマ（#sub=zaisan&cls=hyoka_hayami&t=2、t は区分の中のテーマの番号）を辞書タブで開く。
  // Facebook への投稿のリンクから開くときに使う
  function applyTopicLink() {
    if (!ARTICLES.length || view.tab !== "dict") return;
    var p = new URLSearchParams(location.hash.slice(1));
    var tab = view.sub.dict;
    var cls = p.get("cls");
    var c = cls && BUNRUI[tab] && BUNRUI[tab][cls];
    if (!c || !INSTANCES[tab]) return;
    var t = c.topics[parseInt(p.get("t"), 10)];
    INSTANCES[tab].topic(cls, t ? t.name : "");
  }

  // URL の id の項目を、掲載先の一覧で開く
  function applyFocus() {
    if (!ARTICLES.length) return;
    var target = view.id ? HOME[(ARTICLES_BY_ID[view.id] || {}).type] : null;
    Object.keys(HOME).forEach(function (code) {
      var h = HOME[code];
      var inst = INSTANCES[h.sub];
      if (!inst) return;
      var on = target && target.sub === h.sub && view.tab === h.tab && view.sub[h.tab] === h.sub;
      inst.focus(on ? view.id : "");
    });
  }

  function openArticle(a) {
    var h = HOME[a.type];
    view.tab = h.tab;
    view.sub[h.tab] = h.sub;
    view.id = a.id;
    var p = new URLSearchParams();
    p.set("tab", h.tab);
    if (h.sub !== SUBS[h.tab][0]) p.set("sub", h.sub);
    p.set("id", a.id);
    history.pushState({ fromLink: true }, "", "#" + p.toString());
    showView();
    applyFocus();
    window.scrollTo(0, 0);
  }

  // 相続税・贈与税・財産評価タブの区分のテーマを開く
  function openTopic(tab, cls, topic) {
    view.tab = "dict";
    view.sub.dict = tab;
    view.id = "";
    history.pushState({ fromLink: true }, "", "#sub=" + tab);
    showView();
    applyFocus();
    INSTANCES[tab].topic(cls, topic);
    window.scrollTo(0, 0);
  }

  function writeHash() {
    var p = new URLSearchParams();
    if (view.tab !== "dict") p.set("tab", view.tab);
    if (SUBS[view.tab] && view.sub[view.tab] !== SUBS[view.tab][0]) p.set("sub", view.sub[view.tab]);
    if (view.id) p.set("id", view.id);
    var h = p.toString();
    history.replaceState(history.state, "", h ? "#" + h : location.pathname + location.search);
  }

  function setupTabs() {
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) {
      b.addEventListener("click", function () {
        view.tab = b.getAttribute("data-tab");
        view.id = "";
        writeHash();
        showView();
        applyFocus();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll(".subtab"), function (b) {
      b.addEventListener("click", function () {
        var s = b.getAttribute("data-sub");
        Object.keys(SUBS).forEach(function (t) {
          if (SUBS[t].indexOf(s) !== -1) view.sub[t] = s;
        });
        view.id = "";
        writeHash();
        showView();
        applyFocus();
      });
    });
    function onNavigate() {
      readHash();
      showView();
      applyFocus();
      applyTopicLink();
    }
    window.addEventListener("hashchange", onNavigate);
    window.addEventListener("popstate", onNavigate);
    readHash();
    showView();
  }

  /* ---------- 起動 ---------- */

  function init(data) {
    DICT_TABS.forEach(function (tab) {
      TAB_LABEL[tab] = data.bunrui[tab].label;
      BUNRUI[tab] = {};
      CLASS_ORDER[tab] = [];
      data.bunrui[tab].classes.forEach(function (c) {
        BUNRUI[tab][c.key] = c;
        CLASS_ORDER[tab].push(c.key);
      });
    });

    ARTICLES = data.items.map(function (r, i) {
      var bodyText = htmlText(r.html);
      var path = r.category || [];
      var extra = [r.date, r.dept].filter(Boolean).join(" ");
      return {
        id: r.id,
        type: r.kind,
        order: i,
        number: r.number || "",
        title: r.title,
        category: categoryOf(r.kind, path),
        path: path,
        html: r.html,
        asof: r.asof || "",
        date: r.date || "",
        dept: r.dept || "",
        url: r.url,
        tags: r.tags || {},
        bodyText: bodyText,
        noNorm: norm(r.number || ""),
        titleNorm: norm(r.title),
        pathNorm: norm(path.join(" ")),
        bodyNorm: norm(bodyText),
        norm: norm([r.number, extra, r.title, path.join(" ")].join(" ")) + "\n" + norm(bodyText),
      };
    });
    ARTICLES.forEach(function (a) {
      ARTICLES_BY_ID[a.id] = a;
      BY_URL[a.url] = a;
      var page = a.url.split("#")[0];
      if (!BY_URL[page]) BY_URL[page] = a;
      if (TSUTATSU[a.type] && a.number) BY_NUM[a.type + "|" + normNum(a.number)] = a;
      if (LAW[a.type]) {
        BY_LAW[a.type + "|" + a.id.split("#")[1]] = a;
        LAW_SEQ[a.type].push(a);
      }
    });

    var fetched = data.generated.slice(0, 10);
    Array.prototype.forEach.call(document.querySelectorAll(".fetched"), function (n) {
      n.textContent = fetched;
    });
    // 法令タブ：法令ごとの施行日（取得した時点の最新の内容）
    Array.prototype.forEach.call(document.querySelectorAll(".law-asof"), function (n) {
      var info = (data.laws || {})[n.getAttribute("data-kind")];
      if (info && info.asof) n.textContent = asofLabel({ type: n.getAttribute("data-kind"), asof: info.asof }).replace("（e-Gov法令検索）", "") + "（" + info.lawNum + "）";
    });
    $("item-total").textContent = "収録 " + ARTICLES.length.toLocaleString() + " 件（取得日：" + fetched + "）";

    setupDocTab("dict", { types: Object.keys(TYPES), showType: true });
    setupDocTab("shoukei", { tab: "shoukei", showType: true });
    setupDocTab("sozoku", { tab: "sozoku", showType: true });
    setupDocTab("zoyo", { tab: "zoyo", showType: true });
    setupDocTab("zaisan", { tab: "zaisan", showType: true });
    setupDocTab("hou", { only: "hou", allLabel: "すべての章" });
    setupDocTab("rei", { only: "rei", allLabel: "すべての章" });
    setupDocTab("ki", { only: "ki", allLabel: "すべて" });
    setupDocTab("sho", { only: "sho", allLabel: "すべて" });
    setupDocTab("shorei", { only: "shorei", allLabel: "すべて" });
    setupDocTab("shoki", { only: "shoki", allLabel: "すべて" });
    setupDocTab("kihon", { only: "kihon", allLabel: "すべての章" });
    setupDocTab("hyoka", { only: "hyoka", allLabel: "すべての章" });
    setupDocTab("so", { only: "so", allLabel: "すべての条" });
    setupDocTab("kobetsu", { only: "kobetsu" });
    setupDocTab("ta", { only: "ta" });
    setupDocTab("qa", { only: "qa" });
    setupDocTab("bk", { only: "bk" });
    searchReady = true;
    syncSearch();
    applyFocus();
    applyTopicLink();
    getJSON("data/kaisei.json").then(renderKaisei, function () {
      $("kaisei-list").appendChild(el("li", { class: "empty" }, [el("p", { text: "税制改正の情報を読み込めませんでした。" })]));
    });
    getJSON("data/updates.json").then(renderUpdates, function () {
      // 更新記録がまだない（初回の取得から変更がない）ときは何も出さない
    });
  }

  // 税制改正タブ：税制改正大綱のうち相続税・贈与税の項目（data/kaisei.json）
  function renderKaisei(k) {
    $("kaisei-title").textContent = k.title + (k.status ? "（" + k.status + "）" : "");
    $("kaisei-note").textContent = k.note;
    var src = $("kaisei-source");
    src.textContent = "";
    src.appendChild(document.createTextNode("出典："));
    src.appendChild(el("a", { href: k.sourceUrl, target: "_blank", rel: "noopener", text: k.source + "（PDF）" }));
    if (k.sourcePage) {
      src.appendChild(document.createTextNode("・"));
      src.appendChild(el("a", { href: k.sourcePage, target: "_blank", rel: "noopener", text: "掲載ページ" }));
    }
    var filter = "";
    var chips = $("kaisei-filters");
    ["", "相続税", "贈与税"].forEach(function (t) {
      var b = el("button", { class: "chip" + (t ? "" : " is-active"), type: "button", text: t || "すべて" });
      b.addEventListener("click", function () {
        filter = t;
        Array.prototype.forEach.call(chips.children, function (c) {
          c.classList.toggle("is-active", c === b);
        });
        draw();
      });
      chips.appendChild(b);
    });
    var q = $("kaisei-q");
    q.addEventListener("input", draw);
    function draw() {
      var ul = $("kaisei-list");
      ul.textContent = "";
      var query = parseQuery(q.value);
      var shown = k.items.filter(function (it) {
        if (filter && it.taxes.indexOf(filter) === -1) return false;
        var n = norm([it.title, it.summary, it.applies, it.taxes.join(" "), it.kind].concat(it.points).join("\n"));
        if (query.exc.some(function (x) { return n.indexOf(x) !== -1; })) return false;
        return query.inc.every(function (g) {
          return g.some(function (x) { return n.indexOf(x) !== -1; });
        });
      });
      var terms = query.inc.map(function (g) { return g[0]; });
      $("kaisei-count").textContent = shown.length + " 項目";
      shown.forEach(function (it) {
        ul.appendChild(el("li", { class: "topic-card kaisei-card" }, [
          el("div", { class: "kaisei-tags" }, [el("span", { class: "badge badge-kaisei-kind", text: it.kind })].concat(it.taxes.map(function (t) {
            return el("span", { class: "badge badge-kaisei-tax", text: t });
          }))),
          el("h3", { class: "topic-title", html: highlight(it.title, terms) }),
          el("p", { class: "topic-desc", html: highlight(it.summary, terms) }),
          el("ul", { class: "kaisei-points" }, it.points.map(function (pt) {
            return el("li", { html: highlight(pt, terms) });
          })),
          el("p", { class: "kaisei-meta" }, [el("strong", { text: "適用：" }), document.createTextNode(it.applies)]),
          el("p", { class: "kaisei-meta" }, [el("strong", { text: "大綱：" }), document.createTextNode(it.pages)]),
        ]));
      });
      if (!shown.length) ul.appendChild(el("li", { class: "empty" }, [el("p", { text: "該当する項目が見つかりませんでした。" })]));
    }
    draw();
  }

  // 辞書タブの「更新履歴」：月次更新で追加・削除・更新された項目（直近の記録から順に）
  function renderUpdates(history) {
    var box = $("dict-updates");
    if (!history || !history.length) return;
    var last = history[0];
    var count = function (h) {
      return "追加 " + h.added.length + " 件・更新 " + h.changed.length + " 件・削除 " + h.removed.length + " 件";
    };
    box.appendChild(el("summary", { class: "updates-head" }, [
      el("span", { class: "updates-title", text: "最近の更新（" + last.date + "）" }),
      el("span", { class: "updates-count", text: count(last) }),
    ]));
    history.slice(0, 6).forEach(function (h) {
      var sec = el("div", { class: "updates-entry" }, [el("h3", { class: "updates-date", text: h.date + "　" + count(h) })]);
      [["added", "追加"], ["changed", "更新"], ["removed", "削除"]].forEach(function (kv) {
        if (!h[kv[0]].length) return;
        var ul = el("ul", { class: "ref-list" });
        h[kv[0]].forEach(function (b) {
          var a = ARTICLES_BY_ID[b.id];
          var label = el("span", { class: "ref-title", text: b.title });
          var head = el("span", { class: "badge badge-" + b.kind, text: kv[1] + "：" + (TYPES[b.kind] ? TYPES[b.kind].short : b.kind) });
          if (a) {
            var btn = el("button", { class: "ref-link", type: "button" }, [head, label]);
            btn.addEventListener("click", function () {
              openArticle(a);
            });
            ul.appendChild(el("li", {}, [btn]));
          } else {
            // 削除された項目は辞書にないので、国税庁の元のページへのリンクにする
            ul.appendChild(el("li", {}, [el("a", { class: "ref-link", href: b.url, target: "_blank", rel: "noopener" }, [head, label])]));
          }
        });
        sec.appendChild(ul);
      });
      if (h.bunruiChanged) sec.appendChild(el("p", { class: "class-note", text: "区分・テーマの整理表も更新しました。" }));
      box.appendChild(sec);
    });
    box.hidden = false;
  }

  setupTabs();
  // データは更新されることがあるので、毎回サーバーに新しいものがないか確かめる（変わっていなければキャッシュを使う）
  function getJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (res) {
      if (!res.ok) throw new Error(res.status);
      return res.json();
    });
  }

  // 読み表がなくても、読み仮名による検索ができないだけで辞書は使える
  var yomiLoaded = getJSON("data/yomi.json")
    .then(function (rows) {
      rows.forEach(function (row) {
        YOMI_R.push(row[0]);
        YOMI_S.push(row[1].split("|"));
      });
    })
    .catch(function () {
      console.warn("data/yomi.json を読み込めませんでした（読み仮名による検索は使えません）");
    });

  Promise.all([getJSON("data/dictionary.json"), yomiLoaded])
    .then(function (res) {
      init(res[0]);
    })
    .catch(function (e) {
      console.error(e);
      $("dict-count").textContent =
        "data/dictionary.json を読み込めませんでした。scraper/build_dictionary.py でデータを生成し、HTTP サーバー経由で開いてください。";
    });
})();
