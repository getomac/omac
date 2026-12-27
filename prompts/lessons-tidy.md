The active lessons of your project take {used} of the {max} bytes a brief has for them. Past it, the oldest stay active but no agent gets them any more. Propose the tidying to the user on ONE card, `propose` of kind `lessons`; nothing changes before they accept it, and they can untick lines.

`items` is a list, one line per change:
- `{"op": "archive", "ids": [12], "why": "…"}`: a lesson that no longer holds (the function, the file or the defect it names is gone) or that no longer teaches anything. Check it in the code before you say so, never from its age alone; a subagent may do the checks.
- `{"op": "merge", "ids": [3, 9], "text": "…", "why": "…"}`: lessons that say the same thing, as one sentence of 300 characters at most that loses none of what they teach. No client name, no figure, no secret.

`why` is one short sentence in the user's language, with what you saw. Each lesson is on one line at most; leave out those to keep. Aim for well under the limit, but never archive a lesson that still helps only to make room. Your `why` for the card says in one sentence what the tidying gives. When nothing can go, propose nothing and answer exactly `[rien]`.

The lessons:
{lessons}
