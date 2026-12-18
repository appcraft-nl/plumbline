import { Project, type LanguagePlugin, type ParseCache } from '@plumbline/core';
import { csharp } from '@plumbline/lang-csharp';
import { go } from '@plumbline/lang-go';
import { java } from '@plumbline/lang-java';
import { php } from '@plumbline/lang-php';
import { python } from '@plumbline/lang-python';
import { ruby } from '@plumbline/lang-ruby';
import { rust } from '@plumbline/lang-rust';
import { typescript } from '@plumbline/lang-typescript';

export const defaultPlugins: LanguagePlugin[] = [typescript, python, go, java, csharp, rust, php, ruby];

/** Opens and scans a project with every built-in language. */
export function openProject(root: string, configPath?: string, parseCache?: ParseCache): Promise<Project> {
  return Project.open(root, { plugins: defaultPlugins, configPath, parseCache });
}
