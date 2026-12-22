// Bundle only the browser-safe architecture matcher for the classic page scripts.
import { containsPath } from '@plumbline/core/glob';

window.pathMatch = { containsPath };
