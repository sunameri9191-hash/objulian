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
  let images = [];          // 画像（png / jpg など）
  let imgByPath = new Map(), imgByName = new Map();

  // ---------- 目録 ----------
  function setIndex(list) {
    images = list.filter((n) => n.img);
    imgByPath = new Map(images.map((n) => [n.path, n]));
    imgByName = new Map();
    for (const n of images) { const k = n.path.split("/").pop().toLowerCase(); if (!imgByName.has(k)) imgByName.set(k, n); }
    list = list.filter((n) => !n.img);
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
    if (!localStorage.getItem("idxImg")) force = true; // v7：画像も目録に入れるため1回作り直す
    if (cached && !force && !(src.kind === "drive" && !localStorage.getItem("loreRoot2"))) { setIndex(cached.list); return cached.at; }
    status("目録を読みこみ中…");
    const list = await src.index((n) => status(`目録を読みこみ中… ${n} 件`));
    await DB.set("kv", "index:" + src.kind, { at: Date.now(), list });
    setIndex(list); status("");
    localStorage.setItem("idxImg", "1");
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
  // ---------- 画像 ----------
  function findImg(name, from) {
    name = name.replace(/^\/+/, "");
    if (imgByPath.has(name)) return imgByPath.get(name);
    const dir = from ? folderOf(from) : "";
    if (dir && imgByPath.has(dir + "/" + name)) return imgByPath.get(dir + "/" + name);
    const short = name.split("/").pop().toLowerCase();
    if (name.includes("/")) { const h = images.find((n) => n.path.toLowerCase().endsWith("/" + name.toLowerCase())); if (h) return h; }
    return imgByName.get(short) || null;
  }
  const imgUrls = new Map();
  async function imgUrl(e) {
    if (imgUrls.has(e.path)) return imgUrls.get(e.path);
    const key = "img:" + src.kind + ":" + e.path;
    const c = await DB.get("notes", key);
    let blob = c && c.mtime === e.mtime ? c.blob : null;
    if (!blob) {
      try { blob = await src.blob(e); await DB.set("notes", key, { mtime: e.mtime, blob }); }
      catch (err) { if (c) blob = c.blob; else throw err; }
    }
    const u = URL.createObjectURL(blob); imgUrls.set(e.path, u); return u;
  }
  function hydrateImgs(root) {
    root.querySelectorAll("img.limg[data-img]").forEach(async (el) => {
      const e = imgByPath.get(el.dataset.img); if (!e) return;
      try { el.src = await imgUrl(e); } catch (err) { el.replaceWith(Object.assign(document.createElement("span"), { className: "embed", textContent: "🖼 " + title(e.path) + "（読みこめませんでした）" })); }
      el.onclick = () => el.classList.toggle("big");
    });
  }
  let curNote = "";

  const ctx = {
    resolve,
    embed(t) {
      const [name, size] = t.split("|");
      if (/\.(png|jpe?g|webp|gif|svg)$/i.test(name.trim())) {
        const e = findImg(name.trim(), curNote);
        if (!e) return '<span class="embed">🖼 ' + esc(name) + "（見つかりません）</span>";
        const w = /^\d+/.test(size || "") ? ` style="width:${parseInt(size, 10)}px"` : "";
        return `<img class="limg" data-img="${esc(e.path)}" alt="${esc(title(e.path))}"${w}>`;
      }
      return '<span class="embed">📎 ' + esc(name) + "</span>";
    },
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
      <p class="note">lore を読むアプリです。書くのは生理のボタンの記録1つだけで、ほかのノートは書きかえません。パスワードなどは伏せて表示します。</p>`;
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
      const c = cycleInfo(await getText(p), await btnText());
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
  // 生理の表を読む（始まった日の列がある表）
  const dt = (v) => { const m = (v || "").match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  function cycleRows(text) {
    const lines = MD.splitFront(text || "").body.split("\n"), rows = [];
    const hi = lines.findIndex((l) => /^\s*\|.*始ま.*\|/.test(l));
    if (hi < 0) return rows;
    const head = lines[hi].split("|").map((c) => c.trim());
    const col = (re) => head.findIndex((h) => re.test(h));
    const cS = col(/始ま/), cE = col(/終わ/), cA = col(/量|重さ/), cP = col(/おなか|腹/), cH = col(/頭/), cM = col(/メモ/);
    for (let k = hi + 2; k < lines.length && /^\s*\|/.test(lines[k]); k++) {
      const c = lines[k].split("|").map((x) => x.trim()); const s0 = dt(c[cS]);
      if (s0) rows.push({ start: s0, end: cE >= 0 ? dt(c[cE]) : null, amt: c[cA] || "", pain: c[cP] || "", head: c[cH] || "", memo: c[cM] || "" });
    }
    return rows;
  }
  // 生理の記録（＋ボタンの記録）から「いま何日目・次はいつごろ」を出す（めやす）
  function cycleInfo(text, btnText) {
    const body = MD.splitFront(text).body;
    const map = new Map();
    for (const r of cycleRows(text)) map.set(ymd(r.start), { ...r, inNote: true });
    for (const b of cycleRows(btnText)) {
      const k = ymd(b.start), r = map.get(k);
      if (!r) { map.set(k, { ...b, btn: true }); continue; }
      r.btn = true; for (const f of ["amt", "pain", "head", "memo"]) if (b[f]) r[f] = f === "memo" && r.memo && !r.memo.includes(b.memo) ? r.memo + "／" + b.memo : b[f];
    }
    const rows = [...map.values()];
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
    const c = cycleInfo(await getText(p), await btnText()) || { rows: [], none: true };
    if (c.none) { view.innerHTML = `<h1 class="ft">🌙 生理</h1>${recCard(null)}<p>まだ記録がありません。</p><a href="${noteHash(p)}">生理の記録をひらく →</a>`; wireRec(null, p); return; }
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
      ${recCard(c.rows[c.rows.length - 1])}
      <div class="card"><h2>ホルモンの流れ（めやす）</h2>${cycleChart(c)}
        <p class="small dim">グラフは教科書の「ふつうの形」を、ナソの周期（${c.len}日）に合わせてのばしたもの。ナソの体で測った値ではないよ。</p></div>
      <div class="stats"><div class="card"><div class="sv">${c.len}<small>日</small></div><div class="dim small">ふだんの周期</div></div>
        <div class="card"><div class="sv">${avg(c.gaps) ?? "-"}<small>日</small></div><div class="dim small">記録の平均（${c.gaps.length}回分）</div></div>
        <div class="card"><div class="sv">${c.plen}<small>日</small></div><div class="dim small">生理の長さ（だいたい）</div></div></div>
      <div class="card"><h2>記録</h2><ul class="plain cycl">${list}</ul>
        <p class="small dim">上のボタンで書いた分は lore の「生理ボタンの記録」に入るよ。ボスか白あんに言って足してもらってもOK。</p>
        <a class="more" href="${noteHash(p)}">生理の記録をひらく →</a></div>`;
    wire(view);
    wireRec(c.rows[c.rows.length - 1], p);
    window.scrollTo(0, 0);
  }
  // ---- 記録ボタン ----
  // ためし用サーバーは別のファイルに書く（スマホのアプリは自分で作ったファイルにしか書けないため、同じ名前を PC で作らない）
  const BTN = () => (window.CYCLE_BTN_NOTE || "体調/生理ボタンの記録") + (src.kind === "dev" ? "_ためし用" : "");
  async function btnText() { const b = resolve(BTN()); return b && b === BTN() ? getText(b).catch(() => "") : ""; }
  const CHOICES = [["amt", "量", ["少ない", "ふつう", "多い"]], ["pain", "おなか", ["なし", "少し", "痛い", "激痛"]], ["head", "頭", ["なし", "あり"]]];
  function recCard(last) {
    const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
    const t = ymd(today());
    let cur = "";
    if (last && daysBetween(last.start, today()) <= 14) {
      cur = `<div class="rcur"><div class="small"><b>${md(last.start)}にきた回</b>の重さ（いちばんしんどかった日で）</div>` +
        CHOICES.map(([k, label, opts]) => `<div class="rq"><span class="rl">${label}</span>${opts.map((o) => `<button class="rc ${last[k] === o ? "on" : ""}" data-k="${k}" data-v="${o}">${o}</button>`).join("")}</div>`).join("") +
        `<div class="rq"><input id="rmemo" type="text" placeholder="ひとことメモ（なくてもOK）" value="${esc(last.btn && !last.inNote ? last.memo : "")}"><button id="rmsave" class="ghost">メモを保存</button></div>
        ${last.btn && !last.inNote ? `<button id="rundo" class="ghost small">この回の記録を取り消す</button>` : ""}</div>`;
    }
    return `<div class="card rec"><h2>記録する</h2>
      <div class="rq"><input type="date" id="rd" value="${t}" max="${t}"><button id="came">🩸 生理がきた</button></div>
      ${cur}<p id="rmsg" class="small dim"></p></div>`;
  }
  function wireRec(last, notePath) {
    const msg = (t, bad) => { const el = $("#rmsg"); if (el) { el.textContent = t; el.classList.toggle("err", !!bad); } };
    // 書く前に、許可（ドライブ）を取る。ボタンを押した流れのまま窓を出すため、最初に呼ぶ
    const perm = () => {
      if (!src.canWrite) return Promise.reject(new Error("PC のフォルダで開いているときは記録できません。Googleドライブでひらいてね"));
      if (src.canWrite()) return Promise.resolve();
      return src.login("consent").then(() => { if (!src.canWrite()) throw new Error("書きこむ許可がもらえませんでした。Google の確認で、ファイルを作る許可にチェックしてね"); });
    };
    const save = async (fn, done) => {
      const p0 = perm();
      try {
        await p0; msg("保存中…");
        const near = byPath.get(notePath);
        const f = await src.loadFile(near, BTN());            // いちばん新しい中身を読み直してから書く
        const rows = cycleRows(f.text);
        const r = fn(rows); if (r === false) { msg(""); return; }
        const text = btnFile(rows);
        const res = await src.saveFile(f, text);
        let e = byPath.get(BTN());
        if (!e) { e = { path: BTN() }; notes.push(e); }
        e.id = res.id || e.id; e.mtime = res.mtime;
        setIndex(notes.concat(images));
        const ix = await DB.get("kv", "index:" + src.kind); await DB.set("kv", "index:" + src.kind, { at: ix ? ix.at : Date.now(), list: notes.concat(images) });
        await DB.set("notes", src.kind + ":" + BTN(), { mtime: e.mtime, text });
        if (texts) texts[BTN()] = text;
        status(done); await viewCycle();
      } catch (err) { msg(err.message, true); }
    };
    const findRow = (rows, d) => rows.find((r) => ymd(r.start) === ymd(d));
    $("#came").onclick = () => {
      const d = dt($("#rd").value); if (!d) return msg("日付をえらんでね", true);
      save((rows) => { if (findRow(rows, d)) { msg("その日はもう記録してあるよ"); return false; } rows.push({ start: d, amt: "", pain: "", head: "", memo: "" }); }, `${d.getMonth() + 1}/${d.getDate()} を記録したよ`);
    };
    if (!last) return;
    const upd = (k, v) => save((rows) => {
      let r = findRow(rows, last.start);
      if (!r) { r = { start: last.start, amt: "", pain: "", head: "", memo: "" }; rows.push(r); }
      r[k] = r[k] === v && k !== "memo" ? "" : v;   // もう一度押すと外れる
    }, "記録したよ");
    view.querySelectorAll(".rc").forEach((b) => (b.onclick = () => upd(b.dataset.k, b.dataset.v)));
    if ($("#rmsave")) $("#rmsave").onclick = () => upd("memo", $("#rmemo").value.replace(/[|\n]/g, " ").trim());
    if ($("#rundo")) $("#rundo").onclick = () => { if (confirm(`${last.start.getMonth() + 1}/${last.start.getDate()} の記録を取り消す？`)) save((rows) => { const i = rows.findIndex((r) => ymd(r.start) === ymd(last.start)); if (i >= 0) rows.splice(i, 1); }, "取り消したよ"); };
  }
  function btnFile(rows) {
    rows.sort((a, b) => a.start - b.start);
    const cell = (v) => String(v || "").replace(/[|\n]/g, " ");
    return `# 生理ボタンの記録

オブジュリアンの「🌙 生理」ページのボタンで書いた記録。アプリがこのファイルを書きかえるので、手で直すときは [[生理の記録]] のほうに書いてね（ボスがときどき [[生理の記録]] にまとめる）。

| 始まった日 | 量 | おなか | 頭 | メモ |
|---|---|---|---|---|
${rows.map((r) => `| ${ymd(r.start)} | ${cell(r.amt)} | ${cell(r.pain)} | ${cell(r.head)} | ${cell(r.memo)} |`).join("\n")}
`;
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
    curNote = real;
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
    hydrateImgs(view);
    window.scrollTo(0, 0);
    if (hlWords) {
      const w = hlWords; hlWords = null;
      const k = markInNote($(".md"), w);
      if (k) $(".nhead").insertAdjacentHTML("afterend", `<div class="jumpbar small">「${esc(w.join(" "))}」が ${k} か所 <button id="jnext" class="ghost">次へ ↓</button></div>`);
      let ji = 0; const js = [...document.querySelectorAll("mark.jump")];
      const jb = $("#jnext"); if (jb) jb.onclick = () => { ji = (ji + 1) % js.length; js.forEach((m) => m.classList.remove("cur")); js[ji].classList.add("cur"); js[ji].scrollIntoView({ block: "center" }); };
      if (js[0]) js[0].classList.add("cur");
    }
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
  // ---------- 画面：さがす（v8：前後の文・フォルダでしぼる・ノートの中で印） ----------
  // ひらがな/カタカナ、全角/半角英数、大文字/小文字を同じに見る（文字数は変えない）
  const norm = (s) => s.toLowerCase()
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0).toLowerCase())
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  function parseQ(q) {
    const inc = [], exc = [];
    for (const m of q.matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
      const neg = m[1] || m[3]; const w = norm(m[2] || m[4]);
      if (!w || w === "-") continue;
      (neg ? exc : inc).push(w);
    }
    return { inc, exc };
  }
  function markHtml(text, words) {
    const n = norm(text); const r = [];
    for (const w of words) { let i = 0; while ((i = n.indexOf(w, i)) >= 0) { r.push([i, i + w.length]); i += w.length; } }
    r.sort((x, y) => x[0] - y[0]);
    let out = "", at = 0;
    for (const [x, y] of r) { if (x < at) continue; out += esc(text.slice(at, x)) + "<mark>" + esc(text.slice(x, y)) + "</mark>"; at = y; }
    return out + esc(text.slice(at));
  }
  let hlWords = null;  // ノートを開いたときに印をつける言葉
  let lastHits = [], lastWords = [], folderPick = "";
  const qhist = () => JSON.parse(localStorage.getItem("qhist") || "[]");
  function saveQ(q) { const h = qhist().filter((x) => x !== q); h.unshift(q); localStorage.setItem("qhist", JSON.stringify(h.slice(0, 8))); }

  async function viewSearch(q) {
    setNav("search");
    view.innerHTML = `<h1 class="ft">さがす</h1><input id="q" type="search" placeholder="ノートの名前や本文の言葉" value="${esc(q)}" autocomplete="off">
      <p class="dim small qhelp">スペースで区切ると「全部ふくむ」。<code>"〜"</code>でひとかたまり、<code>-言葉</code>でその言葉をふくむノートを外す。ひらがなとカタカナは同じに見ます。</p><div id="res"></div>`;
    const input = $("#q"); input.focus();
    let timer;
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { history.replaceState(null, "", "#/s/" + encodeURIComponent(input.value)); folderPick = ""; run(input.value); }, 250); };
    run(q);
  }
  async function run(q) {
    const res = $("#res"); q = q.trim(); if (!res) return;
    if (!q) {
      const h = qhist();
      res.innerHTML = h.length ? `<h3>さいきん探した言葉</h3><div class="chips">${h.map((x) => `<a class="chip" href="#/s/${encodeURIComponent(x)}">${esc(x)}</a>`).join("")}</div>` : "";
      return;
    }
    const { inc, exc } = parseQ(q);
    if (!inc.length) { res.innerHTML = ""; return; }
    const inName = notes.filter((n) => { const t = norm(n.path); return inc.every((w) => t.includes(w)) && !exc.some((w) => t.includes(w)); }).slice(0, 40);
    const nameHtml = inName.length ? `<h3>名前 <span class="dim">${inName.length}</span></h3><ul class="list">` + inName.map((n) => `<li><a class="nl" data-q href="${noteHash(n.path)}"><span>${markHtml(title(n.path), inc)}</span></a> <span class="dim small">${esc(folderOf(n.path))}</span></li>`).join("") + "</ul>" : "";
    res.innerHTML = nameHtml + `<h3>本文</h3><div class="dim">さがしています…</div>`;
    const t = await allTexts();
    if (!$("#q") || $("#q").value.trim() !== q) return;
    const hits = [];
    for (const [p, text] of Object.entries(t)) {
      const low = norm(text);
      if (!inc.every((w) => low.includes(w)) || exc.some((w) => low.includes(w))) continue;
      const lines = text.split("\n"); const nl = low.split("\n");
      let head = "", count = 0; const found = []; const per = inc.map(() => 0);
      let fmEnd = -1; if (lines[0] && lines[0].trim() === "---") { for (let j = 1; j < lines.length; j++) if (lines[j].trim() === "---") { fmEnd = j; break; } }
      for (let i = 0; i < lines.length; i++) {
        if (/^#{1,6}\s/.test(lines[i])) head = lines[i].replace(/^#+\s*/, "");
        const k = inc.filter((w) => nl[i].includes(w)).length;
        if (!k) continue;
        inc.forEach((w, wi) => { let j = 0; while ((j = nl[i].indexOf(w, j)) >= 0) { count++; per[wi]++; j += w.length; } });
        if (i <= fmEnd) continue; // 先頭のプロパティ欄は前後の文に出さない
        let line = lines[i]; const at = inc.map((w) => nl[i].indexOf(w)).filter((x) => x >= 0).sort((x, y) => x - y)[0] || 0;
        const from = Math.max(0, at - 50);
        line = (from ? "…" : "") + line.slice(from, from + 140) + (line.length > from + 140 ? "…" : "");
        line = MD.mask(line.replace(/^\s*([-*+]|\d+\.|>|#+)\s+/, "").replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2").replace(/[*_`]/g, "")).trim();
        if (line) found.push({ line, head, k, i });
      }
      found.sort((x, y) => y.k - x.k || x.i - y.i);
      const nt = norm(title(p));
      // 名前に入っている言葉は大きく、本文はどの言葉もまんべんなく（よく出る言葉だけで上に来ないように）
      const score = inc.reduce((a, w, wi) => a + (nt.includes(w) ? 20 : 0) + Math.min(per[wi], 5), 0) + (p.startsWith("journal/") ? 0 : 2);
      hits.push({ p, score, count, snips: found.slice(0, 3).sort((x, y) => x.i - y.i) });
    }
    hits.sort((a, b) => b.score - a.score || b.p.localeCompare(a.p, "ja"));
    lastHits = hits; lastWords = inc;
    drawHits(nameHtml, Object.keys(t).length);
  }
  function drawHits(nameHtml, n) {
    const res = $("#res"); if (!res) return;
    const top = (p) => p.includes("/") ? p.split("/")[0] : "（いちばん上）";
    const fc = new Map(); for (const h of lastHits) fc.set(top(h.p), (fc.get(top(h.p)) || 0) + 1);
    const shown = folderPick ? lastHits.filter((h) => top(h.p) === folderPick) : lastHits;
    const chips = fc.size > 1 ? `<div class="chips fpick"><a class="chip ${folderPick ? "" : "on"}" data-f="">ぜんぶ ${lastHits.length}</a>` +
      [...fc].sort((a, b) => b[1] - a[1]).map(([f, c]) => `<a class="chip ${folderPick === f ? "on" : ""}" data-f="${esc(f)}">${esc(f)} ${c}</a>`).join("") + "</div>" : "";
    res.innerHTML = nameHtml + `<h3>本文 <span class="dim">${lastHits.length} ノート</span></h3>` + chips +
      shown.slice(0, 80).map((h) => `<a class="hit" data-q href="${noteHash(h.p)}"><b>${esc(title(h.p))}</b><span class="dim small">${esc(folderOf(h.p))}${h.count > 1 ? `・${h.count} か所` : ""}</span>` +
        h.snips.map((s) => `<span class="snip">${s.head ? `<span class="sh">${esc(s.head)}</span>` : ""}${markHtml(s.line, lastWords)}</span>`).join("") + "</a>").join("") +
      (shown.length > 80 ? `<p class="small dim">ほかに ${shown.length - 80} ノート。言葉を足すか、フォルダでしぼってね。</p>` : "") +
      (n < notes.length ? `<div class="card small">読みこみ済みの ${n} / ${notes.length} 件から探しました。<button id="loadall">本文をぜんぶ読みこんで探し直す</button></div>` : "");
    res.querySelectorAll("[data-f]").forEach((a) => a.onclick = () => { folderPick = a.dataset.f; drawHits(nameHtml, n); });
    res.querySelectorAll("[data-q]").forEach((a) => a.addEventListener("click", () => { hlWords = lastWords.length ? lastWords : parseQ($("#q").value).inc; saveQ($("#q").value.trim()); }));
    const la = $("#loadall"); if (la) la.onclick = async () => { la.disabled = true; await fetchAll(); run($("#q").value); };
  }
  // ノートの中で、探した言葉に印をつけて最初の場所へ
  function markInNote(root, words) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    let first = null;
    for (const node of nodes) {
      if (node.parentElement.closest("script,style,mark")) continue;
      const n = norm(node.data); if (!words.some((w) => n.includes(w))) continue;
      const span = document.createElement("span"); span.innerHTML = markHtml(node.data, words);
      node.replaceWith(...span.childNodes);
    }
    root.querySelectorAll("mark").forEach((m) => { m.classList.add("jump"); const d = m.closest("details"); if (d) d.open = true; if (!first) first = m; });
    if (first) setTimeout(() => first.scrollIntoView({ block: "center" }), 50);
    return root.querySelectorAll("mark.jump").length;
  }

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
      <div class="card"><h2>このアプリのこと</h2><p class="small">オブジュリアン ${window.APP_VERSION}。lore を読むアプリで、書くのは「🌙 生理」のボタンで作る「生理ボタンの記録」1つだけです（ほかのノートは書きかえません）。パスワード・暗証番号・カード番号などは伏せて表示します。</p></div>`;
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
