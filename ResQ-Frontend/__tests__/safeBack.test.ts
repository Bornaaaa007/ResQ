import { fallbackRoute, safeBack } from '../src/navigation/safeBack';

const nav = (canGoBack: boolean, routeNames?: string[], current?: string) => {
  const calls: string[] = [];
  return {
    calls,
    canGoBack: () => canGoBack,
    goBack: () => { calls.push('back'); },
    navigate: (n: string) => { calls.push(`go:${n}`); },
    getState: () => (routeNames ? { routeNames, routes: [{ name: current ?? routeNames[0] }], index: 0 } : undefined),
  };
};

describe('safeBack', () => {
  it('goes back when there is a screen underneath', () => {
    const n = nav(true, ['Main', 'ActiveSOS'], 'ActiveSOS'); safeBack(n); expect(n.calls).toEqual(['back']);
  });
  it('opened from a notification or link with nothing underneath: goes home', () => {
    const n = nav(false, ['Main', 'ActiveSOS', 'AcceptInvite'], 'AcceptInvite'); safeBack(n); expect(n.calls).toEqual(['go:Main']);
  });
  it('uses the given fallback when it exists in this stack', () => {
    const n = nav(false, ['Main', 'ReportType', 'ReportLocation'], 'ReportLocation'); safeBack(n, 'ReportType'); expect(n.calls).toEqual(['go:ReportType']);
  });
  it('ignores a fallback from another stack', () => {
    const n = nav(false, ['Splash', 'Welcome', 'Login'], 'Login'); safeBack(n, 'Main'); expect(n.calls).toEqual(['go:Welcome']);
  });
  it('first screen of onboarding goes to the profile step, never to itself', () => {
    const n = nav(false, ['Otp', 'ProfileSetup', 'SetupContacts'], 'Otp'); safeBack(n); expect(n.calls).toEqual(['go:ProfileSetup']);
    expect(fallbackRoute(['Main'], 'Main')).toBeNull();
  });
  it('does nothing without navigator state', () => {
    const n = nav(false); safeBack(n); expect(n.calls).toEqual([]);
  });
});
