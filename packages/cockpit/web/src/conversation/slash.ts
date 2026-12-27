export type SlashCommand = { name: string; about: string };

// The agent's commands a text typed so far proposes: open while it starts with / and has no blank yet, the names that start
// with what follows the / first, then those that only contain it.
export function slashMatches(commands: SlashCommand[], text: string): SlashCommand[] {
  if (!text.startsWith('/') || /\s/.test(text)) return [];
  const typed = text.slice(1).toLowerCase();
  const starting = commands.filter((command) => command.name.toLowerCase().startsWith(typed));
  const containing = typed ? commands.filter((command) => !command.name.toLowerCase().startsWith(typed) && command.name.toLowerCase().includes(typed)) : [];
  return [...starting, ...containing];
}

// The verb `commands`' answer, a line NAME<TAB>DESCRIPTION each, as the menu takes it.
export const parseSlashCommands = (output: string): SlashCommand[] =>
  output.split('\n').flatMap((line) => {
    const [name = '', about = ''] = line.split('\t');
    return name.trim() && !/\s/.test(name.trim()) ? [{ name: name.trim(), about: about.trim() }] : [];
  });
