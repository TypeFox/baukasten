# Signalium: language design

Signalium is a language for patching a small modular synth and groovebox. You
write **patterns**, play them on **voices**, wire the result through
**effects** with **cables**, and turn **knobs** while it plays. Every construct
maps to one Tone.js object, so the language stays small, and what you write is
what you hear.

This replaces the current generator/processor language on purpose. Nothing of
its syntax is kept.

```sig
tempo 122

seq kick [X . . . x . . . X . . . x . x .]
seq bass [C2 . C2 Eb2 . C2 G1 _] every 1/8

knob cutoff { min 700 max 4000 default 1200 curve log }

voice kickDrum : membrane { pitch 45 decay .4 }
voice acid     : mono     { wave saw env [.005 .2 .1 .3] }

lfo wobble { rate 1/8 depth 600 }

kick >> kickDrum >> mix.1
bass >> acid >> filter lowpass(cutoff + wobble) >> mix.2
mix  >> delay(3/16, .35) >> reverb(2.5) >> out

scope main <- out
```

## The model

A patch has four kinds of thing, and every cable and setting is checked
against them:

| Kind        | What it is                                         | Declared by                                            |
| ----------- | -------------------------------------------------- | ------------------------------------------------------ |
| **pattern** | Steps in time: hits, notes, chords, rests          | `seq`                                                  |
| **audio**   | Sound: a voice's output, an effect, a bus, the mix | `voice`, `fx`, `bus`, effects in a chain, `mix`, `out` |
| **control** | A value that can change while playing              | `knob`, `lfo`, and expressions built from them         |
| **number**  | A constant: a plain number, a time or a note       | literals                                               |

Patterns only go into voices. Voices turn patterns into audio. Audio goes
through effects, buses and the mix, and ends at `out`. Controls never travel
on cables; they set the settings of voices and effects.

## Statements

| Statement                   | Meaning                                                           | Tone.js                                                      |
| --------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------ |
| `tempo 122`                 | Beats per minute (one per patch; 120 when absent)                 | `Transport.bpm.value = 122`                                  |
| `swing .2`                  | Delays every other 16th by this share (0 to 1)                    | `Transport.swing = .2`, `Transport.swingSubdivision = '16n'` |
| `knob name { … }`           | A live control, shown as a slider in the patch view               | `new Signal(default)`                                        |
| `seq name [ … ] every 1/16` | A step pattern; one step per `every` (default `1/16`), looping    | `new Sequence(callback, steps, '16n')`                       |
| `voice name : kind { … }`   | An instrument that plays a pattern                                | the instrument class for `kind` (table below)                |
| `lfo name { … }`            | A low-frequency oscillator swinging between `-depth` and `+depth` | `new LFO(rate, -1, 1)` into `new Multiply(depth)`            |
| `fx name = effect(…)`       | A named effect, usable as a stage in several chains               | the effect's class (table below)                             |
| `bus name`                  | A named summing point                                             | `new Gain()`                                                 |
| `a >> b >> c`               | A chain of cables                                                 | `a.connect(b); b.connect(c)`                                 |
| `scope name <- target`      | A waveform screen on any audio point                              | `new Waveform()`, connected from the target                  |
| `spectrum name <- target`   | A spectrum screen on any audio point                              | `new FFT()`, connected from the target                       |

Two modules always exist:

- **`mix`** is an 8-channel mixer with inputs `mix.1` to `mix.8`. Each channel
  is a `Channel` (volume, pan, mute, solo, all shown in the patch view), summed
  into a `Gain`. `mix` on its own, as a source, is that sum.
- **`out`** is the speakers: `getDestination()`, behind a `Limiter(-1)` so a
  mistake can't be painfully loud.

## Operators

