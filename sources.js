// オブジュリアン：lore の md をどこから読むか（Googleドライブ／PC のフォルダ／ためし用）
(function () {
  const SKIP_DIR = (name) => name.startsWith(".") || name === "ゴミ箱行きフォルダ" || name === "node_modules";
  const IS_NOTE = (name) => /\.md$/i.test(name);
  const IS_IMG = (name) => /\.(png|jpe?g|webp|gif|svg)$/i.test(name);

  // ---------- 小さな保管庫（IndexedDB） ----------
  const DB = {
    db: null,
    open() {
      if (this.db) return Promise.resolve(this.db);
      return new Promise((ok, ng) => {
        const r = indexedDB.open("objulian", 1);
        r.onupgradeneeded = () => { r.result.createObjectStore("notes"); r.result.createObjectStore("kv"); };
        r.onsuccess = () => ok((this.db = r.result));
        r.onerror = () => ng(r.error);
      });
    },
    async op(store, mode, fn) {
      const db = await this.open();
      return new Promise((ok, ng) => {
        const tx = db.transaction(store, mode); const req = fn(tx.objectStore(store));
        tx.oncomplete = () => ok(req && req.result); tx.onerror = () => ng(tx.error);
      });
    },
    get(store, k) { return this.op(store, "readonly", (s) => s.get(k)); },
    set(store, k, v) { return this.op(store, "readwrite", (s) => s.put(v, k)); },
    del(store, k) { return this.op(store, "readwrite", (s) => s.delete(k)); },
    clear(store) { return this.op(store, "readwrite", (s) => s.clear()); },
    async all(store) {
      const db = await this.open();
      return new Promise((ok) => {
        const out = {}; const c = db.transaction(store).objectStore(store).openCursor();
        c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } else ok(out); };
      });
    },
  };

  // ---------- Googleドライブ ----------
  const Drive = {
    kind: "drive", label: "Googleドライブ", token: null, tokenClient: null, waiters: [],
    init() {
      if (this.tokenClient) return Promise.resolve();
      if (this._init) return this._init;
      const t = localStorage.getItem("dtoken"), exp = +localStorage.getItem("dtokenExp") || 0;
      if (t && Date.now() < exp) this.token = t;
      return (this._init = new Promise((ok) => {
        const go = () => {
          this.tokenClient = google.accounts.oauth2.initTokenClient({
            client_id: window.CLIENT_ID, // 読むのは lore 全体、書けるのはこのアプリが作ったファイルだけ（drive.file）
            scope: "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
            callback: (r) => {
              if (r.access_token) {
                this.token = r.access_token;
                localStorage.setItem("dtoken", r.access_token);
                localStorage.setItem("dtokenExp", Date.now() + (r.expires_in - 120) * 1000);
                localStorage.setItem("dscope", r.scope || "");
              }
              const w = this.waiters; this.waiters = []; w.forEach((f) => f(r));
            },
            // ログインの窓が閉じられた・ひらけなかったとき
            error_callback: (e) => { const w = this.waiters; this.waiters = []; w.forEach((f) => f({ error: e && e.type === "popup_failed_to_open" ? "ログインの窓がひらけませんでした。もう一度押してね" : "ログインが中断されました。もう一度押してね" })); },
          });
          ok();
        };
        if (window.google && google.accounts) go();
        else { const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.onload = go; s.onerror = () => { this._init = null; ok(); }; document.head.appendChild(s); }
      }));
    },
    ready() { return !!this.token; },
    login(prompt = "consent") {
      return new Promise((ok, ng) => {
        this.waiters.push((r) => (r.access_token ? ok() : ng(new Error(r.error || "ログインできませんでした"))));
        this.tokenClient.requestAccessToken({ prompt });
      });
    },
    async api(path, params = {}, raw = false, retry = true) {
      const u = new URL("https://www.googleapis.com/drive/v3/" + path);
      Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
      const r = await fetch(u, { headers: { Authorization: "Bearer " + this.token } });
      if ((r.status === 401 || r.status === 403) && retry) {
        localStorage.removeItem("dtoken"); this.token = null;
        await this.login(""); return this.api(path, params, raw, false);
      }
      if (!r.ok) throw new Error("ドライブ " + r.status);
      return raw ? r.text() : r.json();
    },
    async listAll(q) {
      let out = [], page = "";
      do {
        const p = { q, fields: "nextPageToken,files(id,name,mimeType,parents,modifiedTime)", pageSize: 1000, spaces: "drive" };
        if (page) p.pageToken = page;
        const r = await this.api("files", p); out = out.concat(r.files || []); page = r.nextPageToken;
      } while (page);
      return out;
    },
    async findRoot() {
      let id = localStorage.getItem("loreRoot2");
      if (id) return id;
      const cands = await this.listAll(`name = '${window.LORE_FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
      if (!cands.length) throw new Error(`ドライブに「${window.LORE_FOLDER}」フォルダが見つかりません`);
      // 同じ名前のフォルダがいくつかあるときは、目印のノート（devices.md）が入っているものを選ぶ
      let pick = null;
      if (cands.length > 1) {
        for (const c of cands) {
          const hit = await this.listAll(`'${c.id}' in parents and name = '${window.LORE_MARK || "devices.md"}' and trashed = false`);
          if (hit.length) { pick = c; break; }
        }
        if (!pick) for (const c of cands) {
          const par = c.parents && (await this.api("files/" + c.parents[0], { fields: "name" }));
          if (par && par.name === window.LORE_PARENT) { pick = c; break; }
        }
      }
      pick = pick || cands[0];
      // 前に別のフォルダを読んでいたら、とっておいた中身を消してから
      if (localStorage.getItem("loreFolderId") !== pick.id) { await DB.clear("notes"); await DB.del("kv", "index:drive"); }
      localStorage.removeItem("loreFolderId");
      localStorage.setItem("loreRoot2", pick.id);
      return pick.id;
    },
    // 目録：[{path, id, mtime}]
    async index(progress) {
      const root = await this.findRoot();
      const out = []; let level = [{ id: root, path: "" }];
      while (level.length) {
        const next = [];
        for (let k = 0; k < level.length; k += 25) {
          const group = level.slice(k, k + 25);
          const byId = Object.fromEntries(group.map((g) => [g.id, g.path]));
          const q = "(" + group.map((g) => `'${g.id}' in parents`).join(" or ") + ") and trashed = false";
          for (const f of await this.listAll(q)) {
            const base = byId[f.parents.find((p) => p in byId)];
            const path = (base ? base + "/" : "") + f.name;
            if (f.mimeType === "application/vnd.google-apps.folder") { if (!SKIP_DIR(f.name)) next.push({ id: f.id, path }); }
            else if (IS_NOTE(f.name)) out.push({ path: path.replace(/\.md$/i, ""), id: f.id, mtime: f.modifiedTime });
            else if (IS_IMG(f.name)) out.push({ path, id: f.id, mtime: f.modifiedTime, img: true });
          }
          progress && progress(out.length);
        }
        level = next;
      }
      return out;
    },
    read(entry) { return this.api("files/" + entry.id, { alt: "media" }, true); },
    async blob(entry) {
      const go = () => fetch("https://www.googleapis.com/drive/v3/files/" + entry.id + "?alt=media", { headers: { Authorization: "Bearer " + this.token } });
      let r = await go();
      if (r.status === 401) { localStorage.removeItem("dtoken"); this.token = null; await this.login(""); r = await go(); }
      if (!r.ok) throw new Error("画像 " + r.status);
      return r.blob();
    },
    // ---- 書く（生理ボタンの記録だけ） ----
    canWrite() { return (localStorage.getItem("dscope") || "").includes("drive.file"); },
    async loadFile(near, path) {
      const par = (await this.api("files/" + near.id, { fields: "parents" })).parents[0];
      const name = path.split("/").pop() + ".md";
      const hit = await this.listAll(`'${par}' in parents and name = '${name}' and trashed = false`);
      if (!hit.length) return { par, name, id: null, text: "" };
      return { par, name, id: hit[0].id, text: await this.api("files/" + hit[0].id, { alt: "media" }, true) };
    },
    async saveFile(f, text) {
      const h = { Authorization: "Bearer " + this.token }; let r;
      if (f.id) r = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${f.id}?uploadType=media&fields=id,modifiedTime`, { method: "PATCH", headers: { ...h, "Content-Type": "text/markdown; charset=UTF-8" }, body: text });
      else {
        const b = "objulian" + Date.now(), meta = JSON.stringify({ name: f.name, parents: [f.par], mimeType: "text/markdown" });
        const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${text}\r\n--${b}--`;
        r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime", { method: "POST", headers: { ...h, "Content-Type": "multipart/related; boundary=" + b }, body });
      }
      if ((r.status === 403 || r.status === 404) && f.id) throw new Error("「生理ボタンの記録」がアプリの作ったファイルではないので書けません。ボスに言ってね");
      if (r.status === 401 || r.status === 403) { localStorage.removeItem("dscope"); throw new Error("書きこむ許可がありません。もう一度押すと Google の確認が出ます"); }
      if (!r.ok) throw new Error("ドライブに書けませんでした（" + r.status + "）");
      const j = await r.json(); return { id: j.id, mtime: j.modifiedTime };
    },
  };

  // ---------- PC のフォルダ（Chrome / Edge） ----------
  const Local = {
    kind: "local", label: "PC のフォルダ", handle: null,
    supported: () => "showDirectoryPicker" in window,
    async init() { this.handle = (await DB.get("kv", "dirHandle")) || null; },
    async ready() { return !!this.handle && (await this.handle.queryPermission({ mode: "read" })) === "granted"; },
    async login() {
      if (this.handle && (await this.handle.requestPermission({ mode: "read" })) === "granted") return;
      this.handle = await window.showDirectoryPicker({ id: "lore", mode: "read" });
      await DB.set("kv", "dirHandle", this.handle);
    },
    async index(progress) {
      const out = [];
      const walk = async (dir, path) => {
        for await (const [name, h] of dir.entries()) {
          const p = path ? path + "/" + name : name;
          if (h.kind === "directory") { if (!SKIP_DIR(name)) await walk(h, p); }
          else if (IS_NOTE(name)) {
            const f = await h.getFile();
            out.push({ path: p.replace(/\.md$/i, ""), mtime: new Date(f.lastModified).toISOString() });
            if (out.length % 50 === 0) progress && progress(out.length);
          } else if (IS_IMG(name)) out.push({ path: p, mtime: new Date((await h.getFile()).lastModified).toISOString(), img: true });
        }
      };
      await walk(this.handle, "");
      return out;
    },
    async read(entry) {
      let h = this.handle; const parts = (entry.path + ".md").split("/");
      for (const p of parts.slice(0, -1)) h = await h.getDirectoryHandle(p);
      return (await (await h.getFileHandle(parts[parts.length - 1])).getFile()).text();
    },
    async blob(entry) {
      let h = this.handle; const parts = entry.path.split("/");
      for (const p of parts.slice(0, -1)) h = await h.getDirectoryHandle(p);
      return (await h.getFileHandle(parts[parts.length - 1])).getFile();
    },
  };

  // ---------- ためし用（PC の中だけで動く dev_server.py） ----------
  const Dev = {
    kind: "dev", label: "ためし用サーバー",
    supported: () => /^(localhost|127\.0\.0\.1)$/.test(location.hostname),
    async init() {}, async ready() { return true; }, async login() {},
    async index() { return (await fetch("/__lore_index")).json(); },
    async read(entry) { return (await fetch("/__lore/" + entry.path.split("/").map(encodeURIComponent).join("/") + ".md")).text(); },
    async blob(entry) { const r = await fetch("/__lore/" + entry.path.split("/").map(encodeURIComponent).join("/")); if (!r.ok) throw new Error("画像 " + r.status); return r.blob(); },
    canWrite() { return true; },
    async loadFile(near, path) {
      const r = await fetch("/__lore/" + path.split("/").map(encodeURIComponent).join("/") + ".md");
      return { path, id: r.ok ? path : null, text: r.ok ? await r.text() : "" };
    },
    async saveFile(f, text) {
      const r = await fetch("/__lore_write?path=" + encodeURIComponent(f.path + ".md"), { method: "POST", body: text });
      if (!r.ok) throw new Error("書けませんでした（" + r.status + "）");
      return { id: f.path, mtime: new Date().toISOString() };
    },
  };

  window.Sources = { Drive, Local, Dev, DB };
})();
