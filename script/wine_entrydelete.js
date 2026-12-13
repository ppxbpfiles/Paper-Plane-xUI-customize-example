//!*script
// entrydelete_wine.js
// 【Wine + QuickJS専用】Windows では entrydelete.js を使う
//   確認後、Linuxのごみ箱(gio trash / trash-put)へ移動する
//   ・完全削除はしない。ごみ箱へ移動できないエントリは、そのまま残る
//   ・処理結果を PPx に表示する
//   ・"." と ".." は対象にしない
//   ・Windowsパスから Unixパスへの変換は、JS側でドライブ文字を winepath.exe で解決して行う

if (typeof PPx.emuole !== "undefined") PPx.emuole = 1;
var fso = PPx.CreateObject("Scripting.FileSystemObject");

var targets = [];
var dir = ""; // ListFile ではエントリ名がフルパスなので空のまま
if (PPx.DirectoryType != 4) {
    var cur = PPx.Extract('%1');
    if (/^(shell:|#\d*:)/i.test(cur)) cur = "-" + cur;
    dir = PPx.Extract('%*name(DC,"' + cur + '")').replace(/\\$/, "") + "\\";
}
for (var en = PPx.Entry; !en.atEnd(); en.moveNext()) {
    // "." と ".." は削除対象にしない(親ディレクトリの削除を防ぐ)
    if (/(^|[\\\/])\.\.?$/.test(en.Name)) continue;
    targets.push(dir + en.Name);
}

if (targets.length === 0) {
    PPx.Quit();
}

// 削除確認ダイアログ
var confirmMsg = targets.length === 1
    ? '「' + targets[0] + '」をごみ箱へ移動しますか？'
    : targets.length + ' 個のエントリをごみ箱へ移動しますか？';
// % は PPx のマクロ文字、" は引数の区切りなので二重にする
confirmMsg = confirmMsg.replace(/%/g, '%%').replace(/"/g, '""');
var res = PPx.Extract('%*choice(-title:"ごみ箱へ移動" -type:yn -text:"' + confirmMsg + '")');
if (res !== "1") {
    PPx.Quit();
}

var tempDir = PPx.Extract("%'temp'").replace(/\\+$/, "");
var listPath = tempDir + "\\ppx_del.txt"; // sh と同じ場所・同じ基本名にする
var shPath = tempDir + "\\ppx_del.sh";
var failPath = tempDir + "\\ppx_del_fail.txt";
var donePath = tempDir + "\\ppx_del_done.txt";

// 前回の結果が残っていると誤判定するため、一覧を書き出す前に除去
if (fso.FileExists(donePath)) fso.DeleteFile(donePath, true);
if (fso.FileExists(failPath)) fso.DeleteFile(failPath, true);

function esc(s) {
    return String(s).replace(/%/g, "%%");
}

// Windows パスを winepath.exe -u で Unix パスに変換 (同期取得)
// %*run は stderr も混ざるため、Wine の fixme ログ等を除いて "/" 始まりの行を取得する
function toUnixPath(winPath) {
    var raw = PPx.Extract('%*run(-noppb -hide -nostartmsg -io:utf8 winepath.exe -u "' + esc(winPath) + '")')
        .replace(/^\uFEFF/, "");
    var lines = raw.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
        if (lines[i].charAt(0) === "/") return lines[i];
    }
    return /^[Zz]:\\/.test(winPath) ? "/" + winPath.slice(3).replace(/\\/g, "/") : "";
}

// ドライブ文字のルートだけを winepath.exe で変換してキャッシュし、残りは文字列置換で変換する
// (ASCII のドライブ文字のみ渡すため文字化けせず、大量選択時も高速)
var driveRootCache = {};
function winToUnix(winPath) {
    var m = /^([A-Za-z]):[\\\/](.*)$/.exec(winPath);
    if (m) {
        var drv = m[1].toLowerCase();
        if (!(drv in driveRootCache)) {
            driveRootCache[drv] = toUnixPath(drv + ":/").replace(/\/+$/, "");
        }
        var root = driveRootCache[drv];
        if (root || drv === "z") {
            return root + "/" + m[2].replace(/\\/g, "/");
        }
    }
    return toUnixPath(winPath);
}

var unixTargets = [];
var preFailed = [];
var validCount = 0;
for (var t = 0; t < targets.length; t++) {
    var u = winToUnix(targets[t]);
    if (u) {
        unixTargets.push(u);
        validCount++;
    } else {
        unixTargets.push("");
        preFailed.push(targets[t] + " [Unix パスへの変換に失敗]");
    }
}

if (validCount === 0) {
    PPx.Echo("ごみ箱へ移動できなかったエントリ (" + preFailed.length + "):\n" + preFailed.join("\n"));
    PPx.Quit();
}

// 対象パス一覧(Unixパス)を UTF-8 で書き出す。BOM と CR は sh 側で除く
var st = PPx.CreateObject("ADODB.Stream");
st.Type = 2; // adTypeText
st.CharSet = "utf-8";
st.Open();
st.WriteText(unixTargets.join("\n") + "\n");
st.SaveToFile(listPath, 2);
st.Close();

// 実行用シェルスクリプトを作成
var shContent = [
    '#!/bin/sh',
    'PATH="$PATH:/usr/local/bin:/usr/bin:/bin"; export PATH',
    '[ -n "$HOME" ] || HOME=$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6); export HOME',
    'LIST="${0%.sh}.txt"',
    'FAIL="${0%.sh}_fail.txt"',
    'DONE="${0%.sh}_done.txt"',
    'INPUT="${0%.sh}_input.txt"',
    'i=0',
    ': > "$FAIL"',
    '# CR と先頭の BOM を除き、1行ずつごみ箱へ移動する',
    'tr -d "\\r" < "$LIST" | LC_ALL=C sed "1s/^\\xEF\\xBB\\xBF//" > "$INPUT"',
    'while IFS= read -r f || [ -n "$f" ]; do',
    '  i=$((i + 1))',
    '  [ -n "$f" ] || continue',
    '  # ごみ箱へ移動する。失敗しても完全削除はしない',
    '  if ! err=$(gio trash "$f" 2>&1); then',
    '    if ! (command -v trash-put >/dev/null 2>&1 && trash-put "$f" 2>/dev/null); then',
    '      err=$(printf "%s" "$err" | tr "\\r\\n" " ")',
    '      printf "%s\\t%s\\n" "$i" "$err" >> "$FAIL"',
    '    fi',
    '  fi',
    'done < "$INPUT"',
    '# 一覧の削除は、呼び出し元への完了通知を兼ねる',
    'rm -f "$LIST" "$INPUT"',
    ': > "$DONE"',
    'rm -f "$0"'
].join('\n') + '\n';

// 組み込み ADODB.Stream は BOM なしで UTF-8 を書き出す
var shSt = PPx.CreateObject("ADODB.Stream");
shSt.Type = 2;
shSt.CharSet = "utf-8";
shSt.Open();
shSt.WriteText(shContent);
shSt.SaveToFile(shPath, 2);
shSt.Close();

// PPb (コンソール窓) を使わずに非表示で sh を実行する
// Wine の start /unix は引用符を剥がさず渡すため unixSh は囲まない
var unixSh = toUnixPath(shPath);
if (!unixSh) {
    PPx.Echo("Unix パスの変換に失敗しました: " + shPath);
    PPx.Quit();
}
PPx.Execute('*run -noppb -hide -nostartmsg start.exe /b /unix /bin/sh ' + esc(unixSh));

// sh の完了通知を待つ(最大約30秒)
for (var i = 0; i < 300 && !fso.FileExists(donePath); i++) {
    PPx.Sleep(100);
}
var resultMessage;
if (!fso.FileExists(donePath)) {
    resultMessage = "ごみ箱への移動が完了したか確認できません。対象が残っている可能性があります: " + listPath;
} else {
    fso.DeleteFile(donePath, true);
    var failedTargets = preFailed.slice(0);
    if (fso.FileExists(failPath)) {
        var failSt = PPx.CreateObject("ADODB.Stream");
        failSt.Type = 2;
        failSt.CharSet = "utf-8";
        failSt.Open();
        failSt.LoadFromFile(failPath);
        var failText = failSt.ReadText(-1) || "";
        failSt.Close();
        fso.DeleteFile(failPath, true);
        var failed = failText.replace(/\r/g, "").split("\n");
        for (var j = 0; j < failed.length; j++) {
            var line = failed[j];
            if (!line) continue;
            var tab = line.indexOf("\t");
            var n = parseInt(tab >= 0 ? line.slice(0, tab) : line, 10);
            var reason = tab >= 0 ? line.slice(tab + 1) : "";
            if (!isNaN(n) && n >= 1 && n <= targets.length) {
                failedTargets.push(targets[n - 1] + (reason ? " [" + reason + "]" : ""));
            }
        }
    }
    resultMessage = failedTargets.length
        ? "ごみ箱へ移動できなかったエントリ (" + failedTargets.length + "):\n" + failedTargets.join("\n")
        : "選択したエントリをごみ箱へ移動しました。";
}
// 画面更新
PPx.Execute('%K"@F5"');
PPx.Echo(resultMessage);
