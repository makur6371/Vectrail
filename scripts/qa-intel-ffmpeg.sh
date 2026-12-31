#!/usr/bin/env bash
# Native GitHub QA only. Do not retry rate-limited upstream or weaken provenance.
set -euo pipefail
test "$(uname -s)" = Darwin && test "$(uname -m)" = x86_64
root="$PWD/qa-cache"
cache="$root/intel-ffmpeg-downloads"
binDir="$root/intel-ffmpeg-bin"
fingerprint=20F6EA3E0CFD6B4C53447A73476C4B611A660874
signing=70202E8ED17B372A6D04467B4E7BEC998E920EE1
mkdir -p "$root"
complete=1
for f in key.asc ffmpeg.zip ffmpeg.zip.sig ffprobe.zip ffprobe.zip.sig; do
  [ -s "$cache/$f" ] || complete=0
done
downloaded=0
if [ "$complete" = 1 ]; then
  echo "Revalidating restored exact signed archive cache (no network)"
  sourceDir="$cache"
elif [ -d "$cache" ] && [ -n "$(ls -A "$cache")" ]; then
  echo "Incomplete Intel FFmpeg cache; refuse to trust or silently replace." >&2; exit 1
else
  # Last HTTP 429 Retry-After 21600 at 08:31:27 UTC on 2026-12-31.
  # No network before 14:32 UTC (22:32 China time), even on a fresh runner.
  node -e 'if(Date.now()<Date.parse("2026-12-31T14:32:00Z")){console.error("Evermeet cooldown until 22:32 CST; no network.");process.exit(1)}'
  sourceDir="$(mktemp -d "$root/intel-ffmpeg-fetch.XXXXXX")"
  downloaded=1
  start=$SECONDS
  get() {
    local url="$1" dest="$2" remain=$((300-(SECONDS-start))) max status
    [ "$remain" -gt 0 ] || { echo "Intel FFmpeg download budget exhausted" >&2; exit 1; }
    max="$remain"; [ "$max" -le 90 ] || max=90
    if ! status="$(curl --silent --show-error --fail --location --connect-timeout 15 --max-time "$max" --retry 0 -D "$dest.headers" --write-out '%{http_code}' -o "$dest" "$url")"; then
      echo "Intel FFmpeg upstream request failed (HTTP $status); no retry." >&2
      awk 'tolower($1)=="retry-after:"{print "Retry-After:",$2}' "$dest.headers" 2>/dev/null || true
      exit 1
    fi
    [ "$status" = 200 ] && [ -s "$dest" ] || { echo "Unexpected HTTP $status; stop" >&2; exit 1; }
  }
  get https://evermeet.cx/ffmpeg/0x1A660874.asc "$sourceDir/key.asc"
  for b in ffmpeg ffprobe; do
    get "https://evermeet.cx/ffmpeg/$b-9.1.zip" "$sourceDir/$b.zip"
    get "https://evermeet.cx/ffmpeg/$b-9.1.zip.sig" "$sourceDir/$b.zip.sig"
  done
fi

# Verify downloads AND restored bytes before extracting, pinning hashes and primary/subkey.
(
 cd "$sourceDir"
 printf '%s  %s\n' 9962f7b3c01af9ac89673c91df9ef998343a280ac0857c295e2d2a301820598a ffmpeg.zip \
   fe81b028c213d6387a5c6b315692b3ceddcd31eb6dae55bbcae257a862573918 ffprobe.zip | shasum -a 256 -c -
)
gnupg="$(mktemp -d "$root/intel-gnupg.XXXXXX")"
chmod 700 "$gnupg"; export GNUPGHOME="$gnupg"
gpg --batch --import "$sourceDir/key.asc"
primary="$(gpg --batch --with-colons --fingerprint | awk -F: '$1=="pub"{p=1;next} p&&$1=="fpr"{print $10;p=0}')"
[ "$primary" = "$fingerprint" ] || { echo 'Unexpected Evermeet primary GPG key' >&2; exit 1; }
mkdir -p "$binDir"
for b in ffmpeg ffprobe; do
  status="$(gpg --batch --status-fd 1 --verify "$sourceDir/$b.zip.sig" "$sourceDir/$b.zip")"
  printf '%s\n' "$status" | grep -E "^\[GNUPG:\] VALIDSIG $signing .* $fingerprint$"
  [ "$(unzip -Z -1 "$sourceDir/$b.zip")" = "$b" ] || { echo "Unexpected archive entries for $b" >&2; exit 1; }
  unzip -o -q "$sourceDir/$b.zip" -d "$binDir"
  chmod +x "$binDir/$b"
done
lipo -archs "$binDir/ffmpeg" | grep -Fx x86_64
lipo -archs "$binDir/ffprobe" | grep -Fx x86_64
"$binDir/ffmpeg" -version | head -1 | grep -F '9.1-tessus'
"$binDir/ffprobe" -version | head -1 | grep -F '9.1-tessus'
"$binDir/ffmpeg" -hide_banner -filters 2>/dev/null | grep drawtext
if [ "$downloaded" = 1 ]; then
  mkdir -p "$cache"
  for f in key.asc ffmpeg.zip ffmpeg.zip.sig ffprobe.zip ffprobe.zip.sig; do cp "$sourceDir/$f" "$cache/$f"; done
fi
echo "$binDir" >> "$GITHUB_PATH"
