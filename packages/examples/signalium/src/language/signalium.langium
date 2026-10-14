grammar Signalium

// A patch for a small modular synth and groovebox: patterns played by voices,
// wired through effects with cables, set by knobs. See docs/language.md.
// Not named after the grammar: since Langium 4 a rule may not share its name.
entry Patch:
    statements+=Statement*;

Statement:
    Tempo | Swing | Knob | Lfo | Seq | Voice | Fx | Bus | Chain | Screen;

// ─── Declarations ───────────────────────────────────────────────────────────

Tempo:
    'tempo' bpm=Decimal;

Swing:
    'swing' amount=Decimal;

Knob:
    'knob' name=ID '{' settings+=Setting* '}';

Lfo:
    'lfo' name=ID '{' settings+=Setting* '}';

Seq:
    'seq' name=ID '[' steps+=Step+ ']' ('every' every=TimeLit)?;

Voice:
    'voice' name=ID ':' poly?='poly'? kind=VoiceKind ('{' settings+=Setting* '}')?;

Fx:
    'fx' name=ID '=' effect=Effect;

Bus:
    'bus' name=ID;

// Anything a cable or a screen can name.
type Declaration = Seq | Voice | Fx | Bus | Knob | Lfo;

// What a setting's expression can name.
type Control = Knob | Lfo;

// ─── Patterns ───────────────────────────────────────────────────────────────

Step:
    Hit | Rest | Hold | Chord | Group;

Hit:
    accent?='X' | {infer Hit} 'x';

Rest:
    {infer Rest} '.';

Hold:
    {infer Hold} '_';

Chord:
    notes+=NOTE ('+' notes+=NOTE)*;

Group:
    '(' steps+=Step+ ')';

// ─── Cables ─────────────────────────────────────────────────────────────────

Chain:
    source=Endpoint ('>>' stages+=Stage)+;

Stage:
    Endpoint | Effect;

Endpoint:
    MixEndpoint | OutEndpoint | RefEndpoint;

MixEndpoint:
    {infer MixEndpoint} 'mix' port=Port?;

OutEndpoint:
    {infer OutEndpoint} 'out';

RefEndpoint:
    target=[Declaration:ID] port=Port?;

Screen:
    kind=('scope' | 'spectrum') name=ID '<-' target=Endpoint;

// ─── Effects and settings ───────────────────────────────────────────────────

Effect:
    kind=EffectKind filter=FilterType? '(' (args+=Arg (',' args+=Arg)*)? ')';

Arg:
    (name=ID ':')? value=Expr;

Setting:
    name=ID value=SettingValue;

SettingValue:
    Expr | Envelope | Word;

Envelope:
    '[' attack=Decimal decay=Decimal sustain=Decimal release=Decimal ']';

// The named values settings accept; which setting takes which is validated.
Word:
    value=('sine' | 'square' | 'saw' | 'triangle' | 'lin' | 'log' | 'white' | 'pink' | 'brown');

// ─── Expressions ────────────────────────────────────────────────────────────

Expr:
    Sum;

Sum infers Expr:
    Product ({infer Binary.left=current} op=('+' | '-') right=Product)*;

Product infers Expr:
    Primary ({infer Binary.left=current} op='*' right=Primary)*;

Primary infers Expr:
    NumberLit | TimeLit | NoteLit | ControlRef | '(' Expr ')';

NumberLit:
    value=Decimal;

// n/d: n steps of a dth note; t for a triplet, '.' for dotted.
TimeLit:
    count=INT '/' division=INT modifier=('t' | '.')?;

NoteLit:
    note=NOTE;

ControlRef:
    control=[Control:ID];

VoiceKind returns string:
    'synth' | 'mono' | 'fm' | 'am' | 'pluck' | 'membrane' | 'metal' | 'noise';

EffectKind returns string:
    'filter' | 'delay' | 'pingpong' | 'reverb' | 'distort' | 'crush' | 'chorus' | 'comb' | 'gain' | 'pan';

FilterType returns string:
    'lowpass' | 'highpass' | 'bandpass' | 'notch';

Decimal returns number:
    '-'? (INT | DEC);

// `.3` in `mix.3` lexes like the decimal .3; the port is its digits (portNumber in model.ts).
Port returns string:
    DEC;

// ─── Terminals ──────────────────────────────────────────────────────────────

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;

// Before ID, so C2 is a note; a name can't look like one.
terminal NOTE: /[A-G](#|b)?[0-9]/;
terminal ID: /[_a-zA-Z][\w]*/;
// A number with a point is one token, so `[1 .8 0 4]` is four numbers.
terminal DEC returns number: /[0-9]*\.[0-9]+/;
terminal INT returns number: /[0-9]+/;
