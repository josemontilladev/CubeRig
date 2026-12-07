// Compila el instalador de Windows con NSIS 3.12.
// El NSIS 3.0.4 que trae electron-builder por defecto hace que el instalador se cierre al abrirlo
// en Windows recientes (fallo en System.dll, 0xC0000005). El envoltorio makensis.cmd del paquete 3.12
// rompe los textos con espacios, así que se usa makensis.exe directo desde una carpeta preparada:
// %LOCALAPPDATA%\CubeRig-build\nsis-3.12 (carpeta «windows» del paquete nsis-bundle-3.12 + elevate.exe).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const dir = path.join(process.env.LOCALAPPDATA || '', 'CubeRig-build', 'nsis-3.12');
if (!fs.existsSync(path.join(dir, 'Bin', 'makensis.exe')) || !fs.existsSync(path.join(dir, 'elevate.exe'))) {
  console.error(`Falta NSIS 3.12 en ${dir}. Prepáralo antes de compilar (ver el comentario de este archivo).`);
  process.exit(1);
}
const r = spawnSync('npx', ['electron-builder', '--win', ...process.argv.slice(2)], { stdio: 'inherit', shell: true, env: { ...process.env, ELECTRON_BUILDER_NSIS_DIR: dir } });
process.exit(r.status ?? 1);
