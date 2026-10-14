import { AstUtils, DefaultScopeProvider, ReferenceInfo, Scope } from 'langium';
import {
    isControl,
    isExpression,
    isSourceNode,
    isTargetNode,
    isProcessor,
} from '../generated/ast.js';
import { SignaliumServices } from '../signalium-module.js';

export class SignaliumScopeProvider extends DefaultScopeProvider {
    constructor(services: SignaliumServices) {
        super(services);
    }

    override getScope(context: ReferenceInfo): Scope {
        if (isTargetNode(context.container) && context.container.parent !== undefined) {
            if (isProcessor(context.container.parent!.element.ref!)) {
                return this.createScopeForNodes(context.container.parent!.element.ref!.inputs);
            }
        }
        if (isSourceNode(context.container) && context.container.parent !== undefined) {
            if (isProcessor(context.container.parent!.element.ref!)) {
                return this.createScopeForNodes(context.container.parent!.element.ref!.outputs);
            }
        }
        if (isExpression(context.container)) {
            // return the inputs of the processor
            const processor = AstUtils.getContainerOfType(context.container, isProcessor);
            const root = AstUtils.getDocument(context.container);
            const controls = AstUtils.streamAllContents(root.parseResult.value).filter(isControl);

            const accessibleElements = [...(processor?.inputs ?? []), ...controls];

            return this.createScopeForNodes(accessibleElements);
        }
        return super.getScope(context);
    }
}
