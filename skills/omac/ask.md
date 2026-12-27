# Asking the user

Source: packages/code/lib/proof.sh (cmd_report), packages/conversation/lib/inbox.sh (cmd_inbox_post)

## A decision

Only an irreversible action (data deleted, a message sent outside, a production change), a product or taste choice no check can settle, or a secret is the user's: ask it and stop, never answer in their place.

Any other choice is yours: take the one you would recommend, record it with `omac report --decided "the choice, and why"` (one per choice), and go on: the user reviews it afterwards, while a question may wait all night.

```sh
omac report --status blocked --question "#2022 redoes this view and is not merged. How do I go on?" \
  --option "Wait for #2022 (recommended): I start again from main once it is merged" \
  --option "Continue now: I settle the conflict myself later"
```

One `--option` per answer, two or three, "Short choice: what it entails", in the user's language:

- the choice: 2 to 5 words, a verb, clear alone (the phone's button);
- the detail: one short sentence, optional;
- the one you recommend first, its choice ending with "(recommended)" ("(recommandé) :" in French);
- the context goes in the question.

Your CLI's own question tool (AskUserQuestion) also blocks the card.

## A password, a token or a key

Never in the chat:

```sh
omac report --secret NAME --secret-file FILE
```

The user types it masked; omac writes it to FILE, a `.env` git must ignore (`git check-ignore FILE`).

## Something that blocks nothing

A finding or result, never a question:

```sh
omac inbox post --title "…" [--body-file FILE] [--file PATH] [--important]
```

## A file to download

`omac report --summary "…" --file PATH` (repeatable) shows it with a Download button; `omac report --view FILE` shows a self-contained HTML page.
