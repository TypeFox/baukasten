import { createContext } from 'react';
import type { PatchSound } from './sound';

/** The patch's sound, for the nodes that show or change it. */
export const SoundContext = createContext<PatchSound | undefined>(undefined);
