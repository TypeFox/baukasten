import {
  Background,
  Controls,
  Edge,
  Node,
  OnEdgesChange,
  OnNodesChange,
  Panel,
  ReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Signalium } from '../../../../src/language/generated/ast';
import { generateFlowFromSignalium } from '../utils/ast-to-flow';
import { nodeTypes } from './nodes';
// Import directly from the interpreter package source
import { SignaliumInterpreter } from '../../../signalium-interpreter/src';
import { AnimationSettings } from './AnimationToolbar';
import { layoutFlowNodes } from '../utils/layout-flow';

type SignalFlowProps = {
  signalium: Signalium;
  animationSettings: AnimationSettings;
  onSettingsChange: (settings: Partial<AnimationSettings>) => void;
  onPlayPause: () => void;
  onExtendRange: () => void;
};

// Define ScreenNodeInput type to handle processor connections
interface ProcessorOutput {
  node: { name: string; type: string };
  output: string;
}

interface SignalNodeInput {
  name: string;
  type: string;
}

type ScreenNodeInput = SignalNodeInput | ProcessorOutput;

// Define a sample data structure
interface SignalSamples {
  times: number[];
  values: number[];
}

interface CachedSample extends SignalSamples {
  currentIndex?: number;
}

// Define interface for generator node
interface GeneratorNodeWithFreq {
  type: 'generator';
  name: string;
  frequency: number;
}

