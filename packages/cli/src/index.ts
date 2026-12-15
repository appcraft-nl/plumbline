import { Project, type LanguagePlugin } from '@plumbline/core';
import { go } from '@plumbline/lang-go';
import { python } from '@plumbline/lang-python';
import { typescript } from '@plumbline/lang-typescript';

export const defaultPlugins: LanguagePlugin[] = [typescript, python, go];

/** Opens and scans a project with every built-in language. */
export function openProject(root: string, configPath?: string): Promise<Project> {
  return Project.open(root, { plugins: defaultPlugins, configPath });
}
