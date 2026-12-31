import { spawnSync } from 'node:child_process';
import path from 'node:path';
const [platform, target] = process.argv.slice(2);
const expected = platform === 'mac' ? 'darwin' : 'linux';
if (process.platform !== expected || !['x64', 'arm64'].includes(process.arch)) throw new Error(`Build ${platform} only on a matching native host (x64 or arm64).`);
const cli = path.resolve('node_modules/electron-builder/out/cli/cli.js');
const result = spawnSync(process.execPath, [cli, `--${platform}`, target, `--${process.arch}`, '--publish', 'never'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
