# Sending

Read this for step 5 of the network skill. Every send is one message to one person on the user's OK for that exact text.

## Before each send

1. Call `get_network_status`. When `remaining_today` is 0, stop: say the daily cap (`daily_send_cap`) is reached and the rest can go tomorrow. Never look for a way around the cap.
2. Show the person's name, the channel and the exact text, and ask: "Send this to <name> on <channel>?" Wait for a clear yes for that message.
3. When the text changes after you showed it (the user's edit, a cut to fit a limit, a fixed typo), show the new text and ask again. An OK never carries over to another text, another person or a later message.

## The send

- **LinkedIn, not connected.** In the host's browser tool, open the person's profile in the user's signed-in session, choose Connect, add a note, type the approved text, and click Send.
- **LinkedIn, connected.** Open the message box from their profile, type the approved text, and click Send.
- **X.** Open the person's profile in the user's signed-in session, open the DM, type the approved text, and click Send. When their DMs are closed, tell the user and send nothing.
- **Email.** Send it through the host's mail tool from the user's own account, to the published address, with the approved subject and text. Without a mail tool, give the user the text to send themselves.

Type the text as approved: no added signature, link or emoji.

## After the send

1. Check the page or the mail tool shows the message as sent. If it does not, say so; never send it a second time.
2. Call `log_contact_event` with `kind: "sent"`, the `channel` it went on, and the exact text sent as `body`. The contact moves to `requested`.
3. When `log_contact_event` refuses with the daily cap, the message still went out: tell the user, and log it with `kind: "note"` saying it was sent past the cap. Send nothing more today.

When the user sent the message themselves, log `sent` the same way with what they tell you, so the cap and the No Reply clock stay true.

## Pace

Send one, finish its logging, then wait before the next, as a person would: never several sends in a row without a pause, and never a loop that sends a list. A burst of messages looks automated and can get the user's account restricted.

## Stop and hand over

Stop the whole run, send nothing more and tell the user what you saw when:

- a CAPTCHA, a verification check or a sign-in wall appears;
- the site shows a warning, a limit notice or a restriction;
- a send is refused by the site or the tool.

Never retry a refused send, solve a CAPTCHA or sign in for the user.
