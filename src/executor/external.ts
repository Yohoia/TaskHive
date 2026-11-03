import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isExternalRuntime } from '../../packages/core/src/runtime';
import type { ExecutorDone, ExecutorFrame, ExecutorStep } from '../shared/executor';
import { runtimeExecutable } from '../runtime/process';
import { prepareInput, attachmentTool } from './attachments';
import { closeMcpConnections, connectMcpServers, mcpToolDefinitions } from './mcp';
import { materializeSkills, removeStepSkills, sweepStepSkills } from './skills';
import { externalDrivers } from './externalDrivers';
import { startToolBridge, type BridgeTool } from './toolBridge';
import { privateFile } from '../runtime/homes';
type Steer = { id: string; content: string; createdAt: number; interrupt: boolean };
export interface ExternalControl {
  signal: AbortSignal; entries: Map<string, Steer>; frame: (frame: ExecutorFrame) => void;
  callTool: (name: string, params: unknown) => Promise<{ text: string; endTurn?: boolean }>;
  deliver: (id: string) => void; idle: () => Promise<'continue' | 'finish'>;
  setInterrupt: (fn: (() => void) | undefined) => void;
}
export async function runExternal(step: ExecutorStep, control: ExternalControl): Promise<Omit<ExecutorDone, 'durationMs'>> {
  if (!isExternalRuntime(step.runtime)) throw new Error('runtime_not_supported');
  const bin = runtimeExecutable(step.runtime); if (!bin) throw new Error('runtime_not_installed');
  mkdirSync(step.cwd, { recursive: true }); mkdirSync(step.sessionDir, { recursive: true, mode: 0o700 });
  sweepStepSkills(step.agentDir); const skills = materializeSkills(step.skills, step.agentDir, step.stepId);
  const connections = await connectMcpServers(step.mcpServers ?? [], step.mcpServerCredentials ?? [], control.signal);
  let text = ''; let parked = false; let parkedText = ''; let established = false; let interrupt: (() => void) | undefined; let leaf: string | undefined;
  let usedTools = false; let hasUsage = false; const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
  const frame = (event: ExecutorFrame) => { if ('text' in event && !('type' in event)) text += event.text; if ('type' in event && event.type === 'tool_start') usedTools = true; control.frame(event); };
  const tools: BridgeTool[] = (step.remoteTools ?? []).map(def => ({ name: def.name, description: def.description, parameters: def.parameters, invoke: async args => {
    usedTools = true; frame({ type: 'tool_start', toolName: def.name, detail: '' });
    const result = await control.callTool(def.name, args); if (result.endTurn) { parked = true; parkedText = result.text; }
    return { content: [{ type: 'text', text: result.text }], endTurn: result.endTurn };
  } }));
  let bridge: Awaited<ReturnType<typeof startToolBridge>> | undefined;
  try {
    const custom = await mcpToolDefinitions(connections, tools.map(t => t.name), control.signal);
    if (step.attachments) custom.push(attachmentTool(step.attachments) as never);
    for (const tool of custom) tools.push({ name: tool.name, description: tool.description, parameters: tool.parameters, invoke: async args => { usedTools = true; const result = await tool.execute(crypto.randomUUID(), args, control.signal); return { content: result.content }; } });
    bridge = await startToolBridge(tools, () => { parked = true; interrupt?.(); });
    // Granted instructions are available to every driver without loading user/global extensions.
    const skillNotes = (step.skills ?? []).flatMap(skill => { const entry = skill.files.find(f => f.name.toUpperCase() === 'SKILL.MD'); return entry ? [`## Skill: ${skill.name}\n${entry.content.slice(0, 24000)}`] : []; }).join('\n\n');
    const effective = { ...step, appendSystemPrompt: [step.appendSystemPrompt, skillNotes].filter(Boolean).join('\n\n') };
    control.frame({ type: 'stage', stage: 'prepare', state: 'done' }); control.frame({ type: 'stage', stage: 'model', state: 'start' });
    let prompt: string | undefined = step.prompt; let error: string | undefined;
    while (prompt !== undefined && !control.signal.aborted && !parked) {
      const input = prepareInput(step.attachments, prompt);
      // dsh's ACP does not take image blocks; ZCode consumes --attach/file paths. Keep the same
      // images as local files for those protocols, rather than silently dropping them.
      if (['dsh', 'zcode'].includes(step.runtime) && input.images.length) {
        const files = input.images.map((image, i) => { const path = join(step.sessionDir, 'attachments', `${step.stepId}-${i}.${image.mimeType.split('/')[1] || 'png'}`); privateFile(path, '', true); return { path, image }; });
        for (const item of files) writeFileSync(item.path, Buffer.from(item.image.data, 'base64'), { mode: 0o600 });
        input.text += `\nAttached image files:\n${files.map(i => i.path).join('\n')}`;
      }
      const result = await externalDrivers[step.runtime]({ step: effective, runtime: step.runtime, bin, bridge: bridge.config, signal: control.signal, ...input, frame,
        opened: () => { established = true; }, setInterrupt: fn => { interrupt = fn; control.setInterrupt(fn); } });
      leaf = result.leaf ?? leaf; error = result.error;
      if (result.usage) { hasUsage = true; for (const key of Object.keys(usage) as (keyof typeof usage)[]) usage[key] += result.usage[key]; }
      if (parked || control.signal.aborted) break;
      if (error && ![...control.entries.values()].some(e => e.interrupt)) break;
      const decision = await control.idle(); if (decision === 'finish' || control.signal.aborted) break;
      const entry = control.entries.values().next().value as Steer | undefined;
      if (!entry) { prompt = undefined; continue; }
      control.deliver(entry.id); prompt = entry.content;
      if (text && !text.endsWith('\n\n')) frame({ text: '\n\n' });
    }
    control.frame({ type: 'stage', stage: 'model', state: 'done' });
    if (parkedText && !text.includes(parkedText)) frame({ text: `${text ? '\n\n' : ''}${parkedText}` });
    return { text, ...(error && !parked && !control.signal.aborted ? { error } : {}), cancelled: control.signal.aborted, sessionEstablished: established, ...(leaf ? { sessionLeafEntryId: leaf } : {}), ...(hasUsage ? { usage } : {}), retrySafe: !usedTools && !text.trim() };
  } catch (error) {
    if (parkedText && !text.includes(parkedText)) text += `\n\n${parkedText}`;
    return { text, ...(!parked && !control.signal.aborted ? { error: error instanceof Error ? error.message : 'runtime_turn_failed' } : {}), cancelled: control.signal.aborted, sessionEstablished: established, ...(leaf ? { sessionLeafEntryId: leaf } : {}), ...(hasUsage ? { usage } : {}), retrySafe: !usedTools && !text.trim() };
  } finally {
    control.setInterrupt(undefined); await bridge?.close(); await closeMcpConnections(connections); removeStepSkills(skills.dir);
    if (!step.persistent) rmSync(step.sessionDir, { recursive: true, force: true });
  }
}
