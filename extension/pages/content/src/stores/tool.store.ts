import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { eventBus } from '../events';
import { getKnownTools, getToolEnablementState, saveKnownTools, saveToolEnablementState } from '../utils/storage';
import { resolveEnablement } from './toolEnablement';
import type { Tool, DetectedTool, ToolExecution } from '../types/stores';
import { createLogger } from '@extension/shared/lib/logger';


const logger = createLogger('useToolStore');

export interface ToolState {
  availableTools: Tool[];
  detectedTools: DetectedTool[];
  toolExecutions: Record<string, ToolExecution>; // Store executions by ID
  isExecuting: boolean;
  lastExecutionId: string | null;
  // New: Tool enablement state
  enabledTools: Set<string>; // Set of enabled tool names
  knownTools: Set<string>; // Set of previously seen tool names
  hasLoadedEnablement: boolean; // True after initial storage load completes
  isLoadingEnablement: boolean; // Loading state for initial tool enablement load
  
  // Actions
  setAvailableTools: (tools: Tool[]) => void;
  addDetectedTool: (tool: DetectedTool) => void;
  clearDetectedTools: () => void;
  startToolExecution: (toolName: string, parameters: Record<string, any>) => string; // Returns execution ID
  updateToolExecution: (execution: Partial<ToolExecution> & { id: string }) => void;
  completeToolExecution: (id: string, result: any, status: 'success' | 'error', error?: string) => void;
  getToolExecution: (id: string) => ToolExecution | undefined;
  // New: Tool enablement actions
  enableTool: (toolName: string) => void;
  disableTool: (toolName: string) => void;
  enableAllTools: () => void;
  disableAllTools: () => void;
  isToolEnabled: (toolName: string) => boolean;
  loadToolEnablementState: () => Promise<void>;
}

const initialState: Omit<ToolState, 'setAvailableTools' | 'addDetectedTool' | 'clearDetectedTools' | 'startToolExecution' | 'updateToolExecution' | 'completeToolExecution' | 'getToolExecution' | 'enableTool' | 'disableTool' | 'enableAllTools' | 'disableAllTools' | 'isToolEnabled' | 'loadToolEnablementState'> = {
  availableTools: [],
  detectedTools: [],
  toolExecutions: {},
  isExecuting: false,
  lastExecutionId: null,
  enabledTools: new Set(), // Initially empty, will be populated when tools are set
  knownTools: new Set(),
  hasLoadedEnablement: false,
  isLoadingEnablement: false, // Initially not loading
};

