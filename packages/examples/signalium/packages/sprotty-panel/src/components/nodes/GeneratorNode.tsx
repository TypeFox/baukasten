import { useCallback, useEffect, useRef } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';

// Define globalMinMax interface
interface GlobalMinMax {
  min: number;
  max: number;
}

type GeneratorNodeProps = NodeProps & {
  data: {
    label: string;
    type: string;
    freq: number | string;
    amp: number;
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

export function GeneratorNode({ data }: GeneratorNodeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const drawSignal = useCallback(() => {
    try {
      const canvas = canvasRef.current;
      if (!canvas) return;
      
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      
      const width = canvas.width;
      const height = canvas.height;
      
      // Clear canvas
      ctx.clearRect(0, 0, width, height);
      
      // Draw background
      ctx.fillStyle = '#f0f0f0';
      ctx.fillRect(0, 0, width, height);
      
      // Draw center line
      ctx.strokeStyle = '#999999';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();
      
      // Draw signal
      ctx.strokeStyle = '#ff5722';
      ctx.lineWidth = 2;
      ctx.beginPath();

      // If we have sample data from the interpreter, use it
      if (data.samples && data.samples.values.length > 0) {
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
        
        // Time labels if we have displayConfig
        if (data.displayConfig && times.length > 0) {
          const startTime = times[0];
          const endTime = times[times.length - 1];
          
          ctx.font = '9px Arial';
          ctx.fillStyle = '#777777';
          ctx.textAlign = 'left';
          ctx.fillText(`${startTime.toFixed(2)}s`, 5, height - 5);
          
          ctx.textAlign = 'right';
          ctx.fillText(`${endTime.toFixed(2)}s`, width - 5, height - 5);
        }
        
        // For square waves, we need to make sure we draw vertical lines connecting steps
        if (data.type === 'square') {
          let lastY = 0;
          for (let i = 0; i < values.length; i++) {
            const x = (i / (values.length - 1)) * width;
            const normalizedValue = (values[i] - min) / (max - min);
            const y = height - (normalizedValue * height * 0.8 + height * 0.1);
            
            if (i === 0) {
              ctx.moveTo(x, y);
              lastY = y;
            } else {
              // If there's a significant jump, add a vertical line
              if (Math.abs(y - lastY) > 5) {
                ctx.lineTo(x, lastY); // Draw to the same x but previous y
                ctx.lineTo(x, y);     // Draw vertical line
              } else {
                ctx.lineTo(x, y);
              }
              lastY = y;
            }
          }
        } else {
          // Default rendering for other wave types
          for (let i = 0; i < values.length; i++) {
            const x = (i / (values.length - 1)) * width;
            // Normalize the value to fit in the canvas
            const normalizedValue = (values[i] - min) / (max - min);
            const y = height - (normalizedValue * height * 0.8 + height * 0.1);
            
            if (i === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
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
      } else {
        // Fallback to the old method if no samples
        const { type, amp, freq } = data;
        const amplitude = Number(amp) * height * 0.4;
        const frequency = typeof freq === 'string' ? 1 : Number(freq);
        
        // Calculate points based on generator type
        if (type === 'sine') {
          for (let x = 0; x < width; x++) {
            const t = (x / width) * 2 * Math.PI * (frequency > 0 ? frequency : 1);
            const y = height / 2 - amplitude * Math.sin(t);
            
            if (x === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
          }
        } else if (type === 'square') {
          for (let x = 0; x < width; x++) {
            const t = (x / width) * 2 * Math.PI * (frequency > 0 ? frequency : 1);
            const y = height / 2 - amplitude * (Math.sin(t) >= 0 ? 1 : -1);
            
            if (x === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
          }
        } else if (type === 'triangle') {
          for (let x = 0; x < width; x++) {
            const t = (x / width) * 2 * Math.PI * (frequency > 0 ? frequency : 1);
            const y = height / 2 - amplitude * (2 * Math.abs((t / Math.PI) % 2 - 1) - 1);
            
            if (x === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
          }
        } else if (type === 'sawtooth') {
          for (let x = 0; x < width; x++) {
            const t = (x / width) * 2 * Math.PI * (frequency > 0 ? frequency : 1);
            const y = height / 2 - amplitude * ((t % (2 * Math.PI)) / Math.PI - 1);
            
            if (x === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
          }
        } else if (type === 'static') {
          const y = height / 2;
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
        }
        
        ctx.stroke();
      }
      
      // Draw type and frequency info
      ctx.font = '10px Arial';
      ctx.fillStyle = '#333333';
      ctx.textAlign = 'left';
      
      let infoText = `${data.type}`;
      if (data.type !== 'static') {
        infoText += `, ${Number(data.freq).toFixed(1)}Hz`;
      }
      
      // Draw the info text
      ctx.fillText(infoText, 5, 15);
    } catch (error) {
      console.error('Error drawing signal in GeneratorNode:', error);
    }
  }, [data]);
  
  useEffect(() => {
    try {
      drawSignal();
    } catch (error) {
      console.error('Error in GeneratorNode useEffect:', error);
    }
  }, [drawSignal]);
  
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
    <div className="p-3 border border-slate-300 rounded-lg bg-white shadow-md w-60 select-none">
      {/* Drag handle at the top of the node */}
      <div className="h-1.5 w-12 bg-slate-200 rounded-full mx-auto mb-2 cursor-move" />
      
      <div className="flex justify-between items-center mb-2">
        <div className="font-semibold text-slate-700">{data.label}</div>
        <div className="text-xs text-slate-500">
          {data.currentTime !== undefined && `t=${data.currentTime.toFixed(2)}s`}
        </div>
      </div>
      
      <div className="flex flex-col space-y-1 text-xs text-slate-600 mb-2">
        <div>Type: <span className="font-medium">{data.type}</span></div>
        <div>Frequency: <span className="font-medium">{data.freq} Hz</span></div>
        <div>Amplitude: <span className="font-medium">{data.amp}</span></div>
        <div>Current Value: <span className="font-medium text-orange-500">{getCurrentValue()}</span></div>
        <div className="text-xs text-slate-400">{getTimeWindow()}</div>
      </div>
      
      <div className="h-24 bg-slate-50 rounded border border-slate-200 overflow-hidden">
        <canvas
          ref={canvasRef}
          width={220} 
          height={96}
          className="w-full h-full"
        />
      </div>
      
      <Handle
        type="source"
        position={Position.Right}
        id="output"
        className="w-3 h-3 bg-blue-500/70 pointer-events-none"
        isConnectable={false}
      />
    </div>
  );
} 