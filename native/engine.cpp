// ─────────────────────────────────────────────────────────────────────────────
// cuberig-engine: motor de audio nativo de CubeRig (Windows, WASAPI).
//
//   entrada (Cube Baby, mono) → ganancia → puerta de ruido → NAM pedal → NAM amp →
//   IR de gabinete (FIR directo, sin latencia añadida) → filtros + EQ → volumen →
//   limitador suave → salida estéreo
//
// Control por líneas JSON en stdin; eventos por líneas JSON en stdout.
//   {"cmd":"devices"}
//   {"cmd":"start","in":"<nombre>","out":"<nombre>","period":64,"exclusive":false}
//   {"cmd":"stop"}
//   {"cmd":"nam","slot":"amp"|"pedal"|"pedal2"|"pedal3","name":"…","model":{…contenido del .nam…}}
//        + "key":"…" lo guarda en el almacén (para escenas) y "preload":true lo carga sin ponerlo a sonar
//   {"cmd":"nam_clear","slot":"amp"|"pedal"|"pedal2"|"pedal3"}
//   {"cmd":"ir","name":"…","rate":48000,"samples":"<base64 float32 LE>"}   (+ "key", "preload" igual)
//   {"cmd":"ir_clear"}
//   {"cmd":"use","pedal":"<key>|null","pedal2":…,"pedal3":…,"amp":"<key>|null","cab":"<key>|null"}   cambia al instante
//   {"cmd":"keep","nam":["<key>",…],"ir":["<key>",…]}    libera del almacén lo que no esté en la lista
//   {"cmd":"set", "<clave>": valor, …}      (ver Params; ambiente: delayOn/Ms/Fb/Mix/Tone/Mod, reverbOn/Decay/Mix/Pre/Tone/Mod/Shimmer, pedalMix); mod: modOn/Type/Rate/Depth/Mix/Fb; delayType, reverbType
//   {"cmd":"measure"}     latencia real ida y vuelta (con el loopback de la pedalera)
//   {"cmd":"tuner","on":true|false}   afinador: silencia la salida y manda {"ev":"tuner","hz","clarity","db"} 20 veces/s
//   {"cmd":"quit"}
//
// Usa NeuralAmpModelerCore (MIT, Steven Atkinson) y miniaudio (dominio público / MIT-0).
// ─────────────────────────────────────────────────────────────────────────────

#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_GENERATION
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#define MA_NO_ENGINE
#define MA_ENABLE_ONLY_SPECIFIC_BACKENDS
#define MA_ENABLE_WASAPI
#include "miniaudio.h"

#include <windows.h>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <filesystem>

#include "NAM/dsp.h"
#include "NAM/get_dsp.h"
#include "json.hpp"

using json = nlohmann::json;
static const double SR = 48000.0;
static const double PI = 3.14159265358979323846;
static const int MAXF = 4096;

// ── Salida de eventos (stdout, una línea por evento) ─────────────────────────
static std::mutex gOutMx;
static void send(const json& j) {
  std::lock_guard<std::mutex> lk(gOutMx);
  std::string s = j.dump();
  fwrite(s.data(), 1, s.size(), stdout);
  fputc('\n', stdout);
  fflush(stdout);
}
static void sendError(const std::string& where, const std::string& msg) { send({{"ev", "error"}, {"where", where}, {"message", msg}}); }

// ── Utilidades DSP ───────────────────────────────────────────────────────────
static inline float dbToLin(float db) { return std::pow(10.0f, db / 20.0f); }

struct Biquad {
  double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  double z1 = 0, z2 = 0;
  inline float run(float x) {
    double y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    return (float)y;
  }
  // Fórmulas del «Audio EQ Cookbook» (R. Bristow-Johnson).
  void set(const char* type, double f, double q, double gainDb) {
    double A = std::pow(10.0, gainDb / 40.0), w = 2 * PI * f / SR, c = std::cos(w), s = std::sin(w);
    double al = s / (2 * q), B0, B1, B2, A0, A1, A2;
    if (!strcmp(type, "hp")) { B0 = (1 + c) / 2; B1 = -(1 + c); B2 = (1 + c) / 2; A0 = 1 + al; A1 = -2 * c; A2 = 1 - al; }
    else if (!strcmp(type, "lp")) { B0 = (1 - c) / 2; B1 = 1 - c; B2 = (1 - c) / 2; A0 = 1 + al; A1 = -2 * c; A2 = 1 - al; }
    else if (!strcmp(type, "peak")) { B0 = 1 + al * A; B1 = -2 * c; B2 = 1 - al * A; A0 = 1 + al / A; A1 = -2 * c; A2 = 1 - al / A; }
    else if (!strcmp(type, "ls")) {
      double sq = 2 * std::sqrt(A) * al;
      B0 = A * ((A + 1) - (A - 1) * c + sq); B1 = 2 * A * ((A - 1) - (A + 1) * c); B2 = A * ((A + 1) - (A - 1) * c - sq);
      A0 = (A + 1) + (A - 1) * c + sq; A1 = -2 * ((A - 1) + (A + 1) * c); A2 = (A + 1) + (A - 1) * c - sq;
    } else { // "hs"
      double sq = 2 * std::sqrt(A) * al;
      B0 = A * ((A + 1) + (A - 1) * c + sq); B1 = -2 * A * ((A - 1) + (A + 1) * c); B2 = A * ((A + 1) + (A - 1) * c - sq);
      A0 = (A + 1) - (A - 1) * c + sq; A1 = 2 * ((A - 1) - (A + 1) * c); A2 = (A + 1) - (A - 1) * c - sq;
    }
    b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = A1 / A0; a2 = A2 / A0;
  }
  void copyCoefs(const Biquad& o) { b0 = o.b0; b1 = o.b1; b2 = o.b2; a1 = o.a1; a2 = o.a2; }
};

// IR de gabinete: FIR directo (cero latencia), historia duplicada para leer contigua.
struct Fir {
  std::vector<float> w;     // invertida: w[0] multiplica la muestra más antigua
  std::vector<float> hist;  // 2·L
  size_t L = 0, pos = 0;
  explicit Fir(const std::vector<float>& ir) : L(ir.size()) {
    w.resize(L);
    for (size_t i = 0; i < L; i++) w[L - 1 - i] = ir[i];
    hist.assign(2 * L, 0.0f);
  }
  inline float run(float x) {
    hist[pos] = x; hist[pos + L] = x;
    pos = (pos + 1) % L;
    const float* h = &hist[pos];  // las L últimas, de la más antigua a la más nueva
    const float* ww = w.data();
    float a0 = 0, a1 = 0, a2 = 0, a3 = 0;
    size_t i = 0;
    for (; i + 4 <= L; i += 4) { a0 += ww[i] * h[i]; a1 += ww[i + 1] * h[i + 1]; a2 += ww[i + 2] * h[i + 2]; a3 += ww[i + 3] * h[i + 3]; }
    for (; i < L; i++) a0 += ww[i] * h[i];
    return (a0 + a1) + (a2 + a3);
  }
};

