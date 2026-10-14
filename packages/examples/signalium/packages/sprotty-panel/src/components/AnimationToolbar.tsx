export interface AnimationSettings {
  startTime: number;
  endTime: number;
  sampleRate: number;
  animationSpeed: number;
  isPlaying: boolean;
  currentTime: number;
  timeWindowSize: number; // Size of the visible time window in seconds
}

// Default animation settings
export const defaultAnimationSettings: AnimationSettings = {
  startTime: 0,
  endTime: 10,
  sampleRate: 200,
  animationSpeed: 1,
  isPlaying: false,
  currentTime: 0,
  timeWindowSize: 2.0 // Default to 2 seconds window
};

export type AnimationToolbarProps = {
  settings: AnimationSettings;
  onSettingsChange: (settings: Partial<AnimationSettings>) => void;
  onPlayPause: () => void;
  onExtendRange: () => void;
};

export function AnimationToolbar({ 
  settings, 
  onSettingsChange,
  onPlayPause,
  onExtendRange
}: AnimationToolbarProps) {
  // Generate time notches for the slider
  const generateTimeNotches = () => {
    const notches = [];
    const numMarks = 10;
    const step = (settings.endTime - settings.startTime) / numMarks;
    
    // Add notches with labels
    for (let i = 0; i <= numMarks; i++) {
      const time = settings.startTime + (step * i);
      const isMajor = i % 2 === 0 || i === 0 || i === numMarks;
      
      notches.push(
        <div key={`mark-${i}`} className="absolute" style={{ left: `${i * (100 / numMarks)}%` }}>
          <div className={`absolute top-0 w-px ${isMajor ? 'h-3' : 'h-2'} bg-gray-300 -translate-x-1/2`}></div>
          {isMajor && (
            <div className="absolute top-4 transform -translate-x-1/2 text-xs text-gray-500 whitespace-nowrap">
              {time.toFixed(1)}s
            </div>
          )}
        </div>
      );
    }
    
    // Add current time indicator - ensure it stays within bounds
    // Calculate position percentage with clamping to 0-100%
    const currentTimePercent = Math.min(100, Math.max(0, 
      ((settings.currentTime - settings.startTime) / (settings.endTime - settings.startTime)) * 100
    ));

    notches.push(
      <div 
        key="current-time-indicator" 
        className="absolute top-0 transform -translate-x-1/2"
        style={{ left: `${currentTimePercent}%` }}
      >
        <div className="w-px h-10 bg-blue-500"></div>
        <div className="absolute top-10 transform -translate-x-1/2 text-xs text-blue-600 font-semibold whitespace-nowrap bg-white px-1 rounded border border-blue-200">
          {settings.currentTime.toFixed(2)}s
        </div>
      </div>
    );
    
    return notches;
  };
  
  return (
    <div className="flex flex-col w-full" data-settings-panel="true">
      {/* Basic controls and time slider row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-2">
        {/* Playback controls */}
        <div className="flex items-center space-x-2">
          <button 
            className={`px-3 py-1 rounded text-white ${settings.isPlaying ? 'bg-gray-500' : 'bg-green-500'}`}
            onClick={onPlayPause}
          >
            {settings.isPlaying ? 'Pause' : 'Play'}
          </button>
          <button 
            className="px-3 py-1 bg-gray-500 text-white rounded"
            onClick={() => onSettingsChange({ currentTime: settings.startTime })}
          >
            Reset
          </button>
        </div>

        {/* Current time display */}
        <div className="flex justify-center items-center">
          <span className="text-xs text-gray-500 mr-1">Current Time:</span>
          <span className="text-sm font-semibold">{settings.currentTime.toFixed(2)}s</span>
        </div>
        
        {/* Extend range button */}
        <div className="flex justify-end">
          <button 
            className="px-3 py-1 bg-blue-500 text-white rounded"
            onClick={onExtendRange}
            title="Extend the time range by 10 seconds"
          >
            Extend Range
          </button>
        </div>
      </div>
      
      {/* Time slider with notches */}
      <div className="mb-2 px-2">
        <div className="relative pt-2 pb-2">
          {/* Slider track and notches */}
          <div className="h-6 relative">
            <div className="absolute top-0 left-0 right-0 h-px bg-gray-200 mt-3"></div>
            {generateTimeNotches()}
          </div>
          
          {/* Slider input */}
          <input 
            type="range" 
            min={settings.startTime} 
            max={settings.endTime} 
            step={(settings.endTime - settings.startTime) / 500} // Smoother movement
            value={settings.currentTime}
            onChange={(e) => onSettingsChange({ currentTime: Number(e.target.value) })}
            className="w-full accent-blue-500 h-2 mt-1 z-10 relative"
          />
        </div>
      </div>
      
      {/* Settings panel - always visible */}
      <div className="bg-gray-50 border border-gray-200 rounded-md p-2">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="flex flex-col">
            <label className="block text-xs text-gray-500 font-medium">Start Time (s)</label>
            <input 
              type="number" 
              min="0" 
              step="0.1"
              value={settings.startTime} 
              onChange={(e) => onSettingsChange({ startTime: Number(e.target.value) })}
              className="w-full border rounded p-1 text-xs"
            />
          </div>
          <div className="flex flex-col">
            <label className="block text-xs text-gray-500 font-medium">End Time (s)</label>
            <input 
              type="number" 
              min={settings.startTime + 0.1} 
              step="1"
              value={settings.endTime} 
              onChange={(e) => onSettingsChange({ endTime: Number(e.target.value) })}
              className="w-full border rounded p-1 text-xs"
            />
          </div>
          <div className="flex flex-col">
            <label className="block text-xs text-gray-500 font-medium">Sample Rate (Hz)</label>
            <input 
              type="number" 
              min="10" 
              max="2000"
              step="50"
              value={settings.sampleRate} 
              onChange={(e) => {
                const newRate = Number(e.target.value);
                onSettingsChange({ sampleRate: newRate });
                // Force recalculation when sample rate changes
                setTimeout(() => document.dispatchEvent(new Event('forceSampleRecalculation')), 0);
              }}
              className="w-full border rounded p-1 text-xs"
            />
          </div>
          <div className="flex flex-col">
            <label className="block text-xs text-gray-500 font-medium">Speed (x)</label>
            <input 
              type="number" 
              min="0.1" 
              max="10"
              step="0.1"
              value={settings.animationSpeed} 
              onChange={(e) => onSettingsChange({ animationSpeed: Number(e.target.value) })}
              className="w-full border rounded p-1 text-xs"
            />
          </div>
          <div className="flex flex-col">
            <label className="block text-xs text-gray-500 font-medium">Window (s)</label>
            <input 
              type="number" 
              min="0.1" 
              max="10"
              step="0.1"
              value={settings.timeWindowSize} 
              onChange={(e) => {
                const newSize = Number(e.target.value);
                onSettingsChange({ timeWindowSize: newSize });
                // Force update when window size changes
                setTimeout(() => document.dispatchEvent(new Event('updateVisualWindow')), 0);
              }}
              className="w-full border rounded p-1 text-xs"
            />
          </div>
        </div>
      </div>
    </div>
  );
} 