| Operator     | Example                  | Meaning                                                                   | Tone.js                                                                          |
| ------------ | ------------------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `>>`         | `bass >> acid >> out`    | Patch cable. pattern → voice carries notes; everything else carries audio | `connect()`; for a pattern, the `Sequence` callback calls `triggerAttackRelease` |
| `<-`         | `scope main <- out`      | Taps a screen onto an audio point without changing the sound              | `target.connect(waveform)` (fan-out)                                             |
| `.N`         | `mix.3`                  | Selects input `N` of a module with numbered inputs                        | the N-th `Channel` of the mixer                                                  |
| `:`          | `voice hat : metal`      | Gives a voice its kind                                                    | picks the instrument class                                                       |
| `poly`       | `voice pad : poly synth` | Lets a voice play several notes at once (chords)                          | `new PolySynth(Synth)`                                                           |
| `=`          | `fx hall = reverb(8)`    | Names an effect                                                           | one shared instance                                                              |
| `+` `-`      | `cutoff + wobble`        | Adds or subtracts controls and numbers                                    | `new Add()` / `new Subtract()` (constants folded at compile time)                |
| `*`          | `drive * .5`             | Scales a control                                                          | `new Multiply()`                                                                 |
| `( )`        | `(cutoff + 200) * 2`     | Groups an expression                                                      | the order the nodes are connected in                                             |
| `name(…)`    | `delay(3/16, .35)`       | An effect with its settings, positional or named (`wet: .3`)              | the effect's constructor options                                                 |
| `n/d`        | `1/8`, `3/16`            | Musical time: `n` steps of a `d`th note                                   | `{ '8n': 1 }`, `{ '16n': 3 }`                                                    |
| `n/dt`       | `1/8t`                   | A triplet                                                                 | `'8t'`                                                                           |
| `n/d.`       | `1/8.`                   | Dotted                                                                    | `'8n.'`                                                                          |
| plain number | `2.5`, `.35`             | Seconds for times, Hz for frequencies, otherwise as is                    | the number                                                                       |
| note         | `C2`, `Eb3`, `F#1`       | A pitch                                                                   | the note string (`'Eb3'`)                                                        |

### Steps inside `seq [ … ]`

| Step        | Meaning                                               | Tone.js                                        |
| ----------- | ----------------------------------------------------- | ---------------------------------------------- |
| `x`         | A hit at normal velocity (.7), at the voice's `pitch` | `triggerAttackRelease(pitch, step, time, .7)`  |
| `X`         | An accented hit (velocity 1)                          | velocity `1`                                   |
| `.`         | A rest                                                | `null` in the sequence                         |
| `C2`        | A note                                                | `triggerAttackRelease('C2', step, time, .7)`   |
| `C3+Eb3+G3` | A chord (needs a `poly` voice)                        | `triggerAttackRelease(['C3', 'Eb3', 'G3'], …)` |
| `_`         | Holds the previous note or chord one step longer      | adds a step to that event's duration           |
| `( x x )`   | Splits one step into equal parts                      | a nested array, which `Sequence` subdivides    |

## Voices

Every voice takes `pitch` (the note or Hz an `x` plays; default `C3`) and
`volume` (dB, default 0).

| Kind       | Plays         | Settings                                                                        | Tone.js                                      |
| ---------- | ------------- | ------------------------------------------------------------------------------- | -------------------------------------------- |
| `synth`    | notes         | `wave` (`sine` `square` `saw` `triangle`), `env [a d s r]`                      | `Synth`                                      |
| `mono`     | notes         | `wave`, `env`, `glide` (s), `cutoff` (Hz), `sweep` (octaves of filter envelope) | `MonoSynth` (`portamento`, `filterEnvelope`) |
| `fm`       | notes         | `harmonicity`, `index`, `env`                                                   | `FMSynth` (`modulationIndex`)                |
| `am`       | notes         | `harmonicity`, `env`                                                            | `AMSynth`                                    |
| `pluck`    | notes         | `damp` (Hz), `resonance` (0–1)                                                  | `PluckSynth` (`dampening`)                   |
| `membrane` | kicks, toms   | `decay`, `sweep` (s, pitch drop time), `octaves`                                | `MembraneSynth` (`pitchDecay`)               |
| `metal`    | hats, cymbals | `decay`, `harmonicity`, `resonance` (Hz), `octaves`                             | `MetalSynth`                                 |
| `noise`    | snares, claps | `color` (`white` `pink` `brown`), `decay`                                       | `NoiseSynth`                                 |