// ── Ambiente: delay de cinta y reverb (al final de la cadena) ─────────────────
// Los dos van después del fundido de escena: al cambiar de escena o apagarlos, la cola sigue sonando
// (solo deja de entrar señal nueva). Todo en mono, como el resto de la cadena.
struct OnePole {   // paso bajo de un polo
  float a = 0, z = 0;
  void setHz(float hz) { a = 1 - std::exp(-2 * (float)PI * hz / (float)SR); }
  inline float run(float x) { z += a * (x - z); return z; }
};
struct TapeDelay {
  static constexpr int N = 1 << 17;   // 2,7 s a 48 kHz
  std::vector<float> buf = std::vector<float>(N, 0.0f);
  int w = 0;
  float tSm = 0.38f * (float)SR;      // tiempo suavizado (muestras): al cambiarlo se desliza, como una cinta
  float lfo = 0, send = 0, rph = 0;
  OnePole lp, lp2; float hpZ = 0;
  TapeDelay() { lp2.setHz(3200); }
  void clear() { std::fill(buf.begin(), buf.end(), 0.0f); hpZ = 0; send = 0; rph = 0; }
  // Tipo: 0 cinta, 1 analógico (oscuro y saturado), 2 digital (limpio y estable), 3 modulado (vaivén amplio),
  // 4 reverso (cada trozo suena al revés) y 5 lo-fi (estrecho y granuloso, como una radio vieja).
  inline float run(float x, bool on, float timeS, float fb, float toneHz, float mod, float rateHz = 0.55f, int type = 0) {
    if (type == 1) { toneHz = std::min(toneHz, 2800.0f); mod *= 0.6f; }
    else if (type == 2) { mod *= 0.08f; }
    else if (type == 3) { mod = mod * 2.6f + 0.15f; }
    else if (type == 4) { mod *= 0.1f; }
    else if (type == 5) { toneHz = std::min(toneHz, 2300.0f); mod = mod * 1.4f + 0.1f; }
    const float target = std::clamp(timeS, 0.02f, 2.5f) * (float)SR;
    tSm += (target - tSm) * 0.00012f;   // ~170 ms
    send += ((on ? 1.0f : 0.0f) - send) * 0.002f;
    lfo += 2 * (float)PI * std::clamp(rateHz, 0.05f, 8.0f) / (float)SR; if (lfo > 2 * (float)PI) lfo -= 2 * (float)PI;
    float d = tSm + mod * 0.0018f * (float)SR * std::sin(lfo);
    float rp = (float)w - d; while (rp < 0) rp += N;
    int i0 = (int)rp; float fr = rp - i0;
    float y = buf[i0 & (N - 1)] * (1 - fr) + buf[(i0 + 1) & (N - 1)] * fr;
    if (type == 4) {
      // Dos lecturas que retroceden con ventanas de Hann cruzadas: suma constante, sin chasquidos.
      const float L = std::min(tSm, (float)(N / 2 - 64)); rph += 1.0f; if (rph >= L) rph -= L;
      y = 0;
      for (int t = 0; t < 2; t++) {
        float p = rph + t * L * 0.5f; if (p >= L) p -= L;
        float q = (float)w - 1.0f - 2.0f * p; while (q < 0) q += N;
        const int j = (int)q; const float fj = q - j, wv = std::sin((float)PI * p / L);
        y += (buf[j & (N - 1)] * (1 - fj) + buf[(j + 1) & (N - 1)] * fj) * wv * wv;
      }
    }
    // Repeticiones: más oscuras cada vuelta (paso bajo), sin graves que embarren y saturación suave.
    lp.setHz(type == 2 ? toneHz * 1.8f : toneHz);
    float f = lp.run(y);
    if (type == 1) f = lp2.run(f);
    hpZ += (type == 5 ? 0.07f : 0.016f) * (f - hpZ); f -= hpZ;
    if (type == 5) { f = std::round(std::tanh(f * 8.0f) * 20.0f) / 160.0f; y = std::tanh(y * 3.0f) / 3.0f; }
    float in;
    if (type == 2) in = x * send + f * fb;
    else if (type == 1) in = x * send + std::tanh(f * fb * 1.7f) / 1.6f;
    else in = x * send + std::tanh(f * fb * 1.05f) / 1.05f;
    buf[w] = std::isfinite(in) ? in : 0.0f; w = (w + 1) & (N - 1);
    return y;
  }
};
// Reverb: red de 8 líneas realimentadas (FDN) con mezcla de Hadamard, difusores de entrada y
// amortiguación de agudos en cada vuelta. Larga y suave, pensada para ambientes.
struct Allpass {
  std::vector<float> b; int i = 0; float g;
  Allpass(int n, float g_) : b(n, 0.0f), g(g_) {}
  inline float run(float x) { float v = b[i]; float u = x + g * v; b[i] = u; i = (i + 1) % (int)b.size(); return v - g * u; }
};
struct HallReverb {
  static constexpr int L = 8;
  const int len[L] = {1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797};
  std::vector<float> line[L]; int pos[L] = {0};
  OnePole damp[L];
  float gain[L] = {0};
  std::vector<float> pre = std::vector<float>(8192, 0.0f); int pw = 0;
  Allpass ap[4] = {Allpass(142, 0.7f), Allpass(107, 0.7f), Allpass(379, 0.65f), Allpass(277, 0.65f)};
  float lastDecay = -1, lastTone = -1, send = 0, lfo = 0, lfo2 = 0, shFb = 0;
  // Tipo: 0 hall, 1 sala (líneas cortas), 2 plate (denso y brillante), 3 muelle (corto, con dispersión),
  // 4 gated (cola cortada en seco, de los 80) y 5 ambiente (la cola crece poco a poco, como un pad).
  int type = 0, rl[L] = {0}; float scl = 1.0f;
  Allpass disp[10] = {Allpass(3, 0.6f), Allpass(4, 0.6f), Allpass(3, 0.6f), Allpass(5, 0.6f), Allpass(4, 0.6f),
                      Allpass(3, 0.6f), Allpass(5, 0.6f), Allpass(4, 0.6f), Allpass(3, 0.6f), Allpass(4, 0.6f)};
  OnePole springLp;
  Allpass bloom[5] = {Allpass(1801, 0.62f), Allpass(2311, 0.62f), Allpass(2953, 0.6f), Allpass(3593, 0.6f), Allpass(4271, 0.58f)};
  float gEnv = 0, gG = 0; int gSince = 1 << 30;
  // Shimmer: transpositor de octava (dos lecturas a doble velocidad con ventanas cruzadas) realimentado.
  static constexpr int SHN = 8192; std::vector<float> shb = std::vector<float>(SHN, 0.0f); int shw = 0; float shPh = 0;
  OnePole shLp; float shHpZ = 0;
  inline float octave(float x) {
    shb[shw] = x; shw = (shw + 1) & (SHN - 1);
    const float win = 2400.0f; shPh += 1.0f; if (shPh >= win) shPh -= win;
    float acc = 0;
    for (int t = 0; t < 2; t++) {
      float ph = shPh + t * win * 0.5f; if (ph >= win) ph -= win;
      // La lectura se acerca a la escritura 1 muestra por muestra: avanza al doble de velocidad (una octava).
      float rp = (float)shw - (win + 64.0f) + ph; while (rp < 0) rp += SHN;
      int i0 = (int)rp; float fr = rp - i0; float v = shb[i0 & (SHN - 1)] * (1 - fr) + shb[(i0 + 1) & (SHN - 1)] * fr;
      acc += v * std::sin((float)PI * ph / win);
    }
    return acc * 0.7071f;
  }
  void clear() {
    for (auto& l : line) std::fill(l.begin(), l.end(), 0.0f);
    std::fill(pre.begin(), pre.end(), 0.0f); std::fill(shb.begin(), shb.end(), 0.0f);
    for (auto& a : ap) std::fill(a.b.begin(), a.b.end(), 0.0f);
    for (auto& a : bloom) std::fill(a.b.begin(), a.b.end(), 0.0f);
    for (auto& a : disp) std::fill(a.b.begin(), a.b.end(), 0.0f);
    send = 0; shFb = 0; shHpZ = 0; gEnv = 0; gG = 0; gSince = 1 << 30;
  }
  HallReverb() { for (int k = 0; k < L; k++) { line[k].assign(len[k] + 64, 0.0f); rl[k] = len[k]; } shLp.setHz(5000); springLp.setHz(4200); }
  inline float run(float x, bool on, float decayS, float preMs, float toneHz, float mod = 0.3f, float shim = 0.0f, int ty = 0) {
    ty = std::clamp(ty, 0, 5);
    if (ty != type) {
      type = ty; lastDecay = -1; lastTone = -1;
      const float sc[6] = {1.0f, 0.34f, 0.58f, 0.22f, 0.5f, 1.0f};
      scl = sc[ty]; for (int k = 0; k < L; k++) rl[k] = std::max(40, (int)(len[k] * sc[ty]) | 1);
      const float g = ty == 2 ? 0.76f : 0.7f; for (int a = 0; a < 2; a++) ap[a].g = g;
    }
    if (decayS != lastDecay) { lastDecay = decayS; float T = std::clamp(decayS, 0.2f, 20.0f); if (ty == 1) T = std::min(T, 2.5f); else if (ty == 3) T = std::min(T, 4.0f); else if (ty == 4) T = 2.5f;
      for (int k = 0; k < L; k++) gain[k] = std::pow(10.0f, -3.0f * rl[k] / (T * (float)SR)); }
    if (toneHz != lastTone) { lastTone = toneHz; const float th = std::min(toneHz * (ty == 2 ? 1.4f : 1.0f) / std::sqrt(scl), 16000.0f); for (int k = 0; k < L; k++) damp[k].setHz(th); }
    send += ((on ? 1.0f : 0.0f) - send) * 0.002f;
    pre[pw] = x * send; const int pd = (int)(std::clamp(preMs, 0.0f, 150.0f) * 0.001f * (float)SR);
    float in = pre[(pw - pd + 8192) & 8191]; pw = (pw + 1) & 8191;
    // Shimmer: la cola transpuesta una octava vuelve a entrar (sin graves y con agudos suaves).
    if (shim > 0.001f) { float sh = shLp.run(octave(shFb)); shHpZ += (sh - shHpZ) * 0.05f; sh -= shHpZ; in += sh * shim * 0.6f; }
    for (auto& a : ap) in = a.run(in);
    if (ty == 5) for (auto& a : bloom) in = a.run(in);
    // Lectura (dos líneas con un leve vaivén para que la cola no suene metálica).
    lfo += 2 * (float)PI * 0.3f / (float)SR; if (lfo > 2 * (float)PI) lfo -= 2 * (float)PI;
    lfo2 += 2 * (float)PI * 0.47f / (float)SR; if (lfo2 > 2 * (float)PI) lfo2 -= 2 * (float)PI;
    const float dep = (2.0f + std::clamp(mod, 0.0f, 1.0f) * 28.0f) * (ty == 0 ? 1.0f : 0.4f);
    float o[L];
    for (int k = 0; k < L; k++) {
      const int n = (int)line[k].size();
      if (k < 4) {
        const float lf = k < 2 ? std::sin(lfo) : std::sin(lfo2);
        float rp = pos[k] - rl[k] - ((k & 1) ? -1 : 1) * dep * lf - (dep + 1.0f); while (rp < 0) rp += n;
        int i0 = (int)rp; float fr = rp - i0; o[k] = line[k][i0 % n] * (1 - fr) + line[k][(i0 + 1) % n] * fr;
      } else o[k] = line[k][(pos[k] - rl[k] + n) % n];
    }
    // Hadamard 8×8 (rápida) normalizada.
    float h[L]; for (int k = 0; k < L; k++) h[k] = o[k];
    for (int st = 1; st < L; st <<= 1) for (int i = 0; i < L; i += st * 2) for (int j = i; j < i + st; j++) { float a = h[j], b = h[j + st]; h[j] = a + b; h[j + st] = a - b; }
    const float nrm = 0.35355339f;
    float out = 0;
    for (int k = 0; k < L; k++) {
      float v = damp[k].run(h[k] * nrm * gain[k]) + in * 0.5f;
      line[k][pos[k]] = std::isfinite(v) ? v : 0.0f; pos[k] = (pos[k] + 1) % (int)line[k].size();
      out += (k & 1 ? -o[k] : o[k]);
    }
    shFb = out * 0.5f;
    if (ty == 3) { for (auto& a : disp) out = a.run(out); out = springLp.run(out) * 1.1f; }
    else if (ty == 4) {
      // Puerta: abierta mientras llega señal y «Duración» × 0,12 s después (0,06–1,4 s); luego cierra en 8 ms.
      const float ax = std::fabs(x) * send; gEnv += (ax - gEnv) * (ax > gEnv ? 0.05f : 0.0005f);
      if (gEnv > 0.004f) gSince = 0; else if (gSince < (1 << 30)) gSince++;
      const float hold = std::clamp(decayS * 0.12f, 0.06f, 1.4f) * (float)SR;
      gG += ((gSince < hold ? 1.0f : 0.0f) - gG) * (gSince < hold ? 0.02f : 0.0026f);
      out *= gG * 1.3f;
    }
    else if (ty == 1) out *= 1.25f;
    return out * 1.0f;
  }
};

