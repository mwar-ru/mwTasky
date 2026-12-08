"""Generate release metadata from the actual signed APK, not from assumptions."""
import hashlib
import json
import os
import pathlib
import re
import sys

badging = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
match = re.search(r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'", badging, re.M)
if not match:
    raise SystemExit("Could not read package metadata from APK")
package_id, code, name = match.groups()
if int(code) <= 0:
    raise SystemExit("Invalid versionCode")
ref = os.environ.get("GITHUB_REF", "")
tag = ref.removeprefix("refs/tags/") if ref.startswith("refs/tags/") else None
if tag and tag != f"v{name}":
    raise SystemExit(f"Release tag {tag} must match APK versionName v{name}")
apk = pathlib.Path("dist/mwTaskyAndroid.apk")
with apk.open("rb") as stream:
    digest = hashlib.file_digest(stream, "sha256").hexdigest()
manifest = {
    "schemaVersion": 1,
    "applicationId": package_id,
    "versionCode": int(code),
    "versionName": name,
    "tag": f"v{name}",
    "apk": apk.name,
    "size": apk.stat().st_size,
    "sha256": digest,
    "signingCertificateSha256": os.environ["CERT_SHA256"],
}
pathlib.Path("dist/update.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
