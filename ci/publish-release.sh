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
(cd dist/macos && sha256sum --check SHA256SUMS-macos.txt)
(cd dist/linux && sha256sum --check SHA256SUMS-linux.txt)
# Direct release metadata for clients without a GitHub API quota.
python3 - "$tag" <<'PYRELEASE'
import hashlib, json, pathlib, sys
dist=pathlib.Path('dist')
tag=sys.argv[1]
android=json.loads((dist/'update.json').read_text())
items=[]
for rel in ['update.json','mwTasky.apk','windows/mwTasky-Windows-x64.exe','linux/mwTasky-Linux-x64.AppImage','linux/mwTasky-Linux-amd64.deb','macos/mwTasky-macOS-universal.dmg']:
    file=dist/rel
    with file.open('rb') as stream:
        digest=hashlib.file_digest(stream,'sha256').hexdigest()
    size=file.stat().st_size
    assert size>0
    if rel=='mwTasky.apk':
        assert android['size']==size and android['sha256'].lower()==digest and android['apk']==rel
    items.append(dict(name=file.name,state='uploaded',size=size,digest='sha256:'+digest,
                      browser_download_url=f'https://github.com/mwar-ru/mwTasky/releases/download/{tag}/{file.name}'))
release=dict(tag_name=tag,draft=False,prerelease=False,assets=items,android=android,
             body=pathlib.Path('RELEASE_NOTES.md').read_text()[:32000])
(dist/'release.json').write_text(json.dumps(release,ensure_ascii=False))
PYRELEASE
remote=$(git ls-remote origin refs/heads/main | cut -f1)
if [[ "$remote" != "$GITHUB_SHA" ]]; then echo 'Main changed since this build; skipping obsolete release.'; exit 0; fi
refs=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}")
if [[ -n "$refs" ]]; then
    if draft=$(gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json isDraft --jq .isDraft 2>/dev/null); then
        if [[ "$draft" == 'false' ]]; then
            # One-time addition when the preceding 0.8.32 CI published during rollout.
            if [[ "$tag" == v0.8.32 ]]; then
                files=$(gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json assets --jq '.assets[].name')
                if ! grep -Fxq 'mwTasky-macOS-universal.dmg' <<< "$files"; then
                    git fetch --no-tags origin "refs/tags/$tag"
                    git diff --exit-code FETCH_HEAD HEAD -- app/src/main/assets desktop
                    gh release upload "$tag" dist/macos/mwTasky-macOS-universal.dmg dist/macos/SHA256SUMS-macos.txt --repo "$GITHUB_REPOSITORY"
                fi
            fi
            exit 0
        fi
        echo "::error::A draft release for $tag already exists. Inspect the interrupted release before retrying."; exit 1
    fi
    tagged=$(printf '%s\n' "$refs" | awk 'END{print $1}')
    [[ "$tagged" == "$GITHUB_SHA" ]] || { echo "::error::Existing tag $tag points to another commit"; exit 1; }
fi
# gh creates the tag at the tested SHA if absent. Never push a tag before tests.
gh release create "$tag" --repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "mwTasky $tag" --notes-file RELEASE_NOTES.md --latest \
  dist/mwTasky.apk dist/update.json dist/release.json dist/SHA256SUMS.txt \
  dist/windows/mwTasky-Windows-x64.exe dist/windows/SHA256SUMS-windows.txt \
  dist/linux/mwTasky-Linux-x64.AppImage dist/linux/mwTasky-Linux-amd64.deb dist/linux/SHA256SUMS-linux.txt \
  dist/macos/mwTasky-macOS-universal.dmg dist/macos/SHA256SUMS-macos.txt