export const useToolStore = create<ToolState>()(
  devtools(
    (set, get) => ({
      ...initialState,

      setAvailableTools: (tools: Tool[]) => {
        const currentNames = tools.map(t => t.name);
        if (get().hasLoadedEnablement) {
          const { enabled, known } = resolveEnablement(get().enabledTools, get().knownTools, currentNames);
          const enabledChanged = enabled.size !== get().enabledTools.size;
          const knownChanged = known.size !== get().knownTools.size;
          set({
            availableTools: tools,
            ...(enabledChanged ? { enabledTools: enabled } : {}),
            ...(knownChanged ? { knownTools: known } : {}),
          });
          if (enabledChanged) {
            saveToolEnablementState(enabled).catch(error =>
              logger.error('[ToolStore] Failed to save tool enablement state after hot reload:', error)
            );
          }
          if (knownChanged) {
            saveKnownTools(known).catch(error =>
              logger.error('[ToolStore] Failed to save known tools after hot reload:', error)
            );
          }
          logger.debug('[ToolStore] Available tools hot-updated:', tools);
          eventBus.emit('tool:list-updated', { tools });
          return;
        }

        set({ availableTools: tools });
        logger.debug('[ToolStore] Available tools updated:', tools);
        eventBus.emit('tool:list-updated', { tools });

        // Load tool enablement state from storage on initial populate
        void get().loadToolEnablementState();
      },

      addDetectedTool: (tool: DetectedTool) => {
        set(state => ({ detectedTools: [...state.detectedTools, tool] }));
        logger.debug('[ToolStore] Tool detected:', tool);
        eventBus.emit('tool:detected', { tools: [tool], source: tool.source || 'unknown' });
      },

      clearDetectedTools: () => {
        set({ detectedTools: [] });
        logger.debug('[ToolStore] Detected tools cleared.');
      },

      startToolExecution: (toolName: string, parameters: Record<string, any>): string => {
        const executionId = `exec_${toolName}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const newExecution: ToolExecution = {
          id: executionId,
          toolName,
          parameters,
          status: 'pending',
          timestamp: Date.now(),
          result: null,
        };
        set(state => ({
          toolExecutions: { ...state.toolExecutions, [executionId]: newExecution },
          isExecuting: true,
          lastExecutionId: executionId,
        }));
        logger.debug(`Starting execution for ${toolName} (ID: ${executionId})`, parameters);
        eventBus.emit('tool:execution-started', { toolName, callId: executionId });
        return executionId;
      },

      updateToolExecution: (executionUpdate: Partial<ToolExecution> & { id: string }) => {
        const { id, ...updateData } = executionUpdate;
        const existingExecution = get().toolExecutions[id];
        if (existingExecution) {
          const updatedExecution = { ...existingExecution, ...updateData, timestamp: Date.now() };
          set(state => ({
            toolExecutions: { ...state.toolExecutions, [id]: updatedExecution },
            isExecuting: updatedExecution.status === 'pending',
          }));
          logger.debug(`Execution updated (ID: ${id}):`, updatedExecution);
          if (updatedExecution.status === 'success' || updatedExecution.status === 'error') {
             eventBus.emit('tool:execution-completed', { execution: updatedExecution });
          }
        } else {
          logger.warn(`Attempted to update non-existent execution (ID: ${id})`);
        }
      },
      
      completeToolExecution: (id: string, result: any, status: 'success' | 'error', error?: string) => {
        const execution = get().toolExecutions[id];
        if (execution) {
          const completedExecution: ToolExecution = {
            ...execution,
            result,
            status,
            error,
            timestamp: Date.now(),
          };
          set(state => ({
            toolExecutions: { ...state.toolExecutions, [id]: completedExecution },
            isExecuting: Object.values(state.toolExecutions).some(ex => ex.id !== id && ex.status === 'pending'),
          }));
          logger.debug(`Execution ${status} (ID: ${id}):`, completedExecution);
          eventBus.emit('tool:execution-completed', { execution: completedExecution });
          if (status === 'error') {
            eventBus.emit('tool:execution-failed', { toolName: execution.toolName, error: error || 'Unknown execution error', callId: id });
          }
        } else {
          logger.warn(`Attempted to complete non-existent execution (ID: ${id})`);
        }
      },

      getToolExecution: (id: string): ToolExecution | undefined => {
        return get().toolExecutions[id];
      },

      // New: Tool enablement methods
      enableTool: (toolName: string) => {
        set(state => {
          const newEnabledTools = new Set([...state.enabledTools, toolName]);
          // Save to storage asynchronously
          saveToolEnablementState(newEnabledTools).catch(error => 
            logger.error('[ToolStore] Failed to save tool enablement state:', error)
          );
          return { enabledTools: newEnabledTools };
        });
        logger.debug(`Tool enabled: ${toolName}`);
      },

      disableTool: (toolName: string) => {
        set(state => {
          const newEnabledTools = new Set(state.enabledTools);
          newEnabledTools.delete(toolName);
          // Save to storage asynchronously
          saveToolEnablementState(newEnabledTools).catch(error => 
            logger.error('[ToolStore] Failed to save tool enablement state:', error)
          );
          return { enabledTools: newEnabledTools };
        });
        logger.debug(`Tool disabled: ${toolName}`);
      },

      enableAllTools: () => {
        set(state => {
          const newEnabledTools = new Set(state.availableTools.map(tool => tool.name));
          // Save to storage asynchronously
          saveToolEnablementState(newEnabledTools).catch(error => 
            logger.error('[ToolStore] Failed to save tool enablement state:', error)
          );
          return { enabledTools: newEnabledTools };
        });
        logger.debug('[ToolStore] All tools enabled');
      },

      disableAllTools: () => {
        const newEnabledTools = new Set<string>();
        set({ enabledTools: newEnabledTools });
        // Save to storage asynchronously
        saveToolEnablementState(newEnabledTools).catch(error => 
          logger.error('[ToolStore] Failed to save tool enablement state:', error)
        );
        logger.debug('[ToolStore] All tools disabled');
      },

      isToolEnabled: (toolName: string): boolean => {
        return get().enabledTools.has(toolName);
      },

      loadToolEnablementState: async () => {
        if (!get().hasLoadedEnablement) {
          set({ isLoadingEnablement: true });
        }
        try {
          const [stored, known] = await Promise.all([getToolEnablementState(), getKnownTools()]);
          const current = get().availableTools.map(tool => tool.name);
          if (!current.length) {
            set({
              enabledTools: stored,
              ...(known ? { knownTools: known } : {}),
              hasLoadedEnablement: true,
              isLoadingEnablement: false,
            });
            return;
          }
          const { enabled, known: nextKnown } = resolveEnablement(stored, known, current);
          set({
            enabledTools: enabled,
            knownTools: nextKnown,
            hasLoadedEnablement: true,
            isLoadingEnablement: false,
          });
          if (enabled.size !== stored.size) await saveToolEnablementState(enabled);
          if (!known || nextKnown.size !== known.size) await saveKnownTools(nextKnown);
          logger.debug(`Tool enablement state loaded: ${enabled.size} names enabled`);
        } catch (error) {
          logger.error('[ToolStore] Failed to load tool enablement state:', error);
          set({ isLoadingEnablement: false });
        }
      },
    }),
    { name: 'ToolStore', store: 'tool' }
  )
);
