//!*script
// wine_env.js
// 【QuickJS (ppxqjs64.dll) / WSH (PPXSCR64.DLL) 両対応】
// 外部ヘルパースクリプトを使わず、PPx フォルダ完結で
// Wine / Windows 環境の切替、および PPb (Wine cmd 経由)・Linux 端末・ファイルマネージャ起動を行う。
//
// 呼び出し方:
//   *script "%0script\wine_env.js",wine     : Wine 向け設定を適用 (端末自動判別 + cmd /c 経由 PPb, 不透明度100%, RichEditなし, 拡張子アイコンのみ)
//   *script "%0script\wine_env.js",windows  : Windows 向け設定を適用 (不透明度85%, RichEdit V4, オーバーレイ付きアイコン)
//   *script "%0script\wine_env.js",init     : 自動判別で適用 (後方互換)
//   *script "%0script\wine_env.js",explorer : 現在フォルダをファイルマネージャで開く (Windows: Explorer)
//   *script "%0script\wine_env.js",bash     : 現在フォルダで Linux ターミナル (bash) を開く
//   *script "%0script\wine_env.js",sudo     : 現在フォルダで Linux ターミナル (sudo) を開く
//   *script "%0script\wine_env.js",cmd      : 現在フォルダで Wine cmd.exe を Linux ターミナル上に開く

try { PPx.emuole = 1; } catch (e) {}
var fso = PPx.CreateObject("Scripting.FileSystemObject");

function getArg(idx, defVal) {
    try {
        if (PPx.Arguments && typeof PPx.Arguments.length === "number") {
            return idx < PPx.Arguments.length ? String(PPx.Arguments.Item(idx)) : defVal;
        }
    } catch (e) {}
    try {
        if (PPx.Arguments && typeof PPx.Arguments.Count === "number") {
            return idx < PPx.Arguments.Count ? String(PPx.Arguments.Item(idx)) : defVal;
        }
    } catch (e2) {}
    try {
        var v = PPx.Argument(idx);
        if (v !== undefined && v !== null && String(v) !== "") return String(v);
    } catch (e3) {}
    return defVal;
}

var mode = getArg(0, "init").toLowerCase();
var windir = PPx.Extract("%'windir'");
var isWine = fso.FileExists(windir + "\\system32\\wineboot.exe");
var tmpDir = PPx.Extract("%'temp'").replace(/\\+$/, "");

function esc(s) {
    return String(s).replace(/%/g, "%%");
}

function setcust(list) {
    for (var i = 0; i < list.length; i++) {
        PPx.Execute("*setcust " + list[i]);
    }
}

function startSh(unixSh) {
    return "start.exe /b /unix /bin/sh " + esc(unixSh);
}

