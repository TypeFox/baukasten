generator testTone{
    type: triangle
    freq: 20
    amp: 1
}

processor harmonicsProcessor{
    inputs {
        input1 
    } 
    outputs {
        sawtooths = {
           base: 0,
           amplitude: 1,
           harmonicNumber: 127,
           slope: 0.1,
           gap: 1,
           distribution: 1       
        },
        overtones = {
           base: 90,
           amplitude: 0.5,
           harmonicNumber: 80,
           slope: 0.65,
           gap: 2,
           distribution: -0.5       
        },
        filter = {
           base: 0,
           amplitude: 0.7,
           harmonicNumber: 70,
           slope: 0.8,
           gap: 1,
           distribution: 1       
        },
        filterResonance = {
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
screen testScreen2
screen testScreen3
screen testScreen4
testTone -> harmonicsProcessor.input1
harmonicsProcessor.sawtooths -> testScreen
harmonicsProcessor.overtones -> testScreen2
harmonicsProcessor.filter -> testScreen3
harmonicsProcessor.filterResonance -> testScreen4
