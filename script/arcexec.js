//!*script
// =============================================================================
// arcexec.js - WinRAR風 書庫内ファイルの全展開実行（QuickJS / WSH 両対応）
//
// [挙動]
//   1. 通常フォルダ上で実行した場合は、そのまま標準実行（%K"@Z"）を行う。
//   2. 書庫内（サブフォルダ含む）で実行した場合は、まず %TEMP% 配下で
//      一定時間（既定 60 分）以上経過した古い作業フォルダ（Rar$EXppx.*）を掃除する。
//      削除前に仮リネームを行い、使用中（ロック中）のフォルダは触れずにスキップする。
//   3. %TEMP%\Rar$EXppx.<時刻>_<乱数> へ書庫全体を構造ごと展開する。
//      - %07z.exe がある場合は 7z.exe を最優先で使用する。
//        パスワード付き書庫の場合は、PPx のマスク入力欄（ヒストリ非保存）を出して再展開する。
//      - 7z.exe が無い場合は %ME_arctype（未設定時は拡張子）で書庫形式を判定し、
//        %0 内にある対応アーカイバ DLL（%u/...）を自動選択して同期展開する。
//   4. 展開先の対象ファイルを起動する（.exe/.com/.bat/.cmd は *launch、
//      .htm/.html 等のドキュメントは *start -launch で関連付け起動）。
//      作業フォルダの削除は次回起動時・次回実行時の自動掃除（および Rar$EX
//      接頭辞による WinRAR 起動時掃除）に任せる。
//   5. 第1引数に clean を指定した場合は、古い作業フォルダの掃除のみ行う。
//      第2引数で掃除対象とする経過時間（分）を指定できる（0 で未使用分を即削除、省略時は EXPIRE_MINUTES）。
//
// [使い方 / 本体 CFG（PPX.CFG）への設定方法]
//   ※E_cr 内では書庫内ファイルが先に単体展開されて %1 が一時フォルダに変わるため、
//     KC_main:ENTER の %K"@ENTER" の直前で分岐させる。
//
//   ▼ 基本設定（本体 CFG に直接書く場合 / DLL 存在確認なし）
//     --- KC_main:ENTER 内（%K"@ENTER" の直前に追記）---
//       	*ifmatch "*.EXE,*.HTM*","%R" %: *ifmatch "o:e,a:d+","%1" %: %K"@ENTER" %: *stop
//       	*ifmatch "*.EXE,*.HTM*","%R" %: *script "%0script\arcexec.js" %: *stop
//
//     --- KC_main:CLOSEEVENT の末尾に追記（単体窓1つだけ／一体化窓1つだけ終了時に古い作業フォルダを掃除）---
//       	*if %*ppxlist(+C) == 1 %: *script "%0script\arcexec.js",clean %: *stop
//       	*ifmatch !0,0%n# %: *if %*ppxlist(+C) == %*ppxlist(+C#) %: *script "%0script\arcexec.js",clean
//
//     --- テスト用や任意の拡張子向けに別キーへ割り当てる場合（KC_main 内）---
//       ^\ENTER	,*script "%0script\arcexec.js"
//
//     --- E_arctype（任意: 7z.exe が無い環境でヘッダ判別したい場合のみ必要）---
//       E_arctype	= {
//       :PKZIP	,zip
//       ZIP	,zip
//       :RAR	,rar
//       RAR	,rar
//       :7Z	,7z
//       7Z	,7z
//       :LHA	,lzh
//       LZH	,lzh
//       :CAB	,cab
//       CAB	,cab
//       :TAR	,tar
//       :GZIP	,tar
//       :BZIP2	,tar
//       :XZ	,tar
//       :ZSTD	,tar
//       TAR	,tar
//       GZ	,tar
//       TGZ	,tar
//       BZ2	,tar
//       XZ	,tar
//       ZST	,tar
//       *	,other
//       }
//
//
// [コード構成]  ※ WSH(JScript) でも動くよう var / function のみ使用（let・アロー関数・trim 不可）
//   設定値 → 汎用ヘルパ → 掃除 → 展開（7z / DLL）→ 書庫位置の特定 → 起動 → main
// =============================================================================
if (typeof PPx.emuole !== 'undefined') PPx.emuole = 1;