// Modulación: 0 chorus, 1 flanger, 2 phaser, 3 trémolo, 4 vibrato. Mono, con fundido al encender y apagar.
struct ModFx {
  static constexpr int N = 4096;
  std::vector<float> buf = std::vector<float>(N, 0.0f); int w = 0;
  float ph = 0, ph2 = 0, s = 0, fbZ = 0, apZ[6] = {0}, apX[6] = {0}, xLp = 0, env = 0, svL = 0, svB = 0, rotA = 0;
  inline float tap(float dS) { float rp = (float)w - dS; while (rp < 0) rp += N; int i0 = (int)rp; float fr = rp - i0; return buf[i0 & (N - 1)] * (1 - fr) + buf[(i0 + 1) & (N - 1)] * fr; }
  inline float run(float x, bool on, int type, float rateHz, float depth, float mix, float fb) {
    s += ((on ? 1.0f : 0.0f) - s) * 0.002f;
    if (!on && s < 1e-4f) { buf[w] = x; w = (w + 1) & (N - 1); fbZ = 0; return x; }
    ph += 2 * (float)PI * std::clamp(rateHz, 0.05f, 12.0f) / (float)SR; if (ph > 2 * (float)PI) ph -= 2 * (float)PI;
    const float l = std::sin(ph), u = 0.5f + 0.5f * l, ms = 0.001f * (float)SR;
    float y = x;
    switch (type) {
      case 0: { buf[w] = x; const float a = tap((7.0f + depth * 5.0f * u) * ms), b = tap((11.0f + depth * 4.0f * (0.5f + 0.5f * std::cos(ph))) * ms);
                y = x * (1 - 0.5f * mix) + (a + b) * 0.42f * mix; break; }
      case 1: { const float wet = tap((0.25f + depth * 4.0f * u) * ms);
                const float in = x + wet * std::clamp(fb, -0.9f, 0.9f); buf[w] = std::isfinite(in) ? in : 0.0f;
                y = x * (1 - 0.5f * mix) + wet * 0.5f * mix; break; }
      case 2: { const float fc = 180.0f * std::pow(2.0f, (1.0f + depth * 3.5f) * u);
                const float t = std::tan((float)PI * std::min(fc, 9000.0f) / (float)SR), c = (t - 1) / (t + 1);
                float v = x + fbZ * std::clamp(fb, 0.0f, 0.85f);
                for (int k = 0; k < 6; k++) { const float o = c * v + apX[k] - c * apZ[k]; apX[k] = v; apZ[k] = o; v = o; }
                fbZ = std::isfinite(v) ? v : 0.0f; buf[w] = x;
                y = x * (1 - 0.5f * mix) + v * 0.5f * mix; break; }
      case 3: { buf[w] = x; const float sq = std::tanh(l * 2.5f) / std::tanh(2.5f);   // seno algo cuadrado, como un ampli
                const float g = 1 - depth * (0.5f + 0.5f * sq); y = x * (1 - mix) + x * g * mix; break; }
      case 4: { buf[w] = x; const float wet = tap((5.0f + depth * 3.0f * l) * ms); y = x * (1 - mix) + wet * mix; break; }
      case 5: {   // Rotativo: bocina (agudos) con efecto Doppler y volumen que gira; tambor (graves) más lento.
        buf[w] = x; xLp += 0.075f * (x - xLp);
        ph2 += 2 * (float)PI * std::clamp(rateHz, 0.05f, 12.0f) * 0.86f / (float)SR; if (ph2 > 2 * (float)PI) ph2 -= 2 * (float)PI;
        const float hp = tap((1.4f + depth * 1.1f * (0.5f + 0.5f * l)) * ms) - xLp * 1.0f;
        const float horn = hp * (1 - 0.45f * depth * (0.5f + 0.5f * std::cos(ph)));
        const float drum = xLp * (1 - 0.3f * depth * (0.5f + 0.5f * std::sin(ph2)));
        y = x * (1 - mix) + (horn + drum) * mix; break; }
      case 6: {   // Uni-vibe: cuatro etapas desfasadas a distinta frecuencia, con un vaivén de bombilla (asimétrico).
        buf[w] = x; const float sh = u * u * (3 - 2 * u), m4[4] = {1.0f, 2.6f, 6.0f, 14.0f};
        float v = x;
        for (int k = 0; k < 4; k++) {
          const float fc = 90.0f * m4[k] * std::pow(2.0f, depth * 2.4f * sh);
          const float t = std::tan((float)PI * std::min(fc, 12000.0f) / (float)SR), c = (t - 1) / (t + 1);
          const float o = c * v + apX[k] - c * apZ[k]; apX[k] = v; apZ[k] = o; v = o;
        }
        y = x * (1 - 0.5f * mix) + v * 0.5f * mix; break; }
      case 7: {   // Trémolo armónico: graves y agudos laten a destiempo.
        buf[w] = x; xLp += 0.09f * (x - xLp); const float hi = x - xLp;
        const float gl = 1 - depth * (0.5f + 0.5f * l), gh = 1 - depth * (0.5f - 0.5f * l);
        y = x * (1 - mix) + (xLp * gl + hi * gh) * mix * 1.15f; break; }
      default: {  // Auto-wah: un filtro que se abre con la fuerza de la púa.
        buf[w] = x; const float ax = std::fabs(x);
        env += (ax - env) * (ax > env ? 0.02f : 0.0006f);
        const float e = std::clamp(env * (6.0f + depth * 60.0f), 0.0f, 1.0f);
        const float fc = 280.0f * std::pow(2.0f, e * 3.6f), f1 = 2 * std::sin((float)PI * std::min(fc, 6000.0f) / (float)SR);
        const float q = 1.0f / (1.2f + std::clamp(fb, 0.0f, 0.9f) * 7.0f);
        const float hp = x - svL - q * svB; svB += f1 * hp; svL += f1 * svB;
        if (!std::isfinite(svB) || !std::isfinite(svL)) { svB = 0; svL = 0; }
        y = x * (1 - mix) + svB * std::pow(q, 0.75f) * 2.4f * mix; break; }
    }
    w = (w + 1) & (N - 1);
    return x + (y - x) * s;
  }
};

// Modelo NAM listo para el hilo de audio.
struct NamSlot {
  std::unique_ptr<nam::DSP> dsp;
  float trim = 1.0f;  // iguala sonoridad (−18 dB de referencia)
  std::string name;
};

// ── Parámetros (los toca el hilo de control; el de audio los lee) ────────────
struct Params {
  std::atomic<float> inputDb{0}, gateDb{-62}, volumeDb{-6}, masterDb{0}, gateHoldMs{150}, gateRelMs{150}, gateRangeDb{-80};
  std::atomic<bool> gateOn{true}, ampOn{true}, cabOn{true};
  std::atomic<bool> pedOn[3] = {true, true, true};          // «pedal», «pedal2», «pedal3»
  std::atomic<float> bass{0}, mid{0}, treble{0}, presence{0};
  std::atomic<float> ampLevel{0};                  // ajuste fino del usuario por modelo (dB)
  std::atomic<float> pedLevel[3] = {0.0f, 0.0f, 0.0f};
  // Orden de la cadena: bloques de 4 bits (0 pedal, 1 amp, 2 cab, 3 EQ, 4 pedal2, 5 pedal3, 6 mod), el primero
  // en los bits bajos; 0xF marca el final.
  std::atomic<uint32_t> order{0xFFFF3210u};
  std::atomic<bool> eqDirty{true};
  // Ambiente: tiempos en ms y s, repeticiones y mezclas en %, tonos en kHz.
  std::atomic<bool> delayOn{false}, reverbOn{false};
  std::atomic<float> delayMs{380}, delayFb{30}, delayMix{25}, delayTone{4.5f}, delayMod{20};
  std::atomic<float> reverbDecay{2.5f}, reverbMix{25}, reverbPre{20}, reverbTone{6};
  // Compresor (después de la puerta, antes de los pedales) y cortes de graves y agudos del final.
  std::atomic<bool> compOn{false};
  std::atomic<float> compSustain{40}, compAttack{10}, compLevel{0}, compBlend{70};
  std::atomic<float> lowCut{70}, highCut{9500};
  // Ajustes por bloque: drive (ganancia a la entrada del modelo) y tono; tono del ampli como en un ampli real;
  // nivel del gabinete; EQ de estudio; cortes y «ducking» del ambiente.
  std::atomic<float> pedDrive[3] = {0.0f, 0.0f, 0.0f}, pedTone[3] = {0.0f, 0.0f, 0.0f};
  std::atomic<float> ampDrive{0}, ampBass{0}, ampMid{0}, ampTreble{0}, ampPresence{0};
  std::atomic<float> cabLevel{0};
  std::atomic<float> lowMid{0}, highMid{0}, air{0};
  std::atomic<float> delayLowCut{150}, delayDuck{0}, delayRate{0.55f}, reverbLowCut{200}, reverbDuck{0};
  // Mezcla limpia de cada pedal (100 = solo el pedal) y reverb con modulación y «shimmer» (octava arriba).
  std::atomic<float> pedMix[3] = {100.0f, 100.0f, 100.0f};
  std::atomic<float> reverbMod{30}, reverbShimmer{0};
  // Modulación (bloque «mod») y tipos de delay y reverb.
  std::atomic<bool> modOn{false};
  std::atomic<float> modType{0}, modRate{0.8f}, modDepth{50}, modMix{50}, modFb{0}, delayType{0}, reverbType{0};
};

// Almacén de modelos e IR ya cargados (solo lo toca el hilo de control). Lo que suena
// son punteros a estas entradas: cambiar de escena es cambiar un puntero, sin cargar nada.
static std::map<std::string, std::unique_ptr<NamSlot>> gNam;
static std::map<std::string, std::unique_ptr<Fir>> gIr;

// ── Estado del motor ────────────────────────────────────────────────────────
struct Engine {
  ma_context ctx{};
  bool ctxOk = false;
  ma_device dev{};
  bool running = false;
  Params p;

  std::atomic<NamSlot*> amp{nullptr};
  std::atomic<NamSlot*> ped[3] = {nullptr, nullptr, nullptr};
  std::atomic<Fir*> cab{nullptr};
  std::string cabName;

  // Filtros (hilo de audio) y sus coeficientes nuevos (hilo de control).
  Biquad lowCut, highCut, bass, mid, treble, presence, lowMidQ, highMidQ, airQ;
  Biquad nLowCut, nHighCut, nBass, nMid, nTreble, nPresence, nLowMid, nHighMid, nAir;
  // Tono de cada bloque NAM (0–2 pedales: un estante de agudos; 3 ampli: graves, medios, agudos, presencia).
  Biquad slotEq[4][4]; float slotEqKey[4] = {1e9f, 1e9f, 1e9f, 1e9f}; float sDrive[4] = {1, 1, 1, 1};
  Biquad dlyHp, revHp; float dlyHpHz = -1, revHpHz = -1, duckEnv = 0, sDuckD = 1, sDuckR = 1;
  std::mutex eqMx;

  // Estado del hilo de audio.
  float gEnv = 0, gGain = 1; bool gOpen = true; int gHold = 0;
  float sIn = 1, sVol = 0.5f, sCab = 1;
  float limGain = 1;
  // Huecos NAM (0–2 pedales, 3 ampli): mezcla (encendido) y ganancia suavizadas, sin chasquidos.
  float sMix[4] = {1, 1, 1, 1}, sGain[4] = {1, 1, 1, 1};
  NamSlot* lastPtr[4] = {nullptr, nullptr, nullptr, nullptr};
  // Cambio de escena: el hilo de control deja aquí lo nuevo y el de audio lo aplica en un
  // fundido corto (baja ~4 ms, cambia todo a la vez entre dos bloques y sube ~8 ms).
  struct Pending { uint32_t mask = 0; NamSlot* amp = nullptr; NamSlot* ped[3] = {nullptr, nullptr, nullptr}; Fir* cab = nullptr; uint32_t order = 0; } pendV;
  std::atomic<bool> pend{false};
  int fadeState = 0;   // 0 nada, 1 bajando, 2 subiendo
  float fadeG = 1;
  std::vector<double> bufA, bufB, bufC;
  std::vector<float> gPost;   // ganancia de la puerta por muestra, para el segundo punto (después del ampli)
  TapeDelay dly; HallReverb rev; float sDMix = 0, sRMix = 0; bool dClr = true, rClr = true;
  ModFx mod;
  float cEnv = -120, cGr = 1, sComp = 0;   // compresor: detector (dB), ganancia y fundido de encendido
  std::atomic<float> compGrDb{0};
  std::vector<float> mono;

  // Medidores.
  std::atomic<float> peakIn{0}, peakOut{0}, cpu{0};
  std::atomic<bool> gateOpenFlag{true};
  std::atomic<int> xruns{0};
  double blockUs = 0;

  // Medición de latencia.
  std::atomic<int> measureState{0};  // 0 no, 1 armado, 2 midiendo
  std::vector<float> measureBuf;
  size_t measurePos = 0;
  std::atomic<long> measureResult{-1};
} E;

static void rebuildEq() {
  Biquad lc, hc, b, m, t, pr;
  bool cabOn = E.p.cabOn.load() && E.cab.load() != nullptr;
  (void)cabOn;
  lc.set("hp", std::clamp(E.p.lowCut.load(), 20.0f, 400.0f), 0.707, 0);
  hc.set("lp", std::clamp(E.p.highCut.load(), 2000.0f, 20000.0f), 0.707, 0);
  b.set("ls", 120, 0.707, E.p.bass.load());
  m.set("peak", 750, 0.8, E.p.mid.load());
  t.set("hs", 3200, 0.707, E.p.treble.load());
  pr.set("peak", 5200, 1.1, E.p.presence.load());
  Biquad lm, hm, ai;
  lm.set("peak", 300, 1.0, E.p.lowMid.load()); hm.set("peak", 2200, 1.0, E.p.highMid.load()); ai.set("hs", 10000, 0.707, E.p.air.load());
  std::lock_guard<std::mutex> lk(E.eqMx);
  E.nLowCut = lc; E.nHighCut = hc; E.nBass = b; E.nMid = m; E.nTreble = t; E.nPresence = pr; E.nLowMid = lm; E.nHighMid = hm; E.nAir = ai;
  E.p.eqDirty = true;
}

