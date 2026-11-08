//!*script
// 削除対象のドライブでごみ箱を使えるなら %K"@D"(ごみ箱へ)、全て使えないなら %K"@\D"(完全削除)を実行する
// ・shell: と #番号: は先頭に - を付けて実体パスに変換してから判定
// ・ListFile 上ではマーク(無ければカーソル位置)のエントリのドライブで判定
// ・ごみ箱ありのドライブが1つでも含まれれば @D(無い側はエクスプローラが確認を出す)
// ・判定に失敗したときはごみ箱側(@D)に倒す

var fso = PPx.CreateObject("Scripting.FileSystemObject");
var sh  = PPx.CreateObject("WScript.Shell");

var policyPath = "\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer\\NoRecycleFiles";
var bucketPath = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume\\";

// レジストリ値を取得する。未登録や読み取り失敗は null
function readReg(path) {
    try {
        return sh.RegRead(path);
    } catch (e) {
        return null;
    }
}

// パスの先頭からドライブ名 "C:" を取り出す。UNC・相対パスなどは ""
function driveOf(path) {
    var m = String(path).match(/^[A-Za-z]:/);
    return m ? m[0] : "";
}

// 指定ドライブ("C:" 形式)でごみ箱を使えるか
function checkBin(drive) {
    if (readReg("HKCU" + policyPath) == 1 || readReg("HKLM" + policyPath) == 1) {
        return false; // ポリシーでごみ箱が無効化されている
    }
    if (drive == "" || fso.GetDrive(drive).DriveType != 2) {
        return false; // UNC・ネットワーク(3)・リムーバブル(1)などはごみ箱が無い
    }

    // 固定ドライブ。mountvol の出力を一時ファイルに取る(ウィンドウは出さず、終了まで待つ)
    var tmp = fso.GetSpecialFolder(2) + "\\ppx_vol.txt";
    sh.Run('cmd /c mountvol ' + drive + ' /L > "' + tmp + '" 2>nul', 0, true);

    var f = fso.OpenTextFile(tmp, 1);
    var out = f.AtEndOfStream ? "" : f.ReadAll();
    f.Close();
    fso.DeleteFile(tmp);

    // \\?\Volume{GUID}\ から {GUID} を切り出し、NukeOnDelete が 1 ならごみ箱を使わない設定
    var m = out.match(/\{[0-9a-fA-F-]+\}/);
    return !(m && readReg(bucketPath + m[0] + "\\NukeOnDelete") == 1);
}

// ドライブごとの結果のキャッシュ(マーク多数でも mountvol は1ドライブ1回)
var cache = {};
function hasBin(drive) {
    if (cache[drive] === undefined) cache[drive] = checkBin(drive);
    return cache[drive];
}

var hasRecycleBin;

if (PPx.DirectoryType == 4) {
    // ListFile: 対象エントリのドライブで判定。1つでもごみ箱ありなら true
    hasRecycleBin = false;
    // PPx.Entry は、マークがあればマークしたエントリ、無ければカーソル位置を列挙する
    for (var en = PPx.Entry; !en.atEnd(); en.moveNext()) {
        if (hasBin(driveOf(en.Name))) {
            hasRecycleBin = true;
            break;
        }
    }
} else {
    // 通常のディレクトリ。shell: と #番号: は先頭に - を付けて実体パス指定にしてから判定する
    // (- 付きは、実体ディレクトリがあればそのパスで返る)
    var cur = PPx.Extract('%1');
    if (/^(shell:|#\d*:)/i.test(cur)) cur = "-" + cur;

    // %*name の R で実体パスに変換し、ドライブ名を取る
    hasRecycleBin = hasBin(driveOf(PPx.Extract('%*name(DRN,"' + cur + '")')));
}

// ごみ箱を使えるなら @D、使えないなら @\D(JScript 内では \ を \\ と書く)
PPx.Execute(hasRecycleBin ? '%K"@D"' : '%K"@\\D"');