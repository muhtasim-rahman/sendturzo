/*
 * Purpose: entry script of every page (landing, 404, /send placeholder, /hub): hands over to the shared shell.
 * Added: v1.0.0 (reduced to the shell hand-over in v1.1.0)
 * Notes: the logic that lived here in v1.0.0 moved to core/shell.js (start-up) and pages/ (what each route does).
 */
import { startShell } from './core/shell.js';

startShell();
