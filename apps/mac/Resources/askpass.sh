#!/bin/sh
# omac for Mac — the SUDO_ASKPASS of first-run.sh: the password the user typed in the app's sheet, from the 0600 file
# first-run.sh keeps for the time of the Homebrew install.
exec cat "$FIRST_RUN_PASSWORD_FILE"
