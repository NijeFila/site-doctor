#!/usr/bin/env node
// Builds the release artifacts from a clean tree: one npm tarball per published package
// (the server tarball includes the web UI) and SHA256SUMS. Running it twice on the same
// commit with the same Node and pnpm versions produces byte-identical files; CI checks that.
//
// Usage: node scripts/release.mjs [--out release]
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outArg = process.argv.indexOf('--out');
const out = join(root, outArg === -1 ? 'release' : process.argv[outArg + 1]);
const packages = ['core', 'node', 'cli', 'server'];

function run(command, cwd = root) {
  process.stdout.write(`$ ${command}\n`);
  execSync(command, { cwd, stdio: 'inherit' });
}

const status = execSync('git status --porcelain', { cwd: root, encoding: 'utf8' }).trim();
if (status !== '' && !process.argv.includes('--allow-dirty')) {
  process.stderr.write(
    'The working tree has uncommitted changes; commit them or pass --allow-dirty.\n',
  );
  process.exit(1);
}

// One version everywhere: the published packages, the web UI and the version reports carry.
const manifestVersion = (path) => JSON.parse(readFileSync(join(root, path), 'utf8')).version;
const expected = manifestVersion('packages/core/package.json');
const found = {
  'packages/core/src/version.ts': /VERSION = '([^']+)'/.exec(
    readFileSync(join(root, 'packages/core/src/version.ts'), 'utf8'),
  )?.[1],
  ...Object.fromEntries(
    [...packages, 'web'].map((name) => [
      `packages/${name}/package.json`,
      manifestVersion(`packages/${name}/package.json`),
    ]),
  ),
};
const mismatched = Object.entries(found).filter(([, version]) => version !== expected);
if (mismatched.length > 0) {
  process.stderr.write(
    `Versions disagree with packages/core/package.json (${expected}): ${mismatched.map(([file, v]) => `${file} has ${v}`).join(', ')}\n`,
  );
  process.exit(1);
}

// Fresh outputs: stale files in dist/ would end up in a tarball.
for (const name of [...packages, 'web'])
  rmSync(join(root, 'packages', name, 'dist'), { recursive: true, force: true });
rmSync(join(root, 'packages/server/public'), { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

run('pnpm build');
cpSync(join(root, 'packages/web/dist'), join(root, 'packages/server/public'), { recursive: true });
// Each tarball carries the license, the notice and the third-party licenses it distributes.
const legal = ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'];
const versions = Object.fromEntries(
  packages.map((name) => [
    name,
    JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8')).version,
  ]),
);
for (const name of packages) {
  const dir = join(root, 'packages', name);
  const manifestPath = join(dir, 'package.json');
  const manifest = readFileSync(manifestPath, 'utf8');
  for (const file of legal) cpSync(join(root, file), join(dir, file));
  // pnpm replaces workspace: ranges itself, but the dependency order it writes varies from
  // run to run, which changes the tarball. Exact versions written here keep the order fixed.
  writeFileSync(
    manifestPath,
    manifest.replace(/"@site-doctor\/(\w+)": "workspace:\*"/g, (_, dep) => {
      if (versions[dep] === undefined) throw new Error(`Unknown workspace package ${dep}`);
      return `"@site-doctor/${dep}": "${versions[dep]}"`;
    }),
  );
  try {
    run(`pnpm pack --pack-destination "${out}"`, dir);
  } finally {
    writeFileSync(manifestPath, manifest);
    for (const file of legal) rmSync(join(dir, file), { force: true });
  }
}

const files = readdirSync(out)
  .filter((f) => f.endsWith('.tgz'))
  .sort();
const sums = files.map(
  (f) =>
    `${createHash('sha256')
      .update(readFileSync(join(out, f)))
      .digest('hex')}  ${f}`,
);
writeFileSync(join(out, 'SHA256SUMS'), `${sums.join('\n')}\n`);

const commit = execSync('git rev-parse HEAD', { cwd: root, encoding: 'utf8' }).trim();
const pnpmVersion = execSync('pnpm --version', { cwd: root, encoding: 'utf8' }).trim();
writeFileSync(
  join(out, 'BUILD-INFO.txt'),
  `commit ${commit}\nnode ${process.version}\npnpm ${pnpmVersion}\n`,
);

if (!existsSync(join(root, 'packages/server/public/index.html')))
  throw new Error('The web UI was not copied into the server package');
process.stdout.write(`\n${sums.join('\n')}\n`);
