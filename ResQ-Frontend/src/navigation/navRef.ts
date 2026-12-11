import { createNavigationContainerRef } from '@react-navigation/native';
import { RootStackParamList } from './types';

/** Lets app-wide listeners (shake, notification taps) open a screen from outside any screen component. */
export const navRef = createNavigationContainerRef<RootStackParamList>();