// Un hueco NAM. Encender/apagar funde con la señal sin procesar (~20 ms) y el nivel se suaviza.
// Devuelve true si el resultado quedó en `out`.
static inline bool runSlot(int idx, NamSlot* s, bool on, double* in, double* out, int n, float userDb) {
  const float sm = 1 - std::exp(-1.0f / (0.006f * (float)SR));
  const float gT = s ? (float)(s->trim * std::pow(10.0, userDb / 20.0)) : 1.0f;
  if (s != E.lastPtr[idx]) { E.lastPtr[idx] = s; E.sGain[idx] = gT; }   // modelo nuevo (dentro del fundido de escena)
  if (!s) { E.sMix[idx] = 0; return false; }
  const float target = on ? 1.0f : 0.0f;
  if (!on && E.sMix[idx] < 1e-4f) { E.sMix[idx] = 0; return false; }   // apagado del todo: no gasta procesador
  // Drive: ganancia a la entrada del modelo (más o menos saturación), compensada a medias a la salida.
  const float dDb = idx < 3 ? E.p.pedDrive[idx].load() : E.p.ampDrive.load();
  const float dT = std::pow(10.0f, std::clamp(dDb, -24.0f, 24.0f) / 20.0f);
  float dr = E.sDrive[idx];
  double* pre = E.bufC.data();
  for (int i = 0; i < n; i++) { dr += (dT - dr) * sm; pre[i] = in[i] * dr; }
  E.sDrive[idx] = dr;
  double* ip[1] = {pre};
  double* op[1] = {out};
  s->dsp->process(ip, op, n);
  // Tono del bloque (se recalcula solo cuando cambia).
  float t0, t1 = 0, t2 = 0, t3 = 0;
  if (idx < 3) t0 = E.p.pedTone[idx].load(); else { t0 = E.p.ampBass.load(); t1 = E.p.ampMid.load(); t2 = E.p.ampTreble.load(); t3 = E.p.ampPresence.load(); }
  const float key = t0 * 1.0f + t1 * 101.0f + t2 * 10007.0f + t3 * 1000003.0f;
  if (key != E.slotEqKey[idx]) {
    E.slotEqKey[idx] = key; auto& q = E.slotEq[idx];
    if (idx < 3) { q[0].set("hs", 1800, 0.707, t0); }
    else { q[0].set("ls", 110, 0.707, t0); q[1].set("peak", 650, 0.7, t1); q[2].set("hs", 2800, 0.707, t2); q[3].set("peak", 5500, 1.0, t3); }
  }
  const bool flat = idx < 3 ? t0 == 0 : (t0 == 0 && t1 == 0 && t2 == 0 && t3 == 0);
  const float comp = std::pow(dr, -0.5f);   // compensación parcial del drive
  float g = E.sGain[idx], m = E.sMix[idx];
  const float bl = idx < 3 ? std::clamp(E.p.pedMix[idx].load(), 0.0f, 100.0f) * 0.01f : 1.0f;
  auto& q = E.slotEq[idx];
  for (int i = 0; i < n; i++) {
    g += (gT - g) * sm; m += (target - m) * sm;
    float y = (float)out[i] * comp;
    if (!flat) { y = q[0].run(y); if (idx == 3) y = q[3].run(q[2].run(q[1].run(y))); }
    const float w = m * bl;
    out[i] = in[i] * (1 - w) + y * g * w;
  }
  E.sGain[idx] = g; E.sMix[idx] = (on && m > 0.9999f) ? 1.0f : m;
  return true;
}
// Aplica lo que dejó el hilo de control (solo el hilo de audio, entre dos bloques).
static void commitPending() {
  const auto& v = E.pendV;
  if (v.mask & 1) E.amp = v.amp;
  for (int i = 0; i < 3; i++) if (v.mask & (2u << i)) E.ped[i] = v.ped[i];
  if (v.mask & 16) E.cab = v.cab;
  if (v.mask & 32) E.p.order = v.order;
  E.pend.store(false, std::memory_order_release);
}

// ── Hilo de audio ────────────────────────────────────────────────────────────
static void processBlock(const float* in, int inCh, float* out, int outCh, ma_uint32 frames);
static void onAudio(ma_device* d, void* pOut, const void* pIn, ma_uint32 frames) {
  auto t0 = std::chrono::steady_clock::now();
  float* out = (float*)pOut;
  const float* in = (const float*)pIn;
  const int outCh = (int)d->playback.channels, inCh = (int)d->capture.channels;

  // Medición de latencia: un clic y se busca cuándo vuelve por la entrada.
  int ms = E.measureState.load();
  if (ms) {
    for (ma_uint32 i = 0; i < frames; i++) {
      float x = in ? in[i * inCh] : 0.0f;
      float y = 0;
      if (ms == 1 && i < 8) y = (i % 2) ? -0.5f : 0.5f;
      if (E.measurePos < E.measureBuf.size()) E.measureBuf[E.measurePos++] = x;
      for (int c = 0; c < outCh; c++) out[i * outCh + c] = y;
    }
    if (ms == 1) E.measureState = 2;
    if (E.measurePos >= E.measureBuf.size()) {
      float peak = 0; for (float v : E.measureBuf) peak = std::max(peak, std::fabs(v));
      long at = -1;
      if (peak > 0.02f) for (size_t i = 0; i < E.measureBuf.size(); i++) if (std::fabs(E.measureBuf[i]) > peak * 0.3f) { at = (long)i; break; }
      E.measureResult = at;
      E.measureState = 0;
    }
    return;
  }

  processBlock(in, inCh, out, outCh, frames);
  double us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - t0).count();
  double load = us / (frames / SR * 1e6);
  float prev = E.cpu.load();
  E.cpu = (float)std::max(load, prev * 0.98);
}

// Afinador: con él encendido se guarda la entrada (sin ganancia ni puerta) en un anillo y la salida
// se silencia; el hilo de medidores calcula la nota.
static constexpr uint32_t TUN_N = 8192;
static float gTunBuf[TUN_N];
static std::atomic<uint32_t> gTunW{0};
static std::atomic<bool> gTuner{false};

