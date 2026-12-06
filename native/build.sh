#!/bin/sh
# Compila el motor nativo. Herramientas en ../CubeRig-native (Zig, NAM core, miniaudio).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
T="$HERE/../../CubeRig-native"
Z="$T/zig-x86_64-windows-0.17.1/zig.exe"
N="$T/nam-core"
FLAGS="-std=c++20 -O3 -mcpu=x86_64_v3 -DNDEBUG -DNOMINMAX -DWIN32_LEAN_AND_MEAN -DNAM_ENABLE_A2_FAST -DEIGEN_MAX_ALIGN_BYTES=32 -isystem $N/Dependencies/eigen -I$N/Dependencies/nlohmann -I$N -I$N/NAM -I$T"
OBJ="$T/build/obj-v3"; mkdir -p "$OBJ" "$HERE/../bin"
for f in "$N"/NAM/*.cpp "$N"/NAM/wavenet/*.cpp; do
  o="$OBJ/$(basename "$(dirname "$f")")_$(basename "$f").o"
  [ "$o" -nt "$f" ] || echo "$Z c++ $FLAGS -c \"$f\" -o \"$o\""
done | xargs -P 8 -I{} sh -c "{}"
"$Z" c++ $FLAGS -c "$HERE/engine.cpp" -o "$OBJ/engine.o"
"$Z" c++ $FLAGS "$OBJ"/*.o -o "$HERE/../bin/cuberig-engine.exe" -lole32 -lavrt -lwinmm
ls -la "$HERE/../bin/cuberig-engine.exe"
