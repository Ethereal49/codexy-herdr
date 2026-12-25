import { sessionLead } from '../model.mjs';

const KINDS = new Set(['codex', 'claude', 'agy', 'pi']);
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const VISIBLE_ASCII_RE = /^[\x21-\x7e]+$/;
const SESSION_CMD_RE = /^open-session-(codex|claude|agy|pi)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const TAB_CMD_RE = /^open-tab-([0-9a-f]{2,256})$/;
const TERMINAL_CMD_RE = /^open-terminal-([0-9a-f]{2,256})$/;
const MAX_URL_LENGTH = 256;
const MAX_TARGET_LENGTH = 128;

export const isSessionId = id => typeof id === 'string' && UUID_RE.test(id);
export const normalizeSessionId = id => (isSessionId(id) ? id.toLowerCase() : null);
export const isSessionKind = kind => typeof kind === 'string' && KINDS.has(kind);

export function isValidTargetId(value) {
  if (typeof value !== 'string' || !value.length || value.length > MAX_TARGET_LENGTH) return false;
  const parts = value.split('/');
  if (parts.length !== 1 && parts.length !== 2) return false;
  return parts.every(seg => seg.length > 0 && seg !== '.' && seg !== '..' && SEGMENT_RE.test(seg));
}

export function sessionLink({ kind, id } = {}) {
  const sid = normalizeSessionId(id);
  if (!isSessionKind(kind) || !sid) return null;
  return `herdr://session/${kind}/${sid}`;
}

export function tabLink(tabId) {
  return isValidTargetId(tabId) ? `herdr://tab/${tabId}` : null;
}

export function terminalLink(address) {
  return isValidTargetId(address) ? `herdr://terminal/${address}` : null;
}

export function nativeSessionLink({ kind, id } = {}) {
  const sid = normalizeSessionId(id);
  if (kind !== 'codex' || !sid) return null;
  return { label: 'Copy Codex link', title: 'Codex link copied', url: `codex://threads/${sid}` };
}

export function linksForPast({ kind, id } = {}) {
  const sid = normalizeSessionId(id);
  if (!sid || !isSessionKind(kind)) return { herdr: null, sessionId: null, native: null };
  return {
    herdr: sessionLink({ kind, id: sid }),
    sessionId: sid,
    native: nativeSessionLink({ kind, id: sid }),
  };
}

export function linksForTab({ tab, target, panes, sessionOf, sessionKinds } = {}) {
  const list = panes ?? [];
  const tabPanes = tab ? list.filter(p => p.tab === tab.id) : [];
  const paneCount = tabPanes.length || tab?.panes || 0;
  if (target?.address) {
    const sid = normalizeSessionId(sessionOf?.[target.address]);
    const kind = sessionKinds?.[target.address];
    if (sid && isSessionKind(kind)) {
      return {
        herdr: sessionLink({ kind, id: sid }),
        sessionId: sid,
        native: nativeSessionLink({ kind, id: sid }),
      };
    }
    return { herdr: terminalLink(target.address), sessionId: sid, native: null };
  }
  const tabId = tab?.id ?? target?.id;
  if (paneCount > 1) return { herdr: tabLink(tabId), sessionId: null, native: null };
  const leadAddr = (tab && sessionLead(tab, list)?.terminal) ?? tabPanes[0]?.terminal;
  const sid = leadAddr ? normalizeSessionId(sessionOf?.[leadAddr]) : null;
  const kind = leadAddr ? sessionKinds?.[leadAddr] : null;
  if (sid && isSessionKind(kind)) {
    return {
      herdr: sessionLink({ kind, id: sid }),
      sessionId: sid,
      native: nativeSessionLink({ kind, id: sid }),
    };
  }
  return { herdr: tabLink(tabId), sessionId: sid ?? null, native: null };
}

function hexEncode(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0x7f) return null;
    out += code.toString(16).padStart(2, '0');
  }
  return out;
}

function hexDecode(hex) {
  if (hex.length % 2 !== 0) return null;
  let out = '';
  for (let i = 0; i < hex.length; i += 2) {
    const byte = Number.parseInt(hex.slice(i, i + 2), 16);
    if (byte < 0x21 || byte > 0x7e) return null;
    out += String.fromCharCode(byte);
  }
  return out;
}

export function encodeLinkCommand(target) {
  if (!target || typeof target !== 'object') return null;
  if (target.type === 'session') {
    const sid = normalizeSessionId(target.id);
    if (!isSessionKind(target.kind) || !sid) return null;
    return `open-session-${target.kind}-${sid}`;
  }
  if (target.type === 'tab') {
    if (!isValidTargetId(target.id)) return null;
    const hex = hexEncode(target.id);
    return hex ? `open-tab-${hex}` : null;
  }
  if (target.type === 'terminal') {
    if (!isValidTargetId(target.address)) return null;
    const hex = hexEncode(target.address);
    return hex ? `open-terminal-${hex}` : null;
  }
  return null;
}

export function decodeLinkCommand(command) {
  if (typeof command !== 'string') return null;
  const session = command.match(SESSION_CMD_RE);
  if (session) return { type: 'session', kind: session[1], id: session[2] };
  const tab = command.match(TAB_CMD_RE);
  if (tab) {
    const id = hexDecode(tab[1]);
    return id && isValidTargetId(id) ? { type: 'tab', id } : null;
  }
  const terminal = command.match(TERMINAL_CMD_RE);
  if (terminal) {
    const address = hexDecode(terminal[1]);
    return address && isValidTargetId(address) ? { type: 'terminal', address } : null;
  }
  return null;
}

export function parseHerdrUrl(url) {
  if (typeof url !== 'string' || !url.length || url.length > MAX_URL_LENGTH) return null;
  if (!VISIBLE_ASCII_RE.test(url)) return null;
  if (!/^herdr:\/\//i.test(url)) return null;
  const rest = url.slice(8);
  if (!rest.length || /[%?#@:]/.test(rest)) return null;
  const parts = rest.split('/');
  if (parts[0] === 'session') {
    if (parts.length !== 3) return null;
    const [, kind, rawId] = parts;
    const id = normalizeSessionId(rawId);
    return isSessionKind(kind) && id ? { type: 'session', kind, id } : null;
  }
  if (parts[0] === 'tab' || parts[0] === 'terminal') {
    if (parts.length !== 2 && parts.length !== 3) return null;
    const value = parts.slice(1).join('/');
    if (!isValidTargetId(value)) return null;
    return parts[0] === 'tab' ? { type: 'tab', id: value } : { type: 'terminal', address: value };
  }
  return null;
}
