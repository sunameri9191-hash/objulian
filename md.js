// オブジュリアン：Obsidian の md を HTML にする係（読むだけ用のかんたん版）
(function () {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // ---- 見せないもの（パスワードなど） ----
  const SECRET = /(パスワード|ﾊﾟｽﾜｰﾄﾞ|暗証|暗号化キー|セキュリティキー|ネットワークキー|PINコード|\bPIN\b|\bPW\b|pass ?word|passwd|\bpass\b|トークン|token|api ?key|APIキー|シークレット|secret|カード番号|口座番号|セキュリティコード|CVC|CVV|ログインID|リカバリ|復旧コード)/i;
  function maskLine(line) {
    if (!SECRET.test(line)) return line;
    // 「名前：値」「名前: 値」
    const m = line.match(/^(\s*(?:[-*+]\s+|\d+\.\s+)?(?:\*\*)?[^：:|]*?)(：|:\s)(.*)$/);
    if (m && SECRET.test(m[1])) return m[1] + m[2] + " 🔒（アプリでは伏せています）";
    // 表の行：伏せる言葉が入ったマスの、右どなりからを伏せる
    if (/^\s*\|/.test(line)) {
      const cells = line.split("|"); let hide = false;
      for (let k = 1; k < cells.length - 1; k++) {
        if (hide) cells[k] = " 🔒 ";
        else if (SECRET.test(cells[k])) hide = true;
      }
      return cells.join("|");
    }
    // 文の中：伏せる言葉のあとの「＝値」「は値」と、英字と数字がまざった値を伏せる
    line = line.replace(/(パスワード|暗証番号|暗号化キー|PW|PIN)(\s*(?:は|=|＝)\s*)[^\s、。）)」]+/gi, "$1$2🔒");
    // 「トークン数」などの話だけの行は、ここでおしまい
    if (!/(パスワード|ﾊﾟｽﾜｰﾄﾞ|暗証|キー|\bPW\b|\bPIN\b|pass|secret|シークレット|番号|コード)/i.test(line)) return line;
    return line
      .replace(/[=＝:：]\s*[A-Za-z0-9!@#$%^&*_.\-]{4,}/g, (m) => m[0] + "🔒")
      .replace(/(?<![\w./:])(?=[A-Za-z0-9!@#$%^&*_\-]*\d)(?=[A-Za-z0-9!@#$%^&*_\-]*[A-Za-z])[A-Za-z0-9!@#$%^&*_\-]{6,}(?![\w./])/g, "🔒");
  }
  function mask(text) { return text.split("\n").map(maskLine).join("\n"); }

  // ---- frontmatter ----
  function splitFront(text) {
    text = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
    if (!m) return { props: {}, body: text };
    const props = {}; let key = null;
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^([^\s:#][^:]*):\s*(.*)$/);
      if (kv) {
        key = kv[1].trim(); let v = kv[2].trim();
        if (v.startsWith("[") && v.endsWith("]") && !v.startsWith("[[")) v = v.slice(1, -1).split(",").map((x) => unq(x.trim())).filter(Boolean);
        else v = v === "" ? [] : unq(v);
        props[key] = v;
      } else {
        const it = line.match(/^\s+-\s*(.*)$/);
        if (it && key) { if (!Array.isArray(props[key])) props[key] = props[key] ? [props[key]] : []; props[key].push(unq(it[1].trim())); }
      }
    }
    return { props, body: text.slice(m[0].length) };
  }
  const unq = (s) => s.replace(/^["'](.*)["']$/, "$1");

  // ---- 1行の中 ----
  function inline(s, ctx) {
    const keep = [];
    const put = (h) => "\u0000" + (keep.push(h) - 1) + "\u0000";
    s = s.replace(/`([^`]+)`/g, (_, c) => put("<code>" + esc(c) + "</code>"));
    s = s.replace(/!\[\[([^\]]+)\]\]/g, (_, t) => put(ctx.embed ? ctx.embed(t) : '<span class="embed">📎 ' + esc(t) + "</span>"));
    s = s.replace(/\[\[([^\]]+)\]\]/g, (_, t) => put(wl(t, ctx)));
    s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, a, u) => put(/^https?:/.test(u) ? '<img alt="' + esc(a) + '" src="' + esc(u) + '" loading="lazy">' : ctx.embed ? ctx.embed(decodeURIComponent(u.replace(/^<|>$/g, "")) + (/^\d+$/.test(a) ? "|" + a : "")) : '<span class="embed">🖼 ' + esc(a || u) + "</span>"));
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => {
      if (/^(https?:|mailto:|obsidian:)/.test(u)) return put('<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(t) + "</a>");
      return put(wl(decodeURIComponent(u).replace(/\.md$/, "") + "|" + t, ctx));
    });
    s = s.replace(/(^|[\s(（])(https?:\/\/[^\s)）<]+)/g, (_, p, u) => p + put('<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(u) + "</a>"));
    s = esc(s);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>").replace(/==([^=]+)==/g, "<mark>$1</mark>");
    s = s.replace(/(^|\s)#([^\s#.,、。!?！？()（）\[\]]+)/g, '$1<span class="tag">#$2</span>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
  }
  function wl(t, ctx) {
    let [target, alias] = t.split("|");
    const [name, head] = target.split("#");
    const label = alias || (head && !name ? head : name.split("/").pop() + (head ? " › " + head : ""));
    const ok = ctx.resolve ? ctx.resolve(name.trim()) : null;
    if (!name.trim()) return '<span class="wl">' + esc(label) + "</span>";
    return '<a class="wl' + (ok ? "" : " missing") + '" data-note="' + esc(ok || name.trim()) + '">' + esc(label) + "</a>";
  }

  // ---- ブロック ----
  function render(text, ctx = {}) {
    const { props, body } = splitFront(text);
    const lines = mask(body).replace(/<!--[\s\S]*?-->/g, "").split("\n");
    let html = "", i = 0;
    const para = [];
    const flush = () => { if (para.length) { html += "<p>" + para.map((l) => inline(l, ctx)).join("<br>") + "</p>"; para.length = 0; } };
    while (i < lines.length) {
      const L = lines[i];
      let m;
      if (/^\s*$/.test(L)) { flush(); i++; continue; }
      if ((m = L.match(/^(\s*)(```+|~~~+)\s*([\w-]*)/))) {
        flush(); const fence = m[2], lang = m[3]; const buf = []; i++;
        while (i < lines.length && !lines[i].trim().startsWith(fence)) buf.push(lines[i++]);
        i++;
        if (/^dataview/.test(lang)) html += ctx.dataview ? ctx.dataview(lang, buf.join("\n")) : '<div class="dv">🔁 Obsidian の自動の一覧（アプリでは出せません）</div>';
        else html += '<pre><code>' + esc(buf.join("\n")) + "</code></pre>";
        continue;
      }
      if ((m = L.match(/^(#{1,6})\s+(.*)$/))) { flush(); const n = m[1].length; html += `<h${n} id="h-${esc(m[2])}">${inline(m[2], ctx)}</h${n}>`; i++; continue; }
      if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(L)) { flush(); html += "<hr>"; i++; continue; }
      if (/^\s*>/.test(L)) {
        flush(); const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
        const c = buf[0].match(/^\[!(\w+)\]([+-]?)\s*(.*)$/);
        if (c) {
          const inner = render(buf.slice(1).join("\n"), ctx).html;
          html += `<details class="callout c-${esc(c[1].toLowerCase())}" ${c[2] === "-" ? "" : "open"}><summary>${inline(c[3] || c[1], ctx)}</summary>${inner}</details>`;
        } else html += "<blockquote>" + render(buf.join("\n"), ctx).html + "</blockquote>";
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(L) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        flush(); const row = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        const head = row(L); i += 2; let t = '<div class="tw"><table><thead><tr>' + head.map((h) => "<th>" + inline(h, ctx) + "</th>").join("") + "</tr></thead><tbody>";
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          const cells = row(lines[i++]);
          t += "<tr>" + cells.map((c, k) => "<td>" + (SECRET.test(head[k] || "") ? "🔒" : inline(c, ctx)) + "</td>").join("") + "</tr>";
        }
        html += t + "</tbody></table></div>"; continue;
      }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(L)) {
        flush(); const buf = [];
        while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s+\S/.test(lines[i]) && buf.length))) buf.push(lines[i++]);
        html += list(buf, ctx); continue;
      }
      para.push(L); i++;
    }
    flush();
    return { props, html };
  }
  function list(buf, ctx) {
    const ind = (l) => l.match(/^\s*/)[0].replace(/\t/g, "    ").length;
    const base = ind(buf[0]);
    const ordered = /^\s*\d+[.)]/.test(buf[0]);
    let out = ordered ? "<ol>" : "<ul>", k = 0;
    while (k < buf.length) {
      const l = buf[k]; const m = l.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
      let text = m ? m[1] : l.trim(); k++;
      const sub = [];
      while (k < buf.length && ind(buf[k]) > base) sub.push(buf[k++]);
      let box = "";
      const t = text.match(/^\[( |x|X)\]\s+(.*)$/);
      if (t) { box = `<input type="checkbox" disabled ${t[1] !== " " ? "checked" : ""}> `; text = t[2]; }
      const subLists = sub.filter((s) => /^\s*([-*+]|\d+[.)])\s+/.test(s));
      const cont = sub.filter((s) => !/^\s*([-*+]|\d+[.)])\s+/.test(s)).map((s) => s.trim());
      out += `<li${t ? ' class="task"' : ""}>` + box + inline(text, ctx) + (cont.length ? "<br>" + cont.map((c) => inline(c, ctx)).join("<br>") : "") + (subLists.length ? list(sub, ctx) : "") + "</li>";
    }
    return out + (ordered ? "</ol>" : "</ul>");
  }

  // 本文から [[リンク]] を全部ぬき出す（frontmatter のものも）
  function links(text) {
    const out = new Set();
    for (const m of text.matchAll(/\[\[([^\]|#]+)/g)) out.add(m[1].trim());
    return [...out];
  }

  window.MD = { render, splitFront, mask, links, esc, inline };
})();
