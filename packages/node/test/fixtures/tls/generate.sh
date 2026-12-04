#!/usr/bin/env bash
# Regenerates the test-only TLS fixtures in this directory. Requires OpenSSL 3.
#
#   root.pem                 test root CA (RSA 2048), the only trust anchor tests add
#   intermediate.pem         intermediate CA (EC P-256) signed by the root
#   leaf.pem / leaf.key      test.example, www.test.example, IP 127.0.0.1; signed by the intermediate
#   leaf-chain.pem           leaf + intermediate (a correctly configured server)
#   wrong-host.pem / .key    other.example only, signed by the intermediate
#   wrong-host-chain.pem     wrong-host + intermediate
#   self-signed.pem / .key   test.example, self-signed
#   expired.pem / .key       test.example, valid 2020-01-01 to 2021-01-01, signed by the intermediate
#   expired-chain.pem        expired + intermediate
#
# A server that omits the intermediate is configured with leaf.pem alone.
set -euo pipefail

# Git Bash would rewrite "/CN=..." subjects into Windows paths.
export MSYS_NO_PATHCONV=1

cd "$(dirname "$0")"
# Relative work paths so a native Windows openssl.exe and a POSIX shell agree on them.
work=.work
rm -rf "$work"
mkdir -p "$work/newcerts"
trap 'rm -rf "$work"' EXIT

days=36500

cat >"$work/ca.ext" <<'EOF'
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
EOF

leaf_ext() {
  cat >"$work/$1.ext" <<EOF
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
subjectAltName = $2
EOF
}

leaf_csr() {
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
    -keyout "$1.key" -out "$work/$1.csr" -subj "/CN=$2" 2>/dev/null
}

# Root CA
openssl req -x509 -new -newkey rsa:2048 -nodes -sha256 -days "$days" \
  -keyout "$work/root.key" -out root.pem -subj "/O=Site Doctor Tests/CN=Site Doctor Test Root CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  2>/dev/null

# Intermediate CA
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -keyout "$work/intermediate.key" -out "$work/intermediate.csr" \
  -subj "/O=Site Doctor Tests/CN=Site Doctor Test Intermediate CA" 2>/dev/null
openssl x509 -req -in "$work/intermediate.csr" -CA root.pem -CAkey "$work/root.key" \
  -set_serial 0x1001 -days "$days" -sha256 -extfile "$work/ca.ext" -out intermediate.pem 2>/dev/null

sign_with_intermediate() {
  openssl x509 -req -in "$work/$1.csr" -CA intermediate.pem -CAkey "$work/intermediate.key" \
    -set_serial "$2" -days "$days" -sha256 -extfile "$work/$1.ext" -out "$1.pem" 2>/dev/null
}

# Valid leaf
leaf_ext leaf "DNS:test.example, DNS:www.test.example, IP:127.0.0.1"
leaf_csr leaf test.example
sign_with_intermediate leaf 0x2001
cat leaf.pem intermediate.pem >leaf-chain.pem

# Wrong hostname
leaf_ext wrong-host "DNS:other.example"
leaf_csr wrong-host other.example
sign_with_intermediate wrong-host 0x2002
cat wrong-host.pem intermediate.pem >wrong-host-chain.pem

# Self-signed
leaf_ext self-signed "DNS:test.example"
sed -i '/authorityKeyIdentifier/d' "$work/self-signed.ext"
openssl req -x509 -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 -days "$days" \
  -keyout self-signed.key -out self-signed.pem -subj "/CN=test.example" \
  -addext "subjectAltName=DNS:test.example" -addext "basicConstraints=critical,CA:FALSE" \
  -addext "extendedKeyUsage=serverAuth" 2>/dev/null

# Expired: `openssl ca` is the portable way to set an explicit validity window in the past.
leaf_ext expired "DNS:test.example"
leaf_csr expired test.example
: >"$work/index.txt"
echo 2003 >"$work/serial"
cat >"$work/ca.cnf" <<EOF
[ ca ]
default_ca = test_ca

[ test_ca ]
database = $work/index.txt
new_certs_dir = $work/newcerts
serial = $work/serial
default_md = sha256
policy = policy_any
unique_subject = no
email_in_dn = no

[ policy_any ]
commonName = supplied
EOF
openssl ca -batch -notext -config "$work/ca.cnf" -cert intermediate.pem -keyfile "$work/intermediate.key" \
  -in "$work/expired.csr" -out expired.pem -extfile "$work/expired.ext" \
  -startdate 20200101000000Z -enddate 20210101000000Z 2>/dev/null
cat expired.pem intermediate.pem >expired-chain.pem

echo "TLS fixtures written to $(pwd)"
