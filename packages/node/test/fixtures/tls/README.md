# Test TLS fixtures

Test-only certificates and private keys for the `@site-doctor/node` test suite. The keys are
published on purpose and protect nothing. The root CA is trusted only by test adapters that
pass it as `tls.ca`; never install it anywhere.

Run `bash generate.sh` (OpenSSL 3) to regenerate everything. The script lists each file. The
CA private keys are not kept.

| Files                              | Scenario                                                         |
| ---------------------------------- | ---------------------------------------------------------------- |
| `root.pem`                         | Test root CA (RSA 2048), valid for about 100 years               |
| `intermediate.pem`                 | Intermediate CA (EC P-256) signed by the root                    |
| `leaf-chain.pem`, `leaf.key`       | Valid: `test.example`, `www.test.example`, IP `127.0.0.1`        |
| `leaf.pem`, `leaf.key`             | Same leaf without the intermediate (server omits it)             |
| `wrong-host-chain.pem`, `wrong-host.key` | Valid chain for `other.example` only                       |
| `self-signed.pem`, `self-signed.key` | Self-signed `test.example`                                     |
| `expired-chain.pem`, `expired.key` | `test.example`, valid 2020-01-01 to 2021-01-01                   |