// ---- 設定値 ---------------------------------------------------------------
var EXPIRE_MINUTES = 60;          // 掃除対象とする経過時間（分）。0 で次回起動/実行時に未使用分を即削除
var WORK_PREFIX = 'Rar$EXppx.';   // 作業フォルダ接頭辞（Rar$EX は WinRAR 起動時掃除の対象にもなる）

// 書庫形式 → 使用するアーカイバ DLL（左ほど優先。%0 に実在する最初のものを使う）
var DLL_CANDIDATES = {
  zip:   ['UNZZIP64.DLL', '7-ZIP64.DLL', '7-ZIP32.DLL', '7zca64.DLL', '7zca32.DLL'],
  rar:   ['UNRAR64J.DLL', 'UNRAR32.DLL', '7zca64.DLL', '7zca32.DLL'],
  '7z':  ['7-ZIP64.DLL', '7-ZIP32.DLL', '7zca64.DLL', '7zca32.DLL'],
  lzh:   ['UNLHA32.DLL', '7zca64.DLL', '7zca32.DLL'],
  cab:   ['CAB32.DLL', '7-ZIP64.DLL', '7-ZIP32.DLL', '7zca64.DLL', '7zca32.DLL'],
  tar:   ['TAR64.DLL', 'TAR32.DLL', '7-ZIP64.DLL', '7-ZIP32.DLL', '7zca64.DLL', '7zca32.DLL'],
  other: ['7zca64.DLL', '7zca32.DLL', '7-ZIP64.DLL', '7-ZIP32.DLL']
};

// DLL 名 → 展開コマンドの組み立て（a: 書庫パス, w: 展開先。どちらも esc 済み）。
// 上から最初に一致したものを使い、どれにも一致しなければ末尾の既定形式を使う。
var DLL_COMMANDS = [
  [/^UNZZIP/i, function (d, a, w) { return '%u/' + d + ',-x -Q "' + a + '" "' + w + '\\" *'; }],
  [/^UNRAR/i,  function (d, a, w) { return '%u/' + d + ',-x -u "' + a + '" "' + w + '\\"'; }],
  [/^UNLHA/i,  function (d, a, w) { return '%u/' + d + ',X -a1jf0 "' + a + '" "' + w + '\\"'; }],
  [/^CAB/i,    function (d, a, w) { return '%u/' + d + ',-x -k "' + a + '" "' + w + '\\" *'; }],
  [/^TAR/i,    function (d, a, w) { return '%u/' + d + ',-xvf "' + a + '" -o "' + w + '"'; }],
  [/^7-ZIP/i,  function (d, a, w) { return '%u/' + d + ',x "' + a + '" "-o' + w + '" -aoa *'; }],
  [/./,        function (d, a, w) { return '%u/' + d + ',x "' + a + '" "' + w + '\\" *'; }]
];

var fso = PPx.CreateObject('Scripting.FileSystemObject');
var ppxDir = PPx.Extract('%0');

// ---- 汎用ヘルパ -----------------------------------------------------------

// PPx のマクロ展開で % が潰れないよう %% にする
function esc(s) { return String(s).replace(/%/g, '%%'); }

// 前後の空白除去（WSH の JScript には String.prototype.trim が無い）
function trim(s) { return String(s).replace(/^\s+|\s+$/g, ''); }

// フォルダの強制削除（失敗は無視）
function removeDir(path) {
  try { fso.DeleteFolder(path, true); } catch (e) {}
}

// 1行メッセージを出して異常終了
function fail(message) {
  PPx.Execute('*linemessage ' + esc(message));
  PPx.Quit(-1);
}

