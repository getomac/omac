Write an omac metier: a specialist agent described by one Markdown file, a YAML
header then its prompt. The user asked, in a few words:

{words}

The metier open in the editor, which these words change (keep its name and
what they do not ask to change):

{current}

Follow the form of omac's own metiers:

{examples}
{resources}
Read the repository of this folder if there is one, to fit the metier to the
project (without changing anything). Then answer with the file only, without
preamble or code block:

- a line `---`, the header, a line `---`;
- `name`: lowercase letters, digits and dashes, short (taken already: {taken});
- `description`: one line, what it does;
- `connectors`: only among the claude.ai connectors of the project's account,
  those the job needs: {connectors} (none: `[]`);
- `skills`: only among the installed skills, those the job needs: {skills}
  (none: `[]`);
- `model`: only if the job has a reason for one (`opus` for deep analysis,
  `haiku` for quick, repetitive work), else no line;
- `routines`: only if the words ask for something at a fixed time ("every
  Monday…"): `name`, `cron` (five fields), `prompt` each; else no line;
- then the prompt, in {language}: its role, what it does and its method, what
  it never does alone (it proposes what writes outside omac, the user decides),
  how it reports its work. Headings in {language} too.

Stay true to the words: make them precise, do not invent a need.
