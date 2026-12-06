// Procesadores de audio de CubeRig (hilo de audio).
//  · cr-gate: puerta de ruido con histéresis, retención y fundidos suaves.
//    Además manda el nivel de pico (dBFS) de la entrada unas 20 veces por segundo.
class Gate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -60, minValue: -100, maxValue: 0, automationRate: 'k-rate' },
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }
  constructor() {
    super();
    this.env = 0; this.gain = 1; this.open = true; this.hold = 0;
    this.peak = 0; this.count = 0;
    const sr = sampleRate;
    this.envAtk = Math.exp(-1 / (0.0005 * sr)); this.envRel = Math.exp(-1 / (0.02 * sr));
    this.gAtk = 1 - Math.exp(-1 / (0.001 * sr)); this.gRel = 1 - Math.exp(-1 / (0.08 * sr));
    this.holdN = Math.round(0.05 * sr);
  }
  process(inputs, outputs, params) {
    const inp = inputs[0][0], out = outputs[0][0];
    if (!out) return true;
    if (!inp) { out.fill(0); return true; }
    const on = params.enabled[0] > 0.5;
    const thOpen = Math.pow(10, params.threshold[0] / 20), thClose = thOpen * 0.5; // 6 dB de histéresis
    for (let i = 0; i < inp.length; i++) {
      const x = inp[i], a = Math.abs(x);
      if (a > this.peak) this.peak = a;
      this.env = a > this.env ? this.envAtk * this.env + (1 - this.envAtk) * a : this.envRel * this.env + (1 - this.envRel) * a;
      if (!on) { this.gain = 1; out[i] = x; continue; }
      if (this.env > thOpen) { this.open = true; this.hold = this.holdN; }
      else if (this.env < thClose) { if (this.hold > 0) this.hold--; else this.open = false; }
      const target = this.open ? 1 : 0;
      this.gain += (target - this.gain) * (target > this.gain ? this.gAtk : this.gRel);
      out[i] = x * this.gain;
    }
    this.count += inp.length;
    if (this.count >= sampleRate / 20) {
      this.port.postMessage({ peak: this.peak > 0 ? 20 * Math.log10(this.peak) : -120, open: this.gain > 0.5 });
      this.peak = 0; this.count = 0;
    }
    return true;
  }
}
registerProcessor('cr-gate', Gate);