// UTF-8 で書き出す（ADODB.Stream が使えない Wine+WSH 環境では FSO へフォールバック）
function writeUtf8(path, text) {
    try {
        var st = PPx.CreateObject("ADODB.Stream");
        st.Type = 2; // adTypeText
        st.CharSet = "utf-8";
        st.Open();
        st.WriteText(text);
        st.SaveToFile(path, 2);
        st.Close();
        return;
    } catch (e) {}
    var tf = fso.CreateTextFile(path, true, false);
    tf.Write(text);
    tf.Close();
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

// ---- Linux 側 sh の部品 ----
var SH_COMMON = [
    '#!/bin/sh',
    'unset WINEDLLOVERRIDES WINELOADER WINELOADERNOEXEC WINESERVER WINEARCH 2>/dev/null',
    'WP=$WINEPREFIX; [ -n "$WP" ] || WP=$HOME/.wine',
    'WB=$(command -v wine64 || command -v wine || echo wine)',
    'has() { command -v "$1" >/dev/null 2>&1; }',
    'launch() {',
    '  t=$1; shift',
    '  if has xfce4-terminal; then',
    '    [ $# -gt 0 ] && set -- -x "$@"',
    '    nohup xfce4-terminal --title="$t" --geometry=100x35 "$@" >/dev/null 2>&1 &',
    '  elif has konsole; then',
    '    [ $# -gt 0 ] && set -- -e "$@"',
    '    nohup konsole -p tabtitle="$t" "$@" >/dev/null 2>&1 &',
    '  elif has gnome-terminal; then',
    '    [ $# -gt 0 ] && set -- -- "$@"',
    '    nohup gnome-terminal --title="$t" --geometry=100x35 "$@" >/dev/null 2>&1 &',
    '  elif has x-terminal-emulator; then',
    '    [ $# -gt 0 ] && set -- -e "$@"',
    '    nohup x-terminal-emulator "$@" >/dev/null 2>&1 &',
    '  else',
    '    [ $# -gt 0 ] && set -- -e "$@"',
    '    nohup xterm -title "$t" -geometry 100x35 "$@" >/dev/null 2>&1 &',
    '  fi',
    '}',
    ''
].join('\n');

var SH_CD = [
    'F="$0.dir"',
    'RAW=$(tr -d \'\\r\\n\' 2>/dev/null < "$F" | LC_ALL=C sed \'1s/^\\xEF\\xBB\\xBF//\')',
    'rm -f "$F" "$0"',
    'D=$(winepath -u "$RAW" 2>/dev/null </dev/null)',
    'while [ -n "$D" ] && [ ! -d "$D" ]; do D=$(dirname "$D"); done',
    '[ -d "$D" ] || D=$HOME',
    'cd "$D"',
    ''
].join('\n');

var WINE = 'env WINEPREFIX="$WP" WINEDEBUG=-all LANG=ja_JP.UTF-8 LC_ALL=ja_JP.UTF-8 "$WB"';

var BODY = {
    bash: 'launch "Linux bash"',
    sudo: 'launch "Linux sudo" sudo -s',
    cmd: 'launch "Wine cmd.exe" ' + WINE + ' cmd',
    explorer: 'URI=$(python3 -c \'import pathlib,sys;print(pathlib.Path(sys.argv[1]).resolve().as_uri())\' "$D" 2>/dev/null)\n' +
        '[ -n "$URI" ] && gdbus call --session --timeout 3 --dest org.freedesktop.FileManager1 --object-path /org/freedesktop/FileManager1 --method org.freedesktop.FileManager1.ShowFolders "[\'$URI\']" "" >/dev/null 2>&1 || nohup xdg-open "$D" >/dev/null 2>&1 &'
};

function buildDsetIcon(infoIcon, listIcon) {
    var cur = PPx.Extract("%*getcust(XC_dset:*)");
    if (cur) {
        var parts = cur.split(",");
        if (parts.length >= 3) {
            parts[1] = String(infoIcon);
            parts[2] = String(listIcon);
            return parts.join(",");
        }
    }
    return "B0000," + infoIcon + "," + listIcon + ",0,-1,-1,B011111,B00000000000000000000000001,";
}

function applyWine() {
    var ppbSh = tmpDir + "\\ppx_wine_ppb.sh";
    // PPb 用ランチャー: 端末自動判別 + Wine で直接 PPBW.EXE を起動 (cmd /c 経由だとスペース入り引数で壊れるため直接起動)
    writeUtf8(ppbSh, SH_COMMON + 'launch PPb ' + WINE + ' "$@"\n');
    var unix = toUnixPath(ppbSh);

    setcust([
        "X_term=" + (unix ? startSh(unix) : "cmd.exe /c"),
        "XB_size=100,500,100,35",
        "X_uxt=0,2,0,30000",
        "X_bg:Opaque=100",
        "XC_dset:*=" + buildDsetIcon(3, 0),
        "_User:checkmodule=0",
        "_User:wine_env_applied=1"
    ]);
}

function applyWindows() {
    setcust([
        "X_term=conhost.exe",
        "XB_size=120,32766,120,50",
        "X_uxt=0,2,2,30000",
        "X_bg:Opaque=85",
        "XC_dset:*=" + buildDsetIcon(5, 0),
        "_User:wine_env_applied=0"
    ]);
}

function init() {
    var applied = PPx.Extract("%*getcust(_User:wine_env_applied)");
    if (!isWine) {
        if (applied === "1") applyWindows();
        return;
    }
    var ppbSh = tmpDir + "\\ppx_wine_ppb.sh";
    if (applied === "1" && fso.FileExists(ppbSh) &&
        PPx.Extract("%*getcust(X_term)").indexOf("ppx_wine_ppb.sh") >= 0) return;
    applyWine();
}

function runInLinux() {
    var sh = tmpDir + "\\ppx_wine_" + mode + ".sh";
    writeUtf8(sh + ".dir", PPx.Extract("%1") + "\n");
    writeUtf8(sh, SH_COMMON + SH_CD + (BODY[mode] || BODY.bash) + "\n");
    var unix = toUnixPath(sh);
    if (unix) PPx.Execute("*run -noppb -hide -nostartmsg " + startSh(unix));
}

if (mode === "wine") applyWine();
else if (mode === "windows") applyWindows();
else if (mode === "init") init();
else if (isWine) runInLinux();
else if (mode === "explorer") PPx.Execute('-#36:\\explorer.exe "%1"');
PPx.Quit();
