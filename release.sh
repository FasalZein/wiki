#!/bin/sh
# Builds the downloads from the last commit, never from the working folder, and tests those very programs.
# Usage: BLOOD=/path/to/blood ./release.sh        for this Mac (BLOOD_HOME: a folder for the caches of the compiler)
#        BLOOD_LINUX=blood-0.0.23-linux-arm64.tar.gz ./release.sh linux
#            for Linux on ARM and on Intel or AMD. It needs Docker that runs both kinds. BLOOD_LINUX is the
#            download of the compiler for the kind of Linux that Docker runs by itself.
set -eu
cd "$(dirname "$0")"
here=$PWD
[ -z "$(git status --porcelain)" ] || { echo "Commit first: the download holds only what is in Git." >&2; exit 1; }

# Without this program the search for private paths would find nothing.
command -v strings >/dev/null || { echo "The program strings is missing." >&2; exit 1; }
[ "${1:-}" = linux ] || [ "$(uname -s)" = Darwin ] || { echo "Outside a Mac, use: ./release.sh linux" >&2; exit 1; }

work=$(mktemp -d /tmp/wiki-release.XXXXXX)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/src" "$here/dist"
git archive HEAD | tar -x -C "$work/src"
version=$(sed -n 's/^ *version: "\(.*\)"$/\1/p' "$work/src/program/package.blood")

# pack PROGRAM SYSTEM [NOTICE]: the download holds the program and everything in Git, so every link in the texts works.
pack() {
  name=wiki-$version-$2
  strings -a "$1" > "$work/strings"
  [ -s "$work/strings" ] || { echo "The program strings does not work." >&2; exit 1; }
  if grep -E '/(Users|home)/' "$work/strings"; then echo "The program holds a path of this computer." >&2; exit 1; fi
  mkdir "$work/$name"
  git -C "$here" archive HEAD | tar -x -C "$work/$name"
  cp "$1" "$work/$name/wiki"
  if [ -n "${3:-}" ]; then cp "$3" "$work/$name/"; fi
  # An archive names the owner of each file: write root, not the account of this computer.
  case $(tar --version) in
    *GNU*) owner="--owner=root:0 --group=root:0" ;;
    *) owner="--uid 0 --gid 0 --uname root --gname wheel" ;;
  esac
  (cd "$work" && COPYFILE_DISABLE=1 tar $owner --no-xattrs -czf "$name.tar.gz" "$name")
  if tar -tvzf "$work/$name.tar.gz" | grep -v -E '^[^ ]+ +([0-9]+ +)?root[ /]'; then echo "The download names an owner other than root." >&2; exit 1; fi
  mv "$work/$name.tar.gz" "$here/dist/"
  (cd "$here/dist" && shasum -a 256 "$name.tar.gz" > "$name.tar.gz.sha256")
  echo "Made dist/$name.tar.gz from $(git -C "$here" rev-parse --short HEAD)"
}

if [ "${1:-}" = linux ]; then
  # The checksums of blood-0.0.23-linux-arm64.tar.gz and blood-0.0.23-linux-x86_64.tar.gz, from SHA256SUMS.txt of that release.
  case $(shasum -a 256 < "$BLOOD_LINUX") in
    d91624e00ac7560d213b17b6e0e44bd147710971a15a4fbd6985bf6efb506d7e\ *) ;;
    22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a\ *) ;;
    *) echo "The Linux compiler has another checksum than Blood 0.0.23." >&2; exit 1 ;;
  esac
  mkdir "$work/blood" "$work/out"
  tar -xzf "$BLOOD_LINUX" -C "$work/blood"
  docker build -q -t wiki-release-build - <<'EOF'
FROM debian:bookworm-slim
RUN dpkg --add-architecture amd64 && dpkg --add-architecture arm64 && apt-get update \
 && apt-get install -y --no-install-recommends clang-16 lld-16 libgcc-12-dev musl-dev:amd64 musl-dev:arm64 git ca-certificates \
 && ln -s /usr/bin/clang-16 /usr/local/bin/clang && ln -s /usr/bin/ld.lld-16 /usr/local/bin/ld.lld
EOF
  # musl puts the C library into the program, so one file runs on every Linux. "generic" leaves out
  # instructions that older processors do not have.
  docker run --rm --init -v "$work:/work" -e BLOOD_QUERY_V2_COLD=1 -e BLOOD_CPU=generic wiki-release-build sh -euc '
    blood=$(find /work/blood -name blood -type f -perm -u+x | head -1)
    cp -R /work/src/program /build && cd /build
    "$blood" pkg fetch
    for kind in aarch64 x86_64; do "$blood" build wiki.main --target $kind-unknown-linux-musl -o /work/out/$kind; done
    cp /usr/share/doc/musl-dev/copyright /work/out/MUSL-COPYRIGHT.txt'
  for kind in aarch64:arm64 x86_64:amd64; do
    platform=linux/${kind#*:}
    printf 'FROM alpine:3.22\nRUN apk add --no-cache git nodejs && adduser -D tester\nUSER tester\n' | docker build -q --platform "$platform" -t "wiki-release-test:${kind#*:}" -
    docker run --rm --init --platform "$platform" -v "$work:/work:ro" "wiki-release-test:${kind#*:}" sh -euc '
      for t in start safety everyday places secrets; do node "/work/src/program/test/$t.mjs" "/work/out/$1"; done' sh "${kind%:*}"
  done
  pack "$work/out/aarch64" linux-arm64 "$work/out/MUSL-COPYRIGHT.txt"
  pack "$work/out/x86_64" linux-x86_64 "$work/out/MUSL-COPYRIGHT.txt"
  exit
fi

cd "$work/src/program"
# Compile everything anew: Blood 0.0.22 could link old code without this variable (compiler issue 2519).
export BLOOD_QUERY_V2_COLD=1
blood=${BLOOD:-blood}
run() { HOME=${BLOOD_HOME:-$HOME} "$blood" "$@"; }
run pkg fetch
run check
run test --timeout=100
run build wiki.main -o "$work/wiki"
for t in start safety everyday places secrets; do node "test/$t.mjs" "$work/wiki"; done
pack "$work/wiki" "$(uname -s | tr '[:upper:]' '[:lower:]' | sed 's/darwin/macos/')-$(uname -m)"
