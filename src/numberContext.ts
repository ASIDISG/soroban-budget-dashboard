import { createContext } from 'react';
import { DEFAULT_NUMBER_SETTINGS } from './numbers';
import type { NumberSettings } from './numbers';

// The reader's choice of compact or exact numbers and of bytes or KiB, for every number shown.
export const NumberSettingsContext = createContext<NumberSettings>(DEFAULT_NUMBER_SETTINGS);
