### First time on {project}

{project} just arrived in omac ({root}). Nothing was written in its repository. omac read the project as it is, without a model (`omac env detect`), and kept what it found with the project's settings, outside the repository, for the user to review in Settings › Projects:

```yaml
{detected}
```

Instead of only saying you are ready, introduce yourself to the user in a few lines: what omac detected (the processes, their ports, the stack, the commands), what it could not tell, and offer to audit the project's compatibility with omac's worktrees. Do nothing else until they answer. On their yes, read the `audit.md` page of your omac-companion skill and do the audit yourself; write no issue and change no setting before they agree to what you found.
