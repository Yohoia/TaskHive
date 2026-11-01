// Step skills, after the original machine's skillCache.ts / sessionSkills.ts
// (todos/machine-beautified/machine-dist.js: materializeSkills ~4365, removeTree/chmodTree ~4306,
// repoSkillDirs/mergeSessionSkills ~5538): each granted skill lands in its own read-only
// directory and reaches pi as a ready Skill (source "tds-skill", scope "temporary"); the repo's
// .pi/skills and .agents/skills load beside them, a team skill winning a name clash.
// Local differences: file contents ride the step inline (no signed download), and the directory
// belongs to one step and is removed when it ends, instead of a 7-day (id, updatedAt) cache.
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import type { StepSkill } from '../shared/executor';

const REPO_SKILL_DIRS = ['.pi/skills', '.agents/skills'];
const stepSkillsRoot = (agentDir: string) => join(agentDir, 'step-skills');

function chmodTree(path: string, dirMode: number, fileMode: number): void {
  const st = statSync(path);
  if (st.isDirectory()) {
    for (const entry of readdirSync(path)) chmodTree(join(path, entry), dirMode, fileMode);
    chmodSync(path, dirMode);
  } else chmodSync(path, fileMode);
}
function removeTree(dir: string): void {
  if (!existsSync(dir)) return;
  chmodTree(dir, 0o755, 0o644);
  rmSync(dir, { recursive: true, force: true });
}

// Directories left by a step the executor never finished (a crash or SIGKILL); called once
// before the first step of a fresh executor, when none of them can belong to a live step.
let swept = false;
export function sweepStepSkills(agentDir: string): void {
  if (swept) return;
  swept = true;
  try { removeTree(stepSkillsRoot(agentDir)); } catch { /* best effort */ }
}

type Skill = { name: string; description: string; filePath: string; baseDir: string; sourceInfo: { path: string; source: string; scope: 'temporary'; origin: 'top-level'; baseDir: string }; disableModelInvocation: boolean };

export function materializeSkills(skills: StepSkill[] | undefined, agentDir: string, stepId: string): { skills: Skill[]; dir: string | null } {
  if (!skills?.length) return { skills: [], dir: null };
  const root = join(stepSkillsRoot(agentDir), stepId);
  const out: Skill[] = [];
  for (const skill of skills) {
    // The local importer matches SKILL.md case-insensitively; pi and the prompt name it exactly.
    const entry = skill.files.find(f => f.name.toUpperCase() === 'SKILL.MD');
    if (!entry) continue;
    const dir = join(root, skill.id);
    const filePath = join(dir, 'SKILL.md');
    try {
      for (const f of skill.files) {
        const name = f === entry ? 'SKILL.md' : f.name;
        if (name.split(/[\\/]/).includes('..') || isAbsolute(name)) throw new Error(`unsafe skill file name ${name}`);
        const dest = join(dir, normalize(name));
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, f.content ?? '');
      }
      chmodTree(dir, 0o555, 0o444);
      out.push({
        name: skill.name,
        description: skill.description,
        filePath,
        baseDir: dir,
        sourceInfo: { path: filePath, source: 'tds-skill', scope: 'temporary', origin: 'top-level', baseDir: dir },
        disableModelInvocation: false,
      });
    } catch (err) {
      removeTree(dir);
      console.error(`[step] skill ${skill.id} materialize failed:`, err instanceof Error ? err.message : String(err));
    }
  }
  return { skills: out, dir: root };
}

export function removeStepSkills(dir: string | null): void {
  if (!dir) return;
  try { removeTree(dir); } catch { /* best effort; swept on the next executor start */ }
}

export function repoSkillDirs(repoDir: string | undefined): string[] {
  if (!repoDir) return [];
  return REPO_SKILL_DIRS.map(d => join(repoDir, d)).filter(d => existsSync(d));
}

export function mergeSessionSkills<T extends { name: string }, D>(team: T[], repo: { skills: T[]; diagnostics: D }): { skills: T[]; diagnostics: D } {
  const taken = new Set(team.map(s => s.name));
  return { skills: [...team, ...repo.skills.filter(s => !taken.has(s.name))], diagnostics: repo.diagnostics };
}
