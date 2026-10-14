tempo 96
swing .25

seq kick  [X . . x . . X . . . x . . . . .]
seq snare [. . . . X . . . . . . . X . . (x x)]
seq hat   [x x X x x x X x x x X x x x X x]
seq open  [. . . . . . . x . . . . . . . x]
seq tom   [. . . . . . . . . . . . . G2 E2 C2]

knob crunch { min 4 max 16 default 12 }
knob room   { min 0 max .5 default .15 }

voice bd : membrane { pitch C1 sweep .05 octaves 6 decay .5 }
voice sd : noise    { color pink decay .2 }
voice hh : metal    { pitch 400 decay .04 harmonicity 5.1 resonance 4000 volume -12 }
voice oh : metal    { pitch 400 decay .3 harmonicity 5.1 resonance 4000 volume -14 }
voice lt : membrane { pitch C2 decay .3 octaves 2 }

bus drums

kick  >> bd >> drums
snare >> sd >> filter highpass(400) >> drums
hat   >> hh >> drums
open  >> oh >> drums
tom   >> lt >> drums
drums >> crush(crunch) >> reverb(1.2, wet: room) >> out

scope beat <- drums
