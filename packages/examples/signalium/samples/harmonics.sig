generator testTone{
    type: sine
    freq: 440
    amp: 1
}

processor harmonicsProcessor{
    inputs {
        input1
    }
    outputs {
        saw = harmonic {
           base: 0,
           amplitude: 1,
           harmonicNumber: 127,
           slope: 0.1,
           gap: 1,
           distribution: 1       
        },
        overtones = harmonic {
           base: 90,
           amplitude: 0.5,
           harmonicNumber: 80,
           slope: 0.65,
           gap: 2,
           distribution: -0.5       
        },
        filter = harmonic {
           base: 0,
           amplitude: 0.7,
           harmonicNumber: 70,
           slope: 0.8,
           gap: 1,
           distribution: 1       
        },
        filterResonance = harmonic {
           base: 40,
           amplitude: 0.2,
           harmonicNumber: 30,
           slope: 0.23,
           gap: 1,
           distribution: 0       
        }
    }
}

processor sumProcessor1 {
    inputs {
        i1, i2
    }
    outputs {
        sawAndOvertones = i1 + i2
    }
}

processor sumProcessor2 {
    inputs {
        i1, i2
    }
    outputs {
        filterWithPeak = i1 + i2
    }
}

processor multiplyProcessor {
    inputs {
        i1, i2
    }
    outputs {
        sawAndOvertonesFiltered = i1 * i2
    }
}

screen testScreen

testTone -> harmonicsProcessor.input1
harmonicsProcessor.saw -> sumProcessor1.i1
harmonicsProcessor.overtones -> sumProcessor1.i2
harmonicsProcessor.filter -> sumProcessor2.i1
harmonicsProcessor.filterResonance -> sumProcessor2.i2
sumProcessor1.sawAndOvertones -> multiplyProcessor.i1
sumProcessor2.filterWithPeak -> multiplyProcessor.i2
multiplyProcessor.sawAndOvertonesFiltered -> testScreen