export function SignalFlow({ 
  signalium, 
  animationSettings, 
  onSettingsChange, 
}: SignalFlowProps) {
  const reactFlowInstance = useReactFlow();
  const [isInitialRender, setIsInitialRender] = useState(true);
  // Animation frame reference for cleanup
  const animationFrameRef = useRef<number | null>(null);
  // Sample data cache to avoid recalculating samples
  const [sampleCache, setSampleCache] = useState<Record<string, SignalSamples>>({});
  // Track control values
  const [controlValues, setControlValues] = useState<Record<string, number>>({});
  
  // State to track flow data
  const [flowData, setFlowData] = useState<{ nodes: Node[]; edges: Edge[] }>({ nodes: [], edges: [] });
  
  // Generate nodes and edges from Signalium AST - update this when signalium changes
  useEffect(() => {
    const generateFlow = async () => {
      const initialFlow = generateFlowFromSignalium(signalium);
      const layoutedFlow = await layoutFlowNodes(initialFlow);
      setFlowData(layoutedFlow);
    };
    generateFlow();
  }, [signalium]);
  
  // State to track nodes and edges
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  
  // Update nodes and edges when flowData changes
  useEffect(() => {
    // Initialize nodes with control callbacks
    const nodesWithCallbacks = flowData.nodes.map(node => {
      if (node.type === 'control') {
        return {
          ...node,
          data: {
            ...node.data,
            onChange: handleControlChange,
            value: controlValues[node.id] // Use existing value if available
          }
        };
      }
      return node;
    });
    
    setNodes(nodesWithCallbacks);
    setEdges(flowData.edges);
    setIsInitialRender(true); // Reset to trigger sample calculations
    setSampleCache({}); // Clear sample cache on new signalium
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowData, signalium]); // Intentionally exclude controlValues to prevent circular dependency
  
  // Handle control value changes
  const handleControlChange = useCallback((id: string, value: number) => {
    setControlValues(prev => ({
      ...prev,
      [id]: value
    }));
    
    // Force recalculation of samples when a control changes
    document.dispatchEvent(new Event('forceSampleRecalculation'));
  }, []);
  
  // Initialize the interpreter whenever signalium or controlValues change
  const interpreterResult = useMemo(() => {
    try {
      console.log('Reinitializing interpreter with updated signalium and control values');
      // Create an interpreter with 44.1 kHz sample rate
      const interpreter = new SignaliumInterpreter({ sampleRate: 44.1 });
      
      // Interpret the Signalium model with current control values
      const result = interpreter.interpret(signalium, controlValues);
      
      // Debug log the nodes in the interpreter
      console.log('Interpreter nodes:', Object.keys(result.nodes));
      console.log('Using control values:', controlValues);
      
      // For each screen node, log its input
      Object.entries(result.nodes).forEach(([nodeName, node]) => {
        if (node.type === 'screen') {
          // We need to use an unknown cast here because the SignalNode interface doesn't expose getInput
          // This is for debugging purposes only - in production code we would properly extend the type
          const screenNode = node as unknown as { getInput(): ScreenNodeInput | undefined };
          try {
            const input = screenNode.getInput();
            if (input) {
              if ('node' in input && 'output' in input) {
                console.log(`Screen ${nodeName} connected to processor ${input.node.name}, output: ${input.output}`);
              } else {
                console.log(`Screen ${nodeName} connected to ${input.name} (${input.type})`);
              }
            } else {
              console.log(`Screen ${nodeName} has no input`);
            }
          } catch (err) {
            console.error(`Error accessing input for screen ${nodeName}:`, err);
          }
        }
      });
      
      // Verify Nyquist criterion for generators
      Object.entries(result.nodes).forEach(([key, node]) => {
        if (node.type === 'generator') {
          const generator = node as unknown as GeneratorNodeWithFreq;
          if (generator.frequency > 0) {
            const freq = generator.frequency;
            // Check if our sample rate is at least 2x the signal frequency (Nyquist)
            if (44.1 < 2 * freq) {
              console.warn(
                `Warning: Sample rate (${44.1} Hz) is below Nyquist rate for generator ${key} ` +
                `(frequency: ${freq} Hz, minimum required: ${(2 * freq).toFixed(2)} Hz)`
              );
            }
          }
        }
      });
      
      return result;
    } catch (error) {
      console.error('Error initializing interpreter:', error);
      return null;
    }
  }, [signalium, controlValues]);
  
  // Initialize sample cache with all samples for the time range
  useEffect(() => {
    if (!interpreterResult || !isInitialRender) return;
    
    try {
      console.log('Initializing sample cache for animation');
      const cache: Record<string, SignalSamples> = {};
      const { startTime, endTime, sampleRate } = animationSettings;
      
      // Calculate a buffer to ensure we have enough samples
      const timeRange = endTime - startTime;
      const bufferTime = timeRange * 0.5; // Add 50% buffer time
      const actualEndTime = endTime + bufferTime;
      
      // Calculate proper sample count based on sampling rate
      // sampleRate is samples per second, so multiply by total seconds
      const totalTimeSpan = actualEndTime - startTime;
      const totalSampleCount = Math.ceil(sampleRate * totalTimeSpan);
      
      // Calculate the time step between samples
      const timeStep = totalTimeSpan / totalSampleCount;
      
      console.log(
        `Sampling from ${startTime}s to ${actualEndTime}s with ${totalSampleCount} samples` +
        `\nSampling rate: ${sampleRate} Hz (samples/sec)` +
        `\nTime step: ${timeStep.toFixed(5)}s (${(1/timeStep).toFixed(2)} Hz)`
      );
      
      // For each node, calculate samples for the entire time range plus buffer
      nodes.forEach(node => {
        const nodeName = node.id;
        const signalNode = interpreterResult.nodes[nodeName];
        
        if (signalNode) {
          try {
            // Get samples for the whole animation time range plus buffer
            const samples = interpreterResult.getSamplesForNode(
              nodeName, 
              startTime, 
              actualEndTime,
              totalSampleCount // Use total sample count based on time span and sample rate
            );
            
            if (samples) {
              cache[nodeName] = samples;
              
              // Log for debugging
              if (node.type === 'screen') {
                console.log(`Cached ${samples.times.length} samples for ${nodeName}`);
                console.log(`Time range: ${samples.times[0].toFixed(5)}s to ${samples.times[samples.times.length-1].toFixed(5)}s`);
                if (samples.times.length > 1) {
                  const measuredTimeStep = samples.times[1] - samples.times[0];
                  console.log(`Measured time step: ${measuredTimeStep.toFixed(5)}s (${(1/measuredTimeStep).toFixed(2)} Hz)`);
                  
                  // Check if there's a mismatch between requested and actual sample rate
                  const measuredRate = 1 / measuredTimeStep;
                  const rateError = Math.abs(measuredRate - sampleRate) / sampleRate;
                  if (rateError > 0.01) { // 1% tolerance
                    console.warn(
                      `Sample rate mismatch: requested ${sampleRate} Hz, got ${measuredRate.toFixed(2)} Hz ` +
                      `(error: ${(rateError * 100).toFixed(2)}%)`
                    );
                  }
                  
                  // Verify Nyquist criterion for generators
                  Object.entries(interpreterResult.nodes).forEach(([key, node]) => {
                    if (node.type === 'generator') {
                      const generator = node as unknown as GeneratorNodeWithFreq;
                      if (generator.frequency > 0) {
                        const freq = generator.frequency;
                        // Check if our sample rate is at least 2x the signal frequency (Nyquist)
                        if (sampleRate < 2 * freq) {
                          console.warn(
                            `Warning: Sample rate (${sampleRate} Hz) is below Nyquist rate for generator ${key} ` +
                            `(frequency: ${freq} Hz, minimum required: ${(2 * freq).toFixed(2)} Hz)`
                          );
                        }
                      }
                    }
                  });
                }
              }
            }
          } catch (err) {
            console.error(`Error getting samples for ${nodeName}:`, err);
          }
        }
      });
      
      // Update sample cache
      setSampleCache(cache);
      setIsInitialRender(false);
      
      // Center the view after updating sample cache
      if (reactFlowInstance) {
        setTimeout(() => reactFlowInstance.fitView({ padding: 0.2 }), 100);
      }
    } catch (error) {
      console.error('Error initializing sample cache:', error);
    }
  }, [interpreterResult, nodes, isInitialRender, animationSettings, reactFlowInstance]);
  
  // Update displayed samples based on current time
  useEffect(() => {
    if (Object.keys(sampleCache).length === 0) return;
    
    const { currentTime } = animationSettings;
    
    // Update node displays based on current time
    const updatedNodes = nodes.map(node => {
      const nodeName = node.id;
      const cachedSamples = sampleCache[nodeName];
      
      if (cachedSamples) {
        // Find the sample index closest to the current time
        let closestIndex = 0;
        let minDiff = Number.MAX_VALUE;
        
        for (let i = 0; i < cachedSamples.times.length; i++) {
          const diff = Math.abs(cachedSamples.times[i] - currentTime);
          if (diff < minDiff) {
            minDiff = diff;
            closestIndex = i;
          }
        }
        
        // Check if we're close to the end of our sample range
        const isNearEnd = closestIndex > cachedSamples.times.length * 0.9;
        
        // Log warning if we're getting near the end of our samples
        if (isNearEnd) {
          console.warn(`Near end of sample cache for ${nodeName} at time ${currentTime}`);
        }
        
        // Calculate time-based window instead of sample-based window
        // This ensures consistent view regardless of sampling rate
        const timeWindowSize = animationSettings.timeWindowSize; // Use the configured time window size
        const halfTimeWindow = timeWindowSize / 2;
        
        // Find indices that correspond to the time window
        let startIndex = 0;
        let endIndex = cachedSamples.times.length - 1;
        
        // Find the start index (time - halfTimeWindow)
        for (let i = 0; i < cachedSamples.times.length; i++) {
          if (cachedSamples.times[i] >= currentTime - halfTimeWindow) {
            startIndex = i;
            break;
          }
        }
        
        // Find the end index (time + halfTimeWindow)
        for (let i = startIndex; i < cachedSamples.times.length; i++) {
          if (cachedSamples.times[i] > currentTime + halfTimeWindow) {
            endIndex = i - 1;
            break;
          }
        }
        
        // Ensure we have at least some minimum number of samples for smooth display
        const minSampleCount = 50;
        if (endIndex - startIndex < minSampleCount) {
          // Expand the window to include at least minSampleCount samples
          const halfMinSamples = Math.floor(minSampleCount / 2);
          startIndex = Math.max(0, closestIndex - halfMinSamples);
          endIndex = Math.min(cachedSamples.times.length - 1, closestIndex + halfMinSamples);
        }
        
        // Calculate the relative index of the current sample in the window
        const adjustedIndex = closestIndex - startIndex;
        
        // Create visualization samples
        const visualSamples: CachedSample = {
          times: cachedSamples.times.slice(startIndex, endIndex + 1),
          values: cachedSamples.values.slice(startIndex, endIndex + 1),
          currentIndex: adjustedIndex
        };
        
        return {
          ...node,
          data: {
            ...node.data,
            samples: visualSamples,
            currentTime,
            // Pass additional metadata to help with consistent display
            displayConfig: {
              timeWindow: timeWindowSize,
              startTime: cachedSamples.times[startIndex],
              endTime: cachedSamples.times[endIndex],
              sampleRate: animationSettings.sampleRate
            }
          }
        };
      }
      
      return node;
    });
    
    setNodes(updatedNodes);
  }, [animationSettings.currentTime, sampleCache]);
  
  // Animation loop
  useEffect(() => {
    // Skip animation if not playing
    if (!animationSettings.isPlaying) {
      // Make sure we cancel any existing animation frame
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      return;
    }
    
    // Use time-based animation instead of frame-based for consistency
    let lastTimestamp = performance.now();
    
    const animate = (timestamp: number) => {
      // Calculate delta time in seconds (convert from ms)
      const deltaTime = (timestamp - lastTimestamp) / 1000;
      lastTimestamp = timestamp;
      
      // Calculate new time with animation speed
      const newTime = animationSettings.currentTime + deltaTime * animationSettings.animationSpeed;
      
      // If we've reached the end time, loop back to start time
      if (newTime >= animationSettings.endTime) {
        onSettingsChange({
          currentTime: animationSettings.startTime
        });
      } else {
        onSettingsChange({
          currentTime: newTime
        });
      }
      
      // Request next frame if still playing
      if (animationSettings.isPlaying) {
        animationFrameRef.current = requestAnimationFrame(animate);
      }
    };
    
    // Start the animation
    animationFrameRef.current = requestAnimationFrame(animate);
    
    // Cleanup function to cancel animation frame on unmount or when isPlaying changes
    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [animationSettings.isPlaying, animationSettings.animationSpeed, animationSettings.currentTime, onSettingsChange]);
  
  // Handle node changes (like dragging)
  const onNodesChange: OnNodesChange = useCallback(
    (changes) => setNodes((nds) => applyNodeChanges(changes, nds)),
    []
  );
  
  // Handle edge changes
  const onEdgesChange: OnEdgesChange = useCallback(
    (changes) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );
  
  // Center the flow view on the nodes
  const centerFlow = useCallback(() => {
    if (reactFlowInstance && nodes.length > 0) {
      reactFlowInstance.fitView({ padding: 0.2 });
    }
  }, [reactFlowInstance, nodes]);
  
  // Listen for events
  useEffect(() => {
    const handleForceSampleRecalculation = () => {
      console.log('Forcing sample recalculation due to sample rate change');
      setIsInitialRender(true);
    };
    
    const handleUpdateVisualWindow = () => {
      console.log('Updating visual window due to window size change');
      // Force a re-render with the new window size by updating a timestamp
      onSettingsChange({
        currentTime: animationSettings.currentTime + 0.000001 // Tiny change to trigger re-rendering
      });
    };
    
    document.addEventListener('forceSampleRecalculation', handleForceSampleRecalculation);
    document.addEventListener('updateVisualWindow', handleUpdateVisualWindow);
    
    return () => {
      document.removeEventListener('forceSampleRecalculation', handleForceSampleRecalculation);
      document.removeEventListener('updateVisualWindow', handleUpdateVisualWindow);
    };
  }, [animationSettings.currentTime, onSettingsChange]);
  
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodesConnectable={false}
      connectOnClick={false}
      fitView
      minZoom={0.1}
      maxZoom={1.5}
      proOptions={{ hideAttribution: true }}
      onInit={centerFlow}
      snapToGrid
      snapGrid={[15, 15]}
      className="touch-none" // Improve touch device support
    >
      <Background gap={16} color="#f1f1f1" />
      <Controls />
      
      <Panel position="top-right" className="bg-white p-2 rounded shadow-md text-xs">
        <button 
          className="px-2 py-1 bg-blue-500 text-white rounded"
          onClick={centerFlow}
        >
          Center Flow
        </button>
      </Panel>
    </ReactFlow>
  );
} 