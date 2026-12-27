const CHAT_NAMES = ['omac.chat-tools', 'omac.chat-omac'];
const AVATAR_STYLES = ['initial', 'planet'];
const NAMES = ['omac.theme', 'omac.fonts', 'omac.avatar', ...CHAT_NAMES];

function validLook(name: string, value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (CHAT_NAMES.includes(name)) return value === 'shown' || value === 'hidden';
  if (name === 'omac.avatar') return AVATAR_STYLES.includes(value);
  return /^[a-z0-9-]{1,40}$/.test(value);
}

export function lookProblem(name: unknown, value: unknown): string {
  if (typeof name !== 'string' || !NAMES.includes(name)) return `look: ${NAMES.join(', ')}`;
  return validLook(name, value) ? '' : `not a ${name}: ${value}`;
}
