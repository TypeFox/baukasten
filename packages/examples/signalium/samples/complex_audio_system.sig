
generator bassTone {
    type: sine
    freq: 110    // Low A note
    amp: 0.7
}

// Mid-range square wave generator
generator midTone {
    type: square
    freq: 440    // A4 note 
    amp: 0.5
}

// Constant signal for modulation
generator modulator {
    type: constant
    freq: 0      // Frequency doesn't matter for constant 
    amp: 1.0
}

control c1 {
    min: 1
    max: 10
    default: 5
}

// === PROCESSORS ===
// Volume control for bass
processor bassVolume {
    inputs {
        input
    }
    outputs {
        output = input * 0.8 * c1
    }
}

// Mixer to combine bass and mid tones
processor audioMixer {
    inputs {
        bassInput,
        midInput
    }
    outputs {
        mixed = bassInput + midInput,
        bassOnly = bassInput, 
        midOnly = midInput  
    }
} 

// Amplitude modulation processor 
processor amplitudeModulator { 
    inputs {
        carrier,
        modSignal
    }
    outputs {
        modulated = carrier * modSignal
    }
}

// Effect processor with multiple transformations
processor effectProcessor {
    inputs {
        dry,
        ctrl
    }
    outputs {
        // Simple gain reduction
        attenuated = dry * 0.5,
        // Inverted signal (phase inversion)
        inverted = dry * -1,
        // Control-based effect
        controlled = dry * ctrl
    }
}

// === SCREENS ===
// Display for raw bass signal
screen bassMonitor

// Display for raw mid signal
screen midMonitor

// Display for mixed signal
screen mixMonitor

// Display for modulated signal
screen effectMonitor

// === CONNECTIONS ===
// Connect generators to processors
bassTone -> bassVolume.input
bassVolume.output -> audioMixer.bassInput 
midTone -> audioMixer.midInput
modulator -> amplitudeModulator.modSignal
audioMixer.mixed -> amplitudeModulator.carrier 

// Connect to effect processor
audioMixer.mixed -> effectProcessor.dry
modulator -> effectProcessor.ctrl

// Connect to screens
bassVolume.output -> bassMonitor
midTone -> midMonitor
audioMixer.mixed -> mixMonitor
effectProcessor.controlled -> effectMonitor

screen randomScreen

audioMixer.bassOnly -> randomScreen