#!/usr/bin/env bash
set -euo pipefail
# This gate checks the candidate release against the *actual* bridge policy.
# It neither installs a package nor modifies the public legacy channel.
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/mwtasky-bridge.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
root=$PWD
git fetch --no-tags --depth=1 origin refs/tags/v0.6.25
mkdir -p "$work/bridge"
git archive FETCH_HEAD | tar -x -C "$work/bridge"
node -e 'const assert=require("node:assert/strict");assert.equal(require(process.argv[1]).version,"0.6.25")' "$work/bridge/package.json"
curl --fail --location --silent --show-error --retry 3 --retry-delay 2 --max-time 120 \
  https://github.com/mwar-ru/mwTaskyAndroid/releases/download/v0.6.25/update.json -o "$work/old.json"
# Check the real Android release manifest using the compiled, historical policy.
# No SDK, signing secrets or second build are necessary for this check.
cat > "$work/BridgeCheck.java" <<'JAVA'
package online.tasky.client;
public final class BridgeCheck {
    public static void main(String[] args) {
        String tag = args[0], version = args[1], apk = args[2], id = args[3];
        long code = Long.parseLong(args[4]), size = Long.parseLong(args[5]);
        String hash = args[6], cert = args[7], previousCert = args[8], previousId = args[9];
        long previousCode = Long.parseLong(args[10]);
        String repo = "mwar-ru/mwTasky";
        String prefix = "https://github.com/" + repo + "/releases/download/" + tag + "/";
        if (!UpdatePolicy.releaseAssetUrl(prefix+"update.json",tag,"update.json",repo)
            || !UpdatePolicy.releaseAssetUrl(prefix+apk,tag,apk,repo)
            || !UpdatePolicy.validMetadata(1,id,previousId,code,tag,version,apk,size,hash,cert,previousCert)
            || !UpdatePolicy.validArchive(previousId,id,code,code,previousCode,previousCert,cert)) {
            throw new AssertionError("v0.6.25 rejected candidate APK metadata or signer");
        }
        System.out.println("v0.6.25 accepts "+tag+" Android metadata, package, version and certificate");
    }
}
JAVA
javac -d "$work/classes" "$work/bridge/app/src/main/java/online/tasky/client/UpdatePolicy.java" "$work/BridgeCheck.java"
python3 - "$work" <<'PY'
import hashlib,json,pathlib,subprocess,sys
w=pathlib.Path(sys.argv[1]);old=json.loads((w/'old.json').read_text());new=json.loads(pathlib.Path('dist/update.json').read_text());pkg=json.loads(pathlib.Path('package.json').read_text())
assert old['tag']=='v0.6.25' and old['versionName']=='0.6.25' and old['apk']=='mwTaskyAndroid.apk'
assert new['schemaVersion']==1 and new['apk']=='mwTasky.apk' and new['versionName']==pkg['version']
assert new['applicationId']==old['applicationId'] and new['versionCode']>old['versionCode']
with pathlib.Path('dist/mwTasky.apk').open('rb') as f:
    assert hashlib.file_digest(f,'sha256').hexdigest()==new['sha256']
assert pathlib.Path('dist/mwTasky.apk').stat().st_size==new['size']
subprocess.run(['java','-cp',str(w/'classes'),'online.tasky.client.BridgeCheck',new['tag'],new['versionName'],new['apk'],new['applicationId'],str(new['versionCode']),str(new['size']),new['sha256'],new['signingCertificateSha256'],old['signingCertificateSha256'],old['applicationId'],str(old['versionCode'])],check=True)
PY
# The desktop updater is exercised using release JSON constructed from the
# actual CI output files (including their exact sizes and SHA-256 digests).
node - "$work/bridge" "$root" <<'JS'
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{Readable}=require('node:stream');
const [bridge,root]=process.argv.slice(2),U=require(path.join(bridge,'desktop/updater.cjs')),version=require(path.join(root,'package.json')).version,tag='v'+version;
const repository='https://github.com/mwar-ru/mwTasky/releases';
const cases=[['win32',false,'windows','mwTasky-Windows-x64.exe'],['linux',true,'linux','mwTasky-Linux-x64.AppImage'],['linux',false,'linux','mwTasky-Linux-amd64.deb']];
(async()=>{
  const assets=[];
  for(const [, ,folder,name] of cases){
    const file=path.join(root,'dist',folder,name),h=crypto.createHash('sha256');
    for await(const chunk of fs.createReadStream(file))h.update(chunk);
    assets.push({name,state:'uploaded',size:fs.statSync(file).size,digest:'sha256:'+h.digest('hex'),browser_download_url:repository+'/download/'+tag+'/'+name});
  }
  const data={tag_name:tag,draft:false,prerelease:false,html_url:repository+'/tag/'+tag,body:'Candidate release',assets};
  for(const [platform,image,,name] of cases){
    const urls=[];const release=await U.getRelease('0.6.25',platform,image,{request:async url=>{urls.push(url.href);return {status:200,body:Readable.from([Buffer.from(JSON.stringify(data))])};}});
    assert.deepEqual(urls,['https://api.github.com/repos/mwar-ru/mwTasky/releases/latest']);
    assert.equal(release.newer,true);assert.equal(release.asset.name,name);assert.equal(release.asset.digest,assets.find(x=>x.name===name).digest.slice(7));
    console.log('v0.6.25 accepts '+tag+' '+name);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
JS
