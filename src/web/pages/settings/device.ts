const first = (text: string, names: [RegExp, string][]) => names.find(([p]) => p.test(text))?.[1];

/** A readable name for the browser and computer a session was started from. */
export function deviceName(userAgent: string): string {
  // Order matters: most browsers also claim to be Chrome or Safari.
  const browser = first(userAgent, [[/Edg/, 'Edge'], [/OPR/, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]);
  const system = first(userAgent, [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS/, 'Mac'], [/Linux/, 'Linux']]);
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? 'Unknown device');
}
