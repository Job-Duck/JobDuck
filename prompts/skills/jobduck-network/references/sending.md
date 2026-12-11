# Sending

Read this for step 5 of the network skill. Every send is one message to one person. `get_network_status`'s `send_mode` says whether it waits for the user's OK on that exact text (`approve_each`) or goes out without asking (`full_auto`). Every other rule on this page holds in both modes.

## Send mode

- **`approve_each`** (the default): each message waits for the user's OK on that exact text.
- **`full_auto`**: each drafted intro to a person the user picked goes out without asking, as it was logged, when every tie and fact it claims is confirmed. Check before you hold: a claim you have not checked is not unsupported. For each tie the draft claims, open the person's profile in the host's browser tool and compare it with the stored ties (`get_contact`); for each claim about the user's own work, call `list_profile_facts` and find the accepted fact it states. Send the draft when the check confirms every claim. Hold it for the user only when a claim stays unconfirmed after that check, and say which claim and what the check found (for example "the page shows no shared employer" or "no accepted fact says page load fell by a third"). Never hold a draft only because you have not opened the profile or listed the facts yet. It is only what the setting says: the user turns it on in Settings, and you never do. No other setting (such as `[apply] autonomy`), no preset and no "just send everything" in chat makes it full auto; in `approve_each`, such words still mean one OK per message.
- **The notice.** Before the first send in a session, `terms_notice_due` must be false. When it is true, first call `mark_network_notice_shown`, then begin this turn's final answer with `terms_notice_text`, word for word (step 1); never mark it in a turn whose final answer will not carry it, and send only after that answer.

## Before each send

1. Call `get_network_status`. When `remaining_today` is 0, stop: say the daily cap (`daily_send_cap`) is reached and the rest can go tomorrow. Never look for a way around the cap. When `send_mode` changed since step 1, follow the new mode, and give its notice first if `terms_notice_due` is true.
2. In `approve_each`, show the person's name, the channel and the exact text, and ask: "Send this to <name> on <channel>?" Wait for a clear yes for that message. In `full_auto`, say in one line whom you are sending to and on which channel, and go on.
3. The latest `drafted` body is exactly the text shown in chat, character for character: write the text once, then both log it and show it; never retype it. Before the send, compare the text about to go out with the latest `drafted` body. When they differ in any way (the user's edit, a cut to fit a limit, a fixed typo, a mismatch you notice), it is a new draft: first log a new `drafted` event with the exact text to be sent and show it, and in `approve_each` send it only after the OK on that text. The `sent` body equals that latest `drafted` body. An OK never carries over to another text, another person or a later message.
4. Send nothing to a person whose timeline (`get_contact`) already has a `sent` event, yours or the user's: one intro per person, and the user carries the conversation after it. This rule and the one under "After the intro" count only the contact's own `sent` and `reply` events in Job Duck. A conversation from before Job Duck, such as an old thread on the person's page or in the mailbox, is the `known` tie, not an intro and not a reply to one: it does not block the one intro, which opens with that shared history.
5. Send nothing to a person whose latest `note` event says "do not send", such as a direct draft superseded by an intro request through a mutual, in `approve_each` and `full_auto` alike: in `approve_each` do not offer it for an OK, and in `full_auto` skip it. Only a newer `drafted` event, logged after the user asks for a fresh draft to that person, makes them sendable again.

## The send

- **LinkedIn, not connected.** A person who is not the user's connection cannot get a message yet (the profile shows Connect and no message box, or says you cannot message them), so the intro goes as a connection request with the note, even when it was drafted as a message. When the text fits the note limit the Connect form shows, open the person's profile in the host's browser tool in the user's signed-in session, choose Connect, add a note, type the text, and click Send; in `full_auto` do this without asking. When it does not fit, hold it for the user and send nothing: never cut it yourself, since a cut text is a new draft (step 3 above).
- **LinkedIn, connected.** Open the message box from their profile, type the approved text, and click Send.
- **X.** Open the person's profile in the user's signed-in session, open the DM, type the approved text, and click Send. When their DMs are closed, tell the user and send nothing.
- **Email.** Send it through the host's mail tool from the user's own account, to the published address, with the approved subject and text. Without a mail tool, give the user the text to send themselves.

Type the text as approved (in `full_auto`, as logged): no added signature, link or emoji.

## After the send

1. Check the page or the mail tool shows the message as sent. When it can't confirm it (a security check, an error page, a page that never loaded), the message may have gone out: treat it as possibly sent. Log `kind: "note"` on the contact with the channel and the text, saying it may have gone out and the page could not confirm it. Tell the user; never retry it or offer to retry it, and send nothing more to that person. A security check or a site warning also stops the run (below).
2. When the page confirms it, call `log_contact_event` with `kind: "sent"`, the `channel` it went on, the exact text sent as `body`, which equals the latest `drafted` body, and as `account` the signed-in account `check_account` matched before the send. The tool refuses a `sent` whose account is missing, not set for the channel or another account. The contact moves to `requested`.
3. When `log_contact_event` refuses with the daily cap, the message still went out: tell the user, and log it with `kind: "note"` saying it was sent past the cap. Send nothing more today. When it refuses because the person already has a sent message, tell the user and send nothing more to them.

When the user sent the message themselves, log it as the network skill's step 8 says, with `source: "user"`: it never counts toward the cap. Never log a message you sent as the user's.

## After the intro

The intro is the only message you send to anyone, in either mode: no second message, no follow-up, no reply. Replies are read and logged (step 6), and the user writes every answer. Once the contact has a `reply` event, never write to them again. A reply in a conversation from before Job Duck is not such an event: it is the `known` tie, and the one intro may still go to that person.

## Pace

Send one, finish its logging, then wait before the next, as a person would: never several sends in a row without a pause, and never a loop that sends a list. A burst of messages looks automated and can get the user's account restricted. `full_auto` changes who approves, never the pace.

## Stop and hand over

Stop the whole run, send nothing more and tell the user what you saw when:

- a CAPTCHA, a verification check or a sign-in wall appears;
- the site shows a warning, a limit notice or a restriction;
- a send is refused by the site or the tool.

Never retry a refused send, solve a CAPTCHA or sign in for the user. In `full_auto` too, a stop ends the run: the remaining drafts wait for the user.
