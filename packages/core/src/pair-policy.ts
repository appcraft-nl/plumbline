import type { PlumblineConfig, Rule } from './config.js';
import { covers, layerGroup, layerIndex } from './modules.js';

/** Whether a dependency between two layers (by index) crosses upward or between siblings. Never between groups. */
export function violatesLayer(config: PlumblineConfig, fromLayer: number, toLayer: number): boolean {
  return fromLayer !== -1 && toLayer !== -1 && toLayer <= fromLayer && toLayer >= layerGroup(config, fromLayer).start;
}

export function denies(rule: Rule, to: string): boolean {
  return rule.deny?.some(p => covers(p, to)) ?? false;
}

export function forbids(rule: Rule, to: string): boolean {
  return denies(rule, to) || (rule.allow !== undefined && !rule.allow.some(p => covers(p, to)));
}

export function forbiddenRules(config: PlumblineConfig, from: string, to: string): Rule[] {
  return config.rules.filter(rule => covers(rule.from, from) && forbids(rule, to));
}

/** Whether a proposed dependency avoids every layer and explicit rule violation. */
export function permitsPair(config: PlumblineConfig, from: string, to: string): boolean {
  return from === to || (!violatesLayer(config, layerIndex(config, from), layerIndex(config, to)) && !forbiddenRules(config, from, to).length);
}
