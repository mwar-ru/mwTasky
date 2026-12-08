#!/usr/bin/env bash
set -euo pipefail
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo '::error::Invalid stable version'; exit 1; }
tag="v$version"
# Verify both platforms' declared versions and every staged checksum before publishing.
python3 - "$version" <<'PYMETA'
import json,sys,pathlib,re
m=json.loads(pathlib.Path('dist/update.json').read_text())
v=sys.argv[1]
assert m['versionName']==v and m['tag']=='v'+v and m['applicationId']=='ru.mwar.mwtaskyandroid'
assert re.search(r"versionName\s+'"+re.escape(v)+r"'",pathlib.Path('app/build.gradle').read_text())
PYMETA
(cd dist && sha256sum --check SHA256SUMS.txt)
(cd dist/windows && sha256sum --check SHA256SUMS-windows.txt)
(cd dist/linux && sha256sum --check SHA256SUMS-linux.txt)
remote=$(git ls-remote origin refs/heads/main | cut -f1)
if [[ "$remote" != "$GITHUB_SHA" ]]; then echo 'Main changed since this build; skipping obsolete release.'; exit 0; fi
refs=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}")
if [[ -n "$refs" ]]; then
    if draft=$(gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json isDraft --jq .isDraft 2>/dev/null); then
        if [[ "$draft" == 'false' ]]; then echo "$tag already published; never replace an existing release."; exit 0; fi
        echo "::error::A draft release for $tag already exists. Inspect the interrupted release before retrying."; exit 1
    fi
    tagged=$(printf '%s\n' "$refs" | awk 'END{print $1}')
    [[ "$tagged" == "$GITHUB_SHA" ]] || { echo "::error::Existing tag $tag points to another commit"; exit 1; }
fi
# gh creates the tag at the tested SHA if absent. Never push a tag before tests.
gh release create "$tag" --repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "mwTasky $tag" --notes-file RELEASE_NOTES.md --latest \
  dist/mwTaskyAndroid.apk dist/update.json dist/SHA256SUMS.txt \
  dist/windows/mwTaskyAndroid-Windows-x64.exe dist/windows/SHA256SUMS-windows.txt \
  dist/linux/mwTaskyAndroid-Linux-x64.AppImage dist/linux/mwTaskyAndroid-Linux-amd64.deb dist/linux/SHA256SUMS-linux.txt
