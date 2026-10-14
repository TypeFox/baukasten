import React, { useState, useEffect } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';

type ControlNodeProps = NodeProps & {
  data: {
    label: string;
    min: number;
    max: number;
    default: number;
    onChange?: (id: string, value: number) => void;
    value?: number;
  };
};

export function ControlNode({ data, id }: ControlNodeProps) {
  // If the parent provides a value, use it, otherwise use the default
  const [value, setValue] = useState(data.value !== undefined ? data.value : Number(data.default));
  
  // Update local state when value from parent changes
  useEffect(() => {
    if (data.value !== undefined) {
      setValue(data.value);
    }
  }, [data.value]);
  
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = Number(e.target.value);
    setValue(newValue);
    
    // Notify parent of the value change
    if (data.onChange) {
      data.onChange(id, newValue);
    }
  };
  
  // Calculate percentage for the slider fill visualization
  const percentage = ((value - Number(data.min)) / (Number(data.max) - Number(data.min))) * 100;
  
  return (
    <div className="p-3 border border-slate-300 rounded-lg bg-white shadow-md w-60 select-none">
      {/* Drag handle at the top of the node */}
      <div className="h-1.5 w-12 bg-slate-200 rounded-full mx-auto mb-2 cursor-move" />
      
      <div className="font-semibold text-slate-700 mb-2">{data.label}</div>
      
      <div className="flex flex-col space-y-1 text-xs text-slate-600 mb-3">
        <div className="flex justify-between">
          <span>Min: {data.min}</span>
          <span>Current: <span className="font-medium">{value.toFixed(2)}</span></span>
          <span>Max: {data.max}</span>
        </div>
        
        <div className="relative h-8 flex items-center">
          {/* Slider track */}
          <div className="w-full h-2 bg-slate-200 rounded-full">
            {/* Slider fill */}
            <div 
              className="h-full bg-amber-400 rounded-full"
              style={{ width: `${percentage}%` }}
            ></div>
          </div>
          
          {/* Slider thumb */}
          <input
            type="range"
            min={data.min}
            max={data.max}
            step={(data.max - data.min) / 100}
            value={value}
            onChange={handleChange}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
        </div>
      </div>
      
      <Handle
        type="source"
        position={Position.Right}
        id="output"
        className="w-3 h-3 bg-yellow-500/70 pointer-events-none"
        isConnectable={false}
      />
    </div>
  );
} 