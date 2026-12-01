import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const WINDOWS = process.platform === 'win32';
// Git Bash puts its GNU tar first, and GNU tar reads C:\... as a remote host. Name
// Windows' own bsdtar explicitly; it reads zip archives and is present on Windows 10+.
const TAR = WINDOWS ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

// `grunt zip` names the zip after the version in the manifest, and leaves the zips of
// earlier versions where they are.
async function buildZip() {
  // npx is npx.cmd on Windows, which only a shell runs; the arguments are fixed.
  await run('npx', ['grunt', 'zip'], { cwd: ROOT, shell: WINDOWS });
  const { version } = JSON.parse(await readFile(join(ROOT, 'src', 'manifest.json'), 'utf8'));
  return join(ROOT, 'build', 'zip', `tms-${version}.zip`);
}

// The tests run against the package, not against src/: TMS_E2E_ZIP names a zip that is
// already built (CI passes the one its build job uploaded), otherwise one is built here.
export async function unpackExtension() {
  const zip = process.env.TMS_E2E_ZIP ? resolve(process.env.TMS_E2E_ZIP) : await buildZip();
  const dir = await mkdtemp(join(tmpdir(), 'tms-e2e-extension-'));
  // Windows has no unzip; its tar (bsdtar, Windows 10 and later) reads zip archives.
  await (WINDOWS ? run(TAR, ['-xf', zip, '-C', dir]) : run('unzip', ['-q', zip, '-d', dir]));
  return {
    zip,
    dir,
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
