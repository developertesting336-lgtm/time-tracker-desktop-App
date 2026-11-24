// src/main/idleService.ts
// Re-exports and wraps the presence service for backward compatibility.

import { startPresenceService, stopPresenceService } from './services/presence'

export { startPresenceService as startIdleService, stopPresenceService as stopIdleService }