`poly` is allowed with `synth`, `mono`, `fm`, `am` and `membrane`; Tone's
`PolySynth` can't hold the others.

## Effects

Effects appear inline in a chain (`>> reverb(2.5) >>`) or named with `fx`.
Arguments are positional in the order below, or named. Every effect with a
wet/dry mix also takes `wet` (0–1).

| Effect                                   | Arguments                  | Tone.js                                     |
| ---------------------------------------- | -------------------------- | ------------------------------------------- |
| `filter lowpass(…)`                      | `freq` (Hz), `q`           | `Filter({ type: 'lowpass', frequency, Q })` |
| `filter highpass` / `bandpass` / `notch` | same                       | `Filter` with that `type`                   |
| `delay(…)`                               | `time`, `feedback`         | `FeedbackDelay`                             |
| `pingpong(…)`                            | `time`, `feedback`         | `PingPongDelay`                             |
| `reverb(…)`                              | `decay` (s)                | `Reverb`                                    |
| `distort(…)`                             | `amount` (0–1)             | `Distortion`                                |
| `crush(…)`                               | `bits` (1–16)              | `BitCrusher` (AudioWorklet)                 |
| `chorus(…)`                              | `rate` (Hz), `depth` (0–1) | `Chorus`, started with the transport        |
| `comb(…)`                                | `time`, `resonance` (0–1)  | `FeedbackCombFilter` (AudioWorklet)         |
| `gain(…)`                                | `db`                       | `Volume`                                    |
| `pan(…)`                                 | `position` (-1 to 1)       | `Panner`                                    |

## Controls

```sig
knob cutoff { min 700 max 4000 default 1200 curve log }
lfo  wobble { rate 1/8 depth 600 shape sine }
```

- A **knob** has `min`, `max`, `default`, and an optional `curve` (`lin`, the
  default, or `log` for frequencies). Turning it in the patch view sets the
  signal at once, without recompiling.
- An **lfo** has a `rate` (Hz, or a musical time synced to the tempo), a
  `depth`, and a `shape` (`sine`, the default; `triangle`, `square` or `saw`).
  It swings between `-depth` and `+depth`, so `cutoff + wobble` moves around
  the knob's value. `depth` can itself be a knob.
- Any numeric setting can be a constant, a knob or an expression. A setting
  that is an audio parameter in Tone (filter frequency and Q, delay time and
  feedback, `wet`, `pan`, `volume`, LFO `depth`) is **modulatable**: an
  expression is connected to it as a signal. Any other setting, such as reverb
  `decay` or `crush` bits, only takes a constant or a single knob, which is
  applied whenever the knob moves.

## Grammar outline

Langium-flavoured. `ID` can't be a keyword or look like a note (`C2`, `Bb1`).
Keywords include the short step and time words `x`, `X` and `t`, and every
voice kind, effect kind and setting word (`am`, `fm`, `saw`, `log`, …).
A number with a point is one token, so `[1 .8 0 4]` is four numbers; `mix.3`
reads its input from the same token.
Comments are `//` and `/* … */`.

