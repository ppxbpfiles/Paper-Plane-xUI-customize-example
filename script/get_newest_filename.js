//!*script
// ファイル名: get_newest_filename.js
// 概要: PPxで現在開いているディレクトリにある、最後に変更またはアクセスしたファイル名を返す。
// 第一引数: "Modify"（最終更新ファイル）または "Access"（最終アクセスファイル）
//
// 使用例:
// KC_main = {
// 8    ,%J %*script("%0script\get_newest_filename.js" Modify)
// 9    ,%J %*script("%0script\get_newest_filename.js" Access)
// }

// 引数がなければ終了
if (!PPx.Arguments || PPx.Arguments.length < 1) {
  PPx.Echo("引数が正しくありません");
  PPx.Quit();
}

var newestType = PPx.Argument(0);
if (newestType !== "Modify" && newestType !== "Access") {
  PPx.Echo('引数は "Modify" または "Access" で指定してください');
  PPx.Quit();
}

var newestFile = "";
var newestTime = null;

// 各エントリを走査
var count = PPx.Entry.Count;
for (var i = 0; i < count; i++) {
  // ディレクトリ（Attributes & 16）を除外
  var entry = PPx.Entry.Item(i);
  if (!(entry.Attributes & 16)) {
    var rawDate = (newestType === "Modify") ? entry.DateLastModified : entry.DateLastAccessed;
    var time = new Date(rawDate).getTime();
    // より新しい日付なら記録
    if (newestTime === null || (!isNaN(time) && time > newestTime)) {
      newestFile = entry.Name;
      newestTime = time;
    }
  }
}

PPx.result = newestFile;
