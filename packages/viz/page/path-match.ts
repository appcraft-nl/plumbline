// Bundle only the browser-safe architecture matcher for the classic page scripts.
import { containsPath, covers, hasGlob, matchGlob } from '@plumbline/core/glob';

window.pathMatch = { containsPath, covers, hasGlob, matchGlob };
