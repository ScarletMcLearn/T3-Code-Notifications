// Synthesizes the four alert sounds as 16-bit mono WAV files.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const RATE = 44100;
const CEILING = 0.97;

// [frequency Hz (0 = silence), seconds]
const PATTERNS = {
  completion: [[523, 0.11], [659, 0.11], [784, 0.11], [1047, 0.45]],          // rising major chime
  failure: [[392, 0.25], [0, 0.05], [311, 0.25], [0, 0.05], [196, 0.6]],      // low descending buzz
  approval: [[988, 0.14], [0, 0.07], [988, 0.14], [0, 0.07], [988, 0.14], [0, 0.07], [1319, 0.4]], // triple knock
  input: [[659, 0.22], [988, 0.3], [0, 0.18], [659, 0.22], [988, 0.4]],       // "ding-dong?" question
};
const HARMONICS = { failure: [1, 0.6, 0.45, 0.3], default: [1, 0.35, 0.15] };

function render(type, volume, boost) {
  const harmonics = HARMONICS[type] || HARMONICS.default;
  const samples = [];
  for (const [freq, seconds] of PATTERNS[type]) {
    const n = Math.round(seconds * RATE);
    for (let i = 0; i < n; i++) {
      let v = 0;
      if (freq) {
        harmonics.forEach((amp, h) => { v += amp * Math.sin(2 * Math.PI * freq * (h + 1) * i / RATE); });
        v *= Math.min(1, i / (RATE * 0.006), (n - i) / (RATE * 0.02));
      }
      samples.push(v);
    }
  }
  const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  // boost > 1 drives a tanh soft limiter: louder on average, peak never passes CEILING.
  const k = Math.max(1, boost);
  const norm = k > 1 ? Math.tanh(k) : 1;
  const gain = CEILING * Math.min(100, Math.max(0, volume)) / 100;
  return samples.map((v) => {
    const x = v / peak;
    return gain * (k > 1 ? Math.tanh(k * x) / norm : x);
  });
}

function wav(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2));
  return buf;
}

// Returns {type: wavPath}; config.soundFiles[type] overrides the synthesized sound.
function build(dir, config) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const type of Object.keys(PATTERNS)) {
    const custom = config.soundFiles?.[type];
    if (custom && fs.existsSync(custom)) { out[type] = custom; continue; }
    out[type] = path.join(dir, `${type}.wav`);
    fs.writeFileSync(out[type], wav(render(type, config.volume, config.boost)));
  }
  return out;
}

module.exports = { build, render, PATTERNS };
