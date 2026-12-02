import * as nodePath from 'path';

import { expandHome, normalizeProjectName, resolveProjectKey } from '../shared/paths';
import { normalizeRepo } from '../shared/repo';
import { stripBom } from '../shared/state';
import {
  excludedKeys,
  manualDirectoryProblem,
  type FsProbe,
  type ProjectEntry,
  type ProjectError,
  type RegistryDeps,
  type RegistryInput,
  type RegistryResult,
} from './registry';

export const PROJECT_INDEX_SEGMENTS = ['condensed memory', 'projects', 'index.json'];

export interface IndexedProject {
  name: string;
  path: string;
  repo: string | null;
}

export interface ProjectIndex {
  projects: IndexedProject[];
  discarded: number;
}

export interface ProjectIndexDeps {
  readFile: (absolutePath: string) => string;
  probe: (absolutePath: string) => FsProbe;
}

export function projectIndexPath(vaultPath: string): string {
  return nodePath.join(vaultPath, ...PROJECT_INDEX_SEGMENTS);
}

export function readProjectIndex(indexPath: string, deps: ProjectIndexDeps): ProjectIndex | null {
  const entries = parseIndexEntries(indexPath, deps);
  if (entries === null) return null;

  const projects: IndexedProject[] = [];
  for (const entry of entries) {
    const project = toIndexedProject(entry);
    if (project !== null && deps.probe(project.path) === 'dir') projects.push(project);
  }
  return { projects, discarded: entries.length - projects.length };
}

export function registryFromIndex(
  index: ProjectIndex,
  input: RegistryInput,
  deps: Pick<RegistryDeps, 'homeDir' | 'probe'>,
): RegistryResult {
  const excluded = excludedKeys(input.excludedPaths, deps.homeDir);
  const projects = new Map<string, ProjectEntry>();
  const errors: ProjectError[] = [];
  const duplicates: string[] = [];

  for (const indexed of index.projects) {
    const key = resolveProjectKey(indexed.path);
    if (excluded.has(key)) continue;
    if (projects.has(key)) {
      duplicates.push(indexed.path);
      continue;
    }
    projects.set(key, { key, path: indexed.path, name: indexed.name, source: 'index', repo: indexed.repo });
  }

  for (const rawManual of input.extraProjects) {
    if (rawManual.trim() === '') continue;
    const directory = nodePath.resolve(expandHome(rawManual, deps.homeDir));
    const key = resolveProjectKey(directory);
    if (excluded.has(key) || projects.has(key)) continue;

    const problem = manualDirectoryProblem(deps.probe(directory));
    if (problem !== null) {
      errors.push({ scope: 'project', path: directory, message: problem });
      continue;
    }
    projects.set(key, { key, path: directory, name: normalizeProjectName(directory), source: 'manual' });
  }

  return {
    projects: [...projects.values()].sort((left, right) => left.name.localeCompare(right.name)),
    errors,
    duplicates,
  };
}

function parseIndexEntries(indexPath: string, deps: ProjectIndexDeps): unknown[] | null {
  if (deps.probe(indexPath) !== 'file') return null;

  try {
    const parsed: unknown = JSON.parse(stripBom(deps.readFile(indexPath)));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function toIndexedProject(entry: unknown): IndexedProject | null {
  if (typeof entry !== 'object' || entry === null) return null;

  const { name, path, repo } = entry as Record<string, unknown>;
  if (typeof name !== 'string' || name.trim() === '') return null;
  if (typeof path !== 'string' || path.trim() === '') return null;
  if (typeof repo !== 'string') return null;
  if (!nodePath.isAbsolute(path)) return null;

  return { name, path: nodePath.resolve(path), repo: normalizeRepo(repo) };
}
