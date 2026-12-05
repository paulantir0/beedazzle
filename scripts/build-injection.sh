#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JAVA_BIN="${BEEDAZZLE_JAVA_HOME:+$BEEDAZZLE_JAVA_HOME/bin/}"
OUT="$ROOT/desktop/injection/runtime"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/beedazzle-java.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$OUT" "$STAGE/classes"
"${JAVA_BIN}javac" --release 17 --add-modules jdk.attach,jdk.httpserver -d "$STAGE/classes" "$ROOT"/desktop/injection/java/beedazzle/*.java
cat > "$STAGE/MANIFEST.MF" <<'EOF'
Manifest-Version: 1.0
Agent-Class: beedazzle.BeeRuntime
Can-Retransform-Classes: true
Can-Redefine-Classes: true
Main-Class: beedazzle.BeeAttach

EOF
"${JAVA_BIN}jar" --create --file "$OUT/beedazzle-agent.jar" --manifest "$STAGE/MANIFEST.MF" -C "$STAGE/classes" .
