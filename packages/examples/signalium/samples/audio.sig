// === OSCILLATOR SECTION ===
// Main oscillator - sawtooth wave (classic analog sound)
generator mainOsc {
    type: sawtooth
    freq: 440    // A4 note
    amp: 0.8
}

// Sub-oscillator for thickness (one octave down)
generator subOsc {
    type: square
    freq: 220    // A3 note  
    amp: 0.4
}

// === MODULATION SOURCES ===
// Low Frequency Oscillator for vibrato/tremolo
generator lfo {
    type: sine
    freq: 5      // 5 Hz modulation
    amp: 0.1
}

// === GLOBAL CONTROLS (Synthesizer Knobs) ===
control filterCutoff {
    min: 100
    max: 8000
    default: 2000
}

control resonance {
    min: 0.1
    max: 0.9
    default: 0.3
}

control lfoAmount {
    min: 0
    max: 1
    default: 0.2
}

control mixLevel {
    min: 0
    max: 1
    default: 0.7
}

control subLevel {
    min: 0
    max: 1
    default: 0.5
}

// === SIGNAL PROCESSING ===
// Oscillator mixer - combines main and sub oscillators
processor oscMixer {
    inputs {
        main, sub
    }
    outputs {
        mixed = main + sub * subLevel
    }
}

// LFO modulation processor - applies vibrato/tremolo
processor lfoModulator {
    inputs {
        signal, modulation
    }
    outputs {
        modulated = signal * (1 + modulation * lfoAmount)
    }
}

// Low-pass filter (classic analog filter simulation)
processor lowpassFilter {
    inputs {
        signal
    }
    outputs {
        // Simplified filter approximation using global controls
        filtered = signal * (filterCutoff / 8000) * (1 - resonance * 0.5)
    }
}

// Output amplifier with level control
processor outputAmp {
    inputs {
        signal
    }
    outputs {
        output = signal * mixLevel,
        compressed = signal * mixLevel * 0.8  // Soft compression
    }
}

// === MONITORING ===
screen oscilloscope     // Waveform display
screen spectrumAnalyzer // Frequency content
screen outputMeter      // Final output level

// === SIGNAL ROUTING ===
// Mix the oscillators
mainOsc -> oscMixer.main
subOsc -> oscMixer.sub

// Apply LFO modulation
oscMixer.mixed -> lfoModulator.signal
lfo -> lfoModulator.modulation

// Filter the modulated signal
lfoModulator.modulated -> lowpassFilter.signal

// Amplify and output
lowpassFilter.filtered -> outputAmp.signal

// Connect to monitoring
outputAmp.output -> oscilloscope
outputAmp.output -> spectrumAnalyzer
outputAmp.compressed -> outputMeter