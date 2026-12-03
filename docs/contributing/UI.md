# UI

How the dashboard's pages are built. What the dashboard is for is in [DASHBOARD.md](../architecture/DASHBOARD.md).

```mermaid
flowchart LR
    SC["The engine's schemas"] --> API["src/dashboard/: the API"]
    API --> Q["web/: data hooks"]
    Q --> V["Views"]
    UI["shadcn/ui components"] --> V
    TK["Tailwind tokens"] --> UI
```

## 1. One stack

**React, shadcn/ui and Tailwind. No page is written in plain HTML, CSS or script, and no second component library is added.**

- **Example.** A new dialog is shadcn/ui's dialog, composed in a view.
- **Edge case.** shadcn/ui has no component for the need. One is built from its primitives and tokens, in `web/src/components/`.

## 2. Components are composed, not configured

**A component does one thing. Variation comes from composing children, never from a growing list of boolean props.**

- **Example.** The application card is a card with a header, a status badge and an actions slot.
- **Edge case.** A component gains a third "mode" prop. It is split into the parts the modes share and one small component per mode.

## 3. Forms come from the schema

**A form's fields, labels, help text and validation come from the engine's schema. A view never repeats a field list.**

- **Example.** A field added to the profile's schema appears in the wizard and in the Profile view with no change to either.
- **Edge case.** A field needs a special control, such as a list of CVs with roles. The schema names the control; the view maps the name to a component.

## 4. Titles are in Title Case

**Every title and subtitle capitalizes each word. Body text, labels in sentences and help text use sentence case.**

- **Example.** "Applications Waiting On You", then "Three applications need an answer before they can be submitted."
- **Edge case.** A product name or a unit keeps its own casing: "macOS", "USD".

## 5. State lives in the store

**The page shows what the API returns and writes back through it. The browser keeps only conveniences, such as an open tab.**

- **Example.** Two windows show the same applications after either edits one.
- **Edge case.** A write fails. The page shows the API's error, as written, and keeps the user's input.

## 6. Every state is designed

**A view has a loading state, an empty state that says what to do next, and an error state.**

- **Example.** With no applications, the view says "No Applications Yet" and names the sentence to say to the agent: "find jobs".
- **Edge case.** The store needs an upgrade. Every view shows the one message, with the command.

## 7. Accessible and themed

**Every control works by keyboard, has a name a screen reader can say, and reads well in light and dark.**

- **Example.** A status is a badge with a word, never a colour alone.
- **Edge case.** A table is too wide for a narrow window. It scrolls inside its own box; the page never does.

## 8. Tested like code

**Components have unit tests for what they render and what they send. The API they call is the real one, against a temporary store.**

- **Example.** The wizard's test fills every required field and checks the profile in the store.
- **Edge case.** A visual change with no behaviour is checked by eye in the running dashboard, and said so in the pull request.
