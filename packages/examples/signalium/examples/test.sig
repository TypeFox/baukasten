// Cool signal generator with multiple wave sources and processing

// Base sine wave generator
generator baseSine {
    type: sine
    freq: 440
    amp: 5
}

// Square wave for harmonics
generator squareHarmonics {
    type: square
    freq: 220
    amp: 3
}

// Low frequency modulator
generator lfoModulator {
    type: sine
    freq: 2
    amp: 1
}

// Constant offset
generator dcOffset {
    type: constant
    freq: 0
    amp: 0.2
}

// Main signal processor
processor signalMixer {
    inputs {
        sine1, square1, lfo1, dc1
    }
    outputs {
        mainOutput = sine1 * (1 + lfo1 * 0.3) + square1 * 0.2 + dc1
    }
}

// Output display
screen mainScreen

// Connect everything together
baseSine -> signalMixer.sine1
squareHarmonics -> signalMixer.square1
lfoModulator -> signalMixer.lfo1
dcOffset -> signalMixer.dc1
signalMixer.mainOutput -> mainScreen