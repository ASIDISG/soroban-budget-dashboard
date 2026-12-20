import { createContext } from 'react';
import { DEFAULT_TIME_SETTINGS } from './time';
import type { TimeSettings } from './time';

// The reader's choice of zone and form, for every <Time> on the page.
export const TimeSettingsContext = createContext<TimeSettings>(DEFAULT_TIME_SETTINGS);
