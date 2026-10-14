import { ReactNode, createContext, useContext, useState } from 'react';
import { Signalium } from '../../../../src/language/generated/ast';
import { AnimationSettings, defaultAnimationSettings } from './AnimationToolbar';

// Create context for animation controls
export type AnimationControlContextType = {
    settings: AnimationSettings;
    onSettingsChange: (settings: Partial<AnimationSettings>) => void;
    onPlayPause: () => void;
    onExtendRange: () => void;
};

const AnimationControlContext = createContext<AnimationControlContextType | null>(null);

// Hook to use the animation controls
export const useAnimationControls = () => {
    const context = useContext(AnimationControlContext);
    if (!context) {
        throw new Error('useAnimationControls must be used within a SignalFlowProvider');
    }
    return context;
};

type SignalFlowProviderProps = {
    signalium: Signalium | null;
    children?: ReactNode;
};

export function SignalFlowProvider({ signalium, children }: SignalFlowProviderProps) {
    // Animation settings state - moved from SignalFlow to the provider
    const [animationSettings, setAnimationSettings] = useState<AnimationSettings>(defaultAnimationSettings);

    // Handle animation settings changes
    const handleSettingsChange = (settings: Partial<AnimationSettings>) => {
        setAnimationSettings(prev => {
            const updated = { ...prev, ...settings };
            
            // Ensure current time stays within bounds
            if (settings.currentTime !== undefined) {
                if (settings.currentTime > prev.endTime) {
                    updated.currentTime = prev.endTime;
                } else if (settings.currentTime < prev.startTime) {
                    updated.currentTime = prev.startTime;
                }
            }
            
            // When end time is changed, ensure current time isn't beyond it
            if (settings.endTime !== undefined && prev.currentTime > settings.endTime) {
                updated.currentTime = settings.endTime;
            }
            
            // When start time is changed, ensure current time isn't before it
            if (settings.startTime !== undefined && prev.currentTime < settings.startTime) {
                updated.currentTime = settings.startTime;
            }
            
            return updated;
        });
    };

    // Handle play/pause
    const handlePlayPause = () => {
        setAnimationSettings(prev => ({ ...prev, isPlaying: !prev.isPlaying }));
    };

    // Handle extending the time range
    const handleExtendRange = () => {
        setAnimationSettings(prev => ({ ...prev, endTime: prev.endTime + 10 }));
    };

    // Animation control context value
    const animationControlValue: AnimationControlContextType = {
        settings: animationSettings,
        onSettingsChange: handleSettingsChange,
        onPlayPause: handlePlayPause,
        onExtendRange: handleExtendRange
    };

    // When no signalium, show a placeholder message if no children
    if (!signalium && !children) {
        return (
            <div className="flex items-center justify-center h-full text-slate-400">
                No Signalium data available. Load a Signalium file to view the flow.
            </div>
        );
    }

    // Render with context provider
    return (
        <AnimationControlContext.Provider value={animationControlValue}>
            {children}
        </AnimationControlContext.Provider>
    );
} 