// La cadena completa. La usan el audio en directo y el render sin conexión (mismo sonido).
static void processBlock(const float* in, int inCh, float* out, int outCh, ma_uint32 frames) {
  // Coeficientes nuevos de EQ, si los hay (sin esperar nunca).
  if (E.p.eqDirty.load() && E.eqMx.try_lock()) {
    E.lowCut.copyCoefs(E.nLowCut); E.highCut.copyCoefs(E.nHighCut); E.bass.copyCoefs(E.nBass);
    E.mid.copyCoefs(E.nMid); E.treble.copyCoefs(E.nTreble); E.presence.copyCoefs(E.nPresence);
    E.lowMidQ.copyCoefs(E.nLowMid); E.highMidQ.copyCoefs(E.nHighMid); E.airQ.copyCoefs(E.nAir);
    E.p.eqDirty = false; E.eqMx.unlock();
  }

  const int n = (int)std::min<ma_uint32>(frames, MAXF);
  const float inT = dbToLin(E.p.inputDb.load()), volT = dbToLin(E.p.volumeDb.load() + E.p.masterDb.load());
  const bool gateOn = E.p.gateOn.load();
  const float thOpen = dbToLin(E.p.gateDb.load()), thClose = thOpen * 0.5f;
  const float envA = 1 - std::exp(-1.0f / (0.0005f * (float)SR)), envR = 1 - std::exp(-1.0f / (0.02f * (float)SR));
  const float gA = 1 - std::exp(-1.0f / (0.001f * (float)SR)), gR = 1 - std::exp(-1.0f / (std::clamp(E.p.gateRelMs.load(), 5.0f, 2000.0f) * 0.001f * (float)SR));
  const float gFloor = dbToLin(std::clamp(E.p.gateRangeDb.load(), -120.0f, 0.0f));
  const int gHoldN = (int)(std::clamp(E.p.gateHoldMs.load(), 0.0f, 2000.0f) * 0.001f * SR);
  const float sm = 1 - std::exp(-1.0f / (0.01f * (float)SR));
  float pkIn = E.peakIn.load(), pOutPk = E.peakOut.load();
  const bool tun = gTuner.load(std::memory_order_relaxed);
  uint32_t tw = gTunW.load(std::memory_order_relaxed);

  // 1) entrada, ganancia y puerta
  for (int i = 0; i < n; i++) {
    float x = in ? in[i * inCh] : 0.0f;
    if (tun) gTunBuf[tw++ & (TUN_N - 1)] = x;
    float ax = std::fabs(x);
    if (ax > pkIn) pkIn = ax;
    E.sIn += (inT - E.sIn) * sm;
    x *= E.sIn;
    E.gEnv += (std::fabs(x) - E.gEnv) * (std::fabs(x) > E.gEnv ? envA : envR);
    if (gateOn) {
      if (E.gEnv > thOpen) { E.gOpen = true; E.gHold = gHoldN; }
      else if (E.gEnv < thClose) { if (E.gHold > 0) E.gHold--; else E.gOpen = false; }
      float tgt = E.gOpen ? 1.0f : gFloor;
      E.gGain += (tgt - E.gGain) * (tgt > E.gGain ? gA : gR);
    } else E.gGain = 1;
    E.bufA[i] = x * E.gGain;
    // Segundo punto: deja pasar la caída natural (hasta −20 dB) y luego atenúa también el ruido que suben pedales y ampli.
    E.gPost[i] = gateOn ? std::min(1.0f, E.gGain * 10.0f) : 1.0f;
  }
  E.gateOpenFlag = E.gGain > 0.5f;

  // 1b) compresor de estudio: detector de pico en dB, rodilla suave, 4:1, ganancia automática y mezcla en
  //     paralelo (la parte seca conserva el ataque de la púa). Se funde al encender y apagar.
  {
    const bool cOn = E.p.compOn.load();
    const float sus = std::clamp(E.p.compSustain.load(), 0.0f, 100.0f) * 0.01f;
    const float th = -12.0f - sus * 30.0f, ratio = 4.0f, knee = 8.0f;
    const float atk = 1 - std::exp(-1.0f / (std::clamp(E.p.compAttack.load(), 0.5f, 80.0f) * 0.001f * (float)SR));
    const float rel = 1 - std::exp(-1.0f / (0.18f * (float)SR));
    const float makeup = dbToLin(-th * (1 - 1 / ratio) * 0.45f + E.p.compLevel.load());
    const float blend = std::clamp(E.p.compBlend.load(), 0.0f, 100.0f) * 0.01f;
    const float onT = cOn ? 1.0f : 0.0f;
    float grMax = 0;
    if (cOn || E.sComp > 1e-4f) for (int i = 0; i < n; i++) {
      E.sComp += (onT - E.sComp) * sm;
      const float x = (float)E.bufA[i];
      const float lv = 20.0f * std::log10(std::fabs(x) + 1e-9f);
      E.cEnv += (lv - E.cEnv) * (lv > E.cEnv ? atk : rel);
      const float over = E.cEnv - th;
      float grDb = 0;
      if (over > knee / 2) grDb = over * (1 / ratio - 1);
      else if (over > -knee / 2) { const float t = over + knee / 2; grDb = (1 / ratio - 1) * t * t / (2 * knee); }
      if (-grDb > grMax) grMax = -grDb;
      const float wet = x * dbToLin(grDb) * makeup;
      const float y = x * (1 - blend) + wet * blend;
      E.bufA[i] = x + (y - x) * E.sComp;
    }
    E.compGrDb = cOn ? grMax : 0.0f;
  }
  if (tun) gTunW.store(tw, std::memory_order_release);

  // 2) bloques en el orden elegido: pedal NAM, amp NAM, gabinete (con sus filtros) y EQ
  double* cur = E.bufA.data();
  double* nxt = E.bufB.data();
  Fir* fir = E.cab.load();
  const float cabT = (fir && E.p.cabOn.load()) ? 1.0f : 0.0f;
  const float cabG = dbToLin(std::clamp(E.p.cabLevel.load(), -24.0f, 12.0f));
  const uint32_t order = E.p.order.load();
  for (int k = 0; k < 8; k++) {
    const uint32_t id = (order >> (k * 4)) & 0xF;
    if (id == 0xF) break;
    switch (id) {
      case 0: case 4: case 5: { const int pi = id == 0 ? 0 : (int)id - 3; NamSlot* ped = E.ped[pi].load();
        if (runSlot(pi, ped, E.p.pedOn[pi].load(), cur, nxt, n, E.p.pedLevel[pi].load())) std::swap(cur, nxt); break; }
      case 1: { NamSlot* am = E.amp.load();
        if (runSlot(3, am, E.p.ampOn.load(), cur, nxt, n, E.p.ampLevel.load())) std::swap(cur, nxt); break; }
      case 2:
        for (int i = 0; i < n; i++) {
          float x = (float)cur[i];
          E.sCab += (cabT - E.sCab) * sm;
          if (fir) { float w = fir->run(x) * cabG; x = x * (1 - E.sCab) + w * E.sCab; }
          cur[i] = E.highCut.run(E.lowCut.run(x));
        }
        break;
      case 6: {
        const bool mOn = E.p.modOn.load(); const int mt = std::clamp((int)std::lround(E.p.modType.load()), 0, 8);
        const float mr = E.p.modRate.load(), md = std::clamp(E.p.modDepth.load(), 0.0f, 100.0f) * 0.01f;
        const float mm = std::clamp(E.p.modMix.load(), 0.0f, 100.0f) * 0.01f, mf = std::clamp(E.p.modFb.load(), -90.0f, 90.0f) * 0.01f;
        for (int i = 0; i < n; i++) cur[i] = E.mod.run((float)cur[i], mOn, mt, mr, md, mm, mf);
        break; }
      case 3:
        for (int i = 0; i < n; i++) cur[i] = E.airQ.run(E.presence.run(E.highMidQ.run(E.treble.run(E.mid.run(E.lowMidQ.run(E.bass.run((float)cur[i])))))));
        break;
    }
  }

  // 2b) puerta de dos puntos: la misma decisión (tomada con la guitarra limpia) se aplica después del ampli.
  for (int i = 0; i < n; i++) cur[i] *= E.gPost[i];

  // 3) fundido de cambio de escena, volumen y limitador
  if (E.fadeState == 0 && E.pend.load(std::memory_order_acquire)) E.fadeState = 1;
  const float fOut = 1.0f / (0.004f * (float)SR), fIn = 1.0f / (0.008f * (float)SR);
  const bool dOn = E.p.delayOn.load(), rOn = E.p.reverbOn.load();
  const float dTime = E.p.delayMs.load() * 0.001f, dFb = std::clamp(E.p.delayFb.load(), 0.0f, 95.0f) * 0.01f, dTone = E.p.delayTone.load() * 1000.0f, dMod = E.p.delayMod.load() * 0.01f;
  // Al apagarlos, la cola se corta con un fundido corto (~50 ms) y se vacía: no sigue sonando ni vuelve al encender.
  const float dMixT = dOn ? std::clamp(E.p.delayMix.load(), 0.0f, 100.0f) * 0.01f : 0.0f, rMixT = rOn ? std::clamp(E.p.reverbMix.load(), 0.0f, 100.0f) * 0.01f : 0.0f;
  const float rDecay = E.p.reverbDecay.load(), rPre = E.p.reverbPre.load(), rTone = E.p.reverbTone.load() * 1000.0f;
  const float rMod = std::clamp(E.p.reverbMod.load(), 0.0f, 100.0f) * 0.01f, rShim = std::clamp(E.p.reverbShimmer.load(), 0.0f, 100.0f) * 0.01f;
  // Apagados solo se procesan mientras dura el fundido de salida; luego no gastan.
  const bool dActive = dOn || E.sDMix > 1e-5f, rActive = rOn || E.sRMix > 1e-5f;
  if (dOn) E.dClr = false; else if (!dActive && !E.dClr) { E.dly.clear(); E.dClr = true; }
  if (rOn) E.rClr = false; else if (!rActive && !E.rClr) { E.rev.clear(); E.rClr = true; }
  const float dLc = std::clamp(E.p.delayLowCut.load(), 20.0f, 1000.0f), rLc = std::clamp(E.p.reverbLowCut.load(), 20.0f, 1000.0f);
  if (dLc != E.dlyHpHz) { E.dlyHpHz = dLc; E.dlyHp.set("hp", dLc, 0.707, 0); }
  if (rLc != E.revHpHz) { E.revHpHz = rLc; E.revHp.set("hp", rLc, 0.707, 0); }
  const float dDuck = std::clamp(E.p.delayDuck.load(), 0.0f, 100.0f) * 0.01f, rDuck = std::clamp(E.p.reverbDuck.load(), 0.0f, 100.0f) * 0.01f, dRate = E.p.delayRate.load();
  const int dType = std::clamp((int)std::lround(E.p.delayType.load()), 0, 5), rType = std::clamp((int)std::lround(E.p.reverbType.load()), 0, 5);
  const float duA = 1 - std::exp(-1.0f / (0.005f * (float)SR)), duR = 1 - std::exp(-1.0f / (0.35f * (float)SR));
  for (int i = 0; i < n; i++) {
    float x = (float)cur[i];
    if (E.fadeState == 1) E.fadeG = std::max(0.0f, E.fadeG - fOut);
    else if (E.fadeState == 2) { E.fadeG = std::min(1.0f, E.fadeG + fIn); if (E.fadeG >= 1.0f) E.fadeState = 0; }
    x *= E.fadeG * E.fadeG;
    // Ambiente (después del fundido: las colas cruzan los cambios de escena).
    {
      E.sDMix += (dMixT - E.sDMix) * sm; E.sRMix += (rMixT - E.sRMix) * sm;
      // Ducking: mientras tocas el ambiente baja y crece en los huecos (se entienden los arreglos).
      const float ax = std::fabs(x); E.duckEnv += (ax - E.duckEnv) * (ax > E.duckEnv ? duA : duR);
      const float lvl = std::clamp((20.0f * std::log10(E.duckEnv + 1e-9f) + 50.0f) / 35.0f, 0.0f, 1.0f);
      E.sDuckD = 1 - dDuck * 0.85f * lvl; E.sDuckR = 1 - rDuck * 0.85f * lvl;
      if (dActive) x += E.dlyHp.run(E.dly.run(x, dOn, dTime, dFb, dTone, dMod, dRate, dType)) * E.sDMix * E.sDuckD;
      if (rActive) x += E.revHp.run(E.rev.run(x, rOn, rDecay, rPre, rTone, rMod, rShim, rType)) * E.sRMix * E.sDuckR;
    }
    E.sVol += (volT - E.sVol) * sm;
    x *= E.sVol;
    // Limitador: baja rápido si pasa de −1 dBFS, sube despacio. Y un recorte suave por si acaso.
    float a = std::fabs(x) * E.limGain;
    if (a > 0.89f) E.limGain *= 0.89f / a;
    else E.limGain += (1 - E.limGain) * 0.0002f;
    x *= E.limGain;
    if (x > 0.98f) x = 0.98f + 0.02f * std::tanh((x - 0.98f) / 0.02f);
    if (x < -0.98f) x = -0.98f + 0.02f * std::tanh((x + 0.98f) / 0.02f);
    if (!std::isfinite(x)) x = 0;
    if (tun) x = 0;   // afinando: en silencio
    float ax = std::fabs(x);
    if (ax > pOutPk) pOutPk = ax;
    for (int c = 0; c < outCh; c++) out[i * outCh + c] = x;
  }
  for (ma_uint32 i = n; i < frames; i++) for (int c = 0; c < outCh; c++) out[i * outCh + c] = 0;
  E.peakIn = pkIn; E.peakOut = pOutPk;
  // Bajada completa: se cambia todo entre este bloque y el siguiente, que empieza a subir.
  // (Si otro hilo ya lo aplicó, o no queda nada pendiente, simplemente vuelve a subir.)
  if (E.fadeState == 1 && (E.fadeG <= 0.0f || !E.pend.load(std::memory_order_acquire))) { if (E.pend.load(std::memory_order_acquire)) commitPending(); E.fadeState = 2; }
}

// ── Dispositivos ─────────────────────────────────────────────────────────────
static bool ensureCtx() {
  if (E.ctxOk) return true;
  ma_backend backends[] = {ma_backend_wasapi};
  ma_context_config cc = ma_context_config_init();
  if (ma_context_init(backends, 1, &cc, &E.ctx) != MA_SUCCESS) { sendError("context", "No se pudo abrir el audio de Windows (WASAPI)"); return false; }
  E.ctxOk = true;
  return true;
}

static json listDevices() {
  json j = {{"ev", "devices"}, {"playback", json::array()}, {"capture", json::array()}};
  if (!ensureCtx()) return j;
  ma_device_info *pb, *cp; ma_uint32 npb, ncp;
  if (ma_context_get_devices(&E.ctx, &pb, &npb, &cp, &ncp) != MA_SUCCESS) return j;
  for (ma_uint32 i = 0; i < npb; i++) j["playback"].push_back({{"name", pb[i].name}, {"default", (bool)pb[i].isDefault}});
  for (ma_uint32 i = 0; i < ncp; i++) j["capture"].push_back({{"name", cp[i].name}, {"default", (bool)cp[i].isDefault}});
  return j;
}

static bool findDevice(ma_device_type type, const std::string& name, ma_device_id* out) {
  ma_device_info *pb, *cp; ma_uint32 npb, ncp;
  if (ma_context_get_devices(&E.ctx, &pb, &npb, &cp, &ncp) != MA_SUCCESS) return false;
  ma_device_info* list = type == ma_device_type_playback ? pb : cp;
  ma_uint32 cnt = type == ma_device_type_playback ? npb : ncp;
  for (ma_uint32 i = 0; i < cnt; i++) if (name == list[i].name) { *out = list[i].id; return true; }
  for (ma_uint32 i = 0; i < cnt; i++) if (std::string(list[i].name).find(name) != std::string::npos) { *out = list[i].id; return true; }
  return false;
}

static void stopAudio() {
  if (!E.running) return;
  ma_device_uninit(&E.dev);
  E.running = false;
  send({{"ev", "stopped"}});
}

static int gMaxBlock = 1024;
static void resetModels(int maxBlock) {
  gMaxBlock = maxBlock;
  for (auto& kv : gNam) kv.second->dsp->Reset(SR, maxBlock);
}