```
Patch     : Statement* ;
Statement : Tempo | Swing | Knob | Seq | Voice | Lfo | Fx | Bus | Chain | Screen ;

Tempo     : 'tempo' NUMBER ;
Swing     : 'swing' NUMBER ;
Knob      : 'knob' ID '{' Setting* '}' ;
Lfo       : 'lfo'  ID '{' Setting* '}' ;
Seq       : 'seq'  ID '[' Step+ ']' ('every' Time)? ;
Voice     : 'voice' ID ':' 'poly'? VoiceKind ('{' Setting* '}')? ;
Fx        : 'fx' ID '=' Effect ;
Bus       : 'bus' ID ;
Chain     : Endpoint ('>>' Stage)+ ;
Screen    : ('scope' | 'spectrum') ID '<-' Endpoint ;

Step      : 'x' | 'X' | '.' | '_' | Chord | '(' Step+ ')' ;
Chord     : NOTE ('+' NOTE)* ;

Stage     : Endpoint | Effect ;
Endpoint  : [Declaration:ID] ('.' INT)? | 'mix' ('.' INT)? | 'out' ;
Effect    : EffectKind FilterType? '(' (Arg (',' Arg)*)? ')' ;
Arg       : (ID ':')? Expr ;

Setting   : ID (Expr | Envelope | Word) ;
Envelope  : '[' NUMBER NUMBER NUMBER NUMBER ']' ;
Word      : ID ;                       // saw, log, pink …: checked per setting

Expr      : Term (('+' | '-') Term)* ;
Term      : Factor ('*' Factor)* ;
Factor    : NUMBER | Time | NOTE | [Control:ID] | '(' Expr ')' ;
Time      : INT '/' INT ('t' | '.')? ;

VoiceKind  : 'synth' | 'mono' | 'fm' | 'am' | 'pluck' | 'membrane' | 'metal' | 'noise' ;
EffectKind : 'filter' | 'delay' | 'pingpong' | 'reverb' | 'distort' | 'crush'
           | 'chorus' | 'comb' | 'gain' | 'pan' ;
FilterType : 'lowpass' | 'highpass' | 'bandpass' | 'notch' ;

terminal NOTE   : /[A-G](#|b)?-?[0-9]/ ;
terminal NUMBER : /[0-9]*\.?[0-9]+/ ;
```

## Validation

