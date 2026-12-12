/**
 * goBack() that never fails: when there is no screen underneath (the screen was opened from a notification, a link,
 * or is the first screen of its stack), it goes to a sensible screen of the current stack instead of raising
 * "The action 'GO_BACK' was not handled by any navigator".
 */
type NavLike = {
  canGoBack(): boolean;
  goBack(): void;
  navigate(name: any, params?: any): void;
  getState?(): { routeNames?: string[]; routes?: { name: string }[]; index?: number } | undefined;
};

/** Where to go when there is nothing to go back to: the app's home, else the signed-out start, else the stack's first screen. */
export function fallbackRoute(routeNames: string[] | undefined, current?: string): string | null {
  const names = routeNames ?? [];
  for (const n of ['Main', 'Welcome', 'ProfileSetup']) if (names.includes(n) && n !== current) return n;
  return names.find((n) => n !== current) ?? null;
}

export function safeBack(navigation: NavLike, fallback?: string) {
  if (navigation.canGoBack()) { navigation.goBack(); return; }
  const s = navigation.getState?.();
  const current = s?.routes?.[s.index ?? 0]?.name;
  const target = fallback && (!s?.routeNames || s.routeNames.includes(fallback)) ? fallback : fallbackRoute(s?.routeNames, current);
  if (target && target !== current) navigation.navigate(target);
}
