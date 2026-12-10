$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$sourcePath = Join-Path $PSScriptRoot 'ConectorDnieSuiza.cs'
$logoPngPath = Join-Path $repoRoot 'backend\src\assets\logo-suiza.png'
$icoPath = Join-Path $PSScriptRoot 'suiza-conector.ico'
$outDir = Join-Path $repoRoot 'backend\src\assets\downloads'
$outExe = Join-Path $outDir 'Conector-DNIe-Suiza.exe'
$legacyCmd = Join-Path $outDir 'Conector-DNIe-Suiza.cmd'

if (-not (Test-Path $sourcePath)) {
  throw "No se encontro el codigo fuente: $sourcePath"
}
if (-not (Test-Path $logoPngPath)) {
  throw "No se encontro el logo oficial del IESTP Suiza: $logoPngPath"
}
if (-not (Test-Path $outDir)) {
  New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}
if (Test-Path $legacyCmd) {
  Remove-Item -Force $legacyCmd
}

# Generar icono Windows multi-resolucion (16, 32, 48, 256 px) desde logo-suiza.png
Add-Type -AssemblyName System.Drawing
$sizes = @(16, 32, 48, 256)
$frames = New-Object System.Collections.Generic.List[byte[]]
$srcImg = [System.Drawing.Image]::FromFile($logoPngPath)
try {
  foreach ($sz in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.Clear([System.Drawing.Color]::Transparent)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $g.DrawImage($srcImg, 0, 0, $sz, $sz)
    } finally {
      $g.Dispose()
    }
    $ms = New-Object System.IO.MemoryStream
    try {
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $frames.Add($ms.ToArray())
    } finally {
      $ms.Dispose()
      $bmp.Dispose()
    }
  }
} finally {
  $srcImg.Dispose()
}

$icoStream = New-Object System.IO.FileStream($icoPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($icoStream)
try {
  $bw.Write([uint16]0)             # Reserved
  $bw.Write([uint16]1)             # Type 1 = ICO
  $bw.Write([uint16]$sizes.Count)  # Image count
  $offset = 6 + (16 * $sizes.Count)
  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $sz = $sizes[$i]
    $data = $frames[$i]
    $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $bw.Write($dimByte)            # Width
    $bw.Write($dimByte)            # Height
    $bw.Write([byte]0)             # ColorCount
    $bw.Write([byte]0)             # Reserved
    $bw.Write([uint16]1)           # Planes
    $bw.Write([uint16]32)          # BitCount
    $bw.Write([uint32]$data.Length)
    $bw.Write([uint32]$offset)
    $offset += $data.Length
  }
  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $bw.Write($frames[$i])
  }
} finally {
  $bw.Dispose()
  $icoStream.Dispose()
}

$cscCandidates = @(
  'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe',
  'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
)
$csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) {
  throw 'No se encontro csc.exe (.NET Framework 4.x) para compilar Conector-DNIe-Suiza.exe'
}

$cscArgs = @(
  '/nologo',
  '/target:winexe',
  '/platform:anycpu',
  '/optimize+',
  '/utf8output',
  "/win32icon:`"$icoPath`"",
  "/resource:`"$logoPngPath`",SigdConectorDnie.logo-suiza.png",
  "/out:`"$outExe`"",
  '/reference:System.dll',
  '/reference:System.Core.dll',
  '/reference:System.Drawing.dll',
  '/reference:System.Windows.Forms.dll',
  '/reference:System.Security.dll',
  '/reference:System.Web.Extensions.dll',
  "`"$sourcePath`""
)

& $csc @cscArgs
if ($LASTEXITCODE -ne 0) {
  throw "La compilacion con csc.exe fallo con codigo $LASTEXITCODE"
}

Get-Item $outExe | Select-Object FullName, Length, LastWriteTime | Format-Table -AutoSize
