/**
 * Client extensions installed in this deployment (FR-EXT-001). One deployment serves one client (D-01), so this list is
 * usually empty or holds that client's extension. Add one: a file in this folder exporting a ClientExtension, then list
 * it here. Never change core code or a jurisdiction pack for one client.
 */
import type { ClientExtension } from '../extensions';

export const CLIENT_EXTENSIONS: ClientExtension[] = [];
