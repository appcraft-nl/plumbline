import { Project, type LanguagePlugin, type ParseCache } from '@plumbline/core';
import { go } from '@plumbline/lang-go';
import { java } from '@plumbline/lang-java';
import { python } from '@plumbline/lang-python';
import { typescript } from '@plumbline/lang-typescript';

export const defaultPlugins: LanguagePlugin[] = [typescript, python, go, java];

/** Opens and scans a project with every built-in language. */
export function openProject(root: string, configPath?: string, parseCache?: ParseCache): Promise<Project> {
  return Project.open(root, { plugins: defaultPlugins, configPath, parseCache });
}
