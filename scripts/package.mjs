import { packager } from '@electron/packager';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 国内镜像加速 Electron 下载
process.env.ELECTRON_MIRROR = process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'out', 'FGO羁绊计算器-win32-x64');

let appPaths;
try {
  appPaths = await packager({
    dir: root,
    name: 'FGO羁绊计算器',
    executableName: 'FGO羁绊计算器',
    platform: 'win32',
    arch: 'x64',
    out: path.join(root, 'out'),
    overwrite: true,
    asar: true,
    prune: true,
    ignore: [
      /^\/\.devcache($|\/)/,
      /^\/out($|\/)/,
      /^\/scripts($|\/)/,
      /^\/src($|\/)/,
      /^\/inspect-out\.txt$/,
      /^\/test-engine-out\.txt$/,
      /^\/shot.*\.png$/,
      /^\/vite\.config\.js$/,
      /^\/index\.html$/,
      /^\/package-lock\.json$/,
    ],
  });
} catch (e) {
  // Windows 下 packager 清理临时目录偶发 ENOTEMPTY，若产物已生成则忽略
  if (e && e.code === 'ENOTEMPTY' && fs.existsSync(path.join(outDir, 'FGO羁绊计算器.exe'))) {
    console.warn('packager tmp cleanup warning (ignored):', e.message);
    appPaths = [outDir];
  } else {
    throw e;
  }
}

console.log('packaged:', appPaths);
