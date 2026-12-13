//!*script
// ============================================================================
// スクリプト名  : auxbookmark_to_complist.js
//
// 目的
//
// 本スクリプトは、auxbookmark.exe dump の出力(TSV)を PPx の
// 一行編集に渡すため、補完リストをスクリプトで加工し、タイトル・
// ブラウザ情報を行頭コメントに分離する。
//
// 【全体の流れ】
//   1. 第1引数(PPx.Argument(0))で指定された入力ファイル(TSV、1行1件)を読む
//      (列構成: タイトル\tURL\tブラウザ名\tフォルダパス)
//   2. 各行を「;<タイトル [ブラウザ/フォルダ]>; URL」の形式(行頭コメント)に
//      変換し、一時ファイル(%'temp'%\bkcomplist.txt)に書き直す
//      → こうすることで、PPx上で補完候補を選ぶ際にタイトル等がコメントとして
//        見えつつ、実際に入力されるのは「URL」になる
//
// 【前提条件】
//   ・第1引数には auxbookmark.exe dump の出力を保存したTSVファイルのパスを渡す
//   ・入出力ともにUTF-8として扱う(ADODB.Streamを使用)
//   ・WSH (PPXSCR) / QuickJS (ppxqjs、Windows・Wine) 両対応
// ============================================================================

// QuickJS では組み込み FSO / ADODB.Stream を使用 (Wine 等でも OLE 不要で動作)
if (typeof PPx.emuole !== "undefined") PPx.emuole = 1;

var fso = PPx.CreateObject("Scripting.FileSystemObject");

// 引数チェック (WSH / QuickJS 両対応)
var argCount = (typeof PPx.Arguments.Count !== "undefined") ? PPx.Arguments.Count : PPx.Arguments.length;
var tsvfile = argCount > 0 ? String(PPx.Argument(0)) : "";
if (!tsvfile) {
    PPx.Echo("引数エラー: 入力ファイルのパスを第1引数で指定してください");
    PPx.Quit(-1);
}

// 入力ファイル存在チェック
if (!fso.FileExists(tsvfile)) {
    PPx.Echo("入力ファイルが見つかりません: " + tsvfile);
    PPx.Quit(-1);
}

var tempDir = PPx.Extract("%'temp'%").replace(/\\+$/, "");
var listfile = tempDir + "\\bkcomplist.txt";

// 入力ファイルをUTF-8で読み込む
// ※ QuickJS の組み込み ADODB.Stream は CharSet (S大文字) のみ受付、
//    空ファイル時は null を返し、先頭の UTF-8 BOM を除去しないため対策する
var inStream = PPx.CreateObject("ADODB.Stream");
inStream.Type    = 2; // adTypeText
inStream.CharSet = "utf-8";
inStream.Open();
inStream.LoadFromFile(tsvfile);
var text = inStream.ReadText(-1) || "";
inStream.Close();

// 先頭の UTF-8 BOM が残っている場合は除去
if (text.length > 0 && text.charCodeAt(0) === 0xFEFF) {
    text = text.substring(1);
}

// 各行を行頭コメント形式に変換する
var lines = text.split(/\r\n|\n|\r/);
var out   = [];
for (var i = 0; i < lines.length; i++) {
    var cols = lines[i].split("\t");
    if (cols.length < 2 || cols[0] === "") continue;
    var title   = cols[0];
    var url     = cols[1];
    var browser = cols.length >= 3 ? cols[2] : "";
    var path    = cols.length >= 4 ? cols[3] : "";
    out.push(";<" + title + " [" + browser + "/" + path + "]>; " + url);
}

// UTF-8で書き出す (WSH: BOM付き、QuickJS emuole: BOMなし。呼び出し側の ::utf8 で両対応)
var outStream = PPx.CreateObject("ADODB.Stream");
outStream.Type    = 2;
outStream.CharSet = "utf-8";
outStream.Open();
outStream.WriteText(out.length > 0 ? out.join("\r\n") + "\r\n" : "");
outStream.SaveToFile(listfile, 2); // 2 = adSaveCreateOverWrite
outStream.Close();
