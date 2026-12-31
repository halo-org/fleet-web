import { prepareWrite } from './api.js';

/** Stashing saves content without delivering a message or choosing a turn. */
export function prepareDelivery(agent, { id, mode, content }) {
  return mode === 'stash'
    ? prepareWrite(`/agents/${agent}/stash`, { id, content })
    : prepareWrite(`/agents/${agent}/messages`, { id, mode, content });
}

export function composerAction({
  text,
  hasAttachments,
  canSend,
  canInterrupt,
  canStash,
  editing,
  interruptPending,
  sending,
}) {
  const disabled = sending || !canSend || (!text.trim() && !hasAttachments);
  if (editing) {
    return { type: 'submit', label: 'Save', icon: 'check', disabled, chooseDelivery: false };
  }
  if (!text.trim() && !hasAttachments && canInterrupt) {
    return {
      type: 'button',
      label: interruptPending ? 'Interrupting…' : 'Interrupt agent',
      icon: 'stop',
      disabled: sending || interruptPending,
      chooseDelivery: false,
    };
  }
  return {
    type: 'submit',
    label: 'Send message',
    icon: 'arrow-up',
    disabled,
    chooseDelivery: (canInterrupt || !!canStash) && !disabled,
  };
}
