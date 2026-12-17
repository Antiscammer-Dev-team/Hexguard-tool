#!/usr/bin/env bash
set -euo pipefail

command -v magick >/dev/null || { echo "ImageMagick is required" >&2; exit 1; }

# Open Graph image: rasterize the checked-in SVG at its authored 1200x630 size.
magick docs/og-preview.svg -resize 1200x630! -strip -define png:compression-level=9 docs/og-preview.png
identify -format '%wx%h' docs/og-preview.png | grep -qx '1200x630'

# One brand mark, exported to both browser favicon and iOS touch icon.
cat > /tmp/hexguard-favicon.svg <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#070b10"/>
  <path d="M32 4 56 18v28L32 60 8 46V18Z" fill="none" stroke="#00e5ff" stroke-width="4"/>
  <path d="M20 30a12 12 0 0 1 24 0v5H20z" fill="none" stroke="#00e5ff" stroke-width="3"/>
  <rect x="19" y="34" width="26" height="17" rx="4" fill="none" stroke="#00e5ff" stroke-width="3"/>
</svg>
SVG
magick -background none /tmp/hexguard-favicon.svg -define icon:auto-resize=16,32,48 docs/favicon.ico
magick -background '#070b10' /tmp/hexguard-favicon.svg -resize 180x180 -strip -define png:compression-level=9 docs/apple-touch-icon.png

# Keep the mascot transparent and below 150 KiB; lower quality only as needed.
quality=82
while :; do
  magick docs/centinel-transparent.png -strip -define webp:method=6 -quality "$quality" docs/centinel-transparent.webp
  size=$(stat -c '%s' docs/centinel-transparent.webp)
  if [ "$size" -lt 153600 ]; then break; fi
  quality=$((quality - 5))
  if [ "$quality" -lt 35 ]; then
    echo "Could not compress centinel-transparent.webp below 150 KiB" >&2
    exit 1
  fi
done
echo "Centinel WebP: $(stat -c '%s' docs/centinel-transparent.webp) bytes at quality $quality"

# The six small mascot illustrations are served as WebP with PNG fallbacks.
for source in docs/chibi/*.png; do
  target="${source%.png}.webp"
  magick "$source" -strip -define webp:method=6 -quality 80 "$target"
done
