grammar Signalium

// The whole file. Not named after the grammar: since Langium 4 a rule may
// not share its grammar's name.
entry Patch:
    elements+=(SignalGenerator | Control | Processor | Screen | Link)*;

/*
 * A Signal generator is a source of audio, 
 * it generates either a sine wave, a square wave or a constant value
 * Frquency is only required for sine and square waves
 */
SignalGenerator:
    'generator' name=ID '{'
        /** the type of wave to generate */
        'type' ':' type=('sine' | 'square' | 'constant' | 'triangle' | 'noise' | 'sawtooth')
        /** the frequency of the wave, in Hz */
        ('freq' ':' freq=(NUMBER))?
        /** the amplitude of the wave, between 0 and 1 */
        'amp' ':' amp=(NUMBER)
    '}';

/**
 * A processor is a node in the graph, it can take many inputs and produce many outputs
 * It can also use controls within the expression of each output
 */
Processor:
    'processor' name=ID '{'
        'inputs' '{'
            inputs+=ProcessorInput (',' inputs+=ProcessorInput)*
        '}'
        'outputs' '{'
            outputs+=ProcessorOutput (',' outputs+=ProcessorOutput)*
        '}'
    '}';

/**
 * A control is a parameter that can be used within the expression of a processor output
 * Also considered as a knob, it can be used to control the output of a processor
 */
Control:
    'control' name=ID '{'
        'min' ':' min=(NUMBER)
        'max' ':' max=(NUMBER)
        'default' ':' default=(NUMBER)
    '}';

/**
 * An input to a processor, belongs to its parent processor
 */
ProcessorInput:
    name=ID;

/**
 * A screen is a display of the audio output of the graph
 * It can be used to visualize the output of a processor
 */
Screen:
    'screen' name=ID;

/**
 * An output from a processor, belongs to its parent processor
 */
ProcessorOutput:
    name=ID '=' (Expression | HarmonicObject);

HarmonicObject:
    'harmonic' '{' (attributes+=HarmonicAttributeAssignment (',' attributes+=HarmonicAttributeAssignment)*)? '}';

HarmonicAttributeAssignment:
    name=HarmonicAttribute ':' (value=NUMBER | control=[Control:ID]);

HarmonicAttribute returns string:
    'base' | 'amplitude' | 'harmonicNumber' | 'slope' | 'gap' | 'distribution';

Expression:
    AdditiveExpression;

AdditiveExpression infers Expression:
    MultiplicativeExpression (
        {infer BinaryExpression.left = current}
        op=('+' | '-')
        right=MultiplicativeExpression
    )*;

MultiplicativeExpression infers Expression:
    PowerExpression (
        {infer BinaryExpression.left = current}
        op=('*' | '/')
        right=PowerExpression
    )*;

PowerExpression infers Expression:
    UnaryExpression (
        {infer BinaryExpression.left = current}
        op='^'
        right=UnaryExpression
    )*;

UnaryExpression infers Expression:
    {infer UnaryExpression} op='-' expression=PrimaryExpression
    | PrimaryExpression;

PrimaryExpression infers Expression:
     func=('sin' | 'cos' | 'tan' | 'exp' | 'log10' | 'log2' | 'sqrt') '(' argument=Expression ')' {infer FunctionCall}
    // pi constant
    | {infer PiConstant} pi='pi'
    // time in seconds, floating point
    | {infer TimeConstant} time='time' 
    | '(' Expression ')'
    | {infer InputReference} variable=[Variable:ID] 
    | {infer NumberLiteral} value=(NUMBER) 
    ;

/**
 * A link is a connection between a processor input and a processor output
 * source -> target
 */
Link:
    source=SourceNode '->' target=TargetNode;

TargetNode:
    element=[IdentifiableInput:ID] ({infer TargetNode.parent=current} '.' field=[ProcessorInput:ID])?;

SourceNode:
    element=[IdentifiableOutput:ID] ({infer SourceNode.parent=current} '.' field=[ProcessorOutput:ID])?;

type IdentifiableInput = Processor | Screen;

type IdentifiableOutput = SignalGenerator | Processor;

type Variable = ProcessorInput | Control

NUMBER returns number: FLOAT | INTEGER;

hidden terminal WS: /\s+/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal FLOAT returns number: /-?[0-9]+\.[0-9]*/;
terminal INTEGER returns number: /-?[0-9]+/;

hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;