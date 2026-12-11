// オブジュリアン：ナソ専用の lore リーダー
(function () {
  const { Drive, Local, Dev, DB } = window.Sources;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = MD.esc;
  const view = $("#view");

  let src = null;           // いま使っている読み元
  let notes = [];           // 目録 [{path, id, mtime}]
  let byPath = new Map();   // path → entry
  let byName = new Map();   // ファイル名 → [entry...]
  let texts = null;         // 全文のキャッシュ（必要になったら読む）

  // ---------- 目録 ----------
  function setIndex(list) {
    notes = list.sort((a, b) => a.path.localeCompare(b.path, "ja"));
    byPath = new Map(notes.map((n) => [n.path, n]));
    byName = new Map();
    for (const n of notes) {
      const k = n.path.split("/").pop().toLowerCase();
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push(n);
    }
    for (const arr of byName.values()) arr.sort((a, b) => a.path.length - b.path.length);
  }
  function resolve(name) {
    name = name.replace(/\.md$/i, "").replace(/^\/+/, "");
    if (byPath.has(name)) return name;
    const hit = byName.get(name.split("/").pop().toLowerCase());
    if (!hit) return null;
    if (name.includes("/")) { const h = hit.find((n) => n.path.endsWith(name)); if (h) return h.path; }
    return hit[0].path;
  }
  const title = (p) => p.split("/").pop();
  const folderOf = (p) => p.split("/").slice(0, -1).join("/");

  async function loadIndex(force) {
    const cached = await DB.get("kv", "index:" + src.kind);
    if (cached && !force && !(src.kind === "drive" && !localStorage.getItem("loreRoot2"))) { setIndex(cached.list); return cached.at; }
    status("目録を読みこみ中…");
    const list = await src.index((n) => status(`目録を読みこみ中… ${n} 件`));
    await DB.set("kv", "index:" + src.kind, { at: Date.now(), list });
    setIndex(list); status("");
    return Date.now();
  }
  async function getText(path) {
    const e = byPath.get(path);
    if (!e) throw new Error("ノートが見つかりません：" + path);
    const c = await DB.get("notes", src.kind + ":" + path);
    if (c && c.mtime === e.mtime) return c.text;
    try {
      const text = await src.read(e);
      await DB.set("notes", src.kind + ":" + path, { mtime: e.mtime, text });
      if (texts) texts[path] = text;
      return text;
    } catch (err) {
      if (c) return c.text; // つながらないときは古いものを出す
      throw err;
    }
  }
  async function allTexts() {
    if (texts) return texts;
    const all = await DB.all("notes"); texts = {};
    const pre = src.kind + ":";
    for (const [k, v] of Object.entries(all)) if (k.startsWith(pre) && byPath.has(k.slice(pre.length))) texts[k.slice(pre.length)] = v.text;
    return texts;
  }
  async function fetchAll() {
    await allTexts();
    const todo = notes.filter((n) => !(n.path in texts));
    let done = 0;
    const worker = async () => {
      while (todo.length) {
        const n = todo.shift();
        try { await getText(n.path); } catch (e) {}
        status(`本文を読みこみ中… ${++done} / ${done + todo.length}`);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    texts = null; await allTexts(); status("");
  }

  // ---------- ちょっとした道具 ----------
  let stTimer;
  function status(msg) {
    const el = $("#status"); el.textContent = msg; el.hidden = !msg;
    clearTimeout(stTimer); if (msg && !msg.includes("…")) stTimer = setTimeout(() => (el.hidden = true), 3000);
  }
  const pins = () => JSON.parse(localStorage.getItem("pins") || "[]");
  const setPins = (p) => localStorage.setItem("pins", JSON.stringify(p));
  const go = (hash) => (location.hash = hash);
  const noteHash = (p) => "#/n/" + encodeURIComponent(p);
  const noteLink = (p, label) => `<a class="nl" href="${noteHash(p)}">${esc(label || title(p))}</a>`;
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const daysBetween = (a, b) => Math.round((b - a) / 86400000);
  function today() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }

  // 見出しの節だけぬき出す
  function section(body, heading) {
    const lines = body.replace(/\r\n?/g, "\n").split("\n");
    const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, "").trim() === heading);
    if (i < 0) return null;
    const lv = lines[i].match(/^#+/)[0].length; const out = [];
    for (let k = i + 1; k < lines.length; k++) {
      const m = lines[k].match(/^(#+)\s/); if (m && m[1].length <= lv) break;
      out.push(lines[k]);
    }
    return out.join("\n");
  }
  const ctx = {
    resolve,
    dataview(lang, code) {
      const from = code.match(/FROM\s+"([^"]+)"/i);
      if (lang !== "dataview" || !from) return '<div class="dv">🔁 Obsidian の自動の一覧（アプリでは出せません）</div>';
      const ex = [...code.matchAll(/file\.name\s*!=\s*"([^"]+)"/g)].map((m) => m[1]);
      let list = notes.filter((n) => n.path.startsWith(from[1] + "/") && !ex.includes(title(n.path)) && !n.path.includes("/_inbox/"));
      const desc = /SORT\s+file\.\w+\s+DESC/i.test(code);
      list.sort((a, b) => title(a.path).localeCompare(title(b.path), "ja") * (desc ? -1 : 1));
      const lim = code.match(/LIMIT\s+(\d+)/i); if (lim) list = list.slice(0, +lim[1]);
      return '<div class="dv"><div class="dvh">🔁 自動の一覧（「' + esc(from[1]) + "」の中・" + list.length + " 件）</div><ul>" +
        list.slice(0, 300).map((n) => "<li>" + noteLink(n.path) + "</li>").join("") + "</ul></div>";
    },
  };

  // ---------- 画面：はじめの設定 ----------
  function viewSetup(msg) {
    setNav("");
    view.innerHTML = `
      <section class="hero"><div class="gem">◆</div><h1>オブジュリアン</h1><p>ナソ専用の lore リーダー</p></section>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ""}
      <div class="card choose">
        <button id="useDrive" class="big">Googleドライブでひらく<small>スマホでも PC でも。Google でログイン</small></button>
        ${Local.supported() ? `<button id="useLocal" class="big alt">PC の lore フォルダをひらく<small>F:\\マイドライブ\\obsidian\\lore をえらぶ。ログインいらず</small></button>` : ""}
        ${Dev.supported() ? `<button id="useDev" class="big ghost">ためし用サーバーでひらく<small>dev_server.py で開いているときだけ</small></button>` : ""}
      </div>
      <p class="note">読むだけのアプリです。lore のファイルを書きかえることはありません。パスワードなどは伏せて表示します。</p>`;
    // Google のログインの部品を先に読んでおく（押したあとに読むと、スマホではログインが1回空ぶりする）
    Drive.init();
    const pick = async (s, k) => {
      try { await s.init(); await s.login(); localStorage.setItem("source", k); await start(); }
      catch (e) { viewSetup(e.message); }
    };
    $("#useDrive").onclick = () => pick(Drive, "drive");
    if ($("#useLocal")) $("#useLocal").onclick = () => pick(Local, "local");
    if ($("#useDev")) $("#useDev").onclick = () => pick(Dev, "dev");
  }

  // ---------- 画面：ホーム ----------
  async function viewHome() {
    setNav("home");
    view.innerHTML = `<div class="grid">
      <section class="card wide" id="c-info"><h2>ナソの基本情報</h2><div class="body">読みこみ中…</div></section>
      <section class="card" id="c-cyc"><h2>生理</h2><div class="body">読みこみ中…</div></section>
      <section class="card" id="c-buy"><h2>よく買うもの</h2><div class="body">読みこみ中…</div></section>
      <section class="card" id="c-quick"><h2>すぐひらく</h2><div class="body"></div></section>
      <section class="card" id="c-jr"><h2>さいきんの日記</h2><div class="body"></div></section>
      <section class="card" id="c-new"><h2>さいきん変わったノート</h2><div class="body"></div></section>
    </div>`;
    // すぐひらく
    const quick = [...pins(), ...window.QUICK.map(resolve).filter(Boolean)].filter((v, i, a) => a.indexOf(v) === i);
    $("#c-quick .body").innerHTML = '<div class="chips">' + quick.map((p) => noteLink(p, (pins().includes(p) ? "📌 " : "") + title(p))).join("") + "</div>";
    // 日記
    const jr = notes.filter((n) => /^journal\/\d{4}-\d{2}-\d{2}/.test(n.path)).sort((a, b) => b.path.localeCompare(a.path)).slice(0, 6);
    $("#c-jr .body").innerHTML = "<ul class='plain'>" + jr.map((n) => "<li>" + noteLink(n.path) + "</li>").join("") + `</ul><a class="more" href="#/j">日記をぜんぶ見る →</a>`;
    // 新しい
    const nw = notes.filter((n) => !n.path.startsWith("journal/") && n.mtime).sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, 8);
    $("#c-new .body").innerHTML = "<ul class='plain'>" + nw.map((n) => `<li>${noteLink(n.path)} <span class="dim">${n.mtime.slice(5, 10).replace("-", "/")}</span></li>`).join("") + "</ul>";
    // 基本情報
    (async () => {
      let out = "", first = true;
      for (const [note, heads] of window.HOME_INFO) {
        const p = resolve(note); if (!p) continue;
        const { body } = MD.splitFront(await getText(p).catch(() => ""));
        for (const h of heads) {
          const s = section(body, h); if (s == null) continue;
          out += `<details class="info" ${first ? "open" : ""}><summary>${esc(h)}</summary>${MD.render(s, ctx).html}</details>`;
          first = false;
        }
      }
      $("#c-info .body").innerHTML = (out || "見つかりませんでした") + `<a class="more" href="${noteHash(resolve("devices") || "")}">デバイス情報をぜんぶ見る →</a>`;
      wire($("#c-info"));
    })();
    // 生理
    (async () => {
      const p = resolve(window.CYCLE_NOTE || "生理の記録");
      if (!p) { $("#c-cyc").remove(); return; }
      const c = cycleInfo(await getText(p));
      if (!c) { $("#c-cyc .body").innerHTML = `まだ記録がありません<a class="more" href="${noteHash(p)}">生理の記録をひらく →</a>`; return; }
      const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
      $("#c-cyc .body").innerHTML = `<div class="buy ${c.cls}"><div class="bn">${esc(c.phase)}</div>
          <div class="bw">${c.until}</div>
          <div class="bd dim">いまは${c.day}日目（${md(c.last)}に始まった）・次は ${md(c.next)}ごろ（早ければ ${md(c.lo)}、遅ければ ${md(c.hi)}）</div></div>
        ${c.notes.map((t) => `<p class="small">${esc(t)}</p>`).join("")}
        <a class="more" href="#/c">グラフと記録を見る →</a>`;
      wire($("#c-cyc"));
    })();
    // よく買うもの
    (async () => {
      const p = resolve("よく買うもの");
      if (!p) { $("#c-buy .body").textContent = "よく買うもの.md が見つかりません"; return; }
      const rows = buyRows(await getText(p));
      const t0 = today();
      rows.forEach((r) => { if (r.last && r.every) { r.next = new Date(r.last.getTime() + r.every * 86400000); r.left = daysBetween(t0, r.next); } });
      rows.sort((a, b) => (a.left ?? 9999) - (b.left ?? 9999));
      $("#c-buy .body").innerHTML = rows.length ? rows.map((r) => {
        const cls = r.left == null ? "" : r.left < 0 ? "over" : r.left <= 14 ? "soon" : "ok";
        const when = r.left == null ? "間隔がまだ分からない" : r.left < 0 ? `${-r.left}日すぎてる` : r.left === 0 ? "今日が買いどき" : `あと${r.left}日`;
        return `<div class="buy ${cls}"><div class="bn">${MD.inline(r.name, ctx)}</div><div class="bw">${when}</div>
          <div class="bd dim">${r.where ? esc(r.where) + "・" : ""}前は ${r.last ? ymd(r.last) : "?"}${r.every ? `・${r.every}日ごと` : ""}${r.next ? `・次は ${ymd(r.next)}` : ""}</div></div>`;
      }).join("") : "まだ何も書かれていません";
      $("#c-buy .body").innerHTML += `<a class="more" href="${noteHash(p)}">よく買うもの.md をひらく →</a>`;
      wire($("#c-buy"));
    })();
  }
  // 生理の記録から「いま何日目・次はいつごろ」を出す（めやす）
  function cycleInfo(text) {
    const body = MD.splitFront(text).body, lines = body.split("\n");
    const hi = lines.findIndex((l) => /^\s*\|.*始ま.*\|/.test(l));
    if (hi < 0) return null;
    const head = lines[hi].split("|").map((c) => c.trim());
    const col = (re) => head.findIndex((h) => re.test(h));
    const cS = col(/始ま/), cE = col(/終わ/), cA = col(/量|重さ/), cP = col(/おなか|腹/), cH = col(/頭/), cM = col(/メモ/);
    const dt = (v) => { const m = (v || "").match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
    const rows = [];
    for (let k = hi + 2; k < lines.length && /^\s*\|/.test(lines[k]); k++) {
      const c = lines[k].split("|").map((x) => x.trim()); const s0 = dt(c[cS]);
      if (s0) rows.push({ start: s0, end: dt(c[cE]), amt: c[cA] || "", pain: c[cP] || "", head: c[cH] || "", memo: c[cM] || "" });
    }
    if (!rows.length) return null;
    rows.sort((a, b) => a.start - b.start);
    const gaps = rows.slice(1).map((r, i) => daysBetween(rows[i].start, r.start)).slice(-6);
    const tm = body.match(/ふだんの周期[：:]\s*(\d+)/);
    const avg = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;
    const len = tm ? +tm[1] : avg || 28;
    const pm = body.match(/生理の長さ[：:]\s*(\d+)/), plen = pm ? +pm[1] : 7;
    const lo = Math.min(len - 3, ...gaps), hi2 = Math.max(len + 3, ...gaps);
    const last = rows[rows.length - 1], t0 = today();
    const add = (n) => new Date(last.start.getTime() + n * 86400000);
    const day = daysBetween(last.start, t0) + 1;
    const r = { last: last.start, day, next: add(len), lo: add(lo), hi: add(hi2), notes: [], rows, gaps, len, loN: lo, hiN: hi2, ov: len - 14, end: last.end, plen };
    const toLo = daysBetween(t0, r.lo), toNext = daysBetween(t0, r.next), ov = len - 14;
    const bleeding = last.end ? t0 <= last.end : day <= plen;
    r.key = bleeding ? "men" : t0 > r.hi ? "late" : toLo <= 0 ? "any" : toLo <= 7 ? "pms" : Math.abs(day - ov) <= 2 ? "ov" : day < ov ? "fol" : "lut";
    if (bleeding) { r.phase = `生理中（${day}日目）`; r.cls = "over"; r.until = day <= 2 ? "いちばんしんどい日。むりしないでね" : "そろそろ落ちつくころ"; }
    else if (t0 > r.hi) { r.phase = "予想より遅れてる"; r.cls = "over"; r.until = `遅ければの日から${-daysBetween(r.hi, t0)}日すぎてる`; }
    else if (toLo <= 0) { r.phase = "いつ来てもおかしくない時期"; r.cls = "soon"; r.until = toNext > 0 ? `予想の日まであと${toNext}日` : toNext === 0 ? "今日が予想の日" : `予想の日から${-toNext}日すぎてる`; }
    else if (toLo <= 7) { r.phase = "そろそろ（生理前の時期）"; r.cls = "soon"; r.until = `早ければあと${toLo}日`; r.notes.push("ナプキンの残りを見ておくと安心。"); }
    else if (Math.abs(day - ov) <= 2) { r.phase = "排卵のころ（めやす）"; r.cls = "ok"; r.until = `早ければあと${toLo}日`; }
    else if (day < ov) { r.phase = "生理のあと（からだが軽めの時期）"; r.cls = "ok"; r.until = `早ければあと${toLo}日`; }
    else { r.phase = "生理前の時期"; r.cls = "ok"; r.until = `早ければあと${toLo}日`; }
    const lastGap = gaps[gaps.length - 1];
    if (lastGap && Math.abs(lastGap - len) >= 7) r.notes.push(`前回は${lastGap}日で、ふだん（${len}日）とずれていたので、今回は幅を広めに見ています。`);
    return r;
  }
  // ---------- 画面：生理 ----------
  const PHASE_TIP = {
    men: "生理中。体を温めて、むりしないでね。いちばんしんどいのは始まって半日〜2日目。",
    fol: "卵胞期。エストロゲンが上がっていって、気分も体も軽くなりやすい時期。",
    ov: "排卵のころ。おりものが増えたり、下腹がちくっとすることも。",
    lut: "黄体期。プロゲステロンが多くて、むくみ・眠気・食欲が出やすい時期。",
    pms: "生理前。イライラ・頭痛・だるさ（PMS）が出やすい時期。ナプキンの残りも見ておこう。",
    any: "いつ来てもおかしくない時期。出かけるときはナプキンを1つ持っていくと安心。",
    late: "予想より遅れてる。ストレスや疲れでずれることもある。続くようなら体調ログにメモしておこう。",
  };
  // ホルモンの形（教科書の「ふつうの形」のめやす。ナソの実際の値ではない）
  const gauss = (x, m, s) => Math.exp(-((x - m) ** 2) / (2 * s * s));
  const estro = (d, len) => { const ov = len - 14; return 0.15 + 0.85 * gauss(d, ov - 1, 2.6) + 0.42 * gauss(d, ov + 7, 3.6); };
  const proge = (d, len) => { const ov = len - 14; return 0.06 + 0.9 * gauss(d, ov + 7, 3.4) / (1 + Math.exp(-(d - ov) * 1.3)); };
  function cycleChart(c) {
    const W = 640, H = 245, L = Math.max(c.hiN, c.day, c.len) + 1, px = 14, top = 30, bot = 170;
    const x = (d) => px + ((d - 1) / (L - 1)) * (W - 2 * px), y = (v) => bot - v * (bot - top);
    const path = (f) => { let s = ""; for (let d = 1; d <= L; d += 0.25) s += (s ? "L" : "M") + x(d).toFixed(1) + "," + y(f(d, c.len)).toFixed(1); return s; };
    const area = (f) => path(f) + `L${x(L)},${bot}L${x(1)},${bot}Z`;
    const menN = c.end ? daysBetween(c.last, c.end) + 1 : c.plen;
    const band = (a, b, cls, label) => `<rect class="${cls}" x="${x(a)}" y="${bot + 8}" width="${Math.max(2, x(b + 1) - x(a))}" height="22" rx="5"/>` +
      (label && x(b + 1) - x(a) > 34 ? `<text class="bl" x="${(x(a) + x(b + 1)) / 2}" y="${bot + 24}">${label}</text>` : "");
    const dd = (n) => { const t = new Date(c.last.getTime() + (n - 1) * 86400000); return `${t.getMonth() + 1}/${t.getDate()}`; };
    let ticks = "";
    for (let d = 1; d <= L; d += 7) ticks += `<text class="tk" x="${x(d)}" y="${H - 6}">${dd(d)}</text>`;
    const tx = x(Math.min(c.day, L));
    return `<svg class="hchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="ホルモンの流れのめやす">
      <defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" class="hb"/><line x1="0" y1="0" x2="0" y2="6" class="hl"/></pattern></defs>
      <path class="ea" d="${area(estro)}"/><path class="pa" d="${area(proge)}"/>
      <path class="el" d="${path(estro)}"/><path class="pl" d="${path(proge)}"/>
      ${band(1, menN, "b-men", "生理")}${band(menN + 1, c.ov - 3, "b-fol", "卵胞期")}${band(c.ov - 2, c.ov + 2, "b-ov", "排卵")}${band(c.ov + 3, c.len, "b-lut", "黄体期")}
      <rect x="${x(c.loN + 1)}" y="${bot + 8}" width="${x(c.hiN + 2) - x(c.loN + 1)}" height="22" rx="5" fill="url(#hatch)"/>
      <line class="today" x1="${tx}" x2="${tx}" y1="${top - 14}" y2="${bot + 32}"/>
      <text class="tt" x="${Math.min(Math.max(tx, 40), W - 40)}" y="${top - 18}">今日 ${c.day}日目</text>
      ${ticks}</svg>
      <div class="legend small"><span><i class="ke"></i>エストロゲン（卵胞ホルモン）</span><span><i class="kp"></i>プロゲステロン（黄体ホルモン）</span><span><i class="kh"></i>次の生理の予想はば</span></div>`;
  }
  async function viewCycle() {
    setNav("cyc");
    const p = resolve(window.CYCLE_NOTE || "生理の記録");
    if (!p) { view.innerHTML = `<h1 class="ft">生理</h1><p>lore に「生理の記録」ノートが見つかりません。</p>`; return; }
    view.innerHTML = `<h1 class="ft">🌙 生理</h1><p class="dim">読みこみ中…</p>`;
    const c = cycleInfo(await getText(p));
    if (!c) { view.innerHTML = `<h1 class="ft">🌙 生理</h1><p>まだ記録がありません。</p><a href="${noteHash(p)}">生理の記録をひらく →</a>`; return; }
    const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
    const avg = (a) => (a.length ? Math.round(a.reduce((s, v) => s + v, 0) / a.length) : null);
    const tag = (v, re) => (v ? `<span class="pill ${re.test(v) ? "hard" : ""}">${esc(v)}</span>` : "");
    const list = [...c.rows].reverse().map((r, i, a) => {
      const prev = a[i + 1], gap = prev ? daysBetween(prev.start, r.start) : null;
      const n = r.end ? daysBetween(r.start, r.end) + 1 : null;
      const odd = gap != null && Math.abs(gap - c.len) >= 7;
      return `<li class="cyc"><div class="cd"><b>${ymd(r.start).replace(/-/g, "/")}</b>${n ? `<span class="dim">〜${md(r.end)}（${n}日間）</span>` : ""}</div>
        <div class="cg ${odd ? "odd" : ""}">${gap != null ? `前回から <b>${gap}</b>日` : "はじめの記録"}</div>
        <div class="ct">${tag(r.amt && "量 " + r.amt, /多/)}${tag(r.pain && "おなか " + r.pain, /痛い|激/)}${tag(r.head && "頭 " + r.head, /あり|痛/)}</div>
        ${r.memo ? `<div class="small dim">${MD.inline(r.memo, ctx)}</div>` : ""}</li>`;
    }).join("");
    view.innerHTML = `<h1 class="ft">🌙 生理</h1>
      <div class="card"><div class="buy ${c.cls}"><div class="bn">${esc(c.phase)}</div><div class="bw">${c.until}</div>
        <div class="bd dim">いまは${c.day}日目（${md(c.last)}に始まった）・次は ${md(c.next)}ごろ（早ければ ${md(c.lo)}、遅ければ ${md(c.hi)}）</div></div>
        <p class="small">${PHASE_TIP[c.key] || ""}</p>${c.notes.map((t) => `<p class="small">${esc(t)}</p>`).join("")}</div>
      <div class="card"><h2>ホルモンの流れ（めやす）</h2>${cycleChart(c)}
        <p class="small dim">グラフは教科書の「ふつうの形」を、ナソの周期（${c.len}日）に合わせてのばしたもの。ナソの体で測った値ではないよ。</p></div>
      <div class="stats"><div class="card"><div class="sv">${c.len}<small>日</small></div><div class="dim small">ふだんの周期</div></div>
        <div class="card"><div class="sv">${avg(c.gaps) ?? "-"}<small>日</small></div><div class="dim small">記録の平均（${c.gaps.length}回分）</div></div>
        <div class="card"><div class="sv">${c.plen}<small>日</small></div><div class="dim small">生理の長さ（だいたい）</div></div></div>
      <div class="card"><h2>記録</h2><ul class="plain cycl">${list}</ul>
        <p class="small dim">記録を足すときは、ボスか白あんに「生理きた」「量多め・おなか痛い」と言ってね。表は lore の生理の記録にあるよ。</p>
        <a class="more" href="${noteHash(p)}">生理の記録をひらく →</a></div>`;
    wire(view);
    window.scrollTo(0, 0);
  }
  function buyRows(text) {
    const lines = MD.splitFront(text).body.split("\n"); const out = [];
    const hi = lines.findIndex((l) => /^\s*\|.*品物.*\|/.test(l));
    if (hi < 0) return out;
    const head = lines[hi].split("|").map((c) => c.trim());
    const col = (re) => head.findIndex((h) => re.test(h));
    const cN = col(/品物/), cW = col(/どこ/), cL = col(/前に買った|買った日/), cE = col(/何日/), cM = col(/メモ/);
    for (let k = hi + 2; k < lines.length && /^\s*\|/.test(lines[k]); k++) {
      const c = lines[k].split("|").map((x) => x.trim());
      if (!c[cN]) continue;
      const d = (c[cL] || "").match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
      out.push({ name: c[cN], where: c[cW], last: d ? new Date(+d[1], d[2] - 1, +d[3]) : null, every: parseInt(c[cE], 10) || null, memo: c[cM] });
    }
    return out;
  }

  // ---------- 画面：ノート ----------
  async function viewNote(path) {
    setNav("");
    const real = resolve(path) || path;
    view.innerHTML = `<article class="note"><div class="crumbs">${crumbs(folderOf(real))}</div><h1>${esc(title(real))}</h1><div class="nbody">読みこみ中…</div></article>`;
    let text;
    try { text = await getText(real); } catch (e) { $(".nbody").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const { props, html } = MD.render(text, ctx);
    const pinned = pins().includes(real);
    const e = byPath.get(real);
    const propHtml = Object.entries(props).filter(([k]) => !/^(cssclass|cssclasses|aliases)$/.test(k)).map(([k, v]) => {
      const arr = Array.isArray(v) ? v : [v];
      if (!arr.length) return "";
      return `<div class="prop"><span class="pk">${esc(k)}</span><span class="pv">${arr.map((x) => (k === "tags" ? `<span class="tag">#${esc(String(x))}</span>` : MD.inline(MD.mask(String(x)), ctx))).join(" ")}</span></div>`;
    }).join("");
    $(".note").innerHTML = `
      <div class="crumbs">${crumbs(folderOf(real))}</div>
      <div class="nhead"><h1>${esc(title(real))}</h1>
        <div class="tools">
          <button id="pin" class="ib" title="ホームにピン留め">${pinned ? "📌" : "📍"}</button>
          ${src.kind !== "drive" || !matchMedia("(pointer:coarse)").matches ? `<a class="ib" title="Obsidian でひらく" href="obsidian://open?vault=${encodeURIComponent(window.VAULT)}&file=${encodeURIComponent(real)}">◈</a>` : ""}
        </div></div>
      ${e && e.mtime ? `<div class="dim small">さいごに変わった日：${e.mtime.slice(0, 10)}</div>` : ""}
      ${propHtml ? `<div class="props">${propHtml}</div>` : ""}
      <div class="md">${html}</div>
      <section class="back"><h3>このノートへのリンク</h3><div id="bl" class="dim">さがしています…</div></section>`;
    $("#pin").onclick = () => {
      const p = pins(); const i = p.indexOf(real);
      if (i >= 0) p.splice(i, 1); else p.unshift(real);
      setPins(p); $("#pin").textContent = i >= 0 ? "📍" : "📌"; status(i >= 0 ? "ピンを外したよ" : "ホームにピン留めしたよ");
    };
    wire(view);
    window.scrollTo(0, 0);
    backlinks(real);
  }
  async function backlinks(path) {
    const t = await allTexts();
    const me = title(path).toLowerCase();
    const hits = [];
    for (const [p, text] of Object.entries(t)) {
      if (p === path) continue;
      for (const l of MD.links(text)) { if (resolve(l) === path || l.toLowerCase() === me) { hits.push(p); break; } }
    }
    const el = $("#bl"); if (!el) return;
    const cachedN = Object.keys(t).length;
    hits.sort((a, b) => b.localeCompare(a, "ja"));
    el.innerHTML = (hits.length ? '<div class="chips">' + hits.map((p) => noteLink(p)).join("") + "</div>" : "見つかりませんでした") +
      (cachedN < notes.length ? `<p class="small">読みこみ済みの ${cachedN} / ${notes.length} 件から探しています。<a href="#/set">設定</a>で全部読みこむと、もれなく出ます。</p>` : "");
  }
  function crumbs(folder) {
    if (!folder) return `<a href="#/f/">lore</a>`;
    const parts = folder.split("/");
    return `<a href="#/f/">lore</a>` + parts.map((p, i) => ` › <a href="#/f/${encodeURIComponent(parts.slice(0, i + 1).join("/"))}">${esc(p)}</a>`).join("");
  }
  function wire(root) {
    root.querySelectorAll("a.wl").forEach((a) => {
      a.href = noteHash(a.dataset.note);
      if (a.classList.contains("missing")) a.title = "まだ無いノート";
    });
  }

  // ---------- 画面：フォルダ ----------
  function viewFolder(folder) {
    setNav("folder");
    const pre = folder ? folder + "/" : "";
    const subs = new Map(); const files = [];
    for (const n of notes) {
      if (!n.path.startsWith(pre)) continue;
      const rest = n.path.slice(pre.length);
      if (rest.includes("/")) { const d = rest.split("/")[0]; subs.set(d, (subs.get(d) || 0) + 1); }
      else files.push(n);
    }
    const desc = /^journal|動画メモ|worklog/.test(folder);
    files.sort((a, b) => title(a.path).localeCompare(title(b.path), "ja") * (desc ? -1 : 1));
    const moc = files.filter((f) => /MOC|目次|ホーム|README|このフォルダについて/.test(title(f.path)));
    view.innerHTML = `<div class="crumbs">${crumbs(folder)}</div><h1 class="ft">${esc(folder ? title(folder) : "lore")}</h1>
      ${moc.length ? `<div class="chips mocs">${moc.map((m) => noteLink(m.path, "🗺 " + title(m.path))).join("")}</div>` : ""}
      <ul class="list">${[...subs].sort((a, b) => a[0].localeCompare(b[0], "ja")).map(([d, c]) => `<li><a class="dir" href="#/f/${encodeURIComponent(pre + d)}">📁 ${esc(d)}<span class="dim">${c}</span></a></li>`).join("")}
      ${files.map((f) => `<li>${noteLink(f.path, "📄 " + title(f.path))}</li>`).join("")}</ul>`;
  }

  // ---------- 画面：日記 ----------
  function viewJournal() {
    setNav("journal");
    const jr = notes.filter((n) => /^journal\/(\d{4}\/)?\d{4}-\d{2}-\d{2}/.test(n.path)).sort((a, b) => title(b.path).localeCompare(title(a.path)));
    const byMonth = new Map();
    for (const n of jr) { const m = title(n.path).slice(0, 7); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(n); }
    const w = ["日", "月", "火", "水", "木", "金", "土"];
    view.innerHTML = `<h1 class="ft">日記</h1><p class="dim">${jr.length} 日分</p>` + [...byMonth].map(([m, list]) =>
      `<details class="month" ${m === [...byMonth.keys()][0] ? "open" : ""}><summary>${m.replace("-", "年")}月 <span class="dim">${list.length}</span></summary><div class="days">` +
      list.map((n) => { const t = title(n.path); const d = new Date(t.slice(0, 10) + "T00:00"); return `<a class="day" href="${noteHash(n.path)}"><b>${+t.slice(8, 10)}</b><span>${isNaN(d) ? "" : w[d.getDay()]}</span></a>`; }).join("") +
      "</div></details>").join("");
  }

  // ---------- 画面：さがす ----------
  async function viewSearch(q) {
    setNav("search");
    view.innerHTML = `<h1 class="ft">さがす</h1><input id="q" type="search" placeholder="ノートの名前や本文の言葉" value="${esc(q)}" autocomplete="off"><div id="res"></div>`;
    const input = $("#q"); input.focus();
    let timer;
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { history.replaceState(null, "", "#/s/" + encodeURIComponent(input.value)); run(input.value); }, 200); };
    if (q) run(q);
  }
  async function run(q) {
    const res = $("#res"); q = q.trim(); if (!res) return;
    if (!q) { res.innerHTML = ""; return; }
    const words = q.toLowerCase().split(/\s+/);
    const inName = notes.filter((n) => words.every((w) => n.path.toLowerCase().includes(w))).slice(0, 60);
    let html = `<h3>名前 <span class="dim">${inName.length}</span></h3><ul class="list">` + inName.map((n) => `<li>${noteLink(n.path)} <span class="dim small">${esc(folderOf(n.path))}</span></li>`).join("") + "</ul>";
    res.innerHTML = html + `<h3>本文</h3><div class="dim">さがしています…</div>`;
    const t = await allTexts();
    const hits = [];
    for (const [p, text] of Object.entries(t)) {
      const low = text.toLowerCase();
      if (!words.every((w) => low.includes(w))) continue;
      const i = low.indexOf(words[0]);
      const snip = MD.mask(text.slice(Math.max(0, i - 40), i + 80)).replace(/\s+/g, " ");
      hits.push({ p, snip, score: (title(p).toLowerCase().includes(words[0]) ? 2 : 0) + (p.startsWith("journal/") ? 0 : 1) });
    }
    hits.sort((a, b) => b.score - a.score || b.p.localeCompare(a.p, "ja"));
    if ($("#q") && $("#q").value.trim() !== q) return;
    const n = Object.keys(t).length;
    html += `<h3>本文 <span class="dim">${hits.length}</span></h3>` + hits.slice(0, 80).map((h) =>
      `<a class="hit" href="${noteHash(h.p)}"><b>${esc(title(h.p))}</b><span class="dim small">${esc(folderOf(h.p))}</span><span class="snip">${hl(esc(h.snip), words)}</span></a>`).join("") +
      (n < notes.length ? `<p class="small dim">読みこみ済みの ${n} / ${notes.length} 件から探しました。<a href="#/set">設定</a>の「本文をぜんぶ読みこむ」で、もれなく探せます。</p>` : "");
    res.innerHTML = html;
  }
  const hl = (s, words) => words.reduce((acc, w) => acc.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`), s);

  // ---------- 画面：設定 ----------
  async function viewSettings() {
    setNav("set");
    const t = await allTexts();
    const at = (await DB.get("kv", "index:" + src.kind) || {}).at;
    view.innerHTML = `<h1 class="ft">設定</h1>
      <div class="card"><h2>読み元</h2><p>${esc(src.label)}（ノート ${notes.length} 件）</p>
        <p class="dim small">目録を作った時刻：${at ? new Date(at).toLocaleString("ja-JP") : "-"}</p>
        <button id="reidx">目録を作り直す（新しいノートを反映）</button>
        <button id="change" class="ghost">読み元を変える</button></div>
      <div class="card"><h2>本文の読みこみ</h2><p>読みこみ済み：${Object.keys(t).length} / ${notes.length} 件</p>
        <p class="dim small">全部読みこむと、本文の検索と「このノートへのリンク」がもれなく出ます。電波のないところでも読めるようになります。</p>
        <button id="all">本文をぜんぶ読みこむ</button> <button id="clr" class="ghost">読みこんだ本文を消す</button></div>
      <div class="card"><h2>このアプリのこと</h2><p class="small">オブジュリアン ${window.APP_VERSION}。lore を読むだけのアプリで、ファイルを書きかえることはありません。パスワード・暗証番号・カード番号などは伏せて表示します。</p></div>`;
    $("#reidx").onclick = async () => { await loadIndex(true); status("目録を作り直したよ"); viewSettings(); };
    $("#change").onclick = () => { localStorage.removeItem("source"); viewSetup(); };
    $("#all").onclick = async () => { $("#all").disabled = true; await fetchAll(); status("全部読みこんだよ"); viewSettings(); };
    $("#clr").onclick = async () => { await DB.clear("notes"); texts = null; status("消したよ"); viewSettings(); };
  }

  // ---------- 道案内 ----------
  function setNav(k) { document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === k)); }
  async function route() {
    if (!src) return;
    const h = decodeURIComponent(location.hash.slice(1) || "/");
    try {
      if (h.startsWith("/n/")) await viewNote(h.slice(3));
      else if (h.startsWith("/f/")) viewFolder(h.slice(3));
      else if (h === "/f") viewFolder("");
      else if (h === "/set") await viewSettings();
      else if (h.startsWith("/s")) await viewSearch(h.slice(3));
      else if (h === "/j") viewJournal();
      else if (h === "/c") await viewCycle();
      else await viewHome();
    } catch (e) { view.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  window.addEventListener("hashchange", route);
  $("#topq").addEventListener("keydown", (e) => { if (e.key === "Enter") go("#/s/" + encodeURIComponent(e.target.value)); });

  async function start() {
    const k = localStorage.getItem("source");
    const s = { drive: Drive, local: Local, dev: Dev }[k];
    if (!s) return viewSetup();
    await s.init();
    if (!(await s.ready())) {
      // ドライブはログインし直し、PC のフォルダは許可し直しのボタンを出す
      view.innerHTML = `<section class="hero"><div class="gem">◆</div><h1>オブジュリアン</h1></section>
        <div class="card choose"><button id="again" class="big">${s.kind === "drive" ? "Google でログイン" : "lore フォルダをひらく"}<small>${esc(s.label)}から読みます</small></button>
        <button id="other" class="big ghost">ほかの読み元にする</button></div>`;
      $("#again").onclick = async () => { try { await s.login(s.kind === "drive" ? "" : undefined); start(); } catch (e) { status(e.message); } };
      $("#other").onclick = () => { localStorage.removeItem("source"); viewSetup(); };
      return;
    }
    src = s; texts = null;
    document.body.classList.add("ready");
    const at = await loadIndex(false);
    route();
    // 目録が古ければ、うしろで作り直す（30分）
    if (Date.now() - at > 30 * 60 * 1000) loadIndex(true).then(() => status("目録を新しくしたよ")).catch(() => {});
  }
  start().catch((e) => viewSetup(e.message));

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
})();