static bool startAudio(const json& c) {
  stopAudio();
  if (!ensureCtx()) return false;
  ma_device_id inId, outId;
  std::string inName = c.value("in", ""), outName = c.value("out", "");
  bool haveIn = !inName.empty() && findDevice(ma_device_type_capture, inName, &inId);
  bool haveOut = !outName.empty() && findDevice(ma_device_type_playback, outName, &outId);
  if (!inName.empty() && !haveIn) { sendError("start", "No se encontró la entrada: " + inName); return false; }
  if (!outName.empty() && !haveOut) { sendError("start", "No se encontró la salida: " + outName); return false; }

  int period = c.value("period", 64);
  bool exclusive = c.value("exclusive", false);
  ma_device_config dc = ma_device_config_init(ma_device_type_duplex);
  dc.sampleRate = (ma_uint32)SR;
  dc.periodSizeInFrames = (ma_uint32)period;
  dc.periods = (ma_uint32)c.value("periods", 2);
  dc.performanceProfile = ma_performance_profile_low_latency;
  dc.noPreSilencedOutputBuffer = MA_TRUE;
  dc.noClip = MA_TRUE;
  dc.capture.pDeviceID = haveIn ? &inId : nullptr;
  dc.capture.format = ma_format_f32;
  dc.capture.channels = 1;
  dc.capture.shareMode = exclusive ? ma_share_mode_exclusive : ma_share_mode_shared;
  dc.playback.pDeviceID = haveOut ? &outId : nullptr;
  dc.playback.format = ma_format_f32;
  dc.playback.channels = 2;
  dc.playback.shareMode = exclusive ? ma_share_mode_exclusive : ma_share_mode_shared;
  dc.wasapi.usage = ma_wasapi_usage_pro_audio;
  dc.wasapi.noAutoConvertSRC = MA_TRUE;     // necesario para el modo de baja latencia compartido (IAudioClient3)
  dc.wasapi.noDefaultQualitySRC = MA_TRUE;
  dc.wasapi.noAutoStreamRouting = MA_TRUE;
  dc.dataCallback = onAudio;

  ma_result r = ma_device_init(&E.ctx, &dc, &E.dev);
  if (r != MA_SUCCESS) {
    sendError("start", std::string(exclusive ? "La tarjeta no acepta el modo exclusivo" : "No se pudo abrir la tarjeta de sonido") + " (" + ma_result_description(r) + ")");
    return false;
  }
  int maxBlock = (int)std::max(E.dev.playback.internalPeriodSizeInFrames, E.dev.capture.internalPeriodSizeInFrames);
  maxBlock = std::max(maxBlock, period) * 2;
  resetModels(std::min(maxBlock, MAXF));
  if (ma_device_start(&E.dev) != MA_SUCCESS) { ma_device_uninit(&E.dev); sendError("start", "No se pudo arrancar el audio"); return false; }
  E.running = true;
  const auto& pbI = E.dev.playback;
  const auto& cpI = E.dev.capture;
  send({{"ev", "started"},
        {"rate", E.dev.sampleRate},
        {"exclusive", exclusive},
        {"outPeriod", pbI.internalPeriodSizeInFrames}, {"outPeriods", pbI.internalPeriods}, {"outRate", pbI.internalSampleRate},
        {"inPeriod", cpI.internalPeriodSizeInFrames}, {"inPeriods", cpI.internalPeriods}, {"inRate", cpI.internalSampleRate},
        {"in", cpI.name}, {"out", pbI.name},
        {"estimateMs", (pbI.internalPeriodSizeInFrames * pbI.internalPeriods + cpI.internalPeriodSizeInFrames * cpI.internalPeriods) / SR * 1000.0}});
  return true;
}

// ── Carga de modelos e IR (hilo de control) ──────────────────────────────────
static void retireLater(NamSlot* old) { if (!old) return; std::thread([old] { std::this_thread::sleep_for(std::chrono::milliseconds(300)); delete old; }).detach(); }
static void retireLater(Fir* old) { if (!old) return; std::thread([old] { std::this_thread::sleep_for(std::chrono::milliseconds(300)); delete old; }).detach(); }

// Señal de prueba fija: rasgueos de guitarra sintéticos (Karplus-Strong), nivel de guitarra directa
// (pico ≈ −6 dBFS, RMS ≈ −27 dBFS). Sirve para medir el volumen y el consumo de cada modelo.
static const std::vector<double>& testSignal() {
  static std::vector<double> sig;
  if (!sig.empty()) return sig;
  const double notes[][6] = {{82.41, 123.47, 164.81, 207.65, 246.94, 329.63}, {110.0, 164.81, 220.0, 277.18, 329.63, 440.0},
                             {146.83, 220.0, 293.66, 369.99, 440.0, 587.33}, {98.0, 146.83, 196.0, 246.94, 293.66, 392.0}};
  const int len = (int)(SR * 3.2);
  sig.assign(len, 0.0);
  uint32_t rng = 12345;
  auto rnd = [&]() { rng = rng * 1664525u + 1013904223u; return ((rng >> 8) & 0xFFFF) / 32768.0 - 1.0; };
  for (int chord = 0; chord < 4; chord++) {
    int start = (int)(chord * 0.8 * SR);
    for (int s = 0; s < 6; s++) {
      int period = (int)(SR / notes[chord][s]);
      std::vector<double> buf(period);
      for (double& v : buf) v = rnd() * 0.5;
      int off = start + s * (int)(0.012 * SR);  // rasgueo: cuerdas separadas 12 ms
      double prev = 0;
      for (int i = 0, k = 0; off + i < len && i < (int)(0.8 * SR); i++, k = (k + 1) % period) {
        double v = buf[k];
        double nv = 0.4985 * (v + prev);  // filtro de amortiguación
        prev = v; buf[k] = nv;
        sig[off + i] += v * 0.16;
      }
    }
  }
  return sig;
}
static double rmsDb(const double* x, size_t n) { double s = 0; for (size_t i = 0; i < n; i++) s += x[i] * x[i]; return s > 0 ? 10 * std::log10(s / n) : -180; }

// Pasa la señal de prueba por el modelo: devuelve volumen de salida (dB RMS) y consumo (fracción de tiempo real).
static void probeModel(nam::DSP* dsp, double& outDb, double& load) {
  const auto& sig = testSignal();
  std::vector<double> out(sig.size());
  dsp->Reset(SR, 512);
  auto t0 = std::chrono::steady_clock::now();
  for (size_t o = 0; o < sig.size(); o += 512) {
    int n = (int)std::min<size_t>(512, sig.size() - o);
    double* ip[1] = {const_cast<double*>(&sig[o])};
    double* op[1] = {&out[o]};
    dsp->process(ip, op, n);
  }
  double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
  load = ms / (sig.size() / SR * 1000.0);
  size_t skip = (size_t)(0.1 * SR);
  outDb = rmsDb(out.data() + skip, out.size() - skip);
}

// Huecos de modelo NAM: «amp» y los tres pedales.
static int pedIdx(const std::string& s) { return s == "pedal" ? 0 : s == "pedal2" ? 1 : s == "pedal3" ? 2 : -1; }
static std::atomic<NamSlot*>& slotRef(const std::string& s) { const int i = pedIdx(s); return i >= 0 ? E.ped[i] : E.amp; }
static bool inUse(NamSlot* t) { return E.amp.load() == t || E.ped[0].load() == t || E.ped[1].load() == t || E.ped[2].load() == t; }
static void dropEverywhere(NamSlot* t) { if (E.amp.load() == t) E.amp = nullptr; for (auto& p : E.ped) if (p.load() == t) p = nullptr; }

static void loadNam(const json& c) {
  std::string slot = c.value("slot", "amp"), name = c.value("name", "");
  try {
    auto t0 = std::chrono::steady_clock::now();
    auto s = std::make_unique<NamSlot>();
    s->name = name;
    s->dsp = nam::get_dsp(c.at("model"));
    if (!s->dsp) throw std::runtime_error("modelo vacío");
    double expected = s->dsp->GetExpectedSampleRate();
    double meta = s->dsp->HasLoudness() ? s->dsp->GetLoudness() : std::nan("");
    // Volumen medido con la misma señal para todos los modelos: así cambiar de modelo no da saltos.
    // Ampli → −20 dB RMS; pedal → mismo nivel que le entra (como un pedal con el volumen a la unidad).
    double outDb = 0, load = 0;
    probeModel(s->dsp.get(), outDb, load);
    const auto& sig = testSignal();
    double inDb = rmsDb(sig.data() + (size_t)(0.1 * SR), sig.size() - (size_t)(0.1 * SR));
    double target = pedIdx(slot) >= 0 ? inDb : -20.0;
    double trimDb = std::clamp(target - outDb, -36.0, 36.0);
    s->trim = (float)std::pow(10.0, trimDb / 20.0);
    int maxBlock = E.running ? (int)std::max(E.dev.playback.internalPeriodSizeInFrames, E.dev.capture.internalPeriodSizeInFrames) * 2 : 1024;
    s->dsp->Reset(SR, std::min(std::max(maxBlock, 128), MAXF));
    double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    // Clave en el almacén: la que mande la app (escenas) o una por bloque (carga simple de siempre).
    const std::string key = c.value("key", "_" + slot);
    const bool preload = c.value("preload", false);
    auto& active = slotRef(slot);
    NamSlot* fresh = s.get();
    auto it = gNam.find(key);
    if (it != gNam.end()) {            // misma clave: el nuevo sustituye al viejo
      NamSlot* oldp = it->second.get();
      // Los huecos que sonaban con el viejo pasan al nuevo (el mismo archivo puede estar en varios).
      if (E.amp.load() == oldp) E.amp = fresh;
      for (auto& p : E.ped) if (p.load() == oldp) p = fresh;
      retireLater(it->second.release());
      it->second = std::move(s);
    } else gNam[key] = std::move(s);
    if (!preload) active = fresh;
    send({{"ev", "nam"}, {"slot", slot}, {"ok", true}, {"name", name}, {"key", key}, {"preload", preload}, {"loudness", std::isfinite(meta) ? json(meta) : json(nullptr)},
          {"measuredDb", outDb}, {"trimDb", trimDb}, {"cpu", load}, {"expectedRate", expected}, {"loadMs", ms}});
  } catch (const std::exception& e) {
    send({{"ev", "nam"}, {"slot", slot}, {"ok", false}, {"name", name}, {"message", e.what()}});
  }
}

static std::vector<uint8_t> b64decode(const std::string& s) {
  static int T[256]; static bool init = false;
  if (!init) { for (int& v : T) v = -1; const char* a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; for (int i = 0; i < 64; i++) T[(uint8_t)a[i]] = i; init = true; }
  std::vector<uint8_t> out; out.reserve(s.size() * 3 / 4);
  int val = 0, bits = -8;
  for (uint8_t ch : s) { if (T[ch] < 0) continue; val = (val << 6) + T[ch]; bits += 6; if (bits >= 0) { out.push_back((uint8_t)((val >> bits) & 0xFF)); bits -= 8; } }
  return out;
}

static void loadIr(const json& c) {
  auto bytes = b64decode(c.value("samples", ""));
  size_t n = bytes.size() / 4;
  if (n == 0 || n > 48000) { send({{"ev", "ir"}, {"ok", false}, {"message", "IR vacía o demasiado larga"}}); return; }
  std::vector<float> ir(n);
  memcpy(ir.data(), bytes.data(), n * 4);
  const std::string key = c.value("key", "_cab");
  const bool preload = c.value("preload", false);
  auto f = std::make_unique<Fir>(ir);
  Fir* fresh = f.get();
  auto it = gIr.find(key);
  if (it != gIr.end()) {
    Fir* oldp = it->second.get();
    if (E.cab.load() == oldp) E.cab = preload ? nullptr : fresh;
    retireLater(it->second.release());
    it->second = std::move(f);
  } else gIr[key] = std::move(f);
  if (!preload) { E.cabName = c.value("name", ""); E.cab = fresh; }
  rebuildEq();
  send({{"ev", "ir"}, {"ok", true}, {"name", c.value("name", "")}, {"key", key}, {"preload", preload}, {"taps", n}});
}