// index 番目の引数（無ければ空文字）。QuickJS は length、WSH は Count で個数を持つ
function getArg(index) {
  var args = PPx.Arguments;
  var n = args ? (typeof args.Count !== 'undefined' ? args.Count : args.length) : 0;
  return n > index ? String(PPx.Argument(index)) : '';
}

// 経過時間（分）の引数解釈（無指定・非数値なら EXPIRE_MINUTES）
function parseExpireMinutes(s) {
  var t = trim(s);
  if (t === '') return EXPIRE_MINUTES;
  var v = Number(t);
  return (!isNaN(v) && v >= 0) ? v : EXPIRE_MINUTES;
}

// ---- 掃除 -----------------------------------------------------------------

// 古い Rar$EXppx.* を掃除（仮リネーム失敗＝使用中は一切触れずスキップ）
function cleanup(tempDir, expireMinutes) {
  var mins = (typeof expireMinutes === 'number' && !isNaN(expireMinutes) && expireMinutes >= 0) ? expireMinutes : EXPIRE_MINUTES;
  var cutoff = new Date().getTime() - mins * 60000;
  try {
    for (var en = PPx.Enumerator(fso.GetFolder(tempDir).SubFolders); !en.atEnd(); en.moveNext()) {
      var sf = en.item();
      if (String(sf.Name).indexOf(WORK_PREFIX) !== 0) continue;
      try {
        if (mins === 0 || new Date(sf.DateLastModified).getTime() < cutoff) {
          var del = sf.Path + '.del';
          fso.MoveFolder(sf.Path, del);   // ロック中ならここで例外 → 触れずに次へ
          fso.DeleteFolder(del, true);
        }
      } catch (e) {}
    }
  } catch (e) {}
}

// ---- 展開 -----------------------------------------------------------------
// 各 extract* は 'ok' / 'cancel'（パスワード入力中止）/ 'nodll'（使える DLL なし）を返す

