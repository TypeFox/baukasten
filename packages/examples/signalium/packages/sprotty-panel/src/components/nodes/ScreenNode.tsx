import { useCallback, useEffect, useRef } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';

// Define globalMinMax interface
interface GlobalMinMax {
  min: number;
  max: number;
}

type ScreenNodeProps = NodeProps & {
  data: {
    label: string;
    samples?: {
      times: number[];
      values: number[];
      currentIndex?: number;
    };
    currentTime?: number;
    displayConfig?: {
      timeWindow: number;
      startTime: number;
      endTime: number;
      sampleRate: number;
    };
    globalMinMax?: GlobalMinMax;
  };
};

export function ScreenNode({ data }: ScreenNodeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  
  // Draw the signal on the canvas
  const drawScreen = useCallback(() => {
    if (!canvasRef.current) return;
    
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    
    try {
      const width = canvasRef.current.width;
      const height = canvasRef.current.height;
      
      // Clear canvas
      ctx.clearRect(0, 0, width, height);
      
      // Draw background
      ctx.fillStyle = '#f0f0f0';
      ctx.fillRect(0, 0, width, height);
      
      // Draw grid
      ctx.strokeStyle = '#dddddd';
      ctx.lineWidth = 0.5;
      
      // Vertical grid lines (time divisions)
      const timeDiv = 6; // Number of time divisions
      for (let i = 0; i <= timeDiv; i++) {
        const x = (width / timeDiv) * i;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      
      // Horizontal grid lines (amplitude divisions)
      const ampDiv = 4; // Number of amplitude divisions
      for (let i = 0; i <= ampDiv; i++) {
        const y = (height / ampDiv) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
      
      // Draw center line (zero line)
      ctx.strokeStyle = '#999999';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();
      
      // Check if we have sample values
      if (data.samples?.values && data.samples.values.length > 0) {
        const { values, times, currentIndex } = data.samples;
        
        // Find global min/max if we have them stored to maintain consistent y-scale
        let storedMin, storedMax;
        if (data.globalMinMax) {
          storedMin = data.globalMinMax.min;
          storedMax = data.globalMinMax.max;
        }
        
        // Get min/max directly from the signal values with no padding
        let min = storedMin !== undefined ? storedMin : Math.min(...values);
        let max = storedMax !== undefined ? storedMax : Math.max(...values);
        
        // If min and max are the same or very close, add a small offset to prevent division by zero
        if (Math.abs(max - min) < 0.001) {
          const offset = 0.5;
          min -= offset;
          max += offset;
        }
        
        // Ensure zero is included in the range for better visualization
        if (min > 0 && min < max * 0.25) min = 0;
        if (max < 0 && max > min * 0.25) max = 0;
        
        // Time labels
        if (data.displayConfig && times.length > 0) {
          const startTime = times[0];
          const endTime = times[times.length - 1];
          
          // Display time window info
          ctx.font = '9px Arial';
          ctx.fillStyle = '#777777';
          ctx.textAlign = 'left';
          ctx.fillText(`${startTime.toFixed(2)}s`, 5, height - 5);
          
          ctx.textAlign = 'right';
          ctx.fillText(`${endTime.toFixed(2)}s`, width - 5, height - 5);
          
          // Draw time markers
          ctx.strokeStyle = '#e0e0e0';
          ctx.lineWidth = 0.5;
          
          // Draw intermediate time marks
          const numMarks = 4;
          for (let i = 1; i < numMarks; i++) {
            const timePoint = startTime + (endTime - startTime) * (i / numMarks);
            const x = width * (i / numMarks);
            
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, height);
            ctx.stroke();
            
            ctx.textAlign = 'center';
            ctx.fillText(`${timePoint.toFixed(2)}s`, x, height - 5);
          }
        }
        
        // Draw signal
        ctx.strokeStyle = '#2196F3';
        ctx.lineWidth = 2;
        ctx.beginPath();
        
        for (let i = 0; i < values.length; i++) {
          // Normalize x coordinate to canvas width
          const x = (i / (values.length - 1)) * width;
          
          // Normalize y coordinate to canvas height (inverted, as canvas y grows downward)
          // Map the signal range to 80% of canvas height, centered vertically
          const normalizedValue = (values[i] - min) / (max - min);
          const y = height - (normalizedValue * height * 0.8 + height * 0.1);
          
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        
        ctx.stroke();
        
        // Draw the current time marker if we have a current index
        if (currentIndex !== undefined) {
          const currentX = (currentIndex / (values.length - 1)) * width;
          const currentValue = values[currentIndex];
          const normalizedValue = (currentValue - min) / (max - min);
          const currentY = height - (normalizedValue * height * 0.8 + height * 0.1);
          
          // Draw vertical line at current time
          ctx.strokeStyle = 'rgba(255, 0, 0, 0.7)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(currentX, 0);
          ctx.lineTo(currentX, height);
          ctx.stroke();
          
          // Draw circle at current point
          ctx.fillStyle = 'red';
          ctx.beginPath();
          ctx.arc(currentX, currentY, 4, 0, Math.PI * 2);
          ctx.fill();
          
          // Display current value
          ctx.fillStyle = 'rgba(255, 0, 0, 0.8)';
          ctx.font = 'bold 10px Arial';
          ctx.fillText(`Value: ${currentValue.toFixed(2)}`, width - 80, 15);
        }
        
        // Draw min/max indicators
        ctx.font = '10px Arial';
        ctx.fillStyle = '#333333';
        ctx.textAlign = 'left';
        ctx.fillText(`${max.toFixed(2)}`, 5, 15);
        ctx.textAlign = 'left';
        ctx.fillText(`${min.toFixed(2)}`, 5, height - 18);
      } else {
        // If no samples, just draw a default signal or message
        ctx.font = '12px Arial';
        ctx.fillStyle = '#666666';
        ctx.textAlign = 'center';
        ctx.fillText('No signal data', width / 2, height / 2);
      }
    } catch (error) {
      console.error('Error drawing on screen:', error);
    }
  }, [data.samples, data.displayConfig, data.globalMinMax]);
  
  // Request animation frame whenever data changes
  useEffect(() => {
    try {
      const animationId = requestAnimationFrame(() => drawScreen());
      return () => cancelAnimationFrame(animationId);
    } catch (error) {
      console.error('Error in ScreenNode useEffect:', error);
      return undefined;
    }
  }, [drawScreen]);
  
  // Get current value to display
  const getCurrentValue = () => {
    if (data.samples?.values && data.samples.currentIndex !== undefined) {
      return data.samples.values[data.samples.currentIndex].toFixed(2);
    }
    return "N/A";
  };
  
  // Format the time window if available
  const getTimeWindow = () => {
    if (data.displayConfig) {
      return `${data.displayConfig.timeWindow.toFixed(1)}s window`;
    }
    return "";
  };
  
  return (
    <div className="p-3 border border-slate-300 rounded-lg bg-slate-800 shadow-md w-64 select-none">
      {/* Drag handle at the top of the node */}
      <div className="h-1.5 w-12 bg-slate-500 rounded-full mx-auto mb-2 cursor-move" />
      
      <div className="flex justify-between items-center mb-2">
        <div className="font-semibold text-slate-200">{data.label}</div>
        <div className="text-xs text-slate-400">
          {data.currentTime !== undefined && `t=${data.currentTime.toFixed(2)}s`}
        </div>
      </div>
      
      <div className="h-32 rounded border border-slate-600 overflow-hidden">
        <canvas 
          ref={canvasRef} 
          width={240} 
          height={128}
          className="w-full h-full"
        />
      </div>
      
      {/* Info display */}
      <div className="mt-2 flex justify-between text-xs">
        <div className="text-slate-400">{getTimeWindow()}</div>
        <div>
          <span className="text-slate-400">Value:</span> 
          <span className="ml-1 text-green-400 font-mono">{getCurrentValue()}</span>
        </div>
      </div>
      
      <Handle
        type="target"
        position={Position.Left}
        id="input"
        className="w-3 h-3 bg-green-500/70 pointer-events-none"
        isConnectable={false}
      />
    </div>
  );
} 