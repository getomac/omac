// omac — the skills a metier lists, against those of the shown Claude account (Settings › Metiers, #2126).

// Whether the account is known to lack SKILL: never said of an account whose skills were not read (undefined).
export const skillAbsent = (installed: string[] | undefined, skill: string) => installed !== undefined && !installed.some((one) => one.toLowerCase() === skill.toLowerCase());
