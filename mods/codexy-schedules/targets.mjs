// The thread a Codex terminal is on, from its title: "<spinner> <thread> | <project>", with
// "[ ! ] Action Required | " in front while it waits. A title with no " | " names no thread yet.
export function threadName(title) {
  const clean = String(title ?? '').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^\[ [!.] \] Action Required(?: \| |$)/, '').replace(/^[⠀-⣿]+\s*/u, '').trim();
  const cut = clean.lastIndexOf(' | ');
  return cut > 0 ? clean.slice(0, cut).trim() : '';
}

export const isCodex = a => String(a?.app ?? a?.program?.key ?? '').toLowerCase() === 'codex';

// A missing binding means an older sidebar. A null ID means it checked and couldn't verify this terminal.
export function sessionChoices(agents, index) {
  return agents.filter(isCodex).map(a => {
    const name = threadName(a.title);
    const byName = a.sid === undefined && name ? index[name] ?? [] : [];
    const threads = a.sid ? [{ id:a.sid }] : byName;
    return { address: a.address, name: name || a.sid || '', title: a.title, space: a.space_name, threads };
  });
}

export function agentFor(task, agents, name = task.threadName) {
  const codex = agents.filter(isCodex);
  const exact = task.thread ? codex.filter(a => a.sid === task.thread) : [];
  const legacy = codex.filter(a => a.sid === undefined);
  const matches = !exact.length && name ? legacy.filter(a => threadName(a.title) === name) : exact;
  if (matches.length) return matches.find(a => a.status === 'working') ?? matches.find(a => a.status === 'blocked') ?? matches[0];
  const at = legacy.find(a => a.address === task.terminal);
  return at && (!name || !threadName(at.title)) ? at : null;
}

export const heldBy = (a, agents) => agentFor({ thread:a.target_thread_id }, agents, a.thread_name);
