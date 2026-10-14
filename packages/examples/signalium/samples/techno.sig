tempo 128
swing .1

seq kick [X . . . x . . . X . . . x . x .]
seq hats [. x . x . x . x . x . x . x (x x) x]
seq clap [. . . . X . . . . . . . X . . .]
seq bass [C2 . C2 Eb2 . C2 G1 _] every 1/8

knob cutoff { min 700 max 4000 default 1200 curve log }
knob drive  { min 0 max 1 default .3 }
knob space  { min 0 max .6 default .25 }

voice kickDrum : membrane { pitch 45 decay .4 }
voice hat      : metal    { pitch 300 decay .05 volume -8 }
voice snap     : noise    { color white decay .15 }
voice acid     : mono     { wave saw env [.005 .2 .1 .3] glide .03 }

lfo wobble { rate 1/8 depth 600 }

kick >> kickDrum >> mix.1
hats >> hat >> mix.2
clap >> snap >> filter bandpass(1800) >> mix.3
bass >> acid >> filter lowpass(cutoff + wobble, 6) >> distort(drive) >> mix.4
mix  >> delay(3/16, .35, wet: space) >> reverb(2.5, wet: .2) >> out

scope main <- out
spectrum bassline <- acid
