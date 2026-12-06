# Attachment image preview for the Windows shell (desktop/host/windows.mjs), which runs this text
# with powershell.exe -EncodedCommand (an execution policy set by Group Policy would refuse -File).
# Values come from environment variables:
#   BEEDAZZLE_INPUT   the image file
#   BEEDAZZLE_OUTPUT  the PNG to create (must not exist)
#   BEEDAZZLE_MAX     the longest side, in pixels
# Decodes with WIC through WPF (PresentationCore, part of .NET Framework on every Windows 10/11),
# which reads PNG, JPEG, GIF, BMP, TIFF and ICO, plus WebP and HEIC when their Microsoft Store
# codecs are installed (WebP ships with Windows 11). Writes a PNG no larger than <max> px on the
# long side, upright per the EXIF orientation. Exit 3: the image could not be decoded.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$InputPath = [string]$env:BEEDAZZLE_INPUT
$OutputPath = [string]$env:BEEDAZZLE_OUTPUT
$Max = 0; [void][int]::TryParse([string]$env:BEEDAZZLE_MAX, [ref]$Max)
if (-not $InputPath -or -not $OutputPath -or $Max -lt 1) { exit 2 }
Add-Type -AssemblyName PresentationCore, WindowsBase

$stream = [System.IO.File]::OpenRead($InputPath)
try {
  try {
    $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create($stream, [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
    $frame = $decoder.Frames[0]
  } catch { exit 3 }
} finally { $stream.Dispose() }

$orientation = 1
try {
  if ($frame.Metadata -is [System.Windows.Media.Imaging.BitmapMetadata]) {
    $value = $frame.Metadata.GetQuery('System.Photo.Orientation')
    if ($value) { $orientation = [int]$value }
  }
} catch {}

# TransformedBitmap accepts scales (including mirroring) and quarter turns, applied in pixels.
$scale = [Math]::Min(1.0, $Max / [double][Math]::Max($frame.PixelWidth, $frame.PixelHeight))
$group = New-Object System.Windows.Media.TransformGroup
# EXIF: 2 mirror; 3 turn 180; 4 mirror + 180; 5 mirror + 270 clockwise; 6 turn 90; 7 mirror + 90; 8 turn 270.
$scaleX = $scale; if ($orientation -in 2, 4, 5, 7) { $scaleX = -$scale }
$turn = @{ 3 = 180; 4 = 180; 5 = 270; 6 = 90; 7 = 90; 8 = 270 }[$orientation]
$group.Children.Add((New-Object System.Windows.Media.ScaleTransform -ArgumentList $scaleX, $scale))
if ($turn) { $group.Children.Add((New-Object System.Windows.Media.RotateTransform -ArgumentList $turn)) }
$image = New-Object System.Windows.Media.Imaging.TransformedBitmap -ArgumentList $frame, $group

# Never larger than $Max after rounding.
if ([Math]::Max($image.PixelWidth, $image.PixelHeight) -gt $Max) { exit 4 }

$encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
$encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($image))
$out = [System.IO.File]::Open($OutputPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
try { $encoder.Save($out) } finally { $out.Dispose() }
