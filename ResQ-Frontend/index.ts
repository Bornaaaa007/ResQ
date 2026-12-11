// Defines the background (protection mode) task before anything else, so Android can run it without a screen.
import './src/services/protection';
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
