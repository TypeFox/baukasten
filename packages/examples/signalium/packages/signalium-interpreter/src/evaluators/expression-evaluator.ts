import {
    BinaryExpression,
    Expression,
    FunctionCall,
    InputReference,
    isBinaryExpression,
    isFunctionCall,
    isInputReference,
    isNumberLiteral,
    isPiConstant,
    isTimeConstant,
    isUnaryExpression,
    UnaryExpression,
} from '../../../../src/language/generated/ast.js';
import { EvaluationContext } from '../types.js';

/**
 * Evaluates mathematical expressions in the Signalium language
 */
export class ExpressionEvaluator {
    /**
     * Evaluate an expression with the given context
     */
    evaluate(expression: Expression, context: EvaluationContext): number {
        // Check for undefined expressions
        if (!expression) {
            console.warn('ExpressionEvaluator: Received undefined expression');
            return 0;
        }

        if (isBinaryExpression(expression)) {
            return this.evaluateBinaryExpression(expression, context);
        } else if (isUnaryExpression(expression)) {
            return this.evaluateUnaryExpression(expression, context);
        } else if (isNumberLiteral(expression)) {
            return expression.value;
        } else if (isInputReference(expression)) {
            return this.evaluateInputReference(expression, context);
        } else if (isPiConstant(expression)) {
            return Math.PI;
        } else if (isTimeConstant(expression)) {
            return context.time;
        } else if (isFunctionCall(expression)) {
            return this.evaluateFunction(expression, context);
        } else {
            console.warn(`ExpressionEvaluator: Unknown expression type: ${expression.$type}`);
            return 0;
        }
    }

    private evaluateInputReference(expression: InputReference, context: EvaluationContext): number {
        // Check if it's an input reference
        const inputName = expression.variable.ref?.name ?? '';
        const value = context.variables[inputName];
        // could also be a control reference
        const controlValue = context.controls[inputName] || 0;

        return value ?? controlValue;
    }

    /**
     * Evaluate a binary expression (e.g., a + b, a * b)
     */
    private evaluateBinaryExpression(
        expression: BinaryExpression,
        context: EvaluationContext,
    ): number {
        const left = this.evaluate(expression.left, context);
        const right = this.evaluate(expression.right, context);

        switch (expression.op) {
            case '+':
                return left + right;
            case '-':
                return left - right;
            case '*':
                return left * right;
            case '/':
                return right === 0 ? 0 : left / right; // Avoid division by zero
            case '^':
                return Math.pow(left, right);
            default:
                return 0;
        }
    }

    /**
     * Evaluate a unary expression (e.g., -a)
     */
    private evaluateUnaryExpression(
        expression: UnaryExpression,
        context: EvaluationContext,
    ): number {
        const value = this.evaluate(expression.expression, context);

        switch (expression.op) {
            case '-':
                return -value;
            default:
                return value;
        }
    }

    /**
     * Evaluate a function call (e.g., sin(x))
     */
    private evaluateFunction(expression: FunctionCall, context: EvaluationContext): number {
        // FunctionCall in our AST has the func and expression properties
        const functionName = expression.func;
        const arg = this.evaluate(expression.argument, context);

        switch (functionName) {
            case 'sin':
                return Math.sin(arg);
            case 'cos':
                return Math.cos(arg);
            case 'tan':
                return Math.tan(arg);
            case 'exp':
                return Math.exp(arg);
            case 'log10':
                return arg <= 0 ? 0 : Math.log10(arg);
            case 'log2':
                return arg <= 0 ? 0 : Math.log2(arg);
            case 'sqrt':
                return arg < 0 ? 0 : Math.sqrt(arg);
            default:
                return 0;
        }
    }
}
