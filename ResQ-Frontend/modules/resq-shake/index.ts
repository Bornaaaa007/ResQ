import { requireOptionalNativeModule } from 'expo-modules-core';

export type NativeShakeOptions = { threshold: number; count: number; windowMs: number; gapMs: number; cooldownMs: number };
type Sub = { remove(): void };
type Native = {
  isAvailable(): boolean;
  start(o: NativeShakeOptions): void;
  stop(): void;
  isRunning(): boolean;
  addListener(event: 'onShake', cb: (e: { at: number }) => void): Sub;
};

/** null on iOS, in Expo Go and in unit tests: the app then uses the foreground-only expo-sensors detector. */
const native = requireOptionalNativeModule<Native>('ResqShake');

export const isAvailable = () => { try { return !!native && native.isAvailable(); } catch { return false; } };
/** Starts listening (keeps the CPU awake with a partial wake lock while running). Same algorithm as src/services/shake.ts. */
export const start = (o: NativeShakeOptions) => native?.start(o);
export const stop = () => native?.stop();
export const isRunning = () => { try { return !!native?.isRunning(); } catch { return false; } };
export const addShakeListener = (cb: () => void): Sub => native ? native.addListener('onShake', () => cb()) : { remove() {} };
