# Test database setup

`pnpm --filter @control-rod/api test` runs the real database suite through `tools/test-api.mjs`. No database application behavior is mocked. The controller grant protocol needs PostgreSQL17+ for a server-enforced total transaction timeout.

Selection order:

1. `TEST_DATABASE_URL`: use the caller's isolated test server; it must support PG17 grant tests and database creation/deletion. Never point it at production.
2. `CONTROLROD_TEST_PG_SERVER=bundled`: the bundled embedded PG17, even where the host has a PostgreSQL of its own. CI uses this. As root the bundled server is always used, since a host server does not start as root.
3. `CONTROLROD_TEST_PG_DIR`: an explicitly selected folder of PG17+ server programs (`initdb`, `postgres`, `pg_ctl`); unusable programs refuse.
4. Usable PG17+ host server programs (the newest first), then the bundled embedded PG17, the same one `controlrod start` runs. It ships the server programs only, which is all the suite needs.
5. On non-root Linux, build checksum-pinned PostgreSQL17.10 in the user's private `~/.cache/controlrod-test-postgres/` directory. This requires `curl`, `tar`, `bzip2`, a C compiler (`cc`), `make`, Perl, Flex, Bison and M4. They are checked before anything is downloaded, and a missing one is named; a build that still fails keeps its log. It installs no system packages. The first build downloads source and takes longer; subsequent runs validate the cached program hashes and reuse it. Concurrent source bootstraps fail on an exclusive build lock; inspect stale locks rather than deleting another running build.

## `TEST_DATABASE_URL` must be a local server

The tests create and drop a database per test file on the server in `TEST_DATABASE_URL`. The harness refuses a URL whose host is not loopback (`localhost`, `127.0.0.1`, `::1`) or a unix socket folder, with an error naming the host. Set `CONTROLROD_TEST_ALLOW_REMOTE_DB=1` to allow a remote server you know is disposable. This is a host-name check only. It cannot tell a test server from a real one that is also on this machine, so the URL must still never point at production. CI sets no `TEST_DATABASE_URL`: it uses the bundled server.

## `TEST_DATABASE_URL` must require passwords

A server named in `TEST_DATABASE_URL` must require passwords for TCP logins (for example `scram-sha-256`; any password method passes). The command-boundary tests (SEC-01 and SEC-03) check that database roles cannot log in as one another, and a server on `trust` authentication lets any login in.

Before any test runs, the harness tries one login as the URL's own role with a deliberately wrong password. If the server lets it in, the run stops at once with this error:

```
TEST_DATABASE_URL points at a server that accepts logins without checking passwords (trust authentication). ...
```

If the server cannot be reached at all, the error says so instead: `TEST_DATABASE_URL: could not reach the database server ...`. That is a host, port or role problem, not a password problem.

Only a refused password (SQLSTATE `28P01`) counts as proof. A missing role, a missing database or a URL with no user name stops the run with its own message, since none of them shows that passwords are checked. The URL must name the login role the tests will use.

The bundled server and the host-server mode (`CONTROLROD_TEST_PG_DIR` and the host programs) already start their own cluster, and both require a password for TCP logins. Host-server mode starts it with `--auth-host=scram-sha-256`. The bundled server uses the `embedded-postgres` default, `password`. So this check applies only to `TEST_DATABASE_URL`. To fix the error, require a password (for example `scram-sha-256`) for the TCP lines in the server's `pg_hba.conf`, or unset `TEST_DATABASE_URL` so the harness starts its own server.

The source URL and SHA-256 match the existing packet provenance and the [official published checksum](https://ftp.postgresql.org/pub/source/v17.10/postgresql-17.10.tar.bz2.sha256). Extraction/build occurs only after verification. ICU, TLS and optional compression/XML/LDAP features are disabled in this test-only build to avoid distribution-specific library dependencies. Test clusters bind loopback, use disposable data and are stopped/removed by the harness. This is not a production PostgreSQL configuration or supply-chain attestation.

The backup and restore rehearsal (`test/preparation-recovery.test.ts`) also needs `pg_dump` and `pg_restore` of the same major version as the test server, since `pg_dump` refuses a server of another major version. They are taken from the selected server folder when it has them, otherwise from the host (`/usr/lib/postgresql/*/bin`, then `PATH`), matching that version; `CONTROLROD_TEST_PG_BIN` names their folder explicitly, and a folder of another major version is refused before any test runs. The rehearsal checks the version again against the running server before it starts. When none is found, the rehearsal alone is skipped and the bootstrap says so; every other test still runs. Set `CONTROLROD_TEST_REQUIRE_PG_CLIENT=1` to fail instead, as CI does. Direct `vitest` invocation bypasses this bootstrap and requires working tools/libraries or `TEST_DATABASE_URL`.

A changed cached build refuses reuse. Inspect its manifest/log and remove only that user-owned cache directory before rebuilding; do not change the expected source hash to accept unknown bytes. Windows/macOS/root environments need a working existing server/binary path; this fallback is Linux-only.
