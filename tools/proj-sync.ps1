# proj-sync.ps1 — 把網站的「專案代號申請」寫進 sales\基本資料.xlsx「專案代號」工作表(工作排程器每 5 分鐘執行)
# 金鑰同 erp-sync(Apps Script 的 ERP_KEY)。用 Excel 寫入以保留原格式/註解;有人開著檔案時下次再寫。
# 測試:-Path <副本> -PendingFile <json 陣列>(不連雲端)
param([string]$Path = '\\10.8.8.220\sales\基本資料.xlsx', [string]$PendingFile)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$logFile = Join-Path $dir 'proj-sync.log'
$stateFile = Join-Path $dir 'proj-sync.state'
$url = 'https://script.google.com/macros/s/AKfycbyPQkBbKbckdbW-BET5B_k0BhDBteMu_oT5VUBgVW0ExJ5_JRlEDD6f6AA8ZuNM3aDOvA/exec'
function Log($m) {
  if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 200KB) { Get-Content $logFile -Tail 200 | Set-Content $logFile -Encoding UTF8 }
  Add-Content -Path $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) -Encoding UTF8
}
# 寫入 X: 後排進 ERP(PJTI08)待建清單;網站測試模式不會有 pending,所以不會執行
$erpQueue = Join-Path $dir 'proj-erp.queue'
$erpScript = Join-Path $dir '..\..\ERP\ERP-ProjCreate.ps1'
function Update-ErpQueue($changes) {
  $q = @()
  if (Test-Path $erpQueue) { $q = @(Get-Content $erpQueue -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ }) }
  foreach ($c in $changes) {
    $hit = @($q | Where-Object { $c.old -and $_.code -eq $c.old })
    if ($c.old -and -not $hit) { Log "ERP 未同步:$($c.old) 的修改/刪除請自行到 PJTI08 處理" }
    $q = @($q | Where-Object { $_.code -ne $c.old })
    if ($c.code -and (-not $c.old -or $hit)) { $q += [pscustomobject]@{ code = $c.code; name = $c.name; tries = 0 } }
  }
  ConvertTo-Json -InputObject @($q) | Set-Content $erpQueue -Encoding UTF8
}
function Invoke-Erp {
  if ($PendingFile -or -not (Test-Path $erpQueue) -or -not (Test-Path $erpScript)) { return }
  $ErrorActionPreference = 'Continue'
  & powershell -NoProfile -ExecutionPolicy Bypass -File $erpScript -Queue $erpQueue | ForEach-Object { if ($_ -notlike 'OK:wait*') { Log "ERP $_" } }
}
function Send($body) {
  $body.a = 'projSync'; $body.key = $script:key
  $r = Invoke-RestMethod -Uri $url -Method Post -Body ([Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress -Depth 4))) -ContentType 'application/json; charset=utf-8' -TimeoutSec 90
  if (-not $r.ok) { throw $r.error }
  return $r
}
$script:xl = $null; $script:wb = $null
function Open-Sheet([bool]$readOnly) {
  if (-not $script:xl) {
    $script:xl = New-Object -ComObject Excel.Application
    $script:xl.DisplayAlerts = $false; $script:xl.AskToUpdateLinks = $false; $script:xl.EnableEvents = $false
  }
  $script:wb = $script:xl.Workbooks.Open($Path, 0, $readOnly)
  return $script:wb.Worksheets.Item('專案代號')
}
function Close-Book { if ($script:wb) { $script:wb.Close($false); $script:wb = $null } }
# 讀 A~J;回傳最後有資料的列、各年度最大流水號、已存在的代號→名稱
function Read-Sheet($ws) {
  $n = $ws.UsedRange.Row + $ws.UsedRange.Rows.Count - 1
  $v = $ws.Range("A1:J$n").Value2
  $last = 1; $max = @{}; $codes = @{}; $rows = @{}
  for ($i = 2; $i -le $n; $i++) {
    $code = [string]$v[$i, 7]; $name = [string]$v[$i, 10]
    if ($code -or $name -or $v[$i, 2]) { $last = $i }
    if ($code) { $codes[$code] = $name; $rows[$code] = $i }
    $y = 0; $s = 0
    if ($code -match '^[A-Z]{2}-\d(\d{2})(\d{4})$') { $y = 2000 + [int]$Matches[1]; $s = [int]$Matches[2] }
    elseif ([string]$v[$i, 4] -match '^20\d\d$' -and [string]$v[$i, 5] -match '^\d{1,4}$') { $y = [int]$v[$i, 4]; $s = [int]$v[$i, 5] }
    if ($y -and $s -gt [int]$max["$y"]) { $max["$y"] = $s }
  }
  return @{ last = $last; max = $max; codes = $codes; rows = $rows }
}
function Add-Row($ws, [int]$n, $r) {
  $prev = $ws.Range("A$($n-1):N$($n-1)"); $row = $ws.Range("A${n}:N$n")
  $null = $prev.Copy($row)
  $null = $row.ClearContents(); $null = $row.ClearComments()
  $ws.Cells.Item($n, 4).Value2 = [int]$r.year
  $ws.Cells.Item($n, 5).Value2 = "'" + $r.seq
  $ws.Cells.Item($n, 6).Formula = "=RIGHT(D$n,2)&E$n"
  $ws.Cells.Item($n, 7).Formula = "=B$n&""-""&C$n&F$n"
  Set-Fields $ws $n $r
}
# 可被編輯的欄位。文字一律加 ' 前綴:不讓 Excel 當成公式或數字
function Set-Fields($ws, [int]$n, $r) {
  $ws.Cells.Item($n, 2).Value2 = "'" + $r.type
  $ws.Cells.Item($n, 3).Value2 = [int]$r.order
  $ws.Cells.Item($n, 8).Value2 = "'" + $r.customer
  $ws.Cells.Item($n, 9).Value2 = if ($r.location) { "'" + $r.location } else { $null }
  $ws.Cells.Item($n, 10).Value2 = "'" + $r.name
  # 「數量」依標題找欄;沒有這欄時加在最後一個標題右邊(有填數量才加)
  $last = $ws.Cells.Item(1, $ws.Columns.Count).End(-4159).Column
  $col = 0
  for ($c = 1; $c -le $last; $c++) { if (([string]$ws.Cells.Item(1, $c).Value2).Trim() -eq '數量') { $col = $c; break } }
  if (-not $col) {
    if (-not $r.qty) { return }
    $col = $last + 1
    $null = $ws.Cells.Item(1, $last).Copy($ws.Cells.Item(1, $col))
    $null = $ws.Cells.Item(1, $col).ClearComments()
    $ws.Cells.Item(1, $col).Value2 = '數量'
  }
  $ws.Cells.Item($n, $col).Formula = [string]$r.qty   # 用 Formula:Value2 指定整數會轉型失敗;空字串 = 清空
}
# EQ / MD 的品項寫在「成品品號_EQ」「成品品號_MD」:A 品號、B 版次、C 品名、D 規格、G 專案代號
function Get-Sheet($name) {
  foreach ($s in $script:wb.Worksheets) { if ($s.Name -eq $name) { return $s } }
  throw "找不到工作表「$name」"
}
function Last-Row($sh) { return $sh.Cells.Item($sh.Rows.Count, 1).End(-4162).Row }
function Find-Row($sh, $code) {
  for ($i = (Last-Row $sh); $i -ge 2; $i--) { if ([string]$sh.Cells.Item($i, 1).Value2 -eq $code) { return $i } }
  return 0
}
function Read-PnoMax {
  $max = @{}
  foreach ($t in 'EQ', 'MD') {
    $sh = Get-Sheet "成品品號_$t"
    $v = $sh.Range("A1:A$([Math]::Max(2, (Last-Row $sh)))").Value2
    $m = 0
    foreach ($c in $v) { if ([string]$c -match "^$t-\d{4}(\d{3})$" -and [int]$Matches[1] -gt $m) { $m = [int]$Matches[1] } }
    $max[$t] = $m
  }
  return $max
}
# 品號已被別的專案占用(人工新增)時回傳該品號
function Test-PnoTaken($r, $owners) {
  if ($r.del) { return $null }
  foreach ($x in @($r.items | Where-Object { $_.code })) {
    $sh = Get-Sheet "成品品號_$($x.code.Substring(0,2))"
    $n = Find-Row $sh $x.code
    if ($n -and $owners -notcontains [string]$sh.Cells.Item($n, 7).Value2) { return $x.code }
  }
  return $null
}
# 有列就原地更新、沒有就加在最後;先前寫過但現在沒有的品號刪除(只動 G 欄是本專案的列)。回傳目前寫入的品號
function Set-Items($r, $owners) {
  $items = if ($r.del) { @() } else { @($r.items | Where-Object { $_.code }) }
  $now = @($items | ForEach-Object { $_.code })
  $old = @(@($r.wp) + @($r.items | ForEach-Object { $_.code }) | Where-Object { $_ -and $now -notcontains $_ } | Select-Object -Unique)
  foreach ($code in $old) {
    $sh = Get-Sheet "成品品號_$($code.Substring(0,2))"
    $n = Find-Row $sh $code
    if ($n -and $owners -contains [string]$sh.Cells.Item($n, 7).Value2) { Backup; $null = $sh.Rows.Item($n).Delete(); Log "刪除品號 $code" }
  }
  foreach ($x in $items) {
    $sh = Get-Sheet "成品品號_$($x.code.Substring(0,2))"
    $n = Find-Row $sh $x.code
    Backup
    if (-not $n) {
      $n = (Last-Row $sh) + 1
      $row = $sh.Range("A${n}:G$n")
      $null = $sh.Range("A$($n-1):G$($n-1)").Copy($row)
      $null = $row.ClearContents(); $null = $row.ClearComments()
      $sh.Cells.Item($n, 1).Formula = "'" + $x.code
      $sh.Cells.Item($n, 2).Formula = "=RIGHT(A$n,3)"
    }
    $sh.Cells.Item($n, 3).Formula = "'" + $x.name
    $sh.Cells.Item($n, 4).Formula = "'" + $x.spec
    $sh.Cells.Item($n, 7).Formula = "'" + $r.code
    Log "寫入品號 $($x.code)($($r.code))"
  }
  return ,$now
}
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  if (-not (Test-Path -LiteralPath $Path)) { throw "讀不到 $Path" }
  if ($PendingFile) {
    $pending = @(Get-Content $PendingFile -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })
  } else {
    $keyFile = @((Join-Path $dir 'erp-sync.key'), (Join-Path $dir '..\..\ERP\erp-sync.key')) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $keyFile) { throw '找不到 erp-sync.key' }
    $script:key = (Get-Content $keyFile -Raw).Trim()
    # 檔案有變動才重讀各年度最大流水號回報給雲端
    $stamp = [string](Get-Item -LiteralPath $Path).LastWriteTimeUtc.Ticks
    $body = @{}
    if (-not (Test-Path $stateFile) -or (Get-Content $stateFile -Raw).Trim() -ne $stamp) {
      $body.max = (Read-Sheet (Open-Sheet $true)).max
      $body.pmax = Read-PnoMax
      Close-Book
    }
    $pending = @((Send $body).pending)
    Set-Content $stateFile $stamp
  }
  if (-not $pending.Count) { Invoke-Erp; exit 0 }

  $ws = Open-Sheet $false
  if ($script:wb.ReadOnly) { Log "基本資料.xlsx 使用中,$($pending.Count) 筆下次再寫"; exit 0 }
  $done = @(); $changed = 0; $erp = @()
  function Backup { if (-not $script:changed) { Copy-Item -LiteralPath $Path -Destination (Join-Path $dir 'proj-backup.xlsx') -Force }; $script:changed++ }
  foreach ($r in $pending) {
    $info = Read-Sheet $ws   # 刪列後列號會變,每筆重讀
    $old = if ($r.wcode -and $info.rows.ContainsKey($r.wcode)) { $info.rows[$r.wcode] } else { 0 }
    $same = $info.codes.ContainsKey($r.code) -and $info.codes[$r.code] -eq $r.name
    $written = $r.code
    $owners = @($r.wcode, $r.code) | Where-Object { $_ }
    $taken = Test-PnoTaken $r $owners
    if ($taken) { Log "品號重號:$taken 已被其他專案使用,$($r.code) 未寫入,請人工處理"; continue }
    if ($r.del) {
      if (-not $old -and $same) { $old = $info.rows[$r.code] }
      if ($old) { Backup; $null = $ws.Rows.Item($old).Delete(); Log "刪除第 $old 列:$($r.code) $($r.name)" }
      $written = ''
      $erp += @{ old = [string]$r.wcode; code = '' }
    } elseif ($old) {
      if ($r.code -ne $r.wcode -and $info.rows.ContainsKey($r.code)) { Log "重號:$($r.code) 已存在,$($r.wcode) 的修改未寫入,請人工處理"; continue }
      Backup; Set-Fields $ws $old $r; Log "更新第 $old 列:$($r.wcode) → $($r.code) $($r.name)"
      $erp += @{ old = [string]$r.wcode; code = $r.code; name = $r.name }
    } elseif ($info.codes.ContainsKey($r.code)) {
      if (-not $same) { Log "重號:$($r.code) 已被「$($info.codes[$r.code])」使用,申請「$($r.name)」($($r.email))未寫入,請人工處理"; continue }
    } else {
      Backup; Add-Row $ws ($info.last + 1) $r; Log "寫入第 $($info.last + 1) 列:$($r.code) $($r.name)($($r.email))"
      $erp += @{ old = ''; code = $r.code; name = $r.name }
    }
    $wp = Set-Items $r $owners
    $done += @{ year = $r.year; seq = $r.seq; rev = $r.rev; wcode = $written; wp = $wp }
  }
  if ($changed) { $script:wb.Save() }
  Close-Book
  if ($erp.Count -and -not $PendingFile) { Update-ErpQueue $erp }
  if ($done.Count -and -not $PendingFile) { $null = Send @{ done = $done } }
  Invoke-Erp
} catch {
  Log ('錯誤:' + $_.Exception.Message)
  exit 1
} finally {
  Close-Book
  if ($script:xl) { $script:xl.Quit(); $null = [Runtime.InteropServices.Marshal]::ReleaseComObject($script:xl) }
}
