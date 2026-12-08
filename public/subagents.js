import { needsAttention, stallStatus } from './stalled.js';

const states = { working: 'Working', idle: 'Idle', ended: 'Ended' };

/** A subagent's state: working or idle while its creating call runs, then ended for good. */
export function childState(agent) {
  return Object.hasOwn(states, agent.state) ? agent.state : 'idle';
}

/** How Trace describes a subagent: its dot, its status, the time in it and a stall's reason. */
export function childStatus(agent, clock) {
  const state = childState(agent);
  const stall = stallStatus(agent, clock);
  const label = stall
    ? stall.status
    : agent.interrupt_pending && state !== 'ended'
      ? 'Interrupting…'
      : states[state];
  return {
    dot: needsAttention(agent) ? 'stalled' : state,
    // The time is how long the agent has been in its state, not since it stalled.
    time: stall ? null : agent.since || null,
    label,
    reason: stall?.reason || '',
  };
}
