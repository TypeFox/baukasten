import React from 'react';
import clsx from 'clsx';
import { type Size } from '../../styles';
import { Icon, type CodiconName } from '../Icon';
import { iconButton } from './IconButton.css';

/**
 * Button style variants (same as Button)
 * - `primary`: Main call-to-action with high emphasis
 * - `secondary`: Secondary actions with medium emphasis
 * - `ghost`: Tertiary actions with minimal visual weight
 * - `link`: Text-only styled as a hyperlink
 */
export type IconButtonVariant = 'primary' | 'secondary' | 'ghost' | 'link';

/**
 * What an IconButton shows: a codicon name, or an element.
 *
 * Plain strings other than codicon names are refused, so a typo or a label
 * passed by mistake is a type error rather than text inside the button.
 */
export type IconButtonIcon = CodiconName | React.ReactElement;

/**
 * IconButton component props
 * Extends all standard HTML button attributes
 */
export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    /**
     * The icon to display inside the button.
     *
     * A codicon name is rendered as `<Icon name={icon} />` and sized by the
     * button. Pass an element instead for a fixed size, a colour, a spinner or
     * a custom SVG.
     * @example icon="close"
     * @example icon={<Icon name="loading" spin />}
     */
    icon: IconButtonIcon;

    /**
     * Visual style variant of the button
     * @default 'primary'
     */
    variant?: IconButtonVariant;

    /**
     * Size of the button (square: width = height)
     * @default 'md'
     */
    size?: Size;

    /**
     * Whether to render the button with an outline style
     * Inverts the background and border colors
     * @default false
     */
    outline?: boolean;
}

/**
 * IconButton component
 *
 * A square icon-only button whose width and height match the normal Button's
 * height for each size. Ideal for toolbar actions, icon actions that need to
 * align with text buttons, or compact UI controls.
 *
 * **Note**: This component uses CSS custom properties. Make sure to include
 * `GlobalStyles` at the root of your app:
 *
 * ```tsx
 * import { GlobalStyles } from 'baukasten-ui';
 *
 * function App() {
 *   return (
 *     <>
 *       <GlobalStyles />
 *       <YourApp />
 *     </>
 *   );
 * }
 * ```
 *
 * @example
 * ```tsx
 * // Basic usage, with a codicon name
 * <IconButton icon="close" aria-label="Close" />
 *
 * // With variant and size
 * <IconButton icon="save" variant="secondary" size="lg" aria-label="Save" />
 *
 * // Outline style
 * <IconButton icon="edit" outline aria-label="Edit" />
 *
 * // An element, when the icon needs props of its own
 * <IconButton icon={<Icon name="loading" spin />} aria-label="Loading" />
 *
 * // Aligned with a regular Button
 * <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
 *   <Button>Save Changes</Button>
 *   <IconButton icon="ellipsis" variant="secondary" aria-label="More options" />
 * </div>
 * ```
 */
export const IconButton: React.FC<IconButtonProps> = ({
    icon,
    variant = 'primary',
    size = 'md',
    outline = false,
    className,
    ...props
}) => {
    return (
        <button
            type="button"
            className={clsx(iconButton({ variant, size, outline }), className)}
            {...props}
        >
            {typeof icon === 'string' ? <Icon name={icon} /> : icon}
        </button>
    );
};
