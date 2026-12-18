declare name "AmpyVoice";
import("stdfaust.lib");
// Zwei unabhängige Kanäle: Noise Gate -> Kompressor -> Gain
thr  = hslider("gate_thresh[unit:dB]", -50, -90, 0, 1);
cthr = hslider("comp_thresh[unit:dB]", -20, -60, 0, 1);
rat  = hslider("comp_ratio", 4, 1, 20, 0.1);
gain = hslider("gain[unit:dB]", 0, -24, 24, 0.1) : ba.db2linear : si.smoo;
chan = ef.gate_mono(thr, 0.001, 0.1, 0.05) : co.compressor_mono(rat, cthr, 0.005, 0.1) : *(gain);
process = chan, chan;