// Cambio de escena: apunta cada bloque a una entrada del almacén (o a nada).
// Lo que va a empezar a sonar se deja limpio antes (sin restos de la última vez que sonó).
// Orden de la cadena: «amp», «cab» y «eq» una vez cada uno; los pedales («pedal», «pedal2»,
// «pedal3») y la modulación («mod») son opcionales. Devuelve false si la lista no vale.
static bool parseOrder(const json& l, uint32_t& out) {
  if (!l.is_array()) return false;
  static const char* names[7] = {"pedal", "amp", "cab", "eq", "pedal2", "pedal3", "mod"};
  uint32_t o = 0xFFFFFFFFu; int seen = 0, k = 0;
  for (auto& v : l) {
    if (!v.is_string() || k >= 7) return false;
    int id = -1; for (int j = 0; j < 7; j++) if (v.get<std::string>() == names[j]) id = j;
    if (id < 0 || (seen & (1 << id))) return false;
    seen |= 1 << id; o = (o & ~(0xFu << (k * 4))) | ((uint32_t)id << (k * 4)); k++;
  }
  if ((seen & 0xE) != 0xE) return false;
  out = o; return true;
}
// Espera a que el hilo de audio aplique lo pendiente (unos ms). Si el audio no corre, se aplica aquí.
static bool gInRender = false;   // render sin conexión: el «hilo de audio» es este mismo
static void waitPending() {
  if (gInRender) { if (E.pend.load()) commitPending(); return; }
  for (int i = 0; i < 200 && E.pend.load(std::memory_order_acquire); i++) {
    if (!E.running) break;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  if (E.pend.load(std::memory_order_acquire)) commitPending();
}
static void postPending(const Engine::Pending& v) {
  if (!v.mask) return;
  waitPending();
  E.pendV = v;
  if (gInRender) { E.pend.store(true); return; }
  if (!E.running) { commitPending(); return; }
  E.pend.store(true, std::memory_order_release);
  waitPending();
}

// Cambio de escena: apunta cada bloque a una entrada del almacén (o a nada), y opcionalmente el orden.
// Todo cambia a la vez, dentro de un fundido corto. Lo que va a empezar a sonar se deja limpio antes.
static void useScene(const json& c) {
  json missing = json::array();
  waitPending();
  Engine::Pending v;
  auto pick = [&](const char* k, uint32_t bit, std::atomic<NamSlot*>& now, NamSlot*& dst) {
    if (!c.contains(k)) return;
    NamSlot* t = nullptr;
    if (!c[k].is_null()) {
      auto it = gNam.find(c[k].get<std::string>());
      if (it == gNam.end()) { missing.push_back(c[k]); return; }
      t = it->second.get();
    }
    if (t == now.load()) return;
    if (t && !inUse(t)) t->dsp->Reset(SR, gMaxBlock);
    dst = t; v.mask |= bit;
  };
  pick("amp", 1, E.amp, v.amp); pick("pedal", 2, E.ped[0], v.ped[0]); pick("pedal2", 4, E.ped[1], v.ped[1]); pick("pedal3", 8, E.ped[2], v.ped[2]);
  if (c.contains("cab")) {
    Fir* f = nullptr; bool ok = true;
    if (!c["cab"].is_null()) {
      auto it = gIr.find(c["cab"].get<std::string>());
      if (it == gIr.end()) { missing.push_back(c["cab"]); ok = false; }
      else f = it->second.get();
    }
    if (ok && f != E.cab.load()) { if (f) std::fill(f->hist.begin(), f->hist.end(), 0.0f); v.cab = f; v.mask |= 16; }
  }
  uint32_t o;
  if (c.contains("order") && parseOrder(c["order"], o) && o != E.p.order.load()) { v.order = o; v.mask |= 32; }
  postPending(v);
  if (v.mask & 16) rebuildEq();
  send({{"ev", "use"}, {"ok", missing.empty()}, {"missing", missing}});
}
// Libera del almacén lo que ya no usa ninguna escena.
static void keepOnly(const json& c) {
  auto inList = [](const json& l, const std::string& k) { if (!l.is_array()) return true; for (auto& v : l) if (v.is_string() && v.get<std::string>() == k) return true; return false; };
  for (auto it = gNam.begin(); it != gNam.end();) {
    if (it->first[0] == '_' || inList(c.value("nam", json(nullptr)), it->first)) { ++it; continue; }
    NamSlot* p = it->second.get();
    dropEverywhere(p);
    retireLater(it->second.release()); it = gNam.erase(it);
  }
  for (auto it = gIr.begin(); it != gIr.end();) {
    if (it->first[0] == '_' || inList(c.value("ir", json(nullptr)), it->first)) { ++it; continue; }
    if (E.cab.load() == it->second.get()) E.cab = nullptr;
    retireLater(it->second.release()); it = gIr.erase(it);
  }
  send({{"ev", "keep"}, {"nam", gNam.size()}, {"ir", gIr.size()}});
}

static void setParams(const json& c) {
  auto f = [&](const char* k, std::atomic<float>& a) { if (c.contains(k)) a = c[k].get<float>(); };
  auto b = [&](const char* k, std::atomic<bool>& a) { if (c.contains(k)) a = c[k].get<bool>(); };
  f("input", E.p.inputDb); f("gate", E.p.gateDb); f("volume", E.p.volumeDb); f("master", E.p.masterDb); f("gateHold", E.p.gateHoldMs); f("gateRelease", E.p.gateRelMs); f("gateRange", E.p.gateRangeDb);
  b("gateOn", E.p.gateOn); b("ampOn", E.p.ampOn); b("cabOn", E.p.cabOn); f("ampLevel", E.p.ampLevel);
  b("pedalOn", E.p.pedOn[0]); b("pedal2On", E.p.pedOn[1]); b("pedal3On", E.p.pedOn[2]);
  f("pedalLevel", E.p.pedLevel[0]); f("pedal2Level", E.p.pedLevel[1]); f("pedal3Level", E.p.pedLevel[2]);
  f("bass", E.p.bass); f("mid", E.p.mid); f("treble", E.p.treble); f("presence", E.p.presence);
  b("delayOn", E.p.delayOn); b("reverbOn", E.p.reverbOn);
  f("delayMs", E.p.delayMs); f("delayFb", E.p.delayFb); f("delayMix", E.p.delayMix); f("delayTone", E.p.delayTone); f("delayMod", E.p.delayMod);
  b("compOn", E.p.compOn); f("compSustain", E.p.compSustain); f("compAttack", E.p.compAttack); f("compLevel", E.p.compLevel); f("compBlend", E.p.compBlend);
  f("lowCut", E.p.lowCut); f("highCut", E.p.highCut);
  f("pedalDrive", E.p.pedDrive[0]); f("pedal2Drive", E.p.pedDrive[1]); f("pedal3Drive", E.p.pedDrive[2]);
  f("pedalTone", E.p.pedTone[0]); f("pedal2Tone", E.p.pedTone[1]); f("pedal3Tone", E.p.pedTone[2]);
  f("ampDrive", E.p.ampDrive); f("ampBass", E.p.ampBass); f("ampMid", E.p.ampMid); f("ampTreble", E.p.ampTreble); f("ampPresence", E.p.ampPresence);
  f("cabLevel", E.p.cabLevel); f("lowMid", E.p.lowMid); f("highMid", E.p.highMid); f("air", E.p.air);
  f("delayLowCut", E.p.delayLowCut); f("delayDuck", E.p.delayDuck); f("delayRate", E.p.delayRate); f("reverbLowCut", E.p.reverbLowCut); f("reverbDuck", E.p.reverbDuck);
  f("pedalMix", E.p.pedMix[0]); f("pedal2Mix", E.p.pedMix[1]); f("pedal3Mix", E.p.pedMix[2]); f("reverbMod", E.p.reverbMod); f("reverbShimmer", E.p.reverbShimmer);
  b("modOn", E.p.modOn); f("modType", E.p.modType); f("modRate", E.p.modRate); f("modDepth", E.p.modDepth); f("modMix", E.p.modMix); f("modFb", E.p.modFb);
  f("delayType", E.p.delayType); f("reverbType", E.p.reverbType);
  f("reverbDecay", E.p.reverbDecay); f("reverbMix", E.p.reverbMix); f("reverbPre", E.p.reverbPre); f("reverbTone", E.p.reverbTone);
  uint32_t o;
  if (c.contains("order") && parseOrder(c["order"], o) && o != E.p.order.load()) { Engine::Pending v; v.order = o; v.mask = 32; postPending(v); }
  rebuildEq();
}

static void measure() {
  if (!E.running) { send({{"ev", "measure"}, {"ok", false}, {"message", "El audio no está en marcha"}}); return; }
  E.measureBuf.assign((size_t)SR, 0.0f);  // 1 s
  E.measurePos = 0; E.measureResult = -1;
  E.measureState = 1;
  for (int i = 0; i < 300 && E.measureState.load(); i++) std::this_thread::sleep_for(std::chrono::milliseconds(10));
  long at = E.measureResult.load();
  if (at < 0) send({{"ev", "measure"}, {"ok", false}, {"message", "El clic no volvió: ¿está activado el loopback de la pedalera?"}});
  else send({{"ev", "measure"}, {"ok", true}, {"frames", at}, {"ms", at / SR * 1000.0}});
}

// ── Render sin conexión: WAV de guitarra directa → cadena → WAV float 48 kHz ──
static bool readWav(const std::string& path, std::vector<float>& mono, uint32_t& rate, std::string& err) {
  FILE* f = _wfopen(std::filesystem::path(std::u8string((const char8_t*)path.c_str())).c_str(), L"rb");
  if (!f) { err = "No se pudo abrir " + path; return false; }
  std::vector<uint8_t> b; uint8_t tmp[65536]; size_t r;
  while ((r = fread(tmp, 1, sizeof tmp, f)) > 0) b.insert(b.end(), tmp, tmp + r);
  fclose(f);
  auto u16 = [&](size_t o) { return (uint32_t)(b[o] | (b[o + 1] << 8)); };
  auto u32 = [&](size_t o) { return (uint32_t)(b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | ((uint32_t)b[o + 3] << 24)); };
  if (b.size() < 12 || memcmp(b.data(), "RIFF", 4) || memcmp(b.data() + 8, "WAVE", 4)) { err = "No es WAV"; return false; }
  uint32_t fmt = 0, ch = 0, bits = 0; size_t ds = 0, dl = 0;
  for (size_t o = 12; o + 8 <= b.size();) {
    uint32_t sz = u32(o + 4);
    if (!memcmp(&b[o], "fmt ", 4)) { fmt = u16(o + 8); ch = u16(o + 10); rate = u32(o + 12); bits = u16(o + 22); if (fmt == 0xFFFE && sz >= 26) fmt = u16(o + 32); }
    else if (!memcmp(&b[o], "data", 4)) { ds = o + 8; dl = std::min<size_t>(sz, b.size() - ds); }
    o += 8 + sz + (sz & 1);
  }
  if (!ds || !ch || !bits) { err = "WAV incompleto"; return false; }
  size_t bps = bits / 8, n = dl / (bps * ch);
  mono.resize(n);
  for (size_t i = 0; i < n; i++) {
    const uint8_t* q = &b[ds + i * bps * ch];
    float v = 0;
    if (fmt == 3 && bits == 32) memcpy(&v, q, 4);
    else if (bits == 16) v = (int16_t)(q[0] | (q[1] << 8)) / 32768.0f;
    else if (bits == 24) { int32_t x = q[0] | (q[1] << 8) | (q[2] << 16); if (x & 0x800000) x -= 0x1000000; v = x / 8388608.0f; }
    else if (bits == 32) { int32_t x; memcpy(&x, q, 4); v = x / 2147483648.0f; }
    mono[i] = v;
  }
  return true;
}
static bool writeWav(const std::string& path, const std::vector<float>& st) {  // estéreo intercalado
  FILE* f = _wfopen(std::filesystem::path(std::u8string((const char8_t*)path.c_str())).c_str(), L"wb");
  if (!f) return false;
  uint32_t data = (uint32_t)(st.size() * 4), rate = (uint32_t)SR;
  auto w32 = [&](uint32_t v) { fwrite(&v, 4, 1, f); };
  auto w16 = [&](uint16_t v) { fwrite(&v, 2, 1, f); };
  fwrite("RIFF", 1, 4, f); w32(36 + data); fwrite("WAVEfmt ", 1, 8, f); w32(16); w16(3); w16(2); w32(rate); w32(rate * 8); w16(8); w16(32);
  fwrite("data", 1, 4, f); w32(data); fwrite(st.data(), 4, st.size(), f);
  fclose(f);
  return true;
}
static void render(const json& c) {
  if (E.running) { send({{"ev", "render"}, {"ok", false}, {"message", "Para el audio antes de renderizar"}}); return; }
  std::vector<float> in; uint32_t rate = 0; std::string err;
  if (!readWav(c.value("in", ""), in, rate, err)) { send({{"ev", "render"}, {"ok", false}, {"message", err}}); return; }
  if (rate != 48000) { send({{"ev", "render"}, {"ok", false}, {"message", "El WAV de entrada tiene que ser de 48 kHz"}}); return; }
  // Estado limpio, como al arrancar el audio.
  E.gEnv = 0; E.gGain = 1; E.gOpen = true; E.gHold = 0; E.sIn = dbToLin(E.p.inputDb.load()); E.sVol = dbToLin(E.p.volumeDb.load() + E.p.masterDb.load()); E.limGain = 1; E.cEnv = -120; E.sComp = E.p.compOn.load() ? 1.0f : 0.0f;
  E.sCab = (E.cab.load() && E.p.cabOn.load()) ? 1.0f : 0.0f;
  resetModels(128);
  std::vector<float> out(in.size() * 2);
  auto t0 = std::chrono::steady_clock::now();
  // «switches»: [{"at": segundos, "use": {…como el comando use…}}] para probar los cambios de escena.
  std::vector<std::pair<size_t, json>> sw;
  if (c.contains("switches") && c["switches"].is_array()) for (auto& x : c["switches"]) sw.push_back({(size_t)(x.value("at", 0.0) * SR), x.value("use", json::object())});
  size_t swi = 0; gInRender = true; E.fadeState = 0; E.fadeG = 1;
  for (size_t o = 0; o < in.size(); o += 128) {
    while (swi < sw.size() && sw[swi].first <= o) { json u = sw[swi++].second; u["cmd"] = "use"; useScene(u); }
    ma_uint32 n = (ma_uint32)std::min<size_t>(128, in.size() - o);
    processBlock(&in[o], 1, &out[o * 2], 2, n);
  }
  gInRender = false; if (E.pend.load()) commitPending(); E.fadeState = 0; E.fadeG = 1;
  double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
  double peak = 0, sum = 0, peakIn = 0, sumIn = 0; size_t bad = 0, clip = 0;
  for (size_t i = 0; i < in.size(); i++) {
    float y = out[i * 2];
    if (!std::isfinite(y)) bad++;
    if (std::fabs(y) >= 0.97f) clip++;
    peak = std::max(peak, (double)std::fabs(y)); sum += (double)y * y;
    peakIn = std::max(peakIn, (double)std::fabs(in[i])); sumIn += (double)in[i] * in[i];
  }
  auto db = [](double v) { return v > 1e-9 ? 20 * std::log10(v) : -180.0; };
  bool ok = writeWav(c.value("out", ""), out);
  resetModels(1024);
  send({{"ev", "render"}, {"ok", ok}, {"seconds", in.size() / SR}, {"renderMs", ms}, {"realtimeX", (in.size() / SR * 1000.0) / ms},
        {"inPeakDb", db(peakIn)}, {"inRmsDb", db(std::sqrt(sumIn / in.size()))},
        {"outPeakDb", db(peak)}, {"outRmsDb", db(std::sqrt(sum / in.size()))}, {"nonFinite", bad}, {"nearClip", clip}});
}

// ── Afinador: nota de los últimos ~85 ms de entrada (método McLeod / NSDF, a 24 kHz) ──
// Devuelve la frecuencia en Hz (0 si no hay nota clara), la claridad (0–1) y el nivel (dB RMS).
static float tunerPitch(float& clarity, float& levelDb) {
  constexpr int N = 4096, M = N / 2;
  static float x[N], d[M];
  const uint32_t w = gTunW.load(std::memory_order_acquire);
  for (int i = 0; i < N; i++) x[i] = gTunBuf[(w - N + i) & (TUN_N - 1)];
  double s2 = 0;
  for (int i = 0; i < M; i++) { d[i] = 0.5f * (x[2 * i] + x[2 * i + 1]); s2 += (double)d[i] * d[i]; }
  levelDb = s2 > 0 ? (float)(10 * std::log10(s2 / M)) : -120.0f;
  clarity = 0;
  if (levelDb < -60) return 0;
  const double fs = SR / 2;
  const int minLag = (int)(fs / 1200), maxLag = std::min(M / 2, (int)(fs / 55));
  static float nsdf[M];
  for (int t = 0; t <= maxLag; t++) {
    double acf = 0, m = 0;
    for (int i = 0; i < M - t; i++) { acf += (double)d[i] * d[i + t]; m += (double)d[i] * d[i] + (double)d[i + t] * d[i + t]; }
    nsdf[t] = m > 0 ? (float)(2 * acf / m) : 0;
  }
  // Máximos de cada zona positiva (tras el primer cruce por cero); se queda con el primero
  // que llega al 90 % del mayor: así no salta a la octava de abajo.
  int t = minLag; while (t <= maxLag && nsdf[t] > 0) t++;
  int peaks[64], np = 0; float best = 0;
  while (t <= maxLag && np < 64) {
    while (t <= maxLag && nsdf[t] <= 0) t++;
    int pk = -1;
    while (t <= maxLag && nsdf[t] > 0) { if (pk < 0 || nsdf[t] > nsdf[pk]) pk = t; t++; }
    if (pk > 0) { peaks[np++] = pk; best = std::max(best, nsdf[pk]); }
  }
  if (!np || best < 0.5f) return 0;
  int pk = peaks[0];
  for (int k = 0; k < np; k++) if (nsdf[peaks[k]] >= 0.9f * best) { pk = peaks[k]; break; }
  double tau = pk;
  if (pk > 0 && pk < maxLag) {
    const double a = nsdf[pk - 1], b = nsdf[pk], c = nsdf[pk + 1], den = a - 2 * b + c;
    if (den != 0) tau = pk + 0.5 * (a - c) / den;
  }
  clarity = nsdf[pk];
  return (float)(fs / tau);
}

// ── Medidores (20 por segundo) ───────────────────────────────────────────────
static std::atomic<bool> gQuit{false};
static void meterThread() {
  while (!gQuit) {
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    if (!E.running) continue;
    if (gTuner.load()) { float cl = 0, lv = -120; const float hz = tunerPitch(cl, lv); send({{"ev", "tuner"}, {"hz", hz}, {"clarity", cl}, {"db", lv}}); }
    float pi = E.peakIn.exchange(0), po = E.peakOut.exchange(0);
    auto dbv = [](float v) { return v > 1e-6f ? 20 * std::log10(v) : -120.0f; };
    send({{"ev", "meter"}, {"in", dbv(pi)}, {"out", dbv(po)}, {"gate", E.gateOpenFlag.load()}, {"comp", E.compGrDb.load()}, {"cpu", E.cpu.load()}});
    E.cpu = E.cpu.load() * 0.9f;
  }
}

int main() {
  SetPriorityClass(GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS);
  std::ios::sync_with_stdio(false);
  E.bufA.assign(MAXF, 0.0); E.bufB.assign(MAXF, 0.0); E.bufC.assign(MAXF, 0.0); E.gPost.assign(MAXF, 1.0f);
  rebuildEq();
  std::thread(meterThread).detach();
  send({{"ev", "ready"}, {"version", "0.1.0"}});
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    json c;
    try { c = json::parse(line); } catch (const std::exception& e) { sendError("parse", e.what()); continue; }
    if (!c.is_object() || !c.contains("cmd") || !c["cmd"].is_string()) { sendError("parse", "Se esperaba un objeto con «cmd»"); continue; }
    std::string cmd = c["cmd"].get<std::string>();
    try {
      if (cmd == "devices") send(listDevices());
      else if (cmd == "start") startAudio(c);
      else if (cmd == "stop") stopAudio();
      else if (cmd == "nam") loadNam(c);
      else if (cmd == "nam_clear") { std::string s = c.value("slot", "amp"); slotRef(s).exchange(nullptr); send({{"ev", "nam"}, {"slot", s}, {"ok", true}, {"cleared", true}}); }
      else if (cmd == "ir") loadIr(c);
      else if (cmd == "ir_clear") { E.cab.exchange(nullptr); rebuildEq(); send({{"ev", "ir"}, {"ok", true}, {"cleared", true}}); }
      else if (cmd == "set") setParams(c);
      else if (cmd == "use") useScene(c);
      else if (cmd == "keep") keepOnly(c);
      else if (cmd == "measure") measure();
      else if (cmd == "tuner_test") {   // prueba: tono con armónicos de guitarra en el anillo del afinador
        const double hz = c.value("hz", 110.0);
        for (uint32_t i = 0; i < TUN_N; i++) { const double ph = 2 * 3.14159265358979 * hz * i / SR; gTunBuf[i] = (float)(0.15 * std::sin(ph) + 0.2 * std::sin(2 * ph + 0.3) + 0.08 * std::sin(3 * ph + 1.1) + 0.04 * std::sin(4 * ph)); }
        gTunW = TUN_N; float cl = 0, lv = 0; const float f = tunerPitch(cl, lv);
        send({{"ev", "tuner_test"}, {"in", hz}, {"hz", f}, {"clarity", cl}, {"db", lv}});
      }
      else if (cmd == "tuner") { gTuner = c.value("on", false); send({{"ev", "tuner"}, {"on", gTuner.load()}, {"hz", 0}}); }
      else if (cmd == "render") render(c);
      else if (cmd == "quit") break;
      else sendError("cmd", "Orden desconocida: " + cmd);
    } catch (const std::exception& e) { sendError(cmd, e.what()); }
  }
  gQuit = true;
  stopAudio();
  if (E.ctxOk) ma_context_uninit(&E.ctx);
  return 0;
}
