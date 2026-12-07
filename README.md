# CubeRig

Editor y motor de sonido para la pedalera **Cube Baby** (Windows).

- **Modo Pedalera:** CubeRig edita los 3 presets de la pedalera (ampli, gabinete, modulación, delay y reverb) y los guarda en ella. Permite probar y guardar IR propias en WAV.
- **Modo Portátil · NAM:** el sonido lo hace el PC con modelos [NAM](https://github.com/sdatkinson/NeuralAmpModelerCore) e IR. La Cube Baby hace de tarjeta de sonido por USB. Los sonidos se organizan en escenas y bancos, y se pueden descargar de TONE3000 sin salir de la app. Incluye afinador.
- **Footswitches:** los footswitches de la pedalera manejan CubeRig, aunque la pedalera no manda MIDI (ver abajo).
- **Control desde el móvil:** se abre con un QR desde la misma red.

## Instalar

Descarga el instalador `CubeRig-Setup-X.exe` de la página de [versiones](https://github.com/josemontilladev/CubeRig/releases/latest). La app avisa sola cuando hay una versión nueva.

Antes de conectar la pedalera, cierra CubeSuite: Windows solo deja usar el puerto MIDI a un programa a la vez.

## Comandos con los pies

La pedalera tiene dos modos propios, LIVE y PRESET, y se cambia entre ellos pisando **B+C** a la vez. El indicador de arriba en CubeRig muestra siempre en qué modo está.

| CubeRig | Pedalera | A, B, C | Otros gestos |
|---|---|---|---|
| Portátil | LIVE | Escena del banco · repetir la escena activa pasa al banco siguiente | 3× A afinador · 3× B modo Pedalera |
| Portátil | PRESET | Escena del banco (con los presets limpios la pedalera no mete su sonido) | B+C a LIVE · 3× B modo Pedalera |
| Pedalera | LIVE | Encienden y apagan las secciones | 3× B modo Portátil · B+C a PRESET |
| Pedalera | PRESET | Cargan los presets A, B y C | 3× B modo Portátil · B+C a LIVE |

## Desarrollo

```sh
npm install
npm start          # abre CubeRig
npm test           # pruebas del protocolo y de las IR
npm run build      # instalador en dist/ (NSIS 3.12, ver scripts/build.cjs)
```

- `src/`: la app (Electron, JavaScript sin framework).
  - `device.js`: protocolo SysEx con la pedalera y lectura de los footswitches.
  - `laptop.js`: modo portátil.
  - `ir.js`: preparación de IR.
- `native/engine.cpp`: motor de audio en tiempo real. Usa NAM core y miniaudio con WASAPI exclusivo y sale en `bin/cuberig-engine.exe`. Para compilarlo hacen falta Zig, NeuralAmpModelerCore y miniaudio en `../../CubeRig-native` (ver `native/build.sh`). El ejecutable ya compilado está en `bin/`.
- `mobile/`: la página del control desde el móvil.

## Créditos

- [NeuralAmpModelerCore](https://github.com/sdatkinson/NeuralAmpModelerCore) (MIT), motor NAM del modo portátil.
- [neural-amp-modeler-wasm](https://github.com/tone-3000/neural-amp-modeler-wasm) de TONE3000 (MIT), en `src/vendor/nam`, con su licencia.
- [miniaudio](https://miniaud.io) (dominio público / MIT-0) y [Eigen](https://eigen.tuxfamily.org) (MPL 2.0).
- Documentación del protocolo de la Cube Baby consultada en [cubecontrol](https://github.com/MrGariZack/cubecontrol) y [cubebaby-editor](https://github.com/walbertfreitas/cubebaby-editor) (MIT).

CubeRig es un proyecto independiente, sin relación con M-VAVE ni Cuvave. Los nombres de marcas pertenecen a sus dueños.

© 2026 josemontilladev