// 7z.exe で展開。まず空パスワードで試し、失敗したら入力欄でパスワードを聞いて再試行する
function extractWith7z(sevenZip, arc, workDir) {
  var base = '%Os *launch -noppb -hide -wait "' + esc(sevenZip) + '" x "' + esc(arc) + '" "-o' + esc(workDir) + '" ';

  // 7z を実行し、終了コードを文字列で返す（pwArg: -p 引数）
  function run(pwArg) {
    PPx.Execute(base + pwArg + ' -y %: *string i,arcexec_ec=%*exitcode');
    var code = PPx.Extract('%si"arcexec_ec"');
    PPx.Execute('*string i,arcexec_ec=');
    return code;
  }

  // パスワード入力欄（マスク表示・ヒストリ非保存）。キャンセル/失敗は空文字
  function askPassword() {
    try {
      return PPx.Extract('%*input("" -title:"書庫のパスワード" -mode:e -k *sendmessage %%N,204,42,0)');
    } catch (e) {
      return '';
    }
  }

  var ec = run('-p""');
  while (ec !== '0') {
    var pw = askPassword();
    if (!pw) return 'cancel';
    ec = run('"-p' + esc(pw.replace(/"/g, '\\"')) + '"');
  }
  return 'ok';
}

// 書庫形式の判定: %ME_arctype（E_arctype）を優先し、未設定なら拡張子から判断
function detectArcType(arc) {
  var type = trim(PPx.Extract('%ME_arctype,"' + arc + '"')).toLowerCase();
  if (type) return type;
  var ext = String(fso.GetExtensionName(arc)).toLowerCase();
  if (/^(zip|rar|7z|lzh|cab)$/.test(ext)) return ext;
  if (/^(tar|gz|tgz|bz2|xz|zst)$/.test(ext)) return 'tar';
  return 'other';
}

// アーカイバ DLL 用の展開コマンドを作る
function buildDllCommand(dll, arc, workDir) {
  for (var i = 0; i < DLL_COMMANDS.length; i++) {
    if (DLL_COMMANDS[i][0].test(dll)) return DLL_COMMANDS[i][1](dll, esc(arc), esc(workDir));
  }
  return '';   // 末尾が /./ なので通常到達しない
}

// %0 に実在する最初の対応 DLL で同期展開
function extractWithDll(arc, workDir) {
  var list = DLL_CANDIDATES[detectArcType(arc)] || DLL_CANDIDATES.other;
  for (var i = 0; i < list.length; i++) {
    if (!fso.FileExists(fso.BuildPath(ppxDir, list[i]))) continue;
    PPx.Execute(buildDllCommand(list[i], arc, workDir));
    return 'ok';
  }
  return 'nodll';
}

// 書庫の展開（7z.exe 優先＋パスワード対応、無ければ E_arctype 判別＋実在アーカイバ DLL）
function extractArchive(arc, workDir) {
  var sevenZip = fso.BuildPath(ppxDir, '7z.exe');
  return fso.FileExists(sevenZip) ? extractWith7z(sevenZip, arc, workDir) : extractWithDll(arc, workDir);
}

// ---- 書庫位置の特定 / 起動 ------------------------------------------------

// dir（書庫内の仮想パス）から親をたどり、書庫本体 arc と書庫内サブパス sub[] を返す。見つからなければ null
function locateArchive(dir) {
  var cur = dir.replace(/[\\\/]+$/, ''), sub = [];
  while (cur) {
    if (fso.FileExists(cur)) return { arc: cur, sub: sub };
    var parent = fso.GetParentFolderName(cur);
    if (!parent || parent === cur) break;
    sub.unshift(fso.GetFileName(cur));
    cur = parent;
  }
  return null;
}

// 実行ファイル系は *launch、ドキュメント系（.htm/.html 等）は *start -launch で起動
function launch(file) {
  var isExe = /^(exe|com|bat|cmd)$/i.test(String(fso.GetExtensionName(file)));
  PPx.Execute((isExe ? '*launch "' : '*start -launch "') + esc(file) + '"');
}

// ---- main -----------------------------------------------------------------

function main() {
  var tempDir = PPx.Extract("%'TEMP'") || String(fso.GetSpecialFolder(2));

  var expireMinutes = parseExpireMinutes(getArg(1));

  // clean 指定: 掃除のみ
  if (getArg(0) === 'clean') { cleanup(tempDir, expireMinutes); return; }

  var curDir = PPx.Extract('%1'), curFile = PPx.Extract('%R');

  // 通常フォルダ上なら標準実行
  if (fso.FolderExists(curDir)) { PPx.Execute('%K"@Z"'); return; }

  cleanup(tempDir, expireMinutes);

  var loc = locateArchive(curDir);
  if (!loc) fail('書庫パスを取得できません: ' + curDir);

  // 一時フォルダ作成 & 全展開
  var workDir = fso.BuildPath(tempDir, WORK_PREFIX + new Date().getTime() + '_' + Math.floor(Math.random() * 10000));
  fso.CreateFolder(workDir);
  var result = extractArchive(loc.arc, workDir);
  if (result !== 'ok') {
    removeDir(workDir);
    if (result === 'nodll') PPx.Execute('*linemessage 展開用の 7z.exe または対応 DLL が見つかりません');
    return;
  }

  // 展開先での対象ファイルのパス = 作業フォルダ\<サブパス>\<ファイル名>
  var target = workDir;
  for (var i = 0; i < loc.sub.length; i++) target = fso.BuildPath(target, loc.sub[i]);
  target = fso.BuildPath(target, curFile);
  if (!fso.FileExists(target)) {
    removeDir(workDir);
    fail('展開先にファイルが見つかりません: ' + target);
  }

  // 作業フォルダの削除は次回起動時/実行時の掃除（および WinRAR 起動時掃除）に任せる
  launch(target);
}

main();
