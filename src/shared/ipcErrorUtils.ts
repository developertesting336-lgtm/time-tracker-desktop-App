const IPC_REMOTE_METHOD_PREFIX = /^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/

export function getIpcErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback
  const stripped = err.message.replace(IPC_REMOTE_METHOD_PREFIX, '').trim()
  return stripped.length > 0 ? stripped : fallback
}
