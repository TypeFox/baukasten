tempo 70

seq chords [C3+Eb3+G3+Bb3 _ _ _ Ab2+C3+Eb3+G3 _ _ _] every 1/2
seq drops  [. . G5 . . Bb5 . . . . Eb5 . . . . .] every 1/8

knob bright { min 600 max 3000 default 900 curve log }
knob tail   { min 2 max 12 default 8 }

voice pad  : poly synth { wave triangle env [1.5 1 .8 4] volume -10 }
voice bell : fm         { harmonicity 3.01 index 12 env [.001 1.2 0 1.5] volume -14 }

lfo breathe { rate .05 depth 400 }
lfo drift   { rate .13 depth .3 shape triangle }

fx hall = reverb(tail, wet: .6)

chords >> pad >> filter lowpass(bright + breathe) >> chorus(.3, .7) >> hall
drops  >> bell >> pingpong(3/8, .5, wet: .4) >> hall
hall   >> pan(drift) >> out

scope air <- hall
