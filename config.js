// オブジュリアンの設定
window.APP_VERSION = "v7（2026-12-11）";
// 書斎プレイヤーと同じ Google Cloud プロジェクト（nasos-shosai）の OAuth クライアント ID。
// 置き場所が https://sunameri9191-hash.github.io なら、追加の設定なしで使える
window.CLIENT_ID = "353261537596-9iuvv9soapdubbgingmc5fv9bqfu59tp.apps.googleusercontent.com";
// ドライブの上の lore フォルダ（同じ名前が複数あったら、親が LORE_PARENT のものを使う）
window.LORE_FOLDER = "lore";
window.LORE_PARENT = "obsidian";
window.VAULT = "lore"; // Obsidian の保管庫の名前（PC で「Obsidian でひらく」に使う）
// ホームの「ナソの基本情報」に出す節：[ノート, [見出し...]]
window.HOME_INFO = [
  ["devices", ["スマートフォン", "PC", "周辺機器", "ソフトウェア"]],
  ["devices", ["契約情報"]],
];
// ホームの「すぐひらく」
window.QUICK = ["ホーム", "体調MOC", "体調ログ", "MOC - projects", "よく買うもの", "home", "work", "pc-schedule"];
// ホームの「生理」に使うノート（無ければカードを出さない）
window.CYCLE_NOTE = "生理の記録";
// 生理ページのボタンで書くファイル（アプリが書けるのはこれだけ）
window.CYCLE_BTN_NOTE = "体調/生理ボタンの記録";
