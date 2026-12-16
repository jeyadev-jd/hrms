/** Every pack's declared settings, gathered for the core settings registry. Data-only imports (no cycles). */
import { IN_SETTINGS } from './in/settings';
import { AE_SETTINGS, DIFC_SETTINGS } from './ae/settings';

export const PACK_SETTINGS = [...IN_SETTINGS, ...AE_SETTINGS, ...DIFC_SETTINGS];
