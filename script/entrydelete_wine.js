//!*script
// entrydelete_wine.js
// 【Wine + QuickJS専用】Windows では entrydelete.js を使う
//   確認後、Linuxのごみ箱(gio trash / trash-put)へ移動する
//   ・完全削除はしない。ごみ箱へ移動できないエントリは、そのまま残る
//   ・処理結果を PPx に表示する
//   ・"." と ".." は対象にしない
//   ・Windowsパスから Unixパスへの変換は、実行する sh の中で winepath を使って行う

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

var tempDir = PPx.Extract("%'temp'");
var listPath = tempDir + "\\ppx_del.txt"; // sh と同じ場所・同じ基本名にする
var shPath = tempDir + "\\ppx_del.sh";
var failPath = tempDir + "\\ppx_del_fail.txt";
var donePath = tempDir + "\\ppx_del_done.txt";

// 前回の結果が残っていると誤判定するため、一覧を書き出す前に除去
if (fso.FileExists(donePath)) fso.DeleteFile(donePath, true);
if (fso.FileExists(failPath)) fso.DeleteFile(failPath, true);

// 対象パス一覧(Windowsパス)を UTF-8 で書き出す。BOM と CR は sh 側で除く
var st = PPx.CreateObject("ADODB.Stream");
st.Type = 2; // adTypeText
st.CharSet = "utf-8";
st.Open();
st.WriteText(targets.join("\r\n") + "\r\n");
st.SaveToFile(listPath, 2);
st.Close();

// 実行用シェルスクリプトを作成
var shContent = [
    '#!/bin/sh',
    'LIST="${0%.sh}.txt"',
    'FAIL="${0%.sh}_fail.txt"',
    'DONE="${0%.sh}_done.txt"',
    'INPUT="${0%.sh}_input.txt"',
    'i=0',
    ': > "$FAIL"',
    '# CR と先頭の BOM を除き、1行ずつ Unix パスに変換する',
    'tr -d "\\r" < "$LIST" | LC_ALL=C sed "1s/^\\xEF\\xBB\\xBF//" > "$INPUT"',
    'while IFS= read -r w || [ -n "$w" ]; do',
    '  [ -n "$w" ] || continue',
    '  i=$((i + 1))',
    '  # </dev/null は winepath に一覧の残りを読ませないため',
    '  f=$(winepath -u "$w" </dev/null)',
    '  if [ -z "$f" ]; then printf "%s\\n" "$i" >> "$FAIL"; continue; fi',
    '  # ごみ箱へ移動する。失敗しても完全削除はしない',
    '  gio trash "$f" 2>/dev/null || trash-put "$f" 2>/dev/null || printf "%s\\n" "$i" >> "$FAIL"',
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

// sh の Unix パスを winepath で求めて実行する
// PPx では % がマクロ文字なので、cmd に %a を渡すには %%a と書く
// Wine の start /unix は引用符を剥がさず渡すため %%a は囲まない
var cmd = '*run -min -wait cmd.exe /c "' +
    'for /f "delims=" %%a in (\'winepath -u "' + shPath.replace(/%/g, '%%') + '"\') do start /unix /bin/sh %%a' +
    '"';

PPx.Execute(cmd);

// -wait は sh の終了を待たないので、完了通知を待つ(最大約30秒)
for (var i = 0; i < 300 && !fso.FileExists(donePath); i++) {
    PPx.Sleep(100);
}
var resultMessage;
if (!fso.FileExists(donePath)) {
    resultMessage = "ごみ箱への移動が完了したか確認できません。対象が残っている可能性があります: " + listPath;
} else {
    fso.DeleteFile(donePath, true);
    var failedTargets = [];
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
            var n = parseInt(failed[j], 10);
            if (!isNaN(n) && n >= 1 && n <= targets.length) failedTargets.push(targets[n - 1]);
        }
    }
    resultMessage = failedTargets.length
        ? "ごみ箱へ移動できなかったエントリ (" + failedTargets.length + "):\n" + failedTargets.join("\n")
        : "選択したエントリをごみ箱へ移動しました。";
}
// 画面更新
PPx.Execute('%K"@F5"');
PPx.Echo(resultMessage);
