/** Every pack's declared settings, gathered for the core settings registry. Data-only imports (no cycles). */
import { IN_SETTINGS } from './in/settings';
import { AE_SETTINGS, DIFC_SETTINGS } from './ae/settings';
import { CLIENT_EXTENSIONS } from './clients';

// NK-5 / FR-EXT-001: collect only the new declarations, not inherited base settings.
export const PACK_SETTINGS = [
  ...IN_SETTINGS, ...AE_SETTINGS, ...DIFC_SETTINGS,
  ...CLIENT_EXTENSIONS.flatMap(extension => extension.settings ?? []),
];
