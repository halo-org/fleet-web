/** The call that sent a message, or null for a message from a client or from an older Fleet. */
export function messageCall(origin) {
  return origin?.type === 'tool_call' ? origin.call_id : null;
}