These are the diagnostics the language server reports and the agent's
`validate` tool returns. Each has a stable code, and its data names what the
agent needs to fix it (the allowed range, the nearest existing name, the
module's ports).

| Code                  | Severity | When                                                                                                               | Example message                                                                |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `unknown-name`        | error    | A reference to nothing declared                                                                                    | `There is no 'wobbel'. Did you mean 'wobble'?`                                 |
| `duplicate-name`      | error    | Two declarations share a name                                                                                      | `'bass' is already a seq (line 4).`                                            |
| `unknown-port`        | error    | `.N` outside a module's inputs, or on a module that has none                                                       | `mix has inputs 1 to 8; there is no mix.9.`                                    |
| `unknown-setting`     | error    | A setting the voice, effect, knob or lfo doesn't have, or a word it doesn't accept                                 | `A metal voice has no 'wave'.` / `'sawtooth' isn't a wave; use saw.`           |
| `missing-setting`     | error    | A knob without `min` or `max`                                                                                      | `The knob 'cutoff' needs a min.`                                               |
| `pattern-into-audio`  | error    | A pattern cabled into anything but a voice                                                                         | `A pattern can't patch into an effect: put a voice between 'bass' and filter.` |
| `audio-into-voice`    | error    | Audio cabled into a voice (voices have no audio input)                                                             | `'acid' is a voice; it plays patterns and can't take audio.`                   |
| `control-on-cable`    | error    | A knob or lfo used as a chain stage                                                                                | `'cutoff' is a knob: use it in a setting, e.g. filter lowpass(cutoff).`        |
| `after-out`           | error    | A stage after `out`, or `out` as a source                                                                          | `Nothing can follow out.`                                                      |
| `chord-needs-poly`    | error    | A chord step played by a voice without `poly`                                                                      | `'acid' plays one note at a time; make it 'poly mono' or remove the chord.`    |
| `poly-not-supported`  | error    | `poly` on `pluck`, `metal` or `noise`                                                                              | `A noise voice can't be poly.`                                                 |
| `pitch-ignored`       | warning  | Notes played by a `noise` voice                                                                                    | `A noise voice has no pitch; the notes play as hits.`                          |
| `out-of-range`        | error    | A constant outside its setting's range (table below), a knob's `default` outside its min and max, or `min` ≥ `max` | `Filter frequency must be 20 to 20000 Hz; 30000 is too high.`                  |
| `range-may-exceed`    | warning  | A knob or expression can leave the setting's range (worked out from the knobs' min/max and lfo depths)             | `cutoff + wobble can reach 100 to 4600 Hz; filter frequency is clamped at 20.` |
| `not-modulatable`     | error    | An lfo or an expression on a setting that isn't modulatable                                                        | `Reverb decay takes a number or one knob, not an lfo.`                         |
| `cycle-without-delay` | error    | A loop of cables with no `delay`, `pingpong` or `comb` in it                                                       | `bus a → bus b → bus a forms a loop with no delay; Web Audio would mute it.`   |
| `bad-time`            | error    | `n/d` with `d` not 1, 2, 4, 8, 16, 32 or 64, or with `n` = 0                                                       | `1/3 isn't a note length; use 1/4t for triplets.`                              |
| `empty-seq`           | error    | A `seq` with only rests                                                                                            | `'hats' never plays.`                                                          |
| `tempo-twice`         | error    | More than one `tempo` or `swing`                                                                                   | `The tempo is already set on line 1.`                                          |
| `silent`              | warning  | A voice, effect or bus whose sound never reaches `out` (screens don't count)                                       | `'bell' never reaches out, so it can't be heard.`                              |
| `unused`              | warning  | A seq, knob, lfo or voice nothing uses                                                                             | `The knob 'space' isn't used.`                                                 |

Ranges checked by `out-of-range`:

| Setting                                                                    | Range                          |
| -------------------------------------------------------------------------- | ------------------------------ |
| `tempo`                                                                    | 20–300                         |
| `swing`, `wet`, `distort` amount, `chorus` depth, `pluck`/`comb` resonance | 0–1                            |
| filter `freq`, `cutoff`, `damp`, metal `resonance`                         | 20–20000 Hz                    |
| filter `q`                                                                 | 0.1–30                         |
| delay, pingpong and comb `feedback`/`resonance`                            | 0–0.95 (1 and above runs away) |
| `time` of delay effects                                                    | up to 4 s                      |
| `reverb` decay                                                             | 0.1–30 s                       |
| `crush` bits                                                               | 1–16                           |
| `pan`                                                                      | -1 to 1                        |
| `volume`, `gain`                                                           | -60 to +12 dB                  |
| `env` a, d, r                                                              | ≥ 0 s; s 0–1                   |
| lfo `rate`                                                                 | 0.01–50 Hz                     |
| `mix` inputs                                                               | 1–8                            |

## Three patches

### Techno loop

```sig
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
```

### Ambient pad

```sig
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
```

### Drum-only groovebox

```sig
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
```

## From patch to sound

The compiler turns a validated patch into a Tone graph, in order:

1. the transport (`tempo`, `swing`);
2. knobs as signals and lfos;
3. voices and effects with their constant settings;
4. modulation, connecting expressions into parameters;
5. cables;
6. screens;
7. sequences, started at 0.

Ties lengthen the event they follow. A sequence's step length is its `every`.

Three engine constraints come from running Tone.js in a webview:

- **Starting audio.** Audio starts on the patch view's Play button, because
  webviews need a click before an AudioContext can run.
- **CSP.** The webview's CSP must allow `blob:` in `script-src`,
  `worker-src` and `connect-src`. Without them, Tone's clock and the
  `crush`/`comb` worklets fail silently.
- **Latency.** `lookAhead` is lowered to 0.05 s. Knobs drive signals
  directly, so turning one is heard at once, while patterns are scheduled
  ahead.

Editing the file while it plays recompiles the graph at the next bar. Knob
changes made in the patch view don't touch the file.

## Decisions to confirm

1. **`poly` is a modifier** (`poly synth`), not a set of extra voice kinds.
2. **`pitch` is both** a drum's tuning and the note an `x` plays on a pitched
   voice; there is no separate `note` setting.
3. **One built-in `mix` with 8 inputs**, plus `bus` for submixes, rather than
   declaring mixers.
4. **Settings are space-separated** (`{ min 80 max 4000 }`), as in the first
   sketch, while effect arguments use calls with commas (`delay(3/16, .35)`).
