
generator G1 {
    type: square
    freq: 10
    amp: 0.5
}

generator G2 {
    type: sine
    freq: 1
    amp: 0.5
}

processor P1 {
    inputs {
        x1, x2
    }

    outputs {
        y1 = x1 + x2,
        y2 = x1 - x2,
        y3 = x1 * x2,
        y4 = x1 / x2,
        y5 = x1 + x2 * C1
    }
}

control C1 {
    min: 0
    max: 2
    default: 1
}

screen S1
screen S2
screen S3
screen S4
screen S5 

G1 -> P1.x1
G2 -> P1.x2

P1.y1 -> S1
P1.y2 -> S2
P1.y3 -> S3
P1.y4 -> S4

control C5 {
    min: 0
    max: 2
    default: 1
}

generator G3 {
    type: sine
    freq: 1
    amp: 0.5
}


P1.y5 -> S5

control C2 {
    min: 0
    max: 2
    default: 1
}


control C7 {
    min: 0
    max: 2
    default: 1
}