#!/usr/bin/env bash
set -euo pipefail

CERT_NAME="Cowok Design Local Dev"
APP_PATH="${1:-/Applications/Cowok Design.app}"
ENSURE_CERT=0

if [[ "${1:-}" == "--ensure-cert" ]]; then
  ENSURE_CERT=1
  APP_PATH="${2:-/Applications/Cowok Design.app}"
fi

KEYCHAIN_DB="${HOME}/Library/Keychains/login.keychain-db"

find_identity_sha() {
  security find-identity -v -p codesigning "${KEYCHAIN_DB}" 2>/dev/null \
    | awk -v name="${CERT_NAME}" '$0 ~ name { print $2; exit }'
}

ensure_local_codesign_cert() {
  local existing
  existing="$(find_identity_sha || true)"
  if [[ -n "${existing}" ]]; then
    echo "[codesign-local] Reusing existing Keychain identity ${CERT_NAME} (${existing})"
    return 0
  fi

  local tmp_dir
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "${tmp_dir}"' RETURN

  cat > "${tmp_dir}/cert.cnf" <<EOF
[ req ]
default_bits       = 2048
distinguished_name = req_distinguished_name
x509_extensions    = v3_codesign
prompt             = no

[ req_distinguished_name ]
CN = ${CERT_NAME}
O  = Cowok Design Local

[ v3_codesign ]
keyUsage         = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
basicConstraints = critical, CA:false
subjectKeyIdentifier = hash
EOF

  openssl req -x509 -newkey rsa:2048 -nodes \
    -keyout "${tmp_dir}/key.pem" \
    -out "${tmp_dir}/cert.pem" \
    -days 3650 \
    -config "${tmp_dir}/cert.cnf" >/dev/null 2>&1

  if ! openssl pkcs12 -export -legacy \
    -inkey "${tmp_dir}/key.pem" \
    -in "${tmp_dir}/cert.pem" \
    -out "${tmp_dir}/cert.p12" \
    -passout pass:cowok-local >/dev/null 2>&1; then
    openssl pkcs12 -export \
      -inkey "${tmp_dir}/key.pem" \
      -in "${tmp_dir}/cert.pem" \
      -out "${tmp_dir}/cert.p12" \
      -passout pass:cowok-local >/dev/null 2>&1
  fi

  security import "${tmp_dir}/cert.p12" \
    -k "${KEYCHAIN_DB}" \
    -P "cowok-local" \
    -T /usr/bin/codesign \
    -T /usr/bin/security >/dev/null

  set +e
  security add-trusted-cert -d -r trustRoot -p codeSign -k "${KEYCHAIN_DB}" "${tmp_dir}/cert.pem" 2>&1
  trust_rc=$?
  set -e
  if [[ "${trust_rc}" -ne 0 ]]; then
    echo "[codesign-local] WARN: Could not mark certificate trusted automatically (rc=${trust_rc}). If TCC still resets across rebuilds, open Keychain Access -> '${CERT_NAME}' -> Trust -> Code Signing -> Always Trust."
  fi
}

if [[ "${ENSURE_CERT}" -eq 1 ]]; then
  ensure_local_codesign_cert || true
fi

IDENTITY="$(find_identity_sha || true)"
SIDECAR_BIN="${APP_PATH}/Contents/MacOS/cowok-design"

if [[ -n "${IDENTITY}" ]]; then
  echo "[codesign-local] Signing with Keychain identity '${CERT_NAME}' (${IDENTITY})"
  if [[ -f "${SIDECAR_BIN}" ]]; then
    codesign --force --sign "${IDENTITY}" "${SIDECAR_BIN}"
  fi
  codesign --force --deep --sign "${IDENTITY}" "${APP_PATH}"
else
  echo "[codesign-local] WARN: No code-signing identity available; falling back to ad-hoc signing"
  if [[ -f "${SIDECAR_BIN}" ]]; then
    codesign --force --sign - "${SIDECAR_BIN}"
  fi
  codesign --force --deep --sign - "${APP_PATH}"
fi

codesign --verify --deep --strict "${APP_PATH}"
echo "[codesign-local] Designated requirement:"
codesign -d -r - "${APP_PATH}" 2>&1 